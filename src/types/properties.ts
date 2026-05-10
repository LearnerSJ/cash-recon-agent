import { HITLAction, GateType } from './enums.js';
import { HITLTriagePayload } from './hitl.js';

// ---------------------------------------------------------------------------
// Reconciliation Type
// ---------------------------------------------------------------------------

export type ReconciliationCategory =
  | 'C_CASH'
  | 'D_FX_PAYMENTS'
  | 'D_SECURITIES'
  | 'D_GL_INTERSYSTEM'
  | 'D_SANCTIONS';

export interface ReconciliationType {
  code: string;
  category: ReconciliationCategory;
  name: string;
}

// ---------------------------------------------------------------------------
// Property Visibility
// ---------------------------------------------------------------------------

export interface PropertyVisibility {
  writeOffsEnable: { visible: true; suggestion: boolean };
  writeOffThreshold: { visible: boolean; requiredIf: 'writeOffsEnabled' };
  amountTolerance: { visible: true; suggestion: number };
  dateTolerance: { visible: true; suggestion: number };
  quantityRateTolerance: { visible: boolean; toleranceType: 'rate' | 'quantity' | null };
  recordEditing: { visible: true; suggestion: boolean };
  regulatoryFlags: { visible: true; promptFlags: string[] };
  goldenSource: { visible: true };
  piiEncryption: { visible: boolean };
  intradayProofing: { visible: boolean; detectedFormat: string | null };
  cashProofFormula: { visible: boolean; autoConfigured: boolean };
}

// ---------------------------------------------------------------------------
// Supporting types
// ---------------------------------------------------------------------------

export interface RegulatoryFlag {
  code: string;
  enabled: boolean;
  applicableRecTypes: string[];
}

export interface PiiEncryptionConfig {
  enabled: boolean;
  encryptedFields: string[];
  roleBasedDecryption: { role: string; fields: string[] }[];
}

export interface CashProofFormula {
  openingBalance: string;
  closingBalance: string;
  formula: string;
  sourceFields: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Form Values
// ---------------------------------------------------------------------------

export interface PropertiesFormValues {
  writeOffsEnabled: boolean;
  writeOffThreshold: number | null;
  amountTolerance: number;
  dateTolerance: number;
  quantityRateTolerance: number | null;
  recordEditingEnabled: boolean;
  editableFields: string[];
  regulatoryFlags: RegulatoryFlag[];
  goldenSource: 'LEFT' | 'RIGHT';
  piiEncryption: PiiEncryptionConfig | null;
  intradayProofingEnabled: boolean | null;
  cashProofFormula: CashProofFormula | null;
}

// ---------------------------------------------------------------------------
// Properties Config (draft section)
// ---------------------------------------------------------------------------

export interface PropertiesConfig {
  writeOffs: {
    enabled: boolean;
    threshold: number | null;
  };
  tolerances: {
    amount: number;
    date: number;
    quantityRate: number | null;
  };
  recordEditing: {
    enabled: boolean;
    editableFields: string[];
  };
  regulatoryFlags: RegulatoryFlag[];
  goldenSource: 'LEFT' | 'RIGHT';
  piiEncryption: PiiEncryptionConfig | null;
  intradayProofing: {
    enabled: boolean;
    detectedFormat: string | null;
  } | null;
  cashProofFormula: CashProofFormula | null;
}

// ---------------------------------------------------------------------------
// HITL-T Payload
// ---------------------------------------------------------------------------

export interface PropertiesHITLTPayload extends HITLTriagePayload {
  recommendation: {
    summary: string;
    suggestedAction: HITLAction.APPROVE;
    suggestedValue: PropertiesFormValues;
  };
  visibility: PropertyVisibility;
  recType: ReconciliationType;
  upstreamContext: {
    detectedFormat: string;
    inferredRoles: Array<{ feedId: string; role: string }>;
    balanceIndicators: Array<{ column: string; indicatorType: string }>;
  };
}

// ---------------------------------------------------------------------------
// Validation Result
// ---------------------------------------------------------------------------

export interface ValidationResult {
  valid: boolean;
  errors?: Array<{ field: string; message: string }>;
}
