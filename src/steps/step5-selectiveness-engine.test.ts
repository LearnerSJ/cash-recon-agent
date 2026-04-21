import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventType, GateType } from '../types/index.js';
import type { StepEvent, AccountDiscoveredPayload, SelectivenessAssignedPayload } from '../types/index.js';

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------

vi.mock('../services/bedrock-client.js', () => ({
  invokeHaiku: vi.fn(),
  invokeSonnet: vi.fn(),
}));

vi.mock('../services/audit-logger.js', () => ({
  logMicroStep: vi.fn(),
}));

vi.mock('../engine/orchestrator.js', () => ({
  registerStepExecutor: vi.fn(),
}));

vi.mock('../engine/gate-evaluator.js', () => ({
  registerStepGates: vi.fn(),
}));

import {
  step5Executor,
  registerStep5,
  buildHaikuInput,
  buildSonnetInput,
  trackOverride,
  getOverrides,
  clearOverrides,
  CONFIDENCE_THRESHOLD,
} from './step5-selectiveness-engine.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeAccountDiscoveredEvent(
  overrides: Partial<AccountDiscoveredPayload> = {},
): StepEvent<unknown> {
  const payload: AccountDiscoveredPayload = {
    selectedAccountKey: 'accountId',
    cardinalityScore: 0.95,
    candidateKeys: [
      { column: 'accountId', cardinalityScore: 0.95 },
      { column: 'referenceId', cardinalityScore: 0.6 },
    ],
    mergeResolution: {
      mergesIdentified: false,
      mergeCount: 0,
      approvedBy: null,
      approvedAt: null,
    },
    ...overrides,
  };
  return {
    eventType: EventType.AccountDiscovered,
    ingestionId: 'test-ingestion-id',
    stepNumber: 4,
    timestamp: new Date().toISOString(),
    payload,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Step 5: Selectiveness Engine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearOverrides();
  });

  describe('step5Executor.stepNumber', () => {
    it('should be step 5', () => {
      expect(step5Executor.stepNumber).toBe(5);
    });
  });

  // -------------------------------------------------------------------------
  // Pure helper functions
  // -------------------------------------------------------------------------

  describe('buildHaikuInput', () => {
    it('should build structured input with account data and feed definitions', () => {
      const payload: AccountDiscoveredPayload = {
        selectedAccountKey: 'accountId',
        cardinalityScore: 0.95,
        candidateKeys: [
          { column: 'accountId', cardinalityScore: 0.95 },
        ],
        mergeResolution: { mergesIdentified: false, mergeCount: 0, approvedBy: null, approvedAt: null },
      };
      const input = buildHaikuInput(payload);
      expect(input).toHaveProperty('accountData');
      expect(input).toHaveProperty('feedDefinitions');
      expect((input.feedDefinitions as unknown[]).length).toBe(1);
    });
  });

  describe('buildSonnetInput', () => {
    it('should build structured input with feed counts, balance indicators, and characteristics', () => {
      const input = buildSonnetInput(
        { feed1: 5 },
        [{ column: 'balance', indicatorType: 'CLOSING_BALANCE' }],
        [{ feedId: 'feed1', column: 'feed1', cardinalityScore: 0.8 }],
      );
      expect(input).toHaveProperty('feedCounts');
      expect(input).toHaveProperty('balanceIndicators');
      expect(input).toHaveProperty('feedCharacteristics');
    });
  });

  // -------------------------------------------------------------------------
  // Happy path
  // -------------------------------------------------------------------------

  describe('happy path — confidence above threshold', () => {
    it('should return SelectivenessAssigned event without gate result', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        feedCounts: { accountId: 10, referenceId: 5 },
        balanceIndicators: [{ column: 'balance', indicatorType: 'CLOSING_BALANCE' }],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        inferredRoles: [
          { feedId: 'accountId', role: 'PRIMARY', confidence: 0.9 },
          { feedId: 'referenceId', role: 'SECONDARY', confidence: 0.8 },
        ],
        confidenceScore: 0.85,
      });

      const result = await step5Executor.execute(
        'test-ingestion-id',
        makeAccountDiscoveredEvent(),
      );

      expect(result.gateResult).toBeUndefined();

      const event = result.outputEvent;
      expect(event.eventType).toBe(EventType.SelectivenessAssigned);
      expect(event.ingestionId).toBe('test-ingestion-id');
      expect(event.stepNumber).toBe(5);

      const payload = event.payload as SelectivenessAssignedPayload;
      expect(payload.feedCounts).toEqual({ accountId: 10, referenceId: 5 });
      expect(payload.balanceIndicators).toHaveLength(1);
      expect(payload.inferredRoles).toHaveLength(2);
      expect(payload.confidenceScore).toBe(0.85);
    });

    it('should invoke both Haiku and Sonnet', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        feedCounts: { accountId: 10 },
        balanceIndicators: [],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        inferredRoles: [{ feedId: 'accountId', role: 'PRIMARY', confidence: 0.9 }],
        confidenceScore: 0.85,
      });

      await step5Executor.execute('test-id', makeAccountDiscoveredEvent());

      expect(invokeHaiku).toHaveBeenCalledWith(
        expect.objectContaining({
          accountData: expect.any(Object),
          feedDefinitions: expect.any(Array),
        }),
      );
      expect(invokeSonnet).toHaveBeenCalledWith(
        expect.objectContaining({
          feedCounts: expect.any(Object),
          balanceIndicators: expect.any(Array),
          feedCharacteristics: expect.any(Array),
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // Gate B — low confidence triggers HITL-T (Requirement 5.3)
  // -------------------------------------------------------------------------

  describe('Gate B — low confidence triggers HITL-T', () => {
    it('should return PAUSE gate result when confidence < threshold', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        feedCounts: { accountId: 3 },
        balanceIndicators: [],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        inferredRoles: [{ feedId: 'accountId', role: 'UNKNOWN', confidence: 0.3 }],
        confidenceScore: 0.4,
      });

      const result = await step5Executor.execute(
        'test-ingestion-id',
        makeAccountDiscoveredEvent(),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('PAUSE');
      expect(result.gateResult!.gate).toBe(GateType.GATE_B);
      expect(result.gateResult!.reason).toContain('below threshold');
      expect(result.gateResult!.recommendation).toBeDefined();
      expect(result.gateResult!.confidence).toBe(0.4);
      expect(result.gateResult!.evidence).toBeDefined();
      expect(result.gateResult!.evidence!.length).toBeGreaterThan(0);
    });

    it('should trigger HITL-T at exactly 0 confidence', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        feedCounts: {},
        balanceIndicators: [],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        inferredRoles: [],
        confidenceScore: 0,
      });

      const result = await step5Executor.execute(
        'test-ingestion-id',
        makeAccountDiscoveredEvent(),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('PAUSE');
      expect(result.gateResult!.confidence).toBe(0);
    });

    it('should NOT trigger HITL-T when confidence equals threshold', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        feedCounts: { accountId: 5 },
        balanceIndicators: [],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        inferredRoles: [{ feedId: 'accountId', role: 'PRIMARY', confidence: 0.7 }],
        confidenceScore: CONFIDENCE_THRESHOLD,
      });

      const result = await step5Executor.execute(
        'test-ingestion-id',
        makeAccountDiscoveredEvent(),
      );

      expect(result.gateResult).toBeUndefined();
    });

    it('should NOT trigger HITL-T when confidence is above threshold', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        feedCounts: { accountId: 10 },
        balanceIndicators: [{ column: 'bal', indicatorType: 'OPENING_BALANCE' }],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        inferredRoles: [{ feedId: 'accountId', role: 'PRIMARY', confidence: 0.95 }],
        confidenceScore: 0.95,
      });

      const result = await step5Executor.execute(
        'test-ingestion-id',
        makeAccountDiscoveredEvent(),
      );

      expect(result.gateResult).toBeUndefined();
    });
  });

  // -------------------------------------------------------------------------
  // Override tracking (Requirement 5.5)
  // -------------------------------------------------------------------------

  describe('override tracking records all required fields', () => {
    it('should record override with original value, new value, operator identity, and timestamp', () => {
      const now = new Date().toISOString();
      trackOverride({
        field: 'accountId.role',
        originalValue: 'UNKNOWN',
        newValue: 'PRIMARY',
        operatorId: 'operator-123',
        timestamp: now,
      });

      const overrides = getOverrides();
      expect(overrides).toHaveLength(1);
      expect(overrides[0].field).toBe('accountId.role');
      expect(overrides[0].originalValue).toBe('UNKNOWN');
      expect(overrides[0].newValue).toBe('PRIMARY');
      expect(overrides[0].operatorId).toBe('operator-123');
      expect(overrides[0].timestamp).toBe(now);
    });

    it('should accumulate multiple overrides', () => {
      const now = new Date().toISOString();
      trackOverride({
        field: 'feed1.role',
        originalValue: 'UNKNOWN',
        newValue: 'PRIMARY',
        operatorId: 'op-1',
        timestamp: now,
      });
      trackOverride({
        field: 'feed2.role',
        originalValue: 'SECONDARY',
        newValue: 'TERTIARY',
        operatorId: 'op-2',
        timestamp: now,
      });

      const overrides = getOverrides();
      expect(overrides).toHaveLength(2);
      expect(overrides[0].operatorId).toBe('op-1');
      expect(overrides[1].operatorId).toBe('op-2');
    });

    it('should clear overrides', () => {
      trackOverride({
        field: 'test',
        originalValue: 'a',
        newValue: 'b',
        operatorId: 'op',
        timestamp: new Date().toISOString(),
      });
      expect(getOverrides()).toHaveLength(1);

      clearOverrides();
      expect(getOverrides()).toHaveLength(0);
    });

    it('should return a copy of overrides (not the internal array)', () => {
      trackOverride({
        field: 'test',
        originalValue: 'a',
        newValue: 'b',
        operatorId: 'op',
        timestamp: new Date().toISOString(),
      });

      const overrides = getOverrides();
      expect(overrides).toHaveLength(1);

      // Mutating the returned array should not affect internal state
      (overrides as SelectivenessOverrideArray).length = 0;
      expect(getOverrides()).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------
  // LLM fallback behavior
  // -------------------------------------------------------------------------

  describe('LLM fallback behavior', () => {
    it('should fall back to candidate-key-based feed counts when Haiku fails', async () => {
      vi.mocked(invokeHaiku).mockRejectedValue(new Error('Haiku unavailable'));
      vi.mocked(invokeSonnet).mockResolvedValue({
        inferredRoles: [
          { feedId: 'accountId', role: 'PRIMARY', confidence: 0.8 },
          { feedId: 'referenceId', role: 'SECONDARY', confidence: 0.7 },
        ],
        confidenceScore: 0.75,
      });

      const result = await step5Executor.execute(
        'test-id',
        makeAccountDiscoveredEvent(),
      );

      const payload = result.outputEvent.payload as SelectivenessAssignedPayload;
      expect(payload.feedCounts).toHaveProperty('accountId', 1);
      expect(payload.feedCounts).toHaveProperty('referenceId', 1);
    });

    it('should assign UNKNOWN roles with 0 confidence when Sonnet fails', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        feedCounts: { accountId: 5 },
        balanceIndicators: [],
      });
      vi.mocked(invokeSonnet).mockRejectedValue(new Error('Sonnet unavailable'));

      const result = await step5Executor.execute(
        'test-id',
        makeAccountDiscoveredEvent(),
      );

      const payload = result.outputEvent.payload as SelectivenessAssignedPayload;
      expect(payload.confidenceScore).toBe(0);
      for (const role of payload.inferredRoles) {
        expect(role.role).toBe('UNKNOWN');
        expect(role.confidence).toBe(0);
      }
      // Low confidence should trigger Gate B
      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('PAUSE');
    });
  });

  // -------------------------------------------------------------------------
  // Confidence clamping
  // -------------------------------------------------------------------------

  describe('confidence score clamping', () => {
    it('should clamp confidence score to [0, 1] range', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        feedCounts: { accountId: 5 },
        balanceIndicators: [],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        inferredRoles: [{ feedId: 'accountId', role: 'PRIMARY', confidence: 0.9 }],
        confidenceScore: 1.5,
      });

      const result = await step5Executor.execute(
        'test-id',
        makeAccountDiscoveredEvent(),
      );

      const payload = result.outputEvent.payload as SelectivenessAssignedPayload;
      expect(payload.confidenceScore).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // Audit logging
  // -------------------------------------------------------------------------

  describe('audit logging', () => {
    it('should log micro-steps for happy path', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        feedCounts: { accountId: 10 },
        balanceIndicators: [],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        inferredRoles: [{ feedId: 'accountId', role: 'PRIMARY', confidence: 0.9 }],
        confidenceScore: 0.85,
      });

      await step5Executor.execute('test-id', makeAccountDiscoveredEvent());

      const calls = vi.mocked(logMicroStep).mock.calls;
      const microSteps = calls.map(c => c[2]);
      expect(microSteps).toContain('5.1-5.2');
      expect(microSteps).toContain('5.3-5.4');
      expect(microSteps).toContain('5.4');
    });
  });

  // -------------------------------------------------------------------------
  // No Gate A for Step 5
  // -------------------------------------------------------------------------

  describe('no Gate A for Step 5', () => {
    it('should never return a HALT gate result', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        feedCounts: { accountId: 10 },
        balanceIndicators: [],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        inferredRoles: [{ feedId: 'accountId', role: 'PRIMARY', confidence: 0.9 }],
        confidenceScore: 0.85,
      });

      const result = await step5Executor.execute(
        'test-id',
        makeAccountDiscoveredEvent(),
      );

      if (result.gateResult) {
        expect(result.gateResult.action).not.toBe('HALT');
      }
    });
  });

  // -------------------------------------------------------------------------
  // Registration
  // -------------------------------------------------------------------------

  describe('registerStep5', () => {
    it('should register executor and Gate B only (no Gate A)', () => {
      registerStep5();

      expect(registerStepExecutor).toHaveBeenCalledWith(
        expect.objectContaining({ stepNumber: 5 }),
      );
      expect(registerStepGates).toHaveBeenCalledWith(
        expect.objectContaining({
          stepNumber: 5,
          gateB: expect.objectContaining({
            gateType: GateType.GATE_B,
            evaluate: expect.any(Function),
          }),
        }),
      );

      // Verify no Gate A registered
      const gateConfig = vi.mocked(registerStepGates).mock.calls[0][0];
      expect(gateConfig.gateA).toBeUndefined();
    });
  });
});

// Type helper for the override test
type SelectivenessOverrideArray = { length: number };
