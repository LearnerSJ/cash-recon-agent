import {
  PipelineStateEnum,
  EventType,
} from '../types/index.js';
import type {
  PipelineState,
  GateResult,
  StepEvent,
} from '../types/index.js';
import {
  PIPELINE_STATE_TABLE,
  STEP_EVENTS_TABLE,
  putItem,
  getItem,
} from '../services/dynamodb-client.js';
import {
  createPipelineState,
  getPipelineState,
  transitionState,
  getStepFromState,
} from './state-machine.js';
import { retryWithBackoff } from '../services/retry.js';

// ---------------------------------------------------------------------------
// Step executor interfaces
// ---------------------------------------------------------------------------

/**
 * Result returned by a step executor after running a step.
 */
export interface StepExecutorResult {
  /** The output event produced by the step. */
  outputEvent: StepEvent<unknown>;
  /** Optional gate evaluation result. */
  gateResult?: GateResult;
}

/**
 * Interface that each pipeline step must implement.
 */
export interface StepExecutor {
  /** The step number this executor handles (1–7). */
  stepNumber: number;
  /** Execute the step logic given the input event from the previous step. */
  execute(
    ingestionId: string,
    inputEvent: StepEvent<unknown>,
  ): Promise<StepExecutorResult>;
}

// ---------------------------------------------------------------------------
// Step executor registry
// ---------------------------------------------------------------------------

const stepExecutorRegistry = new Map<number, StepExecutor>();

/**
 * Registers a step executor in the registry.
 * Overwrites any previously registered executor for the same step number.
 */
export function registerStepExecutor(executor: StepExecutor): void {
  stepExecutorRegistry.set(executor.stepNumber, executor);
}

/**
 * Returns the registered step executor for the given step number.
 * @throws Error if no executor is registered for the step.
 */
export function getStepExecutor(stepNumber: number): StepExecutor {
  const executor = stepExecutorRegistry.get(stepNumber);
  if (!executor) {
    throw new Error(`No step executor registered for step ${stepNumber}`);
  }
  return executor;
}

// ---------------------------------------------------------------------------
// State helpers
// ---------------------------------------------------------------------------

/** Total number of pipeline steps. */
const TOTAL_STEPS = 7;

/**
 * Builds the STEP{N}_EXECUTING enum value for a given step number.
 */
function executingState(step: number): PipelineStateEnum {
  return `STEP${step}_EXECUTING` as PipelineStateEnum;
}

/**
 * Builds the STEP{N}_COMPLETED enum value for a given step number.
 */
function completedState(step: number): PipelineStateEnum {
  return `STEP${step}_COMPLETED` as PipelineStateEnum;
}

/**
 * Builds the STEP{N}_GATE_A_HITLR enum value for a given step number.
 */
function gateAState(step: number): PipelineStateEnum {
  return `STEP${step}_GATE_A_HITLR` as PipelineStateEnum;
}

/**
 * Builds the STEP{N}_GATE_B_HITLT enum value for a given step number.
 */
function gateBState(step: number): PipelineStateEnum {
  return `STEP${step}_GATE_B_HITLT` as PipelineStateEnum;
}

/**
 * Returns true if the given state is a gate state (HITL-R or HITL-T).
 */
function isGateState(state: PipelineStateEnum): boolean {
  return state.includes('GATE_A_HITLR') || state.includes('GATE_B_HITLT');
}

/**
 * Returns true if the given state is a terminal state.
 */
function isTerminalState(state: PipelineStateEnum): boolean {
  return (
    state === PipelineStateEnum.PIPELINE_REJECTED ||
    state === PipelineStateEnum.DRAFT_PRODUCED
  );
}

// ---------------------------------------------------------------------------
// Event persistence helpers
// ---------------------------------------------------------------------------

/**
 * Persists a step output event to the StepEvents table.
 */
async function persistStepEvent(event: StepEvent<unknown>): Promise<void> {
  await retryWithBackoff(() =>
    putItem(STEP_EVENTS_TABLE, {
      ingestionId: event.ingestionId,
      stepNumber: event.stepNumber,
      eventType: event.eventType,
      timestamp: event.timestamp,
      payload: event.payload,
    }),
  );
}

