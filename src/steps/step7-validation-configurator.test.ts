import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventType, GateType, ValidationPassResult, DraftStatus } from '../types/index.js';
import type { StepEvent, DefaultsAppliedPayload, ValidationConfiguredPayload } from '../types/index.js';

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------

vi.mock('../services/dynamodb-client.js', () => ({
  CONFIG_DRAFTS_TABLE: 'ConfigDrafts',
  STEP_EVENTS_TABLE: 'StepEvents',
  getItem: vi.fn(),
  putItem: vi.fn(),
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

vi.mock('../services/bedrock-client.js', () => ({
  invokeHaiku: vi.fn(),
  invokeSonnet: vi.fn(),
}));

import {
  step7Executor,
  registerStep7,
  enableApplicableRules,
  hasAmbiguousRules,
  executeValidationPass,
  assemblePreMatchConfigDraft,
  AMBIGUITY_THRESHOLD,
} from './step7-validation-configurator.js';
import type { RuleAssessment } from './step7-validation-configurator.js';
import { getItem, putItem } from '../services/dynamodb-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDefaultsAppliedEvent(
  overrides: Partial<DefaultsAppliedPayload> = {},
): StepEvent<unknown> {
  const payload: DefaultsAppliedPayload = {
    templateIdentifier: 'default-template',
    templateVersion: '1.0',
    draftConfigurationId: 'draft-123',
    draftStatus: 'DRAFT',
    appliedDefaults: {
      balanceIndicators: [{ column: 'Balance', indicatorType: 'RUNNING_BALANCE' }],
      feedCounts: { feed1: 10 },
      inferredRoles: [{ feedId: 'feed1', role: 'SOURCE', confidence: 0.9 }],
    },
    ...overrides,
  };
  return {
    eventType: EventType.DefaultsApplied,
    ingestionId: 'test-ingestion-id',
    stepNumber: 6,
    timestamp: new Date().toISOString(),
    payload,
  };
}

function makeRuleAssessments(
  overrides: Partial<RuleAssessment>[] = [],
): RuleAssessment[] {
  const defaults: RuleAssessment[] = [
    { ruleId: 'VAL-001', ruleName: 'Balance Continuity Check', applicable: true, confidence: 0.95, explanation: 'Balance column detected', policyReference: 'POL-BAL-001' },
    { ruleId: 'VAL-002', ruleName: 'Currency Consistency Check', applicable: true, confidence: 0.9, explanation: 'Single currency', policyReference: 'POL-CUR-001' },
    { ruleId: 'VAL-003', ruleName: 'Date Sequence Validation', applicable: true, confidence: 0.85, explanation: 'Date column found', policyReference: 'POL-DATE-001' },
    { ruleId: 'VAL-004', ruleName: 'Duplicate Transaction Detection', applicable: true, confidence: 0.8, explanation: 'Reference column available', policyReference: 'POL-DUP-001' },
    { ruleId: 'VAL-005', ruleName: 'Cross-Feed Balance Reconciliation', applicable: false, confidence: 0.92, explanation: 'Only one side has balance', policyReference: 'POL-XBAL-001' },
  ];
  return defaults.map((d, i) => ({ ...d, ...(overrides[i] ?? {}) }));
}

function setupHappyPathMocks(): void {
  vi.mocked(invokeHaiku).mockResolvedValue({
    balanceRows: [{ row: 1, balance: 100 }],
    detectionConfidence: 0.9,
  });
  vi.mocked(invokeSonnet).mockResolvedValue({
    ruleAssessments: makeRuleAssessments(),
  });
  vi.mocked(getItem).mockResolvedValue(undefined);
  vi.mocked(putItem).mockResolvedValue(undefined);
  vi.mocked(logMicroStep).mockResolvedValue(undefined);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Step 7: Validation Configurator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('step7Executor.stepNumber', () => {
    it('should be step 7', () => {
      expect(step7Executor.stepNumber).toBe(7);
    });
  });

  // -------------------------------------------------------------------------
  // Happy path
  // -------------------------------------------------------------------------

  describe('happy path — rules assessed and enabled', () => {
    it('should return ValidationConfigured event without gate result', async () => {
      setupHappyPathMocks();

      const result = await step7Executor.execute(
        'test-ingestion-id',
        makeDefaultsAppliedEvent(),
      );

      expect(result.gateResult).toBeUndefined();

      const event = result.outputEvent;
      expect(event.eventType).toBe(EventType.ValidationConfigured);
      expect(event.ingestionId).toBe('test-ingestion-id');
      expect(event.stepNumber).toBe(7);

      const payload = event.payload as ValidationConfiguredPayload;
      expect(payload.enabledRules.length).toBeGreaterThan(0);
      expect(payload.validationPassResult).toBe(ValidationPassResult.PASS);
      expect(payload.preMatchConfigDraftId).toBeTruthy();
    });

    it('should persist PreMatchConfigDraft to ConfigDrafts table', async () => {
      setupHappyPathMocks();

      await step7Executor.execute('test-ingestion-id', makeDefaultsAppliedEvent());

      expect(putItem).toHaveBeenCalledWith(
        'ConfigDrafts',
        expect.objectContaining({
          ingestionId: 'test-ingestion-id',
          status: DraftStatus.DRAFT_PRE_MATCH,
          version: 1,
        }),
      );
    });

    it('should have PreMatchConfigDraft with all required sections', async () => {
      setupHappyPathMocks();

      await step7Executor.execute('test-ingestion-id', makeDefaultsAppliedEvent());

      const putCalls = vi.mocked(putItem).mock.calls;
      const draftCall = putCalls.find(c => c[0] === 'ConfigDrafts');
      expect(draftCall).toBeDefined();
      const draft = draftCall![1];

      expect(draft).toHaveProperty('preMatchConfigDraftId');
      expect(draft).toHaveProperty('ingestionId');
      expect(draft).toHaveProperty('version');
      expect(draft).toHaveProperty('status', DraftStatus.DRAFT_PRE_MATCH);
      expect(draft).toHaveProperty('createdAt');
      expect(draft).toHaveProperty('pipelineRunId');
      expect(draft).toHaveProperty('dataFormatUnderstanding');
      expect(draft).toHaveProperty('schemaProfile');
      expect(draft).toHaveProperty('accountDiscovery');
      expect(draft).toHaveProperty('sidednessModel');
      expect(draft).toHaveProperty('balanceHandling');
      expect(draft).toHaveProperty('enabledValidations');
      expect(draft).toHaveProperty('confidenceMetadata');
      expect(draft).toHaveProperty('auditMetadata');
    });
  });

  // -------------------------------------------------------------------------
  // Gate B — ambiguous rule applicability triggers HITL-T (Req 7.4)
  // -------------------------------------------------------------------------

  describe('Gate B — ambiguous rule applicability triggers HITL-T', () => {
    it('should return PAUSE gate result when rules are ambiguous', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        balanceRows: [{ row: 1 }],
        detectionConfidence: 0.9,
      });
      // Return assessments with low confidence (ambiguous)
      vi.mocked(invokeSonnet).mockResolvedValue({
        ruleAssessments: makeRuleAssessments([
          { confidence: 0.3 }, // ambiguous
          { confidence: 0.4 }, // ambiguous
        ]),
      });
      vi.mocked(getItem).mockResolvedValue(undefined);
      vi.mocked(putItem).mockResolvedValue(undefined);
      vi.mocked(logMicroStep).mockResolvedValue(undefined);

      const result = await step7Executor.execute(
        'test-ingestion-id',
        makeDefaultsAppliedEvent(),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('PAUSE');
      expect(result.gateResult!.gate).toBe(GateType.GATE_B);
      expect(result.gateResult!.reason).toContain('ambiguous');
    });
  });

  // -------------------------------------------------------------------------
  // Gate A — all rules disabled triggers HITL-R (Req 7.5)
  // -------------------------------------------------------------------------

  describe('Gate A — all rules disabled triggers HITL-R', () => {
    it('should return HALT gate result when all rules are disabled', async () => {
      vi.mocked(invokeHaiku).mockResolvedValue({
        balanceRows: [],
        detectionConfidence: 0.9,
      });
      // All rules assessed as not applicable with high confidence
      vi.mocked(invokeSonnet).mockResolvedValue({
        ruleAssessments: makeRuleAssessments().map(a => ({
          ...a,
          applicable: false,
          confidence: 0.95,
        })),
      });
      vi.mocked(getItem).mockResolvedValue(undefined);
      vi.mocked(putItem).mockResolvedValue(undefined);
      vi.mocked(logMicroStep).mockResolvedValue(undefined);

      const result = await step7Executor.execute(
        'test-ingestion-id',
        makeDefaultsAppliedEvent(),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('HALT');
      expect(result.gateResult!.gate).toBe(GateType.GATE_A);
      expect(result.gateResult!.reason).toContain('disabled');
    });
  });

  // -------------------------------------------------------------------------
  // enableApplicableRules helper
  // -------------------------------------------------------------------------

  describe('enableApplicableRules', () => {
    it('should separate applicable and non-applicable rules', () => {
      const assessments = makeRuleAssessments();
      const { enabledRules, disabledRules } = enableApplicableRules(assessments);

      expect(enabledRules.length).toBe(4);
      expect(disabledRules.length).toBe(1);
      expect(disabledRules[0].ruleId).toBe('VAL-005');
    });

    it('should return empty enabled list when all rules are not applicable', () => {
      const assessments = makeRuleAssessments().map(a => ({ ...a, applicable: false }));
      const { enabledRules, disabledRules } = enableApplicableRules(assessments);

      expect(enabledRules.length).toBe(0);
      expect(disabledRules.length).toBe(5);
    });
  });

  // -------------------------------------------------------------------------
  // hasAmbiguousRules helper
  // -------------------------------------------------------------------------

  describe('hasAmbiguousRules', () => {
    it('should detect ambiguous rules below threshold', () => {
      const assessments = makeRuleAssessments([{ confidence: 0.3 }]);
      const result = hasAmbiguousRules(assessments);

      expect(result.ambiguous).toBe(true);
      expect(result.ambiguousRules.length).toBe(1);
    });

    it('should not flag rules at or above threshold', () => {
      const assessments = makeRuleAssessments();
      const result = hasAmbiguousRules(assessments);

      expect(result.ambiguous).toBe(false);
      expect(result.ambiguousRules.length).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // executeValidationPass helper
  // -------------------------------------------------------------------------

  describe('executeValidationPass', () => {
    it('should return PASS when rules are enabled', () => {
      const result = executeValidationPass(
        [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
        {},
      );
      expect(result).toBe(ValidationPassResult.PASS);
    });

    it('should return FAIL when no rules are enabled', () => {
      const result = executeValidationPass([], {});
      expect(result).toBe(ValidationPassResult.FAIL);
    });
  });

  // -------------------------------------------------------------------------
  // assemblePreMatchConfigDraft
  // -------------------------------------------------------------------------

  describe('assemblePreMatchConfigDraft', () => {
    it('should produce a draft with DRAFT_PRE_MATCH status', () => {
      const draft = assemblePreMatchConfigDraft(
        'test-id',
        {},
        [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
        [],
        ValidationPassResult.PASS,
        true,
        5,
      );

      expect(draft.status).toBe(DraftStatus.DRAFT_PRE_MATCH);
      expect(draft.ingestionId).toBe('test-id');
      expect(draft.version).toBe(1);
    });

    it('should not contain tolerances, write-offs, match rules, or activation flags', () => {
      const draft = assemblePreMatchConfigDraft(
        'test-id',
        {},
        [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
        [],
        ValidationPassResult.PASS,
        false,
        0,
      );

      const draftObj = draft as unknown as Record<string, unknown>;
      expect(draftObj).not.toHaveProperty('tolerances');
      expect(draftObj).not.toHaveProperty('writeOffs');
      expect(draftObj).not.toHaveProperty('matchRules');
      expect(draftObj).not.toHaveProperty('activationFlags');
    });
  });

  // -------------------------------------------------------------------------
  // Audit logging
  // -------------------------------------------------------------------------

  describe('audit logging', () => {
    it('should log micro-steps for happy path', async () => {
      setupHappyPathMocks();

      await step7Executor.execute('test-id', makeDefaultsAppliedEvent());

      const calls = vi.mocked(logMicroStep).mock.calls;
      const microSteps = calls.map(c => c[2]);
      expect(microSteps).toContain('7.1');
      expect(microSteps).toContain('7.2');
      expect(microSteps).toContain('7.3');
      expect(microSteps).toContain('7.4');
    });

    it('should log every rule decision with policy reference', async () => {
      setupHappyPathMocks();

      await step7Executor.execute('test-id', makeDefaultsAppliedEvent());

      const calls = vi.mocked(logMicroStep).mock.calls;
      const ruleDecisionCalls = calls.filter(c => c[2] === '7.2a');
      expect(ruleDecisionCalls.length).toBe(5); // 5 default rules

      for (const call of ruleDecisionCalls) {
        const details = call[4] as Record<string, unknown>;
        expect(details).toHaveProperty('policyReference');
        expect(details).toHaveProperty('operatorId');
        expect(details).toHaveProperty('timestamp');
      }
    });
  });

  // -------------------------------------------------------------------------
  // Registration
  // -------------------------------------------------------------------------

  describe('registerStep7', () => {
    it('should register executor and both Gate A and Gate B', () => {
      registerStep7();

      expect(registerStepExecutor).toHaveBeenCalledWith(
        expect.objectContaining({ stepNumber: 7 }),
      );
      expect(registerStepGates).toHaveBeenCalledWith(
        expect.objectContaining({
          stepNumber: 7,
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
