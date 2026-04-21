import type { PreMatchConfigDraft } from '../types/draft.js';
import { DraftStatus, ValidationPassResult } from '../types/enums.js';

// ---------------------------------------------------------------------------
// View-model types
// ---------------------------------------------------------------------------

/** Column row in the schema summary table. */
export interface SchemaColumnRow {
  name: string;
  inferredType: string;
  detectedFormat: string | null;
  nullable: boolean;
}

/** Schema summary section. */
export interface SchemaSummary {
  columns: SchemaColumnRow[];
  completenessScore: number;
  rowCount: number | null;
  profileVersion: number;
}

/** Accounts & sidedness section. */
export interface AccountsSidedness {
  selectedAccountKey: string;
  cardinalityScore: number;
  feeds: Array<{ feedId: string; role: string; confidence: number | null }>;
  mergeResolution: {
    mergesIdentified: boolean;
    mergeCount: number;
    approvedBy: string | null;
  };
}

/** Balance handling section. */
export interface BalanceHandlingView {
  balanceIndicators: Array<{ column: string; indicatorType: string }>;
  balanceRowsDetected: boolean;
  balanceRowCount: number | null;
}

/** Validation rule row. */
export interface ValidationRuleRow {
  ruleId: string;
  ruleName: string;
  enabled: boolean;
  policyReference: string | null;
  reason: string | null;
}

/** Enabled validations section. */
export interface EnabledValidationsView {
  rules: ValidationRuleRow[];
  validationPassResult: ValidationPassResult;
}

/** Step confidence entry for the summary. */
export interface StepConfidenceEntry {
  stepNumber: number;
  stepName: string;
  confidenceScore: number | null;
  hitlTriggered: boolean;
}

/** Confidence summary section. */
export interface ConfidenceSummaryView {
  stepScores: StepConfidenceEntry[];
  overallConfidence: number;
}

/** Complete view model for the PreMatch Review Screen. */
export interface PreMatchReviewScreenViewModel {
  draftId: string;
  ingestionId: string;
  version: number;
  status: DraftStatus.DRAFT_PRE_MATCH;
  createdAt: string;
  schemaSummary: SchemaSummary;
  accountsSidedness: AccountsSidedness;
  balanceHandling: BalanceHandlingView;
  enabledValidations: EnabledValidationsView;
  confidenceSummary: ConfidenceSummaryView;
  proceedButtonEnabled: false;
}

// ---------------------------------------------------------------------------
// Derivation functions
// ---------------------------------------------------------------------------

const STEP_NAMES: Record<number, string> = {
  1: 'File Ingestion',
  2: 'Format Detection',
  3: 'Schema Profiling',
  4: 'Account Discovery',
  5: 'Selectiveness Assignment',
  6: 'Apply Defaults',
  7: 'Validation Setup',
};

/**
 * Build the schema summary from the draft.
 */
export function buildSchemaSummary(
  draft: PreMatchConfigDraft,
): SchemaSummary {
  return {
    columns: draft.schemaProfile.columns.map((c) => ({
      name: c.name,
      inferredType: c.inferredType,
      detectedFormat: c.detectedFormat ?? null,
      nullable: c.nullable ?? false,
    })),
    completenessScore: draft.schemaProfile.completenessScore,
    rowCount: draft.schemaProfile.rowCount ?? null,
    profileVersion: draft.schemaProfile.profileVersion,
  };
}

/**
 * Build the accounts & sidedness section from the draft.
 */
export function buildAccountsSidedness(
  draft: PreMatchConfigDraft,
): AccountsSidedness {
  return {
    selectedAccountKey: draft.accountDiscovery.selectedAccountKey,
    cardinalityScore: draft.accountDiscovery.cardinalityScore,
    feeds: draft.sidednessModel.feeds.map((f) => ({
      feedId: f.feedId,
      role: f.role,
      confidence: f.confidence ?? null,
    })),
    mergeResolution: {
      mergesIdentified:
        draft.accountDiscovery.mergeResolution?.mergesIdentified ?? false,
      mergeCount: draft.accountDiscovery.mergeResolution?.mergeCount ?? 0,
      approvedBy:
        draft.accountDiscovery.mergeResolution?.approvedBy ?? null,
    },
  };
}

/**
 * Build the balance handling section from the draft.
 */
export function buildBalanceHandling(
  draft: PreMatchConfigDraft,
): BalanceHandlingView {
  return {
    balanceIndicators: draft.balanceHandling.balanceIndicators.map((b) => ({
      column: b.column,
      indicatorType: b.indicatorType,
    })),
    balanceRowsDetected: draft.balanceHandling.balanceRowsDetected,
    balanceRowCount: draft.balanceHandling.balanceRowCount ?? null,
  };
}

/**
 * Build the enabled validations section from the draft.
 */
export function buildEnabledValidations(
  draft: PreMatchConfigDraft,
): EnabledValidationsView {
  return {
    rules: draft.enabledValidations.rules.map((r) => ({
      ruleId: r.ruleId,
      ruleName: r.ruleName,
      enabled: r.enabled,
      policyReference: r.policyReference ?? null,
      reason: r.reason ?? null,
    })),
    validationPassResult: draft.enabledValidations.validationPassResult,
  };
}

/**
 * Build the confidence summary from the draft.
 */
export function buildConfidenceSummary(
  draft: PreMatchConfigDraft,
): ConfidenceSummaryView {
  return {
    stepScores: draft.confidenceMetadata.stepConfidenceScores.map((s) => ({
      stepNumber: s.stepNumber,
      stepName: s.stepName ?? STEP_NAMES[s.stepNumber] ?? `Step ${s.stepNumber}`,
      confidenceScore: s.confidenceScore,
      hitlTriggered: s.hitlTriggered ?? false,
    })),
    overallConfidence: draft.confidenceMetadata.overallConfidence,
  };
}

/**
 * Build the complete PreMatch Review Screen view model.
 */
export function buildPreMatchReviewScreenViewModel(
  draft: PreMatchConfigDraft,
): PreMatchReviewScreenViewModel {
  return {
    draftId: draft.preMatchConfigDraftId,
    ingestionId: draft.ingestionId,
    version: draft.version,
    status: DraftStatus.DRAFT_PRE_MATCH,
    createdAt: draft.createdAt,
    schemaSummary: buildSchemaSummary(draft),
    accountsSidedness: buildAccountsSidedness(draft),
    balanceHandling: buildBalanceHandling(draft),
    enabledValidations: buildEnabledValidations(draft),
    confidenceSummary: buildConfidenceSummary(draft),
    proceedButtonEnabled: false,
  };
}
