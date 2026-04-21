import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventType, GateType } from '../types/index.js';
import type { StepEvent, SchemaProfiledPayload, AccountDiscoveredPayload } from '../types/index.js';

// ---------------------------------------------------------------------------
// Mock dependencies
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
  EXISTING_ACCOUNTS_TABLE: 'ExistingAccounts',
}));

vi.mock('../engine/orchestrator.js', () => ({
  registerStepExecutor: vi.fn(),
}));

vi.mock('../engine/gate-evaluator.js', () => ({
  registerStepGates: vi.fn(),
}));

import {
  step4Executor,
  registerStep4,
  selectPrimaryKey,
  isAmbiguous,
  buildColumnStats,
  AMBIGUITY_THRESHOLD,
} from './step4-account-discoverer.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { queryItems } from '../services/dynamodb-client.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSchemaProfiledEvent(
  columns: SchemaProfiledPayload['columns'] = [
    { name: 'accountId', inferredType: 'STRING', detectedFormat: null, nullable: false, sampleValues: ['A001', 'A002', 'A003'] },
    { name: 'name', inferredType: 'STRING', detectedFormat: null, nullable: false, sampleValues: ['Alice', 'Bob', 'Charlie'] },
    { name: 'balance', inferredType: 'DECIMAL', detectedFormat: 'DECIMAL', nullable: false, sampleValues: ['100.00', '200.00', '300.00'] },
  ],
  rowCount = 100,
): StepEvent<unknown> {
  const payload: SchemaProfiledPayload = {
    columns,
    completenessScore: 0.9,
    rowCount,
    profileVersion: 1,
    profileTimestamp: new Date().toISOString(),
  };
  return {
    eventType: EventType.SchemaProfiled,
    ingestionId: 'test-ingestion-id',
    stepNumber: 3,
    timestamp: new Date().toISOString(),
    payload,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Step 4: Account Discoverer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(queryItems).mockResolvedValue([]);
  });

  describe('step4Executor.stepNumber', () => {
    it('should be step 4', () => {
      expect(step4Executor.stepNumber).toBe(4);
    });
  });

  // -------------------------------------------------------------------------
  // Pure helper functions
  // -------------------------------------------------------------------------

  describe('selectPrimaryKey', () => {
    it('should return the highest cardinality key', () => {
      const keys = [
        { column: 'a', cardinalityScore: 0.5 },
        { column: 'b', cardinalityScore: 0.9 },
        { column: 'c', cardinalityScore: 0.3 },
      ];
      const result = selectPrimaryKey(keys);
      expect(result.column).toBe('b');
      expect(result.cardinalityScore).toBe(0.9);
    });

    it('should return empty for empty input', () => {
      const result = selectPrimaryKey([]);
      expect(result.column).toBe('');
      expect(result.cardinalityScore).toBe(0);
    });

    it('should handle single candidate', () => {
      const result = selectPrimaryKey([{ column: 'x', cardinalityScore: 0.7 }]);
      expect(result.column).toBe('x');
    });
  });

  describe('isAmbiguous', () => {
    it('should return true when top two scores differ by less than threshold', () => {
      const keys = [
        { column: 'a', cardinalityScore: 0.85 },
        { column: 'b', cardinalityScore: 0.82 },
      ];
      expect(isAmbiguous(keys)).toBe(true);
    });

    it('should return false when top two scores differ by more than threshold', () => {
      const keys = [
        { column: 'a', cardinalityScore: 0.9 },
        { column: 'b', cardinalityScore: 0.5 },
      ];
      expect(isAmbiguous(keys)).toBe(false);
    });

    it('should return false for single candidate', () => {
      expect(isAmbiguous([{ column: 'a', cardinalityScore: 0.9 }])).toBe(false);
    });

    it('should return false for empty list', () => {
      expect(isAmbiguous([])).toBe(false);
    });
  });

  describe('buildColumnStats', () => {
    it('should build stats from columns', () => {
      const columns: SchemaProfiledPayload['columns'] = [
        { name: 'id', inferredType: 'STRING', detectedFormat: null, nullable: false, sampleValues: ['A', 'B'] },
      ];
      const stats = buildColumnStats(columns, 50);
      expect(stats).toHaveProperty('columnStats');
      expect(stats).toHaveProperty('rowCount', 50);
      const colStats = stats['columnStats'] as Record<string, unknown>;
      expect(colStats).toHaveProperty('id');
    });
  });

  // -------------------------------------------------------------------------
  // Happy path
  // -------------------------------------------------------------------------

  describe('happy path — clear primary key, no merges', () => {
    it('should return AccountDiscovered event without gate result', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidateKeys: [
          { column: 'accountId', keyIndicators: ['unique', 'non-nullable'] },
          { column: 'name', keyIndicators: ['non-nullable'] },
        ],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        scoredKeys: [
          { column: 'accountId', cardinalityScore: 0.95, explanation: 'High cardinality' },
          { column: 'name', cardinalityScore: 0.4, explanation: 'Low cardinality' },
        ],
      });
      vi.mocked(queryItems).mockResolvedValue([]);

      const result = await step4Executor.execute(
        'test-ingestion-id',
        makeSchemaProfiledEvent(),
      );

      expect(result.gateResult).toBeUndefined();

      const event = result.outputEvent;
      expect(event.eventType).toBe(EventType.AccountDiscovered);
      expect(event.ingestionId).toBe('test-ingestion-id');
      expect(event.stepNumber).toBe(4);

      const payload = event.payload as AccountDiscoveredPayload;
      expect(payload.selectedAccountKey).toBe('accountId');
      expect(payload.cardinalityScore).toBe(0.95);
      expect(payload.candidateKeys).toHaveLength(2);
      expect(payload.mergeResolution.mergesIdentified).toBe(false);
      expect(payload.mergeResolution.mergeCount).toBe(0);
    });

    it('should invoke both Haiku and Sonnet', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidateKeys: [{ column: 'accountId', keyIndicators: ['unique'] }],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        scoredKeys: [{ column: 'accountId', cardinalityScore: 0.95 }],
      });

      await step4Executor.execute('test-id', makeSchemaProfiledEvent());

      expect(invokeHaiku).toHaveBeenCalledWith(
        expect.objectContaining({
          schemaColumns: expect.any(Array),
          columnStats: expect.any(Object),
        }),
      );
      expect(invokeSonnet).toHaveBeenCalledWith(
        expect.objectContaining({
          candidateKeys: expect.any(Array),
          columnStats: expect.any(Object),
          rowCount: expect.any(Number),
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // Gate B — ambiguous keys with similar scores trigger HITL-T
  // -------------------------------------------------------------------------

  describe('Gate B — ambiguous keys with similar scores trigger HITL-T', () => {
    it('should return PAUSE gate result when keys have similar cardinality', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidateKeys: [
          { column: 'accountId', keyIndicators: ['unique'] },
          { column: 'referenceId', keyIndicators: ['unique'] },
        ],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        scoredKeys: [
          { column: 'accountId', cardinalityScore: 0.85 },
          { column: 'referenceId', cardinalityScore: 0.83 },
        ],
      });

      const result = await step4Executor.execute(
        'test-ingestion-id',
        makeSchemaProfiledEvent(),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('PAUSE');
      expect(result.gateResult!.gate).toBe(GateType.GATE_B);
      expect(result.gateResult!.reason).toContain('similar cardinality');
      expect(result.gateResult!.recommendation).toBeDefined();
      expect(result.gateResult!.confidence).toBeDefined();
      expect(result.gateResult!.evidence).toBeDefined();
      expect(result.gateResult!.evidence!.length).toBeGreaterThan(0);
    });
  });

  // -------------------------------------------------------------------------
  // Gate A — merge candidates trigger HITL-R with no recommendation
  // -------------------------------------------------------------------------

  describe('Gate A — merge candidates trigger HITL-R with no recommendation', () => {
    it('should return HALT gate result when merge candidates found', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidateKeys: [{ column: 'accountId', keyIndicators: ['unique'] }],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        scoredKeys: [{ column: 'accountId', cardinalityScore: 0.95 }],
      });
      vi.mocked(queryItems).mockResolvedValue([
        { accountId: 'existing-1', keyValue: 'A001' },
        { accountId: 'existing-2', keyValue: 'A002' },
      ]);

      const result = await step4Executor.execute(
        'test-ingestion-id',
        makeSchemaProfiledEvent(),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('HALT');
      expect(result.gateResult!.gate).toBe(GateType.GATE_A);
      expect(result.gateResult!.reason).toContain('merge candidate');
      // HITL-R: no recommendation
      expect(result.gateResult!.recommendation).toBeUndefined();

      const payload = result.outputEvent.payload as AccountDiscoveredPayload;
      expect(payload.mergeResolution.mergesIdentified).toBe(true);
      expect(payload.mergeResolution.mergeCount).toBe(2);
      expect(payload.mergeResolution.approvedBy).toBeNull();
    });

    it('should not trigger Gate A when no merge candidates exist', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidateKeys: [{ column: 'accountId', keyIndicators: ['unique'] }],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        scoredKeys: [{ column: 'accountId', cardinalityScore: 0.95 }],
      });
      vi.mocked(queryItems).mockResolvedValue([]);

      const result = await step4Executor.execute(
        'test-ingestion-id',
        makeSchemaProfiledEvent(),
      );

      expect(result.gateResult).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // LLM fallback behavior
  // -------------------------------------------------------------------------

  describe('LLM fallback behavior', () => {
    it('should fall back to non-nullable columns when Haiku fails', async () => {
      vi.mocked(invokeHaiku).mockRejectedValue(new Error('Haiku unavailable'));
      vi.mocked(invokeSonnet).mockResolvedValue({
        scoredKeys: [
          { column: 'accountId', cardinalityScore: 0.8 },
          { column: 'name', cardinalityScore: 0.6 },
          { column: 'balance', cardinalityScore: 0.3 },
        ],
      });

      const result = await step4Executor.execute(
        'test-id',
        makeSchemaProfiledEvent(),
      );

      // Should still produce a result using fallback candidates
      expect(result.outputEvent.eventType).toBe(EventType.AccountDiscovered);
    });

    it('should assign equal scores when Sonnet fails', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidateKeys: [
          { column: 'accountId', keyIndicators: ['unique'] },
          { column: 'name', keyIndicators: ['non-nullable'] },
        ],
      });
      vi.mocked(invokeSonnet).mockRejectedValue(new Error('Sonnet unavailable'));

      const result = await step4Executor.execute(
        'test-id',
        makeSchemaProfiledEvent(),
      );

      const payload = result.outputEvent.payload as AccountDiscoveredPayload;
      // All candidates should have equal fallback scores (0.5)
      for (const key of payload.candidateKeys) {
        expect(key.cardinalityScore).toBe(0.5);
      }
    });
  });

  // -------------------------------------------------------------------------
  // Audit logging
  // -------------------------------------------------------------------------

  describe('audit logging', () => {
    it('should log all micro-steps for happy path', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidateKeys: [{ column: 'accountId', keyIndicators: ['unique'] }],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        scoredKeys: [{ column: 'accountId', cardinalityScore: 0.95 }],
      });

      await step4Executor.execute('test-id', makeSchemaProfiledEvent());

      const calls = vi.mocked(logMicroStep).mock.calls;
      const microSteps = calls.map(c => c[2]);
      expect(microSteps).toContain('4.1');
      expect(microSteps).toContain('4.2');
      expect(microSteps).toContain('4.3');
      expect(microSteps).toContain('4.4');
    });
  });

  // -------------------------------------------------------------------------
  // Registration
  // -------------------------------------------------------------------------

  describe('registerStep4', () => {
    it('should register executor and both gate conditions', () => {
      registerStep4();

      expect(registerStepExecutor).toHaveBeenCalledWith(
        expect.objectContaining({ stepNumber: 4 }),
      );
      expect(registerStepGates).toHaveBeenCalledWith(
        expect.objectContaining({
          stepNumber: 4,
          gateA: expect.objectContaining({
            gateType: GateType.GATE_A,
            evaluate: expect.any(Function),
          }),
          gateB: expect.objectContaining({
            gateType: GateType.GATE_B,
            evaluate: expect.any(Function),
          }),
        }),
      );
    });
  });
});
