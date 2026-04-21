/**
 * Pipeline state machine states.
 */
export enum PipelineStateEnum {
  FILE_RECEIVED = 'FILE_RECEIVED',
  STEP1_EXECUTING = 'STEP1_EXECUTING',
  STEP2_EXECUTING = 'STEP2_EXECUTING',
  STEP3_EXECUTING = 'STEP3_EXECUTING',
  STEP4_EXECUTING = 'STEP4_EXECUTING',
  STEP5_EXECUTING = 'STEP5_EXECUTING',
  STEP6_EXECUTING = 'STEP6_EXECUTING',
  STEP7_EXECUTING = 'STEP7_EXECUTING',
  STEP1_GATE_A_HITLR = 'STEP1_GATE_A_HITLR',
  STEP2_GATE_A_HITLR = 'STEP2_GATE_A_HITLR',
  STEP3_GATE_A_HITLR = 'STEP3_GATE_A_HITLR',
  STEP4_GATE_A_HITLR = 'STEP4_GATE_A_HITLR',
  STEP5_GATE_A_HITLR = 'STEP5_GATE_A_HITLR',
  STEP6_GATE_A_HITLR = 'STEP6_GATE_A_HITLR',
  STEP7_GATE_A_HITLR = 'STEP7_GATE_A_HITLR',
  STEP1_GATE_B_HITLT = 'STEP1_GATE_B_HITLT',
  STEP2_GATE_B_HITLT = 'STEP2_GATE_B_HITLT',
  STEP3_GATE_B_HITLT = 'STEP3_GATE_B_HITLT',
  STEP4_GATE_B_HITLT = 'STEP4_GATE_B_HITLT',
  STEP5_GATE_B_HITLT = 'STEP5_GATE_B_HITLT',
  STEP6_GATE_B_HITLT = 'STEP6_GATE_B_HITLT',
  STEP7_GATE_B_HITLT = 'STEP7_GATE_B_HITLT',
  STEP1_COMPLETED = 'STEP1_COMPLETED',
  STEP2_COMPLETED = 'STEP2_COMPLETED',
  STEP3_COMPLETED = 'STEP3_COMPLETED',
  STEP4_COMPLETED = 'STEP4_COMPLETED',
  STEP5_COMPLETED = 'STEP5_COMPLETED',
  STEP6_COMPLETED = 'STEP6_COMPLETED',
  STEP7_COMPLETED = 'STEP7_COMPLETED',
  PIPELINE_REJECTED = 'PIPELINE_REJECTED',
  DRAFT_PRODUCED = 'DRAFT_PRODUCED',
}

/** Gate types used in dual-gate governance. */
export enum GateType {
  GATE_A = 'GATE_A',
  GATE_B = 'GATE_B',
}

/** Inter-step event types emitted by each pipeline step. */
export enum EventType {
  IngestionRegistered = 'IngestionRegistered',
  FormatDetected = 'FormatDetected',
  SchemaProfiled = 'SchemaProfiled',
  AccountDiscovered = 'AccountDiscovered',
  SelectivenessAssigned = 'SelectivenessAssigned',
  DefaultsApplied = 'DefaultsApplied',
  ValidationConfigured = 'ValidationConfigured',
}

/** Execution mode for a pipeline step. */
export enum ExecutionMode {
  AUTO = 'AUTO',
  HITL_T = 'HITL_T',
  HITL_R = 'HITL_R',
}

/** Audit log entry types. */
export enum AuditEntryType {
  MICRO_STEP_EXECUTION = 'MICRO_STEP_EXECUTION',
  GATE_EVALUATION = 'GATE_EVALUATION',
  HUMAN_INTERVENTION = 'HUMAN_INTERVENTION',
  STATE_TRANSITION = 'STATE_TRANSITION',
  ERROR = 'ERROR',
  OVERRIDE = 'OVERRIDE',
}

/** Actions available during HITL triage / review. */
export enum HITLAction {
  APPROVE = 'APPROVE',
  EDIT = 'EDIT',
  REJECT = 'REJECT',
}

/** Result of a validation pass. */
export enum ValidationPassResult {
  PASS = 'PASS',
  FAIL = 'FAIL',
}

/** Status of a draft configuration. */
export enum DraftStatus {
  DRAFT = 'DRAFT',
  DRAFT_PRE_MATCH = 'DRAFT_PRE_MATCH',
}
