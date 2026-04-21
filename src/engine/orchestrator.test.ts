import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  PipelineStateEnum,
  EventType,
  GateType,
} from '../types/index.js';
import type {
  PipelineState,
  StepEvent,
  GateResult,
} from '../types/index.js';

// ---------------------------------------------------------------------------
// Mocks — must be declared before importing the module under test
// ---------------------------------------------------------------------------

vi.mock('../services/dynamodb-client.js', () => ({
  PIPELINE_STATE_TABLE: 'PipelineState',
  STEP_EVENTS_TABLE: 'StepEvents',
  putItem: vi.fn(),
  getItem: vi.fn(),
}));

vi.mock('./state-machine.js', () => ({
  createPipelineState: vi.fn(),
  getPipelineState: vi.fn(),
  transitionState: vi.fn(),
  getStepFromState: vi.fn((state: string) => {
    const match = state.match(/^STEP(\d+)/);
    return match ? parseInt(match[1], 10) : 0;
  }),
}));

vi.mock('../services/retry.js', () => ({
  retryWithBackoff: vi.fn((fn: () => Promise<unknown>) => fn()),
}));

import {
  registerStepExecutor,
  getStepExecutor,
  executeStep,
  advancePipeline,
  startPipeline,
  resumeAfterGateResolution,
} from './orchestrator.js';
import type { StepExecutor, StepExecutorResult } from './orchestrator.js';

import { putItem, getItem } from '../services/dynamodb-client.js';
import {
  createPipelineState,
  getPipelineState,
  transitionState,
} from './state-machine.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePipelineState(
  ingestionId: string,
  currentState: PipelineStateEnum,
  overrides: Partial<PipelineState> = {},
): PipelineState {
  return {
    ingestionId,
    currentState,
    currentStep: 0,
    gateStatus: {},
    stepOutputs: {},
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    version: 1,
    ...overrides,
  };
}

function makeOutputEvent(
  ingestionId: string,
  stepNumber: number,
): StepEvent<unknown> {
  return {
    eventType: EventType.IngestionRegistered,
    ingestionId,
    stepNumber,
    timestamp: '2024-01-01T00:00:00.000Z',
    payload: { test: true },
  };
}

