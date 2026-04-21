import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';

import {
  selectPrimaryKey,
  isAmbiguous,
  AMBIGUITY_THRESHOLD,
} from './step4-account-discoverer.js';
import { GateType } from '../types/index.js';

// ---------------------------------------------------------------------------
// Mock dependencies (needed for module import side-effects)
// ---------------------------------------------------------------------------

vi.mock('../services/bedrock-client.js', () => ({
  invokeHaiku: vi.fn(),
  invokeSonnet: vi.fn(),
}));

vi.mock('../services/audit-logger.js', () => ({
  logMicroStep: vi.fn(),
  logHumanIntervention: vi.fn(),
}));

vi.mock('../services/dynamodb-client.js', () => ({
  queryItems: vi.fn().mockResolvedValue([]),
}));

vi.mock('../engine/orchestrator.js', () => ({
  registerStepExecutor: vi.fn(),
}));

vi.mock('../engine/gate-evaluator.js', () => ({
  registerStepGates: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/**
 * Generates a valid column name: lowercase alpha, 2–12 chars.
 */
const arbColumnName = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')),
  { minLength: 2, maxLength: 12 },
);

/**
 * Generates a cardinality score in [0.0, 1.0].
 */
const arbCardinalityScore = fc.double({ min: 0, max: 1, noNaN: true });

/**
 * Generates a scored candidate key.
 */
const arbScoredKey = fc.tuple(arbColumnName, arbCardinalityScore).map(
  ([column, cardinalityScore]) => ({ column, cardinalityScore }),
);

/**
 * Generates a non-empty list of scored candidate keys with unique column names.
 */
const arbScoredKeys = fc
  .uniqueArray(arbColumnName, { minLength: 1, maxLength: 8, comparator: 'IsStrictlyEqual' })
  .chain(columns =>
    fc.tuple(
      fc.constant(columns),
      fc.array(arbCardinalityScore, { minLength: columns.length, maxLength: columns.length }),
    ),
  )
  .map(([columns, scores]) =>
    columns.map((col, i) => ({ column: col, cardinalityScore: scores[i] })),
  );

/**
 * Generates a list of scored keys with a clear winner (no ambiguity).
 * The top score is at least AMBIGUITY_THRESHOLD higher than the second.
 */
const arbScoredKeysWithClearWinner = fc
  .uniqueArray(arbColumnName, { minLength: 2, maxLength: 8, comparator: 'IsStrictlyEqual' })
  .chain(columns => {
    // Generate a top score and ensure the rest are at least AMBIGUITY_THRESHOLD lower
    return fc.tuple(
      fc.constant(columns),
      fc.double({ min: AMBIGUITY_THRESHOLD + 0.01, max: 1.0, noNaN: true }),
    ).chain(([cols, topScore]) => {
      const maxOther = topScore - AMBIGUITY_THRESHOLD;
      const otherScores = fc.array(
        fc.double({ min: 0, max: Math.max(0, maxOther), noNaN: true }),
        { minLength: cols.length - 1, maxLength: cols.length - 1 },
      );
      return fc.tuple(fc.constant(cols), fc.constant(topScore), otherScores);
    });
  })
  .map(([columns, topScore, otherScores]) => {
    const keys = [{ column: columns[0], cardinalityScore: topScore }];
    for (let i = 1; i < columns.length; i++) {
      keys.push({ column: columns[i], cardinalityScore: otherScores[i - 1] });
    }
    // Shuffle to ensure the function finds the max regardless of position
    return keys.sort(() => Math.random() - 0.5);
  });

// ---------------------------------------------------------------------------
// Property 14: Account key selection is highest-cardinality
// ---------------------------------------------------------------------------

/**
 * **Property 14: Account key selection is highest-cardinality**
 *
 * *For any* list of scored candidate account keys with a clear winner
 * (no ambiguity), the designated primary key SHALL be the candidate
 * with the highest cardinality score.
 *
 * **Validates: Requirements 4.4**
 */
describe('Property 14: Account key selection is highest-cardinality', () => {
  it('selectPrimaryKey returns the candidate with the highest cardinality score', () => {
    /**
     * **Validates: Requirements 4.4**
     */
    fc.assert(
      fc.property(arbScoredKeys, (scoredKeys) => {
        const result = selectPrimaryKey(scoredKeys);
        const maxScore = Math.max(...scoredKeys.map(sk => sk.cardinalityScore));
        expect(result.cardinalityScore).toBe(maxScore);
      }),
      { numRuns: 200 },
    );
  });

  it('selectPrimaryKey returns the correct column name for the highest scorer', () => {
    /**
     * **Validates: Requirements 4.4**
     */
    fc.assert(
      fc.property(arbScoredKeysWithClearWinner, (scoredKeys) => {
        const result = selectPrimaryKey(scoredKeys);
        const maxScore = Math.max(...scoredKeys.map(sk => sk.cardinalityScore));
        const expectedColumn = scoredKeys.find(sk => sk.cardinalityScore === maxScore)!.column;
        expect(result.column).toBe(expectedColumn);
        expect(result.cardinalityScore).toBe(maxScore);
      }),
      { numRuns: 200 },
    );
  });

  it('selectPrimaryKey returns empty for empty input', () => {
    /**
     * **Validates: Requirements 4.4**
     */
    const result = selectPrimaryKey([]);
    expect(result.column).toBe('');
    expect(result.cardinalityScore).toBe(0);
  });

  it('selectPrimaryKey with single candidate returns that candidate', () => {
    /**
     * **Validates: Requirements 4.4**
     */
    fc.assert(
      fc.property(arbScoredKey, (key) => {
        const result = selectPrimaryKey([key]);
        expect(result.column).toBe(key.column);
        expect(result.cardinalityScore).toBe(key.cardinalityScore);
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 15: Merge candidates trigger Gate A
// ---------------------------------------------------------------------------

/**
 * **Property 15: Merge candidates trigger Gate A**
 *
 * *For any* Step 4 execution where merge candidates are identified,
 * Gate A SHALL trigger and the pipeline SHALL halt, requiring HITL-R
 * with no recommendation.
 *
 * **Validates: Requirements 4.6**
 */
describe('Property 15: Merge candidates trigger Gate A', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('when merge candidates exist, the executor returns HALT with Gate A', async () => {
    /**
     * **Validates: Requirements 4.6**
     */
    const { step4Executor } = await import('./step4-account-discoverer.js');
    const { invokeHaiku, invokeSonnet } = await import('../services/bedrock-client.js');
    const { queryItems } = await import('../services/dynamodb-client.js');

    // Collect merge counts to test, then run sequentially
    const mergeCounts = fc.sample(fc.integer({ min: 1, max: 10 }), 20);

    for (const mergeCount of mergeCounts) {
      vi.clearAllMocks();

      vi.mocked(invokeHaiku).mockResolvedValue({
        candidateKeys: [{ column: 'accountId', keyIndicators: ['unique'] }],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        scoredKeys: [{ column: 'accountId', cardinalityScore: 0.95 }],
      });

      // Mock merge candidates
      const mockMerges = Array.from({ length: mergeCount }, (_, i) => ({
        accountId: `existing-${i}`,
        keyValue: `val-${i}`,
      }));
      vi.mocked(queryItems).mockResolvedValue(mockMerges);

      const inputEvent = {
        eventType: 'SchemaProfiled' as const,
        ingestionId: 'test-ingestion',
        stepNumber: 3,
        timestamp: new Date().toISOString(),
        payload: {
          columns: [
            { name: 'accountId', inferredType: 'STRING', detectedFormat: null, nullable: false, sampleValues: ['A001', 'A002'] },
            { name: 'amount', inferredType: 'DECIMAL', detectedFormat: null, nullable: false, sampleValues: ['100.00', '200.00'] },
          ],
          completenessScore: 0.9,
          rowCount: 100,
          profileVersion: 1,
          profileTimestamp: new Date().toISOString(),
        },
      };

      const result = await step4Executor.execute('test-ingestion', inputEvent as any);

      // Gate A must trigger (HALT)
      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('HALT');
      expect(result.gateResult!.gate).toBe(GateType.GATE_A);
      // No recommendation for HITL-R
      expect(result.gateResult!.recommendation).toBeUndefined();
    }
  });

  it('when no merge candidates exist, Gate A does not trigger', async () => {
    /**
     * **Validates: Requirements 4.6**
     */
    const { step4Executor } = await import('./step4-account-discoverer.js');
    const { invokeHaiku, invokeSonnet } = await import('../services/bedrock-client.js');
    const { queryItems } = await import('../services/dynamodb-client.js');

    vi.mocked(invokeHaiku).mockResolvedValue({
      candidateKeys: [{ column: 'accountId', keyIndicators: ['unique'] }],
    });
    vi.mocked(invokeSonnet).mockResolvedValue({
      scoredKeys: [{ column: 'accountId', cardinalityScore: 0.95 }],
    });
    vi.mocked(queryItems).mockResolvedValue([]);

    const inputEvent = {
      eventType: 'SchemaProfiled' as const,
      ingestionId: 'test-ingestion',
      stepNumber: 3,
      timestamp: new Date().toISOString(),
      payload: {
        columns: [
          { name: 'accountId', inferredType: 'STRING', detectedFormat: null, nullable: false, sampleValues: ['A001', 'A002'] },
        ],
        completenessScore: 0.9,
        rowCount: 100,
        profileVersion: 1,
        profileTimestamp: new Date().toISOString(),
      },
    };

    const result = await step4Executor.execute('test-ingestion', inputEvent as any);

    // No gate result means CONTINUE
    expect(result.gateResult).toBeUndefined();
    expect(result.outputEvent.eventType).toBe('AccountDiscovered');
  });
});
