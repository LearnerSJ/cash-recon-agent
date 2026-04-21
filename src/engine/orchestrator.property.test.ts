import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { EventType, PipelineStateEnum } from '../types/index.js';
import type { StepEvent } from '../types/index.js';

/**
 * **Property 25: Ingestion ID propagation**
 *
 * *For any* pipeline run, every output event from Steps 1 through 7 SHALL
 * carry the same Ingestion ID that was assigned in Step 1.
 *
 * **Validates: Requirements 8.3**
 */

// ---------------------------------------------------------------------------
// Mocks — declared before importing module under test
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
  executeStep,
} from './orchestrator.js';
import type { StepExecutor, StepExecutorResult } from './orchestrator.js';
import { putItem, getItem } from '../services/dynamodb-client.js';
import { getPipelineState, transitionState } from './state-machine.js';
import type { PipelineState } from '../types/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Event types emitted by each step (1–7), in order. */
const EVENT_TYPE_BY_STEP: Record<number, EventType> = {
  1: EventType.IngestionRegistered,
  2: EventType.FormatDetected,
  3: EventType.SchemaProfiled,
  4: EventType.AccountDiscovered,
  5: EventType.SelectivenessAssigned,
  6: EventType.DefaultsApplied,
  7: EventType.ValidationConfigured,
};

function makePipelineState(
  ingestionId: string,
  currentState: PipelineStateEnum,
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
  };
}

/**
 * Arbitrary that generates a valid UUID v4 string.
 */
const arbUuid = fc.uuid().filter((u) => u.length > 0);

/**
 * Arbitrary that picks a step number from 1–7.
 */
const arbStepNumber = fc.integer({ min: 1, max: 7 });

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Property 25: Ingestion ID propagation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('every step executor output event carries the ingestion ID passed to executeStep', async () => {
    /**
     * **Validates: Requirements 8.3**
     *
     * For any arbitrary UUID used as an Ingestion ID and any step number 1–7,
     * when the orchestrator executes that step, the output event persisted to
     * the StepEvents table must carry the exact same Ingestion ID.
     */
    await fc.assert(
      fc.asyncProperty(arbUuid, arbStepNumber, async (ingestionId, stepNumber) => {
        vi.clearAllMocks();

        const executingState =
          `STEP${stepNumber}_EXECUTING` as PipelineStateEnum;
        const eventType = EVENT_TYPE_BY_STEP[stepNumber];

        // The step executor produces an output event with the given ingestionId
        const outputEvent: StepEvent<unknown> = {
          eventType,
          ingestionId,
          stepNumber,
          timestamp: new Date().toISOString(),
          payload: { data: 'test' },
        };

        const executor: StepExecutor = {
          stepNumber,
          execute: vi.fn().mockResolvedValue({
            outputEvent,
          } satisfies StepExecutorResult),
        };
        registerStepExecutor(executor);

        // Mock pipeline state to be in the correct EXECUTING state
        vi.mocked(getPipelineState).mockResolvedValue(
          makePipelineState(ingestionId, executingState),
        );

        // For steps 2–7, mock the previous step's output event
        if (stepNumber > 1) {
          vi.mocked(getItem).mockResolvedValue({
            ingestionId,
            stepNumber: stepNumber - 1,
            eventType: EVENT_TYPE_BY_STEP[stepNumber - 1],
            timestamp: '2024-01-01T00:00:00.000Z',
            payload: {},
          });
        }

        await executeStep(ingestionId, stepNumber);

        // The executor was called with the correct ingestionId
        expect(executor.execute).toHaveBeenCalledWith(
          ingestionId,
          expect.objectContaining({ ingestionId }),
        );

        // The persisted event carries the same ingestionId
        expect(putItem).toHaveBeenCalledWith(
          'StepEvents',
          expect.objectContaining({ ingestionId }),
        );

        // Verify the exact ingestionId in the persisted event
        const persistedCall = vi.mocked(putItem).mock.calls.find(
          (call) => call[0] === 'StepEvents',
        );
        expect(persistedCall).toBeDefined();
        const persistedEvent = persistedCall![1] as Record<string, unknown>;
        expect(persistedEvent.ingestionId).toBe(ingestionId);
      }),
      { numRuns: 200 },
    );
  });

  it('input event fed to each step carries the same ingestion ID', async () => {
    /**
     * **Validates: Requirements 8.3**
     *
     * For steps 2–7, the input event loaded from the previous step's output
     * must carry the same Ingestion ID, ensuring propagation through the chain.
     */
    await fc.assert(
      fc.asyncProperty(
        arbUuid,
        fc.integer({ min: 2, max: 7 }),
        async (ingestionId, stepNumber) => {
          vi.clearAllMocks();

          const executingState =
            `STEP${stepNumber}_EXECUTING` as PipelineStateEnum;
          const eventType = EVENT_TYPE_BY_STEP[stepNumber];

          const outputEvent: StepEvent<unknown> = {
            eventType,
            ingestionId,
            stepNumber,
            timestamp: new Date().toISOString(),
            payload: {},
          };

          let capturedInputEvent: StepEvent<unknown> | undefined;
          const executor: StepExecutor = {
            stepNumber,
            execute: vi.fn().mockImplementation(
              async (_id: string, inputEvent: StepEvent<unknown>) => {
                capturedInputEvent = inputEvent;
                return { outputEvent } satisfies StepExecutorResult;
              },
            ),
          };
          registerStepExecutor(executor);

          vi.mocked(getPipelineState).mockResolvedValue(
            makePipelineState(ingestionId, executingState),
          );

          // Previous step's output event carries the same ingestionId
          const prevEventType = EVENT_TYPE_BY_STEP[stepNumber - 1];
          vi.mocked(getItem).mockResolvedValue({
            ingestionId,
            stepNumber: stepNumber - 1,
            eventType: prevEventType,
            timestamp: '2024-01-01T00:00:00.000Z',
            payload: { previous: true },
          });

          await executeStep(ingestionId, stepNumber);

          // The input event passed to the executor has the same ingestionId
          expect(capturedInputEvent).toBeDefined();
          expect(capturedInputEvent!.ingestionId).toBe(ingestionId);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('step 1 synthetic input event carries the assigned ingestion ID', async () => {
    /**
     * **Validates: Requirements 8.3**
     *
     * Step 1 receives a synthetic FILE_RECEIVED event. The ingestionId on
     * that synthetic event must match the pipeline's ingestion ID.
     */
    await fc.assert(
      fc.asyncProperty(arbUuid, async (ingestionId) => {
        vi.clearAllMocks();

        const outputEvent: StepEvent<unknown> = {
          eventType: EventType.IngestionRegistered,
          ingestionId,
          stepNumber: 1,
          timestamp: new Date().toISOString(),
          payload: {},
        };

        let capturedInputEvent: StepEvent<unknown> | undefined;
        const executor: StepExecutor = {
          stepNumber: 1,
          execute: vi.fn().mockImplementation(
            async (_id: string, inputEvent: StepEvent<unknown>) => {
              capturedInputEvent = inputEvent;
              return { outputEvent } satisfies StepExecutorResult;
            },
          ),
        };
        registerStepExecutor(executor);

        vi.mocked(getPipelineState).mockResolvedValue(
          makePipelineState(ingestionId, PipelineStateEnum.STEP1_EXECUTING),
        );

        await executeStep(ingestionId, 1);

        // Synthetic input event for step 1 carries the ingestionId
        expect(capturedInputEvent).toBeDefined();
        expect(capturedInputEvent!.ingestionId).toBe(ingestionId);
      }),
      { numRuns: 200 },
    );
  });
});
