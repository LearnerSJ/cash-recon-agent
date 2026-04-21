import { GateType, PipelineStateEnum } from './enums.js';

/**
 * Workflow state persisted in DynamoDB.
 * Partition key: ingestionId.
 */
export interface PipelineState {
  /** Globally unique file identifier (UUID). */
  ingestionId: string;
  /** Current state machine state. */
  currentState: PipelineStateEnum;
  /** Current step number (1–7). */
  currentStep: number;
  /** Gate evaluation results for the current step. */
  gateStatus: Record<string, unknown>;
  /** Accumulated output events from completed steps. */
  stepOutputs: Record<string, unknown>;
  /** Pipeline run creation timestamp (ISO 8601). */
  createdAt: string;
  /** Last state transition timestamp (ISO 8601). */
  updatedAt: string;
  /** Optimistic locking version counter. */
  version: number;
}

/**
 * Result returned by gate evaluation logic.
 */
export interface GateResult {
  /** Action to take based on gate evaluation. */
  action: 'HALT' | 'PAUSE' | 'CONTINUE';
  /** Which gate produced this result. */
  gate: GateType;
  /** Human-readable reason for the gate result. */
  reason: string;
  /** Recommendation summary (Gate B only). */
  recommendation?: string;
  /** Confidence score that triggered the gate (Gate B only). */
  confidence?: number;
  /** Supporting evidence (Gate B only). */
  evidence?: unknown[];
}

/**
 * Condition definition for registering gate conditions per step.
 */
export interface GateCondition {
  /** Step number this condition applies to. */
  stepNumber: number;
  /** Gate type (A or B). */
  gateType: GateType;
  /** Evaluation function that returns a GateResult. */
  evaluate: (microStepResults: Record<string, unknown>) => GateResult;
}
