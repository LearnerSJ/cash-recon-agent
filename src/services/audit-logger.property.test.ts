import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { AuditEntryType, GateType } from '../types/index.js';
import type { AuditLogEntry } from '../types/index.js';
import {
  logMicroStep,
  logGateEvaluation,
  logHumanIntervention,
  getAuditTrail,
} from './audit-logger.js';

// ---------------------------------------------------------------------------
// Mock DynamoDB — in-memory store keyed by ingestionId
// ---------------------------------------------------------------------------

const store: Map<string, Record<string, unknown>[]> = new Map();

vi.mock('./dynamodb-client.js', () => ({
  AUDIT_LOG_TABLE: 'AuditLog',
  putItem: vi.fn(async (_table: string, item: Record<string, unknown>) => {
    const id = item.ingestionId as string;
    if (!store.has(id)) {
      store.set(id, []);
    }
    store.get(id)!.push(item);
  }),
  queryItems: vi.fn(
    async (
      _table: string,
      _keyCondition: string,
      exprValues: Record<string, unknown>,
    ) => {
      const id = exprValues[':ingestionId'] as string;
      return store.get(id) ?? [];
    },
  ),
}));

let uuidCounter = 0;
vi.mock('uuid', () => ({
  v4: () => `audit-${++uuidCounter}`,
}));

/**
 * **Property 32: Audit trail retrievable by Ingestion ID**
 *
 * *For any* completed or in-progress pipeline run, querying the audit log
 * by Ingestion ID SHALL return all audit entries for that run, including
 * micro-step executions, gate evaluations, and human interventions.
 *
 * **Validates: Requirements 10.4**
 */