/**
 * Loads the input event for a step from the StepEvents table.
 * For step 1, synthesises a FILE_RECEIVED event from the pipeline state.
 * For steps 2–7, loads the output event of the previous step.
 */
async function loadInputEvent(
  ingestionId: string,
  stepNumber: number,
): Promise<StepEvent<unknown>> {
  if (stepNumber === 1) {
    // Step 1 receives a synthetic FILE_RECEIVED event
    return {
      eventType: 'FILE_RECEIVED' as unknown as EventType,
      ingestionId,
      stepNumber: 0,
      timestamp: new Date().toISOString(),
      payload: {},
    };
  }

  // Steps 2–7 consume the previous step's output event
  const previousStep = stepNumber - 1;
  const item = await retryWithBackoff(() =>
    getItem(STEP_EVENTS_TABLE, {
      ingestionId,
      stepNumber: previousStep,
    }),
  );

  if (!item) {
    throw new Error(
      `Input event not found for step ${stepNumber} (expected output from step ${previousStep})`,
    );
  }

  return item as unknown as StepEvent<unknown>;
}

/**
 * Persists a HITL payload to the PipelineState table's gateStatus field.
 */
async function persistHITLPayload(
  ingestionId: string,
  gateResult: GateResult,
): Promise<void> {
  // Store the gate result in the pipeline state's gateStatus field.
  // We load the current state and update via the state machine's
  // optimistic-lock update. For simplicity we use putItem on a
  // separate attribute — the state transition already happened.
  const state = await retryWithBackoff(() => getPipelineState(ingestionId));
  if (state) {
    await retryWithBackoff(() =>
      putItem(PIPELINE_STATE_TABLE, {
        ...state,
        gateStatus: {
          ...state.gateStatus,
          [`step${state.currentStep}`]: gateResult,
        },
        updatedAt: new Date().toISOString(),
        version: state.version + 1,
      }),
    );
  }
}

// ---------------------------------------------------------------------------
// Core orchestrator functions
// ---------------------------------------------------------------------------

/**
 * Executes a single pipeline step.
 *
 * 1. Loads pipeline state from DynamoDB
 * 2. Verifies the pipeline is in STEP{N}_EXECUTING
 * 3. Loads the input event (previous step output or FILE_RECEIVED for step 1)
 * 4. Calls the step executor
 * 5. Handles gate results (HALT → HITL-R, PAUSE → HITL-T)
 * 6. On CONTINUE: persists output event, transitions to STEP{N}_COMPLETED
 */
export async function executeStep(
  ingestionId: string,
  stepNumber: number,
): Promise<void> {
  // 1. Load pipeline state
  const state = await retryWithBackoff(() => getPipelineState(ingestionId));
  if (!state) {
    throw new Error(`Pipeline state not found for ingestionId: ${ingestionId}`);
  }

  // 2. Verify the pipeline is in the correct state
  const expectedState = executingState(stepNumber);
  if (state.currentState !== expectedState) {
    throw new Error(
      `Cannot execute step ${stepNumber}: pipeline is in state ${state.currentState}, expected ${expectedState}`,
    );
  }

  // 3. Get the step executor
  const executor = getStepExecutor(stepNumber);

  // 4. Load the input event
  const inputEvent = await loadInputEvent(ingestionId, stepNumber);

  // 5. Execute the step
  const result = await executor.execute(ingestionId, inputEvent);

  // 6. Handle gate results
  const gateAction = result.gateResult?.action;

  if (gateAction === 'HALT') {
    // Gate A triggered — transition to HITL-R state
    await retryWithBackoff(() =>
      transitionState(ingestionId, expectedState, gateAState(stepNumber)),
    );
    await persistHITLPayload(ingestionId, result.gateResult!);
    return;
  }

  if (gateAction === 'PAUSE') {
    // Gate B triggered — transition to HITL-T state
    await retryWithBackoff(() =>
      transitionState(ingestionId, expectedState, gateBState(stepNumber)),
    );
    await persistHITLPayload(ingestionId, result.gateResult!);
    return;
  }

  // CONTINUE (or no gate result) — persist output event and complete step
  await persistStepEvent(result.outputEvent);
  await retryWithBackoff(() =>
    transitionState(ingestionId, expectedState, completedState(stepNumber)),
  );
}