function makeExecutor(
  stepNumber: number,
  result: StepExecutorResult,
): StepExecutor {
  return {
    stepNumber,
    execute: vi.fn().mockResolvedValue(result),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('orchestrator', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('registerStepExecutor / getStepExecutor', () => {
    it('registers and retrieves a step executor', () => {
      const executor = makeExecutor(1, {
        outputEvent: makeOutputEvent('id-1', 1),
      });
      registerStepExecutor(executor);
      expect(getStepExecutor(1)).toBe(executor);
    });

    it('throws when no executor is registered for a step', () => {
      expect(() => getStepExecutor(99)).toThrow(
        'No step executor registered for step 99',
      );
    });
  });

  describe('executeStep', () => {
    const ingestionId = 'test-ingestion-1';

    it('executes a step and transitions to COMPLETED on CONTINUE', async () => {
      const outputEvent = makeOutputEvent(ingestionId, 1);
      const executor = makeExecutor(1, { outputEvent });
      registerStepExecutor(executor);

      vi.mocked(getPipelineState).mockResolvedValue(
        makePipelineState(ingestionId, PipelineStateEnum.STEP1_EXECUTING),
      );
      // Step 1 gets a synthetic FILE_RECEIVED input — no getItem needed
      vi.mocked(getItem).mockResolvedValue(undefined);

      await executeStep(ingestionId, 1);

      expect(executor.execute).toHaveBeenCalledWith(
        ingestionId,
        expect.objectContaining({ ingestionId }),
      );
      // Output event persisted
      expect(putItem).toHaveBeenCalledWith(
        'StepEvents',
        expect.objectContaining({ ingestionId, stepNumber: 1 }),
      );
      // Transition to COMPLETED
      expect(transitionState).toHaveBeenCalledWith(
        ingestionId,
        PipelineStateEnum.STEP1_EXECUTING,
        PipelineStateEnum.STEP1_COMPLETED,
      );
    });

    it('transitions to GATE_A_HITLR on HALT', async () => {
      const gateResult: GateResult = {
        action: 'HALT',
        gate: GateType.GATE_A,
        reason: 'File is corrupt',
      };
      const executor = makeExecutor(1, {
        outputEvent: makeOutputEvent(ingestionId, 1),
        gateResult,
      });
      registerStepExecutor(executor);

      vi.mocked(getPipelineState).mockResolvedValue(
        makePipelineState(ingestionId, PipelineStateEnum.STEP1_EXECUTING),
      );

      await executeStep(ingestionId, 1);

      expect(transitionState).toHaveBeenCalledWith(
        ingestionId,
        PipelineStateEnum.STEP1_EXECUTING,
        PipelineStateEnum.STEP1_GATE_A_HITLR,
      );
      // Output event should NOT be persisted
      expect(putItem).toHaveBeenCalledWith(
        'PipelineState',
        expect.objectContaining({ ingestionId }),
      );
    });

    it('transitions to GATE_B_HITLT on PAUSE', async () => {
      const gateResult: GateResult = {
        action: 'PAUSE',
        gate: GateType.GATE_B,
        reason: 'Low confidence',
        confidence: 0.3,
      };
      const executor = makeExecutor(2, {
        outputEvent: makeOutputEvent(ingestionId, 2),
        gateResult,
      });
      registerStepExecutor(executor);

      vi.mocked(getPipelineState).mockResolvedValue(
        makePipelineState(ingestionId, PipelineStateEnum.STEP2_EXECUTING),
      );
      vi.mocked(getItem).mockResolvedValue({
        ingestionId,
        stepNumber: 1,
        eventType: EventType.IngestionRegistered,
        timestamp: '2024-01-01T00:00:00.000Z',
        payload: {},
      });

      await executeStep(ingestionId, 2);

      expect(transitionState).toHaveBeenCalledWith(
        ingestionId,
        PipelineStateEnum.STEP2_EXECUTING,
        PipelineStateEnum.STEP2_GATE_B_HITLT,
      );
    });

    it('throws when pipeline state is not found', async () => {
      vi.mocked(getPipelineState).mockResolvedValue(undefined);

      await expect(executeStep(ingestionId, 1)).rejects.toThrow(
        'Pipeline state not found',
      );
    });

    it('throws when pipeline is in wrong state', async () => {
      vi.mocked(getPipelineState).mockResolvedValue(
        makePipelineState(ingestionId, PipelineStateEnum.STEP2_EXECUTING),
      );

      await expect(executeStep(ingestionId, 1)).rejects.toThrow(
        'Cannot execute step 1',
      );
    });

    it('loads input event from previous step for step 2+', async () => {
      const prevEvent = {
        ingestionId,
        stepNumber: 1,
        eventType: EventType.IngestionRegistered,
        timestamp: '2024-01-01T00:00:00.000Z',
        payload: { checksum: 'abc' },
      };
      const outputEvent = makeOutputEvent(ingestionId, 2);
      const executor = makeExecutor(2, { outputEvent });
      registerStepExecutor(executor);

      vi.mocked(getPipelineState).mockResolvedValue(
        makePipelineState(ingestionId, PipelineStateEnum.STEP2_EXECUTING),
      );
      vi.mocked(getItem).mockResolvedValue(prevEvent);

      await executeStep(ingestionId, 2);

      expect(getItem).toHaveBeenCalledWith('StepEvents', {
        ingestionId,
        stepNumber: 1,
      });
      expect(executor.execute).toHaveBeenCalledWith(
        ingestionId,
        expect.objectContaining({ payload: { checksum: 'abc' } }),
      );
    });
  });

  describe('advancePipeline', () => {
    const ingestionId = 'test-advance-1';

    it('transitions from FILE_RECEIVED to STEP1_EXECUTING and executes step 1', async () => {
      // First call for advancePipeline, second for executeStep
      const outputEvent = makeOutputEvent(ingestionId, 1);
      const executor = makeExecutor(1, { outputEvent });
      registerStepExecutor(executor);

      vi.mocked(getPipelineState)
        .mockResolvedValueOnce(
          makePipelineState(ingestionId, PipelineStateEnum.FILE_RECEIVED),
        )
        .mockResolvedValueOnce(
          makePipelineState(ingestionId, PipelineStateEnum.STEP1_EXECUTING),
        );

      await advancePipeline(ingestionId);

      expect(transitionState).toHaveBeenCalledWith(
        ingestionId,
        PipelineStateEnum.FILE_RECEIVED,
        PipelineStateEnum.STEP1_EXECUTING,
      );
    });

    it('transitions from STEP1_COMPLETED to STEP2_EXECUTING', async () => {
      const outputEvent = makeOutputEvent(ingestionId, 2);
      const executor = makeExecutor(2, { outputEvent });
      registerStepExecutor(executor);

      vi.mocked(getPipelineState)
        .mockResolvedValueOnce(
          makePipelineState(ingestionId, PipelineStateEnum.STEP1_COMPLETED, {
            currentStep: 1,
          }),
        )
        .mockResolvedValueOnce(
          makePipelineState(ingestionId, PipelineStateEnum.STEP2_EXECUTING),
        );
      vi.mocked(getItem).mockResolvedValue({
        ingestionId,
        stepNumber: 1,
        eventType: EventType.IngestionRegistered,
        timestamp: '2024-01-01T00:00:00.000Z',
        payload: {},
      });

      await advancePipeline(ingestionId);

      expect(transitionState).toHaveBeenCalledWith(
        ingestionId,
        PipelineStateEnum.STEP1_COMPLETED,
        PipelineStateEnum.STEP2_EXECUTING,
      );
    });

    it('transitions from STEP7_COMPLETED to DRAFT_PRODUCED', async () => {
      vi.mocked(getPipelineState).mockResolvedValue(
        makePipelineState(ingestionId, PipelineStateEnum.STEP7_COMPLETED, {
          currentStep: 7,
        }),
      );

      await advancePipeline(ingestionId);

      expect(transitionState).toHaveBeenCalledWith(
        ingestionId,
        PipelineStateEnum.STEP7_COMPLETED,
        PipelineStateEnum.DRAFT_PRODUCED,
      );
    });

    it('does nothing for gate states', async () => {
      vi.mocked(getPipelineState).mockResolvedValue(
        makePipelineState(ingestionId, PipelineStateEnum.STEP3_GATE_A_HITLR),
      );

      await advancePipeline(ingestionId);

      expect(transitionState).not.toHaveBeenCalled();
    });

    it('does nothing for terminal states', async () => {
      vi.mocked(getPipelineState).mockResolvedValue(
        makePipelineState(ingestionId, PipelineStateEnum.DRAFT_PRODUCED),
      );

      await advancePipeline(ingestionId);

      expect(transitionState).not.toHaveBeenCalled();
    });
  });

  describe('startPipeline', () => {
    it('creates pipeline state and calls advancePipeline', async () => {
      const ingestionId = 'test-start-1';
      const outputEvent = makeOutputEvent(ingestionId, 1);
      const executor = makeExecutor(1, { outputEvent });
      registerStepExecutor(executor);

      vi.mocked(createPipelineState).mockResolvedValue(
        makePipelineState(ingestionId, PipelineStateEnum.FILE_RECEIVED),
      );
      vi.mocked(getPipelineState)
        .mockResolvedValueOnce(
          makePipelineState(ingestionId, PipelineStateEnum.FILE_RECEIVED),
        )
        .mockResolvedValueOnce(
          makePipelineState(ingestionId, PipelineStateEnum.STEP1_EXECUTING),
        );

      await startPipeline(ingestionId);

      expect(createPipelineState).toHaveBeenCalledWith(ingestionId);
      expect(transitionState).toHaveBeenCalledWith(
        ingestionId,
        PipelineStateEnum.FILE_RECEIVED,
        PipelineStateEnum.STEP1_EXECUTING,
      );
    });
  });

  describe('resumeAfterGateResolution', () => {
    const ingestionId = 'test-resume-1';

    it('resumes from GATE_A_HITLR state', async () => {
      const outputEvent = makeOutputEvent(ingestionId, 3);
      const executor = makeExecutor(3, { outputEvent });
      registerStepExecutor(executor);

      vi.mocked(getPipelineState)
        .mockResolvedValueOnce(
          makePipelineState(ingestionId, PipelineStateEnum.STEP3_GATE_A_HITLR),
        )
        .mockResolvedValueOnce(
          makePipelineState(ingestionId, PipelineStateEnum.STEP3_EXECUTING),
        );
      vi.mocked(getItem).mockResolvedValue({
        ingestionId,
        stepNumber: 2,
        eventType: EventType.FormatDetected,
        timestamp: '2024-01-01T00:00:00.000Z',
        payload: {},
      });

      await resumeAfterGateResolution(ingestionId, 3);

      expect(transitionState).toHaveBeenCalledWith(
        ingestionId,
        PipelineStateEnum.STEP3_GATE_A_HITLR,
        PipelineStateEnum.STEP3_EXECUTING,
      );
    });

    it('resumes from GATE_B_HITLT state', async () => {
      const outputEvent = makeOutputEvent(ingestionId, 2);
      const executor = makeExecutor(2, { outputEvent });
      registerStepExecutor(executor);

      vi.mocked(getPipelineState)
        .mockResolvedValueOnce(
          makePipelineState(ingestionId, PipelineStateEnum.STEP2_GATE_B_HITLT),
        )
        .mockResolvedValueOnce(
          makePipelineState(ingestionId, PipelineStateEnum.STEP2_EXECUTING),
        );
      vi.mocked(getItem).mockResolvedValue({
        ingestionId,
        stepNumber: 1,
        eventType: EventType.IngestionRegistered,
        timestamp: '2024-01-01T00:00:00.000Z',
        payload: {},
      });

      await resumeAfterGateResolution(ingestionId, 2);

      expect(transitionState).toHaveBeenCalledWith(
        ingestionId,
        PipelineStateEnum.STEP2_GATE_B_HITLT,
        PipelineStateEnum.STEP2_EXECUTING,
      );
    });

    it('throws when pipeline is not in a gate state for the step', async () => {
      vi.mocked(getPipelineState).mockResolvedValue(
        makePipelineState(ingestionId, PipelineStateEnum.STEP3_EXECUTING),
      );

      await expect(
        resumeAfterGateResolution(ingestionId, 3),
      ).rejects.toThrow('Cannot resume step 3');
    });

    it('throws when pipeline state is not found', async () => {
      vi.mocked(getPipelineState).mockResolvedValue(undefined);

      await expect(
        resumeAfterGateResolution(ingestionId, 1),
      ).rejects.toThrow('Pipeline state not found');
    });
  });
});