describe('Property 32: Audit trail retrievable by Ingestion ID', () => {
  beforeEach(() => {
    store.clear();
    uuidCounter = 0;
  });

  // -----------------------------------------------------------------------
  // Arbitraries
  // -----------------------------------------------------------------------

  /** Arbitrary UUID-like ingestion ID. */
  const arbIngestionId = fc
    .hexaString({ minLength: 8, maxLength: 8 })
    .map((h) => `ing-${h}`);

  /** Arbitrary step number 1–7. */
  const arbStepNumber = fc.integer({ min: 1, max: 7 });

  /** Arbitrary micro-step identifier like "1.2", "3.5". */
  const arbMicroStep = fc
    .tuple(fc.integer({ min: 1, max: 7 }), fc.integer({ min: 1, max: 8 }))
    .map(([s, m]) => `${s}.${m}`);

  /** Arbitrary outcome string. */
  const arbOutcome = fc.constantFrom('SUCCESS', 'FAILURE', 'SKIPPED');

  /** Arbitrary gate type. */
  const arbGateType = fc.constantFrom(GateType.GATE_A, GateType.GATE_B);

  /** Arbitrary gate result. */
  const arbGateResult = fc.constantFrom('HALT', 'PAUSE', 'CONTINUE');

  /** Arbitrary confidence score. */
  const arbConfidence = fc.double({ min: 0, max: 1, noNaN: true });

  /** Arbitrary operator ID. */
  const arbOperatorId = fc
    .hexaString({ minLength: 4, maxLength: 4 })
    .map((h) => `op-${h}`);

  /** Arbitrary decision. */
  const arbDecision = fc.constantFrom('APPROVE', 'EDIT', 'REJECT');

  /** Arbitrary reason string. */
  const arbReason = fc.string({ minLength: 1, maxLength: 30 });

  // -----------------------------------------------------------------------
  // Property: All logged entries for an ingestionId are retrievable
  // -----------------------------------------------------------------------

  it('all logged entries for an ingestionId are returned by getAuditTrail', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbIngestionId,
        fc.array(
          fc.oneof(
            // micro-step entry
            fc.tuple(
              fc.constant('micro' as const),
              arbStepNumber,
              arbMicroStep,
              arbOutcome,
            ),
            // gate evaluation entry
            fc.tuple(
              fc.constant('gate' as const),
              arbStepNumber,
              arbGateType,
              arbGateResult,
              arbConfidence,
            ),
            // human intervention entry
            fc.tuple(
              fc.constant('human' as const),
              arbStepNumber,
              arbOperatorId,
              arbDecision,
              arbReason,
            ),
          ),
          { minLength: 1, maxLength: 10 },
        ),
        async (ingestionId, entries) => {
          // Clear store for this run
          store.clear();
          uuidCounter = 0;

          // Log all entries
          for (const entry of entries) {
            if (entry[0] === 'micro') {
              const [, step, micro, outcome] = entry as [
                'micro',
                number,
                string,
                string,
              ];
              await logMicroStep(ingestionId, step, micro, outcome);
            } else if (entry[0] === 'gate') {
              const [, step, gateType, result, confidence] = entry as [
                'gate',
                number,
                GateType,
                string,
                number,
              ];
              await logGateEvaluation(ingestionId, step, gateType, result, {
                confidenceScore: confidence,
              });
            } else {
              const [, step, operatorId, decision, reason] = entry as [
                'human',
                number,
                string,
                string,
                string,
              ];
              await logHumanIntervention(
                ingestionId,
                step,
                operatorId,
                decision,
                reason,
              );
            }
          }

          // Retrieve audit trail
          const trail = await getAuditTrail(ingestionId);

          // All logged entries must be returned
          expect(trail.length).toBe(entries.length);

          // Every entry belongs to the correct ingestionId
          for (const t of trail) {
            expect(t.ingestionId).toBe(ingestionId);
          }

          // Verify entry types match what was logged
          const expectedTypes = entries.map((e) => {
            if (e[0] === 'micro')
              return AuditEntryType.MICRO_STEP_EXECUTION;
            if (e[0] === 'gate') return AuditEntryType.GATE_EVALUATION;
            return AuditEntryType.HUMAN_INTERVENTION;
          });

          const actualTypes = trail.map((t) => t.entryType);
          expect(actualTypes).toEqual(expectedTypes);
        },
      ),
      { numRuns: 50 },
    );
  });

  // -----------------------------------------------------------------------
  // Property: Entries for different ingestionIds are not mixed
  // -----------------------------------------------------------------------

  it('entries for different ingestionIds are never mixed', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbIngestionId,
        arbIngestionId.filter((id) => id.length > 0),
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 5 }),
        async (idA, idB, countA, countB) => {
          // Ensure distinct IDs
          const ingestionIdA = `${idA}-A`;
          const ingestionIdB = `${idB}-B`;

          store.clear();
          uuidCounter = 0;

          // Log entries for ingestionIdA
          for (let i = 0; i < countA; i++) {
            await logMicroStep(ingestionIdA, 1, `1.${i + 1}`, 'SUCCESS');
          }

          // Log entries for ingestionIdB
          for (let i = 0; i < countB; i++) {
            await logGateEvaluation(
              ingestionIdB,
              2,
              GateType.GATE_B,
              'PAUSE',
              { confidenceScore: 0.5 },
            );
          }

          // Retrieve trails separately
          const trailA = await getAuditTrail(ingestionIdA);
          const trailB = await getAuditTrail(ingestionIdB);

          // Counts must match what was logged per ID
          expect(trailA.length).toBe(countA);
          expect(trailB.length).toBe(countB);

          // No cross-contamination
          for (const entry of trailA) {
            expect(entry.ingestionId).toBe(ingestionIdA);
          }
          for (const entry of trailB) {
            expect(entry.ingestionId).toBe(ingestionIdB);
          }
        },
      ),
      { numRuns: 50 },
    );
  });

  // -----------------------------------------------------------------------
  // Property: Empty trail for unknown ingestionId
  // -----------------------------------------------------------------------

  it('returns empty array for an ingestionId with no logged entries', async () => {
    await fc.assert(
      fc.asyncProperty(arbIngestionId, async (ingestionId) => {
        store.clear();
        const trail = await getAuditTrail(ingestionId);
        expect(trail).toEqual([]);
      }),
      { numRuns: 50 },
    );
  });
});