/**
 * Advances the pipeline to the next step based on current state.
 *
 * - FILE_RECEIVED → STEP1_EXECUTING → executeStep(1)
 * - STEP{N}_COMPLETED (N < 7) → STEP{N+1}_EXECUTING → executeStep(N+1)
 * - STEP7_COMPLETED → DRAFT_PRODUCED (terminal)
 * - Gate states or terminal states → no-op
 */
export async function advancePipeline(ingestionId: string): Promise<void> {
  const state = await retryWithBackoff(() => getPipelineState(ingestionId));
  if (!state) {
    throw new Error(`Pipeline state not found for ingestionId: ${ingestionId}`);
  }

  const currentState = state.currentState;

  // Terminal or gate states — nothing to do
  if (isTerminalState(currentState) || isGateState(currentState)) {
    return;
  }

  // FILE_RECEIVED → start step 1
  if (currentState === PipelineStateEnum.FILE_RECEIVED) {
    await retryWithBackoff(() =>
      transitionState(
        ingestionId,
        PipelineStateEnum.FILE_RECEIVED,
        PipelineStateEnum.STEP1_EXECUTING,
      ),
    );
    await executeStep(ingestionId, 1);
    return;
  }

  // STEP{N}_COMPLETED → advance to next step or terminal
  const stepNumber = getStepFromState(currentState);
  if (currentState === completedState(stepNumber) && stepNumber > 0) {
    if (stepNumber >= TOTAL_STEPS) {
      // Step 7 completed → DRAFT_PRODUCED
      await retryWithBackoff(() =>
        transitionState(
          ingestionId,
          completedState(TOTAL_STEPS),
          PipelineStateEnum.DRAFT_PRODUCED,
        ),
      );
      return;
    }

    // Advance to next step
    const nextStep = stepNumber + 1;
    await retryWithBackoff(() =>
      transitionState(
        ingestionId,
        completedState(stepNumber),
        executingState(nextStep),
      ),
    );
    await executeStep(ingestionId, nextStep);
    return;
  }

  // STEP{N}_EXECUTING — step is already running, nothing to do
}

/**
 * Creates a new pipeline and begins execution.
 *
 * 1. Creates the pipeline state record (FILE_RECEIVED)
 * 2. Calls advancePipeline to begin step 1
 */
export async function startPipeline(ingestionId: string): Promise<void> {
  await retryWithBackoff(() => createPipelineState(ingestionId));
  await advancePipeline(ingestionId);
}

/**
 * Resumes pipeline execution after a gate (HITL-R or HITL-T) has been resolved.
 *
 * 1. Loads pipeline state
 * 2. Verifies the pipeline is in a gate state for the given step
 * 3. Transitions back to STEP{N}_EXECUTING
 * 4. Re-executes the step
 */
export async function resumeAfterGateResolution(
  ingestionId: string,
  stepNumber: number,
): Promise<void> {
  const state = await retryWithBackoff(() => getPipelineState(ingestionId));
  if (!state) {
    throw new Error(`Pipeline state not found for ingestionId: ${ingestionId}`);
  }

  const currentState = state.currentState;
  const expectedGateA = gateAState(stepNumber);
  const expectedGateB = gateBState(stepNumber);

  if (currentState !== expectedGateA && currentState !== expectedGateB) {
    throw new Error(
      `Cannot resume step ${stepNumber}: pipeline is in state ${currentState}, expected ${expectedGateA} or ${expectedGateB}`,
    );
  }

  // Transition back to EXECUTING
  await retryWithBackoff(() =>
    transitionState(ingestionId, currentState, executingState(stepNumber)),
  );

  // Re-execute the step
  await executeStep(ingestionId, stepNumber);
}
