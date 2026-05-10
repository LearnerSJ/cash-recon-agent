import type {
  PropertiesFormValues,
  PropertyVisibility,
  ValidationResult,
  ReconciliationType,
  CashProofFormula,
} from '../types/index.js';

// ---------------------------------------------------------------------------
// Form Validation
// ---------------------------------------------------------------------------

export function validatePropertiesForm(
  values: PropertiesFormValues,
  visibility: PropertyVisibility,
): ValidationResult {
  const errors: Array<{ field: string; message: string }> = [];

  if (values.writeOffsEnabled && (values.writeOffThreshold === null || values.writeOffThreshold <= 0)) {
    errors.push({ field: 'writeOffThreshold', message: 'Must be > 0 when write-offs enabled' });
  }

  if (values.amountTolerance < 0) {
    errors.push({ field: 'amountTolerance', message: 'Must be >= 0' });
  }

  if (values.dateTolerance < 0) {
    errors.push({ field: 'dateTolerance', message: 'Must be >= 0' });
  }

  if (visibility.quantityRateTolerance.visible && values.quantityRateTolerance === null) {
    errors.push({ field: 'quantityRateTolerance', message: 'Required for this reconciliation type' });
  }

  if (visibility.quantityRateTolerance.visible && values.quantityRateTolerance !== null && values.quantityRateTolerance < 0) {
    errors.push({ field: 'quantityRateTolerance', message: 'Must be >= 0' });
  }

  if (visibility.piiEncryption.visible && values.piiEncryption === null) {
    errors.push({ field: 'piiEncryption', message: 'PII encryption configuration required for D29' });
  }

  return errors.length === 0 ? { valid: true } : { valid: false, errors };
}

// ---------------------------------------------------------------------------
// Property Suggestions Builder
// ---------------------------------------------------------------------------

export function buildPropertySuggestions(
  recType: ReconciliationType,
  visibility: PropertyVisibility,
  cashProofFormula: CashProofFormula | null,
  writeOffSuggestion: boolean,
): PropertiesFormValues {
  return {
    writeOffsEnabled: writeOffSuggestion,
    writeOffThreshold: null,
    amountTolerance: 0,
    dateTolerance: 0,
    quantityRateTolerance: null,
    recordEditingEnabled: false,
    editableFields: [],
    regulatoryFlags: [],
    goldenSource: 'LEFT',
    piiEncryption: null,
    intradayProofingEnabled: visibility.intradayProofing.visible ? true : null,
    cashProofFormula: cashProofFormula,
  };
}
