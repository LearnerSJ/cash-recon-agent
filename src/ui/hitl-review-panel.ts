import type { HITLTriagePayload } from '../types/hitl.js';
import { HITLAction } from '../types/enums.js';

// ---------------------------------------------------------------------------
// View-model types
// ---------------------------------------------------------------------------

/** Evidence item for display. */
export interface EvidenceItem {
  type: string;
  description: string;
  data: unknown;
  expanded: boolean;
}

/** Action button model. */
export interface ActionButton {
  label: string;
  action: HITLAction;
  variant: 'approve' | 'edit' | 'reject';
  enabled: boolean;
}

/** Complete view model for the HITL-T Review Panel. */
export interface HITLReviewPanelViewModel {
  stepNumber: number;
  ingestionId: string;
  recommendationSummary: string;
  suggestedAction: HITLAction;
  confidenceScore: number;
  confidenceLevel: 'high' | 'medium' | 'low';
  evidenceItems: EvidenceItem[];
  actionButtons: ActionButton[];
  suggestedValue: unknown;
}

// ---------------------------------------------------------------------------
// Derivation functions
// ---------------------------------------------------------------------------

/**
 * Classify a confidence score into a display level.
 */
export function classifyConfidence(
  score: number,
  threshold: number = 0.7,
): 'high' | 'medium' | 'low' {
  if (score >= threshold) return 'high';
  if (score >= threshold * 0.5) return 'medium';
  return 'low';
}

/**
 * Build evidence items from the HITL-T payload.
 */
export function buildEvidenceItems(
  payload: HITLTriagePayload,
): EvidenceItem[] {
  return payload.evidence.map((e) => ({
    type: e.type,
    description: e.description,
    data: e.data ?? null,
    expanded: false,
  }));
}

/**
 * Build the action buttons for the review panel.
 */
export function buildActionButtons(
  availableActions: HITLAction[],
): ActionButton[] {
  const buttonConfig: Record<
    HITLAction,
    { label: string; variant: 'approve' | 'edit' | 'reject' }
  > = {
    [HITLAction.APPROVE]: { label: 'Approve', variant: 'approve' },
    [HITLAction.EDIT]: { label: 'Edit', variant: 'edit' },
    [HITLAction.REJECT]: { label: 'Reject', variant: 'reject' },
  };

  return availableActions.map((action) => ({
    ...buttonConfig[action],
    action,
    enabled: true,
  }));
}

/**
 * Build the complete HITL-T Review Panel view model.
 */
export function buildHITLReviewPanelViewModel(
  payload: HITLTriagePayload,
  confidenceThreshold?: number,
): HITLReviewPanelViewModel {
  return {
    stepNumber: payload.stepNumber,
    ingestionId: payload.ingestionId,
    recommendationSummary: payload.recommendation.summary,
    suggestedAction: payload.recommendation.suggestedAction,
    confidenceScore: payload.confidenceScore,
    confidenceLevel: classifyConfidence(
      payload.confidenceScore,
      confidenceThreshold,
    ),
    evidenceItems: buildEvidenceItems(payload),
    actionButtons: buildActionButtons(payload.availableActions),
    suggestedValue: payload.recommendation.suggestedValue ?? null,
  };
}
