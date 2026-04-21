import type { PipelineState } from '../types/pipeline.js';
import { PipelineStateEnum, ExecutionMode } from '../types/enums.js';

// ---------------------------------------------------------------------------
// View-model types
// ---------------------------------------------------------------------------

/** Status icon for a step node. */
export type StepStatusIcon = '⏳' | '✅' | '⛔' | '⚠️' | '⬜';

/** Step node in the stepper. */
export interface StepNode {
  stepNumber: number;
  stepName: string;
  statusIcon: StepStatusIcon;
  executionMode: ExecutionMode | null;
  isCurrent: boolean;
}

/** Micro-step progress entry for the detail panel. */
export interface MicroStepProgress {
  microStep: string;
  status: 'completed' | 'in_progress' | 'pending';
}

/** Step detail panel data. */
export interface StepDetailPanel {
  stepNumber: number;
  microSteps: MicroStepProgress[];
  confidenceScore: number | null;
  gateStatus: 'passed' | 'tripped_a' | 'tripped_b' | 'pending';
}

/** CTA button types. */
export type CTAType = 'continue' | 'review_required' | 'out_of_scope';

/** CTA button model. */
export interface CTAButton {
  label: string;
  type: CTAType;
  enabled: boolean;
}

/** Complete view model for the Step Progress View. */
export interface StepProgressViewModel {
  steps: StepNode[];
  currentStep: number;
  ctaButtons: CTAButton[];
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const STEP_NAMES: Record<number, string> = {
  1: 'File Ingestion',
  2: 'Format Detection',
  3: 'Schema Profiling',
  4: 'Account Discovery',
  5: 'Selectiveness Assignment',
  6: 'Apply Defaults',
  7: 'Validation Setup',
};

// ---------------------------------------------------------------------------
// Derivation functions
// ---------------------------------------------------------------------------

/**
 * Extract the step number from a PipelineStateEnum value.
 * Returns 0 for non-step states (FILE_RECEIVED, PIPELINE_REJECTED, DRAFT_PRODUCED).
 */
export function extractStepNumber(state: PipelineStateEnum): number {
  const m = state.match(/^STEP(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}

/**
 * Determine the status icon for a given step based on pipeline state.
 */
export function deriveStepStatusIcon(
  stepNumber: number,
  pipelineState: PipelineState,
): StepStatusIcon {
  const current = pipelineState.currentState;
  const currentStepNum = extractStepNumber(current);

  // Check if this specific step is in a gate state
  const stepGateA = `STEP${stepNumber}_GATE_A_HITLR` as PipelineStateEnum;
  const stepGateB = `STEP${stepNumber}_GATE_B_HITLT` as PipelineStateEnum;
  const stepCompleted = `STEP${stepNumber}_COMPLETED` as PipelineStateEnum;
  const stepExecuting = `STEP${stepNumber}_EXECUTING` as PipelineStateEnum;

  if (current === stepGateA) return '⛔';
  if (current === stepGateB) return '⚠️';
  if (current === stepExecuting) return '⏳';

  // Step is completed if pipeline is past this step
  if (current === stepCompleted) return '✅';

  // If pipeline is beyond this step, it's completed
  if (currentStepNum > stepNumber) return '✅';

  // DRAFT_PRODUCED means all steps completed
  if (current === PipelineStateEnum.DRAFT_PRODUCED) return '✅';

  // PIPELINE_REJECTED: steps before current are completed, current is failed
  if (current === PipelineStateEnum.PIPELINE_REJECTED) {
    if (stepNumber < pipelineState.currentStep) return '✅';
    if (stepNumber === pipelineState.currentStep) return '⛔';
    return '⬜';
  }

  return '⬜';
}

/**
 * Determine the execution mode for a given step based on pipeline state.
 */
export function deriveExecutionMode(
  stepNumber: number,
  pipelineState: PipelineState,
): ExecutionMode | null {
  const current = pipelineState.currentState;
  const currentStepNum = extractStepNumber(current);

  if (currentStepNum !== stepNumber) {
    // For completed steps that are past, they ran in AUTO (unless gate info stored)
    if (currentStepNum > stepNumber || current === PipelineStateEnum.DRAFT_PRODUCED) {
      return ExecutionMode.AUTO;
    }
    return null;
  }

  const stepGateA = `STEP${stepNumber}_GATE_A_HITLR` as PipelineStateEnum;
  const stepGateB = `STEP${stepNumber}_GATE_B_HITLT` as PipelineStateEnum;

  if (current === stepGateA) return ExecutionMode.HITL_R;
  if (current === stepGateB) return ExecutionMode.HITL_T;

  return ExecutionMode.AUTO;
}

/**
 * Build the array of step nodes for the stepper.
 */
export function buildStepNodes(pipelineState: PipelineState): StepNode[] {
  const steps: StepNode[] = [];
  const currentStepNum = pipelineState.currentStep;

  for (let i = 1; i <= 7; i++) {
    steps.push({
      stepNumber: i,
      stepName: STEP_NAMES[i],
      statusIcon: deriveStepStatusIcon(i, pipelineState),
      executionMode: deriveExecutionMode(i, pipelineState),
      isCurrent: i === currentStepNum,
    });
  }

  return steps;
}

/**
 * Build the CTA buttons based on pipeline state.
 */
export function buildCTAButtons(pipelineState: PipelineState): CTAButton[] {
  const buttons: CTAButton[] = [];
  const current = pipelineState.currentState;

  // Check for gate states
  if (current.includes('GATE_A_HITLR') || current.includes('GATE_B_HITLT')) {
    buttons.push({
      label: 'Review Required',
      type: 'review_required',
      enabled: true,
    });
  }

  // Check for completed step (AUTO continue)
  if (current.includes('_COMPLETED') && current !== PipelineStateEnum.STEP7_COMPLETED) {
    buttons.push({
      label: 'Continue to Next Step',
      type: 'continue',
      enabled: true,
    });
  }

  // Step 7 completed or DRAFT_PRODUCED
  if (
    current === PipelineStateEnum.STEP7_COMPLETED ||
    current === PipelineStateEnum.DRAFT_PRODUCED
  ) {
    buttons.push({
      label: 'Proceed to Mapping (Step 8 — Out of Scope)',
      type: 'out_of_scope',
      enabled: false,
    });
  }

  return buttons;
}

/**
 * Build the complete Step Progress View model.
 */
export function buildStepProgressViewModel(
  pipelineState: PipelineState,
): StepProgressViewModel {
  return {
    steps: buildStepNodes(pipelineState),
    currentStep: pipelineState.currentStep,
    ctaButtons: buildCTAButtons(pipelineState),
  };
}
