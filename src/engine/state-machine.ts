import { PipelineStateEnum } from '../types/index.js';
import type { PipelineState } from '../types/index.js';
import {
  PIPELINE_STATE_TABLE,
  putItem,
  getItem,
  updateItemWithOptimisticLock,
} from '../services/dynamodb-client.js';

// ---------------------------------------------------------------------------
// Valid transitions map
// ---------------------------------------------------------------------------

/**
 * Encodes every allowed state transition from the design's state diagram.
 *
 * Gate availability per step:
 *   Gate A (HITL-R): Steps 1, 3, 4, 6, 7
 *   Gate B (HITL-T): Steps 2, 3, 4, 5, 7
 */
export const VALID_TRANSITIONS: ReadonlyMap<
  PipelineStateEnum,
  ReadonlySet<PipelineStateEnum>
> = new Map<PipelineStateEnum, ReadonlySet<PipelineStateEnum>>([
  // Initial → Step 1
  [PipelineStateEnum.FILE_RECEIVED, new Set([PipelineStateEnum.STEP1_EXECUTING])],

  // ── Step 1 (Gate A only) ──
  [PipelineStateEnum.STEP1_EXECUTING, new Set([
    PipelineStateEnum.STEP1_GATE_A_HITLR,
    PipelineStateEnum.STEP1_COMPLETED,
  ])],
  [PipelineStateEnum.STEP1_GATE_A_HITLR, new Set([
    PipelineStateEnum.STEP1_EXECUTING,
    PipelineStateEnum.PIPELINE_REJECTED,
  ])],
  [PipelineStateEnum.STEP1_COMPLETED, new Set([PipelineStateEnum.STEP2_EXECUTING])],

  // ── Step 2 (Gate B only) ──
  [PipelineStateEnum.STEP2_EXECUTING, new Set([
    PipelineStateEnum.STEP2_GATE_B_HITLT,
    PipelineStateEnum.STEP2_COMPLETED,
  ])],
  [PipelineStateEnum.STEP2_GATE_B_HITLT, new Set([
    PipelineStateEnum.STEP2_EXECUTING,
  ])],
  [PipelineStateEnum.STEP2_COMPLETED, new Set([PipelineStateEnum.STEP3_EXECUTING])],

  // ── Step 3 (Gate A + Gate B) ──
  [PipelineStateEnum.STEP3_EXECUTING, new Set([
    PipelineStateEnum.STEP3_GATE_A_HITLR,
    PipelineStateEnum.STEP3_GATE_B_HITLT,
    PipelineStateEnum.STEP3_COMPLETED,
  ])],
  [PipelineStateEnum.STEP3_GATE_A_HITLR, new Set([
    PipelineStateEnum.STEP3_EXECUTING,
    PipelineStateEnum.PIPELINE_REJECTED,
  ])],
  [PipelineStateEnum.STEP3_GATE_B_HITLT, new Set([
    PipelineStateEnum.STEP3_EXECUTING,
  ])],
  [PipelineStateEnum.STEP3_COMPLETED, new Set([PipelineStateEnum.STEP4_EXECUTING])],

  // ── Step 4 (Gate A + Gate B) ──
  [PipelineStateEnum.STEP4_EXECUTING, new Set([
    PipelineStateEnum.STEP4_GATE_A_HITLR,
    PipelineStateEnum.STEP4_GATE_B_HITLT,
    PipelineStateEnum.STEP4_COMPLETED,
  ])],
  [PipelineStateEnum.STEP4_GATE_A_HITLR, new Set([
    PipelineStateEnum.STEP4_EXECUTING,
    PipelineStateEnum.PIPELINE_REJECTED,
  ])],
  [PipelineStateEnum.STEP4_GATE_B_HITLT, new Set([
    PipelineStateEnum.STEP4_EXECUTING,
  ])],
  [PipelineStateEnum.STEP4_COMPLETED, new Set([PipelineStateEnum.STEP5_EXECUTING])],

  // ── Step 5 (Gate B only) ──
  [PipelineStateEnum.STEP5_EXECUTING, new Set([
    PipelineStateEnum.STEP5_GATE_B_HITLT,
    PipelineStateEnum.STEP5_COMPLETED,
  ])],
  [PipelineStateEnum.STEP5_GATE_B_HITLT, new Set([
    PipelineStateEnum.STEP5_EXECUTING,
  ])],
  [PipelineStateEnum.STEP5_COMPLETED, new Set([PipelineStateEnum.STEP6_EXECUTING])],

  // ── Step 6 (Gate A only) ──
  [PipelineStateEnum.STEP6_EXECUTING, new Set([
    PipelineStateEnum.STEP6_GATE_A_HITLR,
    PipelineStateEnum.STEP6_COMPLETED,
  ])],
  [PipelineStateEnum.STEP6_GATE_A_HITLR, new Set([
    PipelineStateEnum.STEP6_EXECUTING,
    PipelineStateEnum.PIPELINE_REJECTED,
  ])],
  [PipelineStateEnum.STEP6_COMPLETED, new Set([PipelineStateEnum.STEP7_EXECUTING])],

  // ── Step 7 (Gate A + Gate B) ──
  [PipelineStateEnum.STEP7_EXECUTING, new Set([
    PipelineStateEnum.STEP7_GATE_A_HITLR,
    PipelineStateEnum.STEP7_GATE_B_HITLT,
    PipelineStateEnum.STEP7_COMPLETED,
  ])],
  [PipelineStateEnum.STEP7_GATE_A_HITLR, new Set([
    PipelineStateEnum.STEP7_EXECUTING,
    PipelineStateEnum.PIPELINE_REJECTED,
  ])],
  [PipelineStateEnum.STEP7_GATE_B_HITLT, new Set([
    PipelineStateEnum.STEP7_EXECUTING,
  ])],
  [PipelineStateEnum.STEP7_COMPLETED, new Set([PipelineStateEnum.DRAFT_PRODUCED])],

  // Terminal states have no outgoing transitions
  [PipelineStateEnum.PIPELINE_REJECTED, new Set()],
  [PipelineStateEnum.DRAFT_PRODUCED, new Set()],
]);

