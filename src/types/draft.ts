import { DraftStatus, ValidationPassResult } from './enums.js';

// ---------------------------------------------------------------------------
// Sub-interfaces for PreMatchConfigDraft sections
// ---------------------------------------------------------------------------

/** Output from Step 2: Format Detection. */
export interface DataFormatUnderstanding {
  detectedFormat: string;
  encoding: string;
  confidenceScore: number;
  candidateFormats?: Array<{
    format: string;
    score: number;
  }>;
}

/** Column definition within the schema profile. */
export interface SchemaProfileColumn {
  name: string;
  inferredType: string;
  detectedFormat?: string | null;
  nullable?: boolean;
}

/** Output from Step 3: Schema Profiling. */
export interface SchemaProfile {
  columns: SchemaProfileColumn[];
  completenessScore: number;
  rowCount?: number;
  profileVersion: number;
}

/** Output from Step 4: Account Discovery. */
export interface AccountDiscovery {
  selectedAccountKey: string;
  cardinalityScore: number;
  candidateKeys?: Array<{
    column: string;
    cardinalityScore: number;
  }>;
  mergeResolution?: {
    mergesIdentified: boolean;
    mergeCount: number;
    approvedBy: string | null;
    approvedAt: string | null;
  };
}

/** Feed role within the sidedness model. */
export interface SidednessFeed {
  feedId: string;
  role: string;
  confidence?: number;
}

/** Derived from Step 5: Selectiveness Assignment. */
export interface SidednessModel {
  feeds: SidednessFeed[];
  feedCount?: number;
}

/** Balance indicator column. */
export interface BalanceIndicator {
  column: string;
  indicatorType: string;
}

/** Derived from Steps 5 and 7: balance handling configuration. */
export interface BalanceHandling {
  balanceIndicators: BalanceIndicator[];
  balanceRowsDetected: boolean;
  balanceRowCount?: number;
}

/** A single validation rule entry. */
export interface ValidationRule {
  ruleId: string;
  ruleName: string;
  enabled: boolean;
  policyReference?: string;
  reason?: string;
}

/** Output from Step 7: Validation Setup. */
export interface EnabledValidations {
  rules: ValidationRule[];
  validationPassResult: ValidationPassResult;
}

/** Per-step confidence score entry. */
export interface StepConfidenceScore {
  stepNumber: number;
  stepName?: string;
  confidenceScore: number | null;
  hitlTriggered?: boolean;
  hitlType?: 'HITL-T' | 'HITL-R' | null;
}

/** Aggregated confidence scores from all steps. */
export interface ConfidenceMetadata {
  stepConfidenceScores: StepConfidenceScore[];
  overallConfidence: number;
}

/** Audit trail summary for a draft. */
export interface AuditMetadata {
  totalMicroStepsExecuted: number;
  gateTriggersCount: number;
  humanInterventionsCount: number;
  pipelineStartedAt: string;
  pipelineCompletedAt: string;
  auditTrailReference?: string;
}

// ---------------------------------------------------------------------------
// Top-level PreMatchConfigDraft
// ---------------------------------------------------------------------------

/**
 * Versioned, immutable output object produced at the end of Step 7.
 * JSON-first format; human-reviewable and machine-consumable.
 */
export interface PreMatchConfigDraft {
  /** Unique identifier for this draft version (UUID). */
  preMatchConfigDraftId: string;
  /** Ingestion ID assigned in Step 1 (UUID). */
  ingestionId: string;
  /** Monotonically increasing version number. */
  version: number;
  /** Always DRAFT_PRE_MATCH for this pipeline output. */
  status: DraftStatus.DRAFT_PRE_MATCH;
  /** ISO 8601 timestamp of draft creation. */
  createdAt: string;
  /** Identifier of the pipeline run that produced this draft (UUID). */
  pipelineRunId: string;
  /** Output from Step 2: Format Detection. */
  dataFormatUnderstanding: DataFormatUnderstanding;
  /** Output from Step 3: Schema Profiling. */
  schemaProfile: SchemaProfile;
  /** Output from Step 4: Account Discovery. */
  accountDiscovery: AccountDiscovery;
  /** Derived from Step 5: Selectiveness Assignment. */
  sidednessModel: SidednessModel;
  /** Derived from Steps 5 and 7: balance handling. */
  balanceHandling: BalanceHandling;
  /** Output from Step 7: Validation Setup. */
  enabledValidations: EnabledValidations;
  /** Aggregated confidence scores from all steps. */
  confidenceMetadata: ConfidenceMetadata;
  /** Audit trail summary for this draft. */
  auditMetadata: AuditMetadata;
  /** Output from Step 7: Properties configuration (optional, added by 7.14). */
  propertiesConfig?: import('./properties.js').PropertiesConfig;
}
