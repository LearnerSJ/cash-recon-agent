import { GateType, HITLAction } from '../types/index.js';
import type {
  HITLTriagePayload,
  HITLTriageResolution,
  HITLReviewPayload,
  HITLReviewResolution,
} from '../types/index.js';
import { logHumanIntervention } from './audit-logger.js';
import { resumeAfterGateResolution } from '../engine/orchestrator.js';

// ---------------------------------------------------------------------------
// HITL-T (Gate B — Triage) payload generation and resolution
// ---------------------------------------------------------------------------

/**
 * Generates a HITL-T payload when Gate B triggers.
 *
 * The payload includes a recommendation with summary and suggested action,
 * a confidence score in [0.0, 1.0], supporting evidence, and the available
 * actions [APPROVE, EDIT, REJECT].
 *
 * Requirements: 13.1–13.4
 */
export function generateHITLTPayload(
  ingestionId: string,
  stepNumber: number,
  microStep: string,
  recommendation: { summary: string; suggestedAction: HITLAction; suggestedValue?: unknown },
  confidenceScore: number,
  evidence: Array<{ type: string; description: string; data?: unknown }>,
): HITLTriagePayload {
  return {
    ingestionId,
    stepNumber,
    gateType: GateType.GATE_B,
    microStep,
    recommendation,
    confidenceScore,
    evidence,
    availableActions: [HITLAction.APPROVE, HITLAction.EDIT, HITLAction.REJECT],
    createdAt: new Date().toISOString(),
  };
}

/**
 * Resolves a HITL-T (Gate B) triage interaction.
 *
 * Logs the operator's decision to the audit trail and resumes the pipeline
 * from the halted step.
 *
 * Requirements: 13.5
 */
export async function resolveHITLT(
  ingestionId: string,
  stepNumber: number,
  action: HITLAction,
  operatorId: string,
  editedValue?: unknown,
  reason?: string,
): Promise<HITLTriageResolution> {
  const resolution: HITLTriageResolution = {
    ingestionId,
    stepNumber,
    action,
    operatorId,
    resolvedAt: new Date().toISOString(),
    ...(editedValue !== undefined ? { editedValue } : {}),
    ...(reason !== undefined ? { reason } : {}),
  };

  // Log the human decision to the audit trail
  await logHumanIntervention(
    ingestionId,
    stepNumber,
    operatorId,
    action,
    reason ?? `HITL-T resolved with action: ${action}`,
  );

  // Resume the pipeline from the halted step
  await resumeAfterGateResolution(ingestionId, stepNumber);

  return resolution;
}

// ---------------------------------------------------------------------------
// HITL-R (Gate A — Review) payload generation and resolution
// ---------------------------------------------------------------------------

/**
 * Generates a HITL-R payload when Gate A triggers.
 *
 * The payload contains context (trigger reason and affected data) but
 * NO recommendation — the human must act explicitly.
 *
 * Requirements: 14.1–14.2
 */
export function generateHITLRPayload(
  ingestionId: string,
  stepNumber: number,
  microStep: string,
  context: { triggerReason: string; affectedData?: unknown; stepState?: unknown },
): HITLReviewPayload {
  return {
    ingestionId,
    stepNumber,
    gateType: GateType.GATE_A,
    microStep,
    context,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Resolves a HITL-R (Gate A) review interaction.
 *
 * Logs the operator's explicit action and mandatory reason to the audit trail,
 * then resumes the pipeline from the halted step.
 *
 * Requirements: 14.3–14.4
 */
export async function resolveHITLR(
  ingestionId: string,
  stepNumber: number,
  action: string,
  reason: string,
  operatorId: string,
): Promise<HITLReviewResolution> {
  const resolution: HITLReviewResolution = {
    ingestionId,
    stepNumber,
    action,
    reason,
    operatorId,
    resolvedAt: new Date().toISOString(),
  };

  // Log the human decision to the audit trail
  await logHumanIntervention(
    ingestionId,
    stepNumber,
    operatorId,
    action,
    reason,
  );

  // Resume the pipeline from the halted step
  await resumeAfterGateResolution(ingestionId, stepNumber);

  return resolution;
}
