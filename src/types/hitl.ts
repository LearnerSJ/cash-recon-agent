import { GateType, HITLAction } from './enums.js';

/**
 * Payload sent to the operator when Gate B (HITL-T) triggers.
 * Contains a recommendation, confidence score, and evidence.
 */
export interface HITLTriagePayload {
  /** Ingestion ID (UUID). */
  ingestionId: string;
  /** Step number where the gate triggered (1–7). */
  stepNumber: number;
  /** Always GATE_B for triage payloads. */
  gateType: GateType.GATE_B;
  /** Micro-step that triggered the gate (e.g. "2.4"). */
  microStep: string;
  /** System recommendation for the operator. */
  recommendation: {
    summary: string;
    suggestedAction: HITLAction;
    suggestedValue?: unknown;
  };
  /** Confidence score that triggered the gate (0.0–1.0). */
  confidenceScore: number;
  /** Supporting evidence items. */
  evidence: Array<{
    type: string;
    description: string;
    data?: unknown;
  }>;
  /** Actions available to the operator. */
  availableActions: HITLAction[];
  /** ISO 8601 timestamp when the payload was created. */
  createdAt: string;
}

/**
 * Resolution submitted by the operator for a HITL-T (Gate B) triage.
 */
export interface HITLTriageResolution {
  /** Ingestion ID (UUID). */
  ingestionId: string;
  /** Step number. */
  stepNumber: number;
  /** Action taken by the operator. */
  action: HITLAction;
  /** Edited value (present only when action is EDIT). */
  editedValue?: unknown;
  /** Optional operator-provided reason. */
  reason?: string;
  /** Operator identity. */
  operatorId: string;
  /** ISO 8601 timestamp of resolution. */
  resolvedAt: string;
}

/**
 * Payload sent to the operator when Gate A (HITL-R) triggers.
 * Contains context but NO recommendation — the human must act explicitly.
 */
export interface HITLReviewPayload {
  /** Ingestion ID (UUID). */
  ingestionId: string;
  /** Step number where the gate triggered (1–7). */
  stepNumber: number;
  /** Always GATE_A for review payloads. */
  gateType: GateType.GATE_A;
  /** Micro-step that triggered the gate. */
  microStep: string;
  /** Context for the human reviewer. */
  context: {
    triggerReason: string;
    affectedData?: unknown;
    stepState?: unknown;
  };
  /** ISO 8601 timestamp when the payload was created. */
  createdAt: string;
}

/**
 * Resolution submitted by the operator for a HITL-R (Gate A) review.
 */
export interface HITLReviewResolution {
  /** Ingestion ID (UUID). */
  ingestionId: string;
  /** Step number. */
  stepNumber: number;
  /** Explicit action taken by the human operator. */
  action: string;
  /** Mandatory reason provided by the operator. */
  reason: string;
  /** Operator identity. */
  operatorId: string;
  /** ISO 8601 timestamp of resolution. */
  resolvedAt: string;
}
