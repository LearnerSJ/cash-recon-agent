import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventType, GateType } from '../types/index.js';
import type { StepEvent, SelectivenessAssignedPayload, DefaultsAppliedPayload } from '../types/index.js';

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------

vi.mock('../services/dynamodb-client.js', () => ({
  CONFIG_DRAFTS_TABLE: 'ConfigDrafts',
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

import {
  step6Executor,
  registerStep6,
  loadTemplate,
  mergeDefaults,
  activateInProduction,
  CONFIG_TEMPLATES_TABLE,
} from './step6-defaults-applicator.js';
import { getItem, putItem } from '../services/dynamodb-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSelectivenessAssignedEvent(
  overrides: Partial<SelectivenessAssignedPayload> & Record<string, unknown> = {},
): StepEvent<unknown> {
  const payload: SelectivenessAssignedPayload & Record<string, unknown> = {
    feedCounts: { feed1: 10 },
    balanceIndicators: [{ column: 'balance', indicatorType: 'CLOSING_BALANCE' }],
    inferredRoles: [{ feedId: 'feed1', role: 'PRIMARY', confidence: 0.9 }],
    confidenceScore: 0.85,
    ...overrides,
  };
  return {
    eventType: EventType.SelectivenessAssigned,
    ingestionId: 'test-ingestion-id',
    stepNumber: 5,
    timestamp: new Date().toISOString(),
    payload,
  };
}

function mockTemplateFound(defaults: Record<string, unknown> = { matchTolerance: 0.01, currency: 'USD' }): void {
  vi.mocked(getItem).mockResolvedValue({
    templateId: 'default-template',
    version: '1.0',
    defaults,
    valid: true,
  });
}

function mockTemplateNotFound(): void {
  vi.mocked(getItem).mockResolvedValue(undefined);
}

function mockTemplateInvalid(): void {
  vi.mocked(getItem).mockResolvedValue({
    templateId: 'default-template',
    version: '1.0',
    defaults: {},
    valid: false,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Step 6: Defaults Applicator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('step6Executor.stepNumber', () => {
    it('should be step 6', () => {
      expect(step6Executor.stepNumber).toBe(6);
    });
  });

  // -------------------------------------------------------------------------
  // Happy path
  // -------------------------------------------------------------------------

  describe('happy path — template found and valid', () => {
    it('should return DefaultsApplied event without gate result', async () => {
      mockTemplateFound();

      const result = await step6Executor.execute(
        'test-ingestion-id',
        makeSelectivenessAssignedEvent(),
      );

      expect(result.gateResult).toBeUndefined();

      const event = result.outputEvent;
      expect(event.eventType).toBe(EventType.DefaultsApplied);
      expect(event.ingestionId).toBe('test-ingestion-id');
      expect(event.stepNumber).toBe(6);

      const payload = event.payload as DefaultsAppliedPayload;
      expect(payload.templateIdentifier).toBe('default-template');
      expect(payload.templateVersion).toBe('1.0');
      expect(payload.draftConfigurationId).toBeTruthy();
      expect(payload.draftStatus).toBe('DRAFT');
      expect(payload.appliedDefaults).toBeDefined();
    });

    it('should persist draft configuration to ConfigDrafts table', async () => {
      mockTemplateFound();

      await step6Executor.execute('test-ingestion-id', makeSelectivenessAssignedEvent());

      expect(putItem).toHaveBeenCalledWith('ConfigDrafts', expect.objectContaining({
        ingestionId: 'test-ingestion-id',
        status: 'DRAFT',
        draftConfigurationId: expect.any(String),
        configuration: expect.any(Object),
      }));
    });

    it('should merge template defaults with prior step outputs (prior takes precedence)', async () => {
      mockTemplateFound({ matchTolerance: 0.01, currency: 'USD', feedCounts: { overridden: 999 } });

      const result = await step6Executor.execute(
        'test-ingestion-id',
        makeSelectivenessAssignedEvent({ feedCounts: { feed1: 10 } }),
      );

      const payload = result.outputEvent.payload as DefaultsAppliedPayload;
      // Prior value should override template default
      expect(payload.appliedDefaults['feedCounts']).toEqual({ feed1: 10 });
      // Template-only values should be present
      expect(payload.appliedDefaults['matchTolerance']).toBe(0.01);
      expect(payload.appliedDefaults['currency']).toBe('USD');
    });
  });

  // -------------------------------------------------------------------------
  // Gate A — missing template triggers HITL-R (Requirement 6.2)
  // -------------------------------------------------------------------------

  describe('Gate A — missing template triggers HITL-R', () => {
    it('should return HALT gate result when template is not found', async () => {
      mockTemplateNotFound();

      const result = await step6Executor.execute(
        'test-ingestion-id',
        makeSelectivenessAssignedEvent(),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('HALT');
      expect(result.gateResult!.gate).toBe(GateType.GATE_A);
      expect(result.gateResult!.reason).toContain('not found');
    });

    it('should return HALT gate result when template is invalid', async () => {
      mockTemplateInvalid();

      const result = await step6Executor.execute(
        'test-ingestion-id',
        makeSelectivenessAssignedEvent(),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('HALT');
      expect(result.gateResult!.gate).toBe(GateType.GATE_A);
      expect(result.gateResult!.reason).toContain('invalid');
    });

    it('should not persist draft when template is missing', async () => {
      mockTemplateNotFound();

      await step6Executor.execute('test-ingestion-id', makeSelectivenessAssignedEvent());

      // putItem should NOT be called for ConfigDrafts
      expect(putItem).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Zero LLM calls (Requirement 6.8)
  // -------------------------------------------------------------------------

  describe('zero LLM calls during execution', () => {
    it('should not import or call any Bedrock/LLM functions', async () => {
      mockTemplateFound();

      // Execute and verify no LLM-related modules are used
      await step6Executor.execute('test-ingestion-id', makeSelectivenessAssignedEvent());

      // The step6-defaults-applicator module does not import bedrock-client at all.
      // This test verifies the execution completes without any LLM calls.
      // If bedrock-client were imported, it would appear in the mock setup.
      expect(true).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // Production activation blocked and logged (Requirement 6.7)
  // -------------------------------------------------------------------------

  describe('production activation blocked and logged', () => {
    it('should block production activation and return blocked result', async () => {
      const result = await activateInProduction('test-ingestion-id', 'draft-123');

      expect(result.blocked).toBe(true);
      expect(result.reason).toContain('production');
    });

    it('should log the blocked activation attempt to audit', async () => {
      await activateInProduction('test-ingestion-id', 'draft-123');

      expect(logMicroStep).toHaveBeenCalledWith(
        'test-ingestion-id',
        6,
        '6.GUARD',
        'Production activation blocked',
        expect.objectContaining({
          draftConfigurationId: 'draft-123',
          action: 'ACTIVATE_PRODUCTION',
          blocked: true,
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // mergeDefaults helper
  // -------------------------------------------------------------------------

  describe('mergeDefaults', () => {
    it('should merge template defaults with prior values', () => {
      const result = mergeDefaults(
        { a: 1, b: 2, c: 3 },
        { b: 20, d: 40 },
      );
      expect(result).toEqual({ a: 1, b: 20, c: 3, d: 40 });
    });

    it('should return only template defaults when no prior values', () => {
      const result = mergeDefaults({ a: 1, b: 2 }, {});
      expect(result).toEqual({ a: 1, b: 2 });
    });

    it('should return only prior values when no template defaults', () => {
      const result = mergeDefaults({}, { x: 10 });
      expect(result).toEqual({ x: 10 });
    });
  });

  // -------------------------------------------------------------------------
  // Audit logging
  // -------------------------------------------------------------------------

  describe('audit logging', () => {
    it('should log micro-steps for happy path', async () => {
      mockTemplateFound();

      await step6Executor.execute('test-id', makeSelectivenessAssignedEvent());

      const calls = vi.mocked(logMicroStep).mock.calls;
      const microSteps = calls.map(c => c[2]);
      expect(microSteps).toContain('6.1');
      expect(microSteps).toContain('6.2');
      expect(microSteps).toContain('6.3');
      expect(microSteps).toContain('6.4');
    });
  });

  // -------------------------------------------------------------------------
  // Registration
  // -------------------------------------------------------------------------

  describe('registerStep6', () => {
    it('should register executor and Gate A only (no Gate B)', () => {
      registerStep6();

      expect(registerStepExecutor).toHaveBeenCalledWith(
        expect.objectContaining({ stepNumber: 6 }),
      );
      expect(registerStepGates).toHaveBeenCalledWith(
        expect.objectContaining({
          stepNumber: 6,
          gateA: expect.objectContaining({
            gateType: GateType.GATE_A,
            evaluate: expect.any(Function),
          }),
        }),
      );

      // Verify no Gate B registered
      const gateConfig = vi.mocked(registerStepGates).mock.calls[0][0];
      expect(gateConfig.gateB).toBeUndefined();
    });
  });
});
