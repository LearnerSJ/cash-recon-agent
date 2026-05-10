import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { AuditEntryType } from '../types/index.js';
import type { PropertiesFormValues, RegulatoryFlag } from '../types/index.js';
import {
  logPropertyDecision,
  logSettingsConfirmation,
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
 * **Property 12: Audit logging completeness**
 *
 * *For any* property decision submission (wizard form or settings summary
 * confirmation), an audit log entry SHALL exist containing the operator
 * identity, timestamp, and the submitted/confirmed values, and SHALL be
 * retrievable by Ingestion ID.
 *
 * **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6**
 */
describe('Property 12: Audit logging completeness', () => {
  beforeEach(() => {
    store.clear();
    uuidCounter = 0;
  });

  // -----------------------------------------------------------------------
  // Arbitraries
  // -----------------------------------------------------------------------

  const arbIngestionId = fc
    .hexaString({ minLength: 8, maxLength: 8 })
    .map((h) => `ing-${h}`);

  const arbOperatorId = fc
    .hexaString({ minLength: 4, maxLength: 4 })
    .map((h) => `op-${h}`);

  const arbStepNumber = fc.integer({ min: 1, max: 7 });

  const arbRegulatoryFlag: fc.Arbitrary<RegulatoryFlag> = fc.record({
    code: fc.constantFrom('CASS_7', 'CASS_9', 'CSDR', 'EMIR', 'MIFID_II'),
    enabled: fc.boolean(),
    applicableRecTypes: fc.array(fc.constantFrom('C1', 'C5', 'D7', 'D29'), {
      minLength: 1,
      maxLength: 3,
    }),
  });

  const arbFormValues: fc.Arbitrary<PropertiesFormValues> = fc.record({
    writeOffsEnabled: fc.boolean(),
    writeOffThreshold: fc.oneof(fc.constant(null), fc.integer({ min: 1, max: 10000 })),
    amountTolerance: fc.integer({ min: 0, max: 1000 }),
    dateTolerance: fc.integer({ min: 0, max: 30 }),
    quantityRateTolerance: fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 100 })),
    recordEditingEnabled: fc.boolean(),
    editableFields: fc.array(fc.constantFrom('amount', 'date', 'reference'), {
      minLength: 0,
      maxLength: 3,
    }),
    regulatoryFlags: fc.array(arbRegulatoryFlag, { minLength: 0, maxLength: 3 }),
    goldenSource: fc.constantFrom('LEFT' as const, 'RIGHT' as const),
    piiEncryption: fc.constant(null),
    intradayProofingEnabled: fc.oneof(fc.constant(null), fc.boolean()),
    cashProofFormula: fc.constant(null),
  });

  // -----------------------------------------------------------------------
  // Property: logPropertyDecision creates entry with operator, timestamp, values
  // -----------------------------------------------------------------------

  it('logPropertyDecision creates an audit entry with operator, timestamp, and form values', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbIngestionId,
        arbStepNumber,
        arbOperatorId,
        arbFormValues,
        async (ingestionId, stepNumber, operatorId, formValues) => {
          store.clear();
          uuidCounter = 0;

          await logPropertyDecision(ingestionId, stepNumber, operatorId, formValues);

          const entries = store.get(ingestionId);
          expect(entries).toBeDefined();
          expect(entries!.length).toBe(1);

          const entry = entries![0];
          expect(entry.ingestionId).toBe(ingestionId);
          expect(entry.entryType).toBe(AuditEntryType.HUMAN_INTERVENTION);
          expect(entry.outcome).toBe('PROPERTY_DECISION_SUBMITTED');
          expect(entry.timestamp).toBeDefined();
          expect(typeof entry.timestamp).toBe('string');

          const details = entry.details as Record<string, unknown>;
          expect(details.operatorId).toBe(operatorId);
          expect(details.formValues).toEqual(formValues);
          expect(details.regulatoryFlags).toEqual(formValues.regulatoryFlags);
          expect(details.goldenSource).toBe(formValues.goldenSource);
          expect(details.writeOffThreshold).toBe(formValues.writeOffThreshold);
        },
      ),
      { numRuns: 50 },
    );
  });

  // -----------------------------------------------------------------------
  // Property: logSettingsConfirmation creates entry with operator and CONFIRMED
  // -----------------------------------------------------------------------

  it('logSettingsConfirmation creates an audit entry with operator and SETTINGS_SUMMARY_CONFIRMED', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbIngestionId,
        arbStepNumber,
        arbOperatorId,
        async (ingestionId, stepNumber, operatorId) => {
          store.clear();
          uuidCounter = 0;

          await logSettingsConfirmation(ingestionId, stepNumber, operatorId);

          const entries = store.get(ingestionId);
          expect(entries).toBeDefined();
          expect(entries!.length).toBe(1);

          const entry = entries![0];
          expect(entry.ingestionId).toBe(ingestionId);
          expect(entry.entryType).toBe(AuditEntryType.HUMAN_INTERVENTION);
          expect(entry.outcome).toBe('SETTINGS_SUMMARY_CONFIRMED');
          expect(entry.timestamp).toBeDefined();
          expect(typeof entry.timestamp).toBe('string');

          const details = entry.details as Record<string, unknown>;
          expect(details.operatorId).toBe(operatorId);
          expect(details.decision).toBe('CONFIRMED');
        },
      ),
      { numRuns: 50 },
    );
  });

  // -----------------------------------------------------------------------
  // Property: Entries are retrievable by Ingestion ID
  // -----------------------------------------------------------------------

  it('audit entries are retrievable by Ingestion ID', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbIngestionId,
        arbStepNumber,
        arbOperatorId,
        arbFormValues,
        async (ingestionId, stepNumber, operatorId, formValues) => {
          store.clear();
          uuidCounter = 0;

          await logPropertyDecision(ingestionId, stepNumber, operatorId, formValues);
          await logSettingsConfirmation(ingestionId, stepNumber, operatorId);

          const entries = store.get(ingestionId);
          expect(entries).toBeDefined();
          expect(entries!.length).toBe(2);

          // Both entries belong to the same ingestionId
          for (const entry of entries!) {
            expect(entry.ingestionId).toBe(ingestionId);
          }
        },
      ),
      { numRuns: 50 },
    );
  });
});