// ---------------------------------------------------------------------------
// Transition helpers
// ---------------------------------------------------------------------------

/**
 * Returns `true` if the transition from `from` to `to` is allowed by the
 * state machine definition.
 */
export function isValidTransition(
  from: PipelineStateEnum,
  to: PipelineStateEnum,
): boolean {
  const allowed = VALID_TRANSITIONS.get(from);
  return allowed !== undefined && allowed.has(to);
}

/**
 * Extracts the step number from a state name.
 * Returns 0 for FILE_RECEIVED, PIPELINE_REJECTED, and DRAFT_PRODUCED.
 *
 * @example getStepFromState(PipelineStateEnum.STEP3_EXECUTING) // 3
 */
export function getStepFromState(state: PipelineStateEnum): number {
  const match = state.match(/^STEP(\d+)/);
  return match ? parseInt(match[1], 10) : 0;
}

// ---------------------------------------------------------------------------
// State persistence
// ---------------------------------------------------------------------------

/**
 * Creates the initial pipeline state record for a new ingestion.
 * Persists to DynamoDB with currentState=FILE_RECEIVED, currentStep=0, version=1.
 */
export async function createPipelineState(
  ingestionId: string,
): Promise<PipelineState> {
  const now = new Date().toISOString();
  const state: PipelineState = {
    ingestionId,
    currentState: PipelineStateEnum.FILE_RECEIVED,
    currentStep: 0,
    gateStatus: {},
    stepOutputs: {},
    createdAt: now,
    updatedAt: now,
    version: 1,
  };

  await putItem(PIPELINE_STATE_TABLE, state as unknown as Record<string, unknown>);
  return state;
}

/**
 * Reads the pipeline state for the given ingestion ID.
 * Returns `undefined` if no record exists.
 */
export async function getPipelineState(
  ingestionId: string,
): Promise<PipelineState | undefined> {
  const item = await getItem(PIPELINE_STATE_TABLE, { ingestionId });
  return item as PipelineState | undefined;
}

/**
 * Transitions the pipeline from one state to another with optimistic locking.
 *
 * @throws Error if the transition is not allowed by the state machine.
 * @throws ConditionalCheckFailedException if the optimistic lock fails
 *         (another process modified the record concurrently).
 */
export async function transitionState(
  ingestionId: string,
  from: PipelineStateEnum,
  to: PipelineStateEnum,
): Promise<void> {
  // 1. Validate the transition is allowed
  if (!isValidTransition(from, to)) {
    throw new Error(
      `Invalid state transition: ${from} → ${to}`,
    );
  }

  // 2. Load current state from DynamoDB
  const current = await getPipelineState(ingestionId);
  if (!current) {
    throw new Error(
      `Pipeline state not found for ingestionId: ${ingestionId}`,
    );
  }

  // 3. Verify current state matches expected `from`
  if (current.currentState !== from) {
    throw new Error(
      `State mismatch: expected ${from}, found ${current.currentState}`,
    );
  }

  // 4. Update with optimistic locking
  await updateItemWithOptimisticLock(
    PIPELINE_STATE_TABLE,
    { ingestionId },
    {
      currentState: to,
      currentStep: getStepFromState(to),
      updatedAt: new Date().toISOString(),
    },
    current.version,
  );
}
