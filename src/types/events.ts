import { EventType, ValidationPassResult } from './enums.js';

/**
 * Generic event envelope shared by all inter-step events.
 */
export interface StepEvent<T> {
  /** Discriminated event type. */
  eventType: EventType;
  /** Ingestion ID assigned in Step 1 (UUID). */
  ingestionId: string;
  /** Step number that emitted this event (1–7). */
  stepNumber: number;
  /** ISO 8601 timestamp of event emission. */
  timestamp: string;
  /** Step-specific payload. */
  payload: T;
}

// ---------------------------------------------------------------------------
// Step 1 → Step 2
// ---------------------------------------------------------------------------

export interface IngestionRegisteredPayload {
  /** SHA-256 hash of the file. */
  checksum: string;
  /** File metadata. */
  metadata: {
    fileName: string;
    fileSize: number;
    timestamp: string;
    sourceIdentifier: string;
  };
  /** Processing status after ingestion. */
  processingStatus: 'REGISTERED' | 'REJECTED';
  /** S3 URI to the stored file. */
  fileReference: string;
}

// ---------------------------------------------------------------------------
// Step 2 → Step 3
// ---------------------------------------------------------------------------

export interface FormatDetectedPayload {
  /** Detected file format (e.g. CSV, TSV, XLSX, XML, JSON, SWIFT-MT940). */
  detectedFormat: string;
  /** Detected encoding (e.g. UTF-8, ISO-8859-1). */
  encoding: string;
  /** Confidence score for the detected format (0.0–1.0). */
  confidenceScore: number;
  /** All candidate formats with their scores. */
  candidateScores: Array<{
    format: string;
    score: number;
  }>;
  /** S3 URI to the stored file. */
  fileReference: string;
}

// ---------------------------------------------------------------------------
// Step 3 → Step 4
// ---------------------------------------------------------------------------

export interface SchemaProfiledPayload {
  /** Extracted column definitions. */
  columns: Array<{
    name: string;
    inferredType: string;
    detectedFormat: string | null;
    nullable: boolean;
    sampleValues: string[];
  }>;
  /** Schema completeness score (0.0–1.0). */
  completenessScore: number;
  /** Total row count in the file. */
  rowCount: number;
  /** Monotonically increasing profile version. */
  profileVersion: number;
  /** ISO 8601 timestamp of the profiling run. */
  profileTimestamp: string;
}

// ---------------------------------------------------------------------------
// Step 4 → Step 5
// ---------------------------------------------------------------------------

export interface AccountDiscoveredPayload {
  /** Column name selected as primary account key. */
  selectedAccountKey: string;
  /** Cardinality score for the selected key (0.0–1.0). */
  cardinalityScore: number;
  /** All candidate keys with their cardinality scores. */
  candidateKeys: Array<{
    column: string;
    cardinalityScore: number;
  }>;
  /** Merge resolution details. */
  mergeResolution: {
    mergesIdentified: boolean;
    mergeCount: number;
    approvedBy: string | null;
    approvedAt: string | null;
  };
}

// ---------------------------------------------------------------------------
// Step 5 → Step 6
// ---------------------------------------------------------------------------

export interface SelectivenessAssignedPayload {
  /** Feed counts keyed by feed identifier. */
  feedCounts: Record<string, number>;
  /** Detected balance indicator columns. */
  balanceIndicators: Array<{
    column: string;
    indicatorType: string;
  }>;
  /** Inferred feed roles with confidence. */
  inferredRoles: Array<{
    feedId: string;
    role: string;
    confidence: number;
  }>;
  /** Overall selectiveness confidence score (0.0–1.0). */
  confidenceScore: number;
}

// ---------------------------------------------------------------------------
// Step 6 → Step 7
// ---------------------------------------------------------------------------

export interface DefaultsAppliedPayload {
  /** Template identifier used. */
  templateIdentifier: string;
  /** Template version. */
  templateVersion: string;
  /** UUID of the created draft configuration. */
  draftConfigurationId: string;
  /** Draft status (always DRAFT at this stage). */
  draftStatus: 'DRAFT';
  /** Key-value map of default configuration values applied. */
  appliedDefaults: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Step 7 → Terminal
// ---------------------------------------------------------------------------

export interface ValidationConfiguredPayload {
  /** Rules that were enabled. */
  enabledRules: Array<{
    ruleId: string;
    ruleName: string;
    policyReference: string;
  }>;
  /** Rules that were disabled. */
  disabledRules: Array<{
    ruleId: string;
    ruleName: string;
    reason: string;
  }>;
  /** Result of the validation pass. */
  validationPassResult: ValidationPassResult;
  /** UUID of the PreMatchConfigDraft produced. */
  preMatchConfigDraftId: string;
}
