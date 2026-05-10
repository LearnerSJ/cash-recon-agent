import type { ReconciliationCategory, ReconciliationType, PropertyVisibility } from '../types/index.js';

// ---------------------------------------------------------------------------
// Category Resolution
// ---------------------------------------------------------------------------

export function resolveCategory(code: string): ReconciliationCategory | null {
  const match = code.match(/^([CD])(\d+)$/);
  if (!match) return null;

  const prefix = match[1];
  const num = parseInt(match[2], 10);

  if (prefix === 'C') {
    if (num >= 1 && num <= 8) return 'C_CASH';
    return null;
  }

  // prefix === 'D'
  if (num >= 1 && num <= 5) return 'D_FX_PAYMENTS';
  if ((num >= 6 && num <= 9) || (num >= 14 && num <= 16)) return 'D_SECURITIES';
  if (num >= 18 && num <= 22) return 'D_GL_INTERSYSTEM';
  if (num === 29) return 'D_SANCTIONS';

  return null;
}

// ---------------------------------------------------------------------------
// Visibility Matrix
// ---------------------------------------------------------------------------

export function getVisibleFields(
  recType: ReconciliationType,
  upstreamOutputs: { detectedFormat: string },
): PropertyVisibility {
  const { code, category } = recType;
  const { detectedFormat } = upstreamOutputs;

  const isIntraday = detectedFormat === 'MT942' || detectedFormat === 'camt.052';

  return {
    piiEncryption: { visible: code === 'D29' },
    cashProofFormula: { visible: category === 'C_CASH', autoConfigured: category === 'C_CASH' },
    intradayProofing: {
      visible: category === 'C_CASH' && isIntraday,
      detectedFormat: category === 'C_CASH' && isIntraday ? detectedFormat : null,
    },
    quantityRateTolerance: {
      visible: category === 'D_FX_PAYMENTS' || category === 'D_SECURITIES',
      toleranceType:
        category === 'D_FX_PAYMENTS' ? 'rate' :
        category === 'D_SECURITIES' ? 'quantity' :
        null,
    },
    writeOffsEnable: {
      visible: true,
      suggestion: inferWriteOffSuggestion(recType),
    },
    writeOffThreshold: { visible: true, requiredIf: 'writeOffsEnabled' },
    amountTolerance: { visible: true, suggestion: 0 },
    dateTolerance: { visible: true, suggestion: 0 },
    recordEditing: { visible: true, suggestion: false },
    regulatoryFlags: { visible: true, promptFlags: resolveRegulatoryFlags(code, category) },
    goldenSource: { visible: true },
  };
}

// ---------------------------------------------------------------------------
// Write-Off Suggestion Inference
// ---------------------------------------------------------------------------

export function inferWriteOffSuggestion(recType: ReconciliationType): boolean {
  const { code, category } = recType;
  if (category === 'C_CASH') return true;
  if (category === 'D_SECURITIES' || category === 'D_SANCTIONS') return false;
  if (category === 'D_FX_PAYMENTS') return code === 'D1' || code === 'D3' || code === 'D4';
  return true;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function resolveRegulatoryFlags(code: string, category: ReconciliationCategory): string[] {
  if (code === 'C5') return ['CASS_7', 'CASS_9'];
  if (category === 'D_SECURITIES') return ['CSDR'];
  if (category === 'D_FX_PAYMENTS') return ['EMIR', 'MIFID_II'];
  if (category === 'D_SANCTIONS') return ['COMPLIANCE'];
  return [];
}
