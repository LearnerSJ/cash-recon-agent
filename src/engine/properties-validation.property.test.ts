import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import type {
  ReconciliationType,
  ReconciliationCategory,
  PropertyVisibility,
  PropertiesFormValues,
  PiiEncryptionConfig,
  CashProofFormula,
} from '../types/index.js';
import { validatePropertiesForm, buildPropertySuggestions } from './properties-validation.js';
import { resolveCategory, getVisibleFields } from './rec-type-visibility-matrix.js';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const ALL_CODES = [
  'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8',
  'D1', 'D2', 'D3', 'D4', 'D5',
  'D6', 'D7', 'D8', 'D9', 'D14', 'D15', 'D16',
  'D18', 'D19', 'D20', 'D21', 'D22',
  'D29',
] as const;

const arbCode = fc.constantFrom(...ALL_CODES);
const arbFormat = fc.constantFrom('MT940', 'MT942', 'camt.052', 'camt.053', 'BAI2', 'CSV', 'XLSX');

function buildRecType(code: string): ReconciliationType {
  const category = resolveCategory(code) as ReconciliationCategory;
  return { code, category, name: `Test — ${code}` };
}

const arbRecType = arbCode.map(buildRecType);

const arbPiiConfig: fc.Arbitrary<PiiEncryptionConfig> = fc.record({
  enabled: fc.boolean(),
  encryptedFields: fc.array(fc.string({ minLength: 1, maxLength: 10 }), { minLength: 1, maxLength: 3 }),
  roleBasedDecryption: fc.array(
    fc.record({
      role: fc.string({ minLength: 1, maxLength: 10 }),
      fields: fc.array(fc.string({ minLength: 1, maxLength: 10 }), { minLength: 1, maxLength: 2 }),
    }),
    { minLength: 0, maxLength: 2 },
  ),
});

const arbVisibility: fc.Arbitrary<PropertyVisibility> = fc.record({
  writeOffsEnable: fc.record({ visible: fc.constant(true as const), suggestion: fc.boolean() }),
  writeOffThreshold: fc.record({ visible: fc.boolean(), requiredIf: fc.constant('writeOffsEnabled' as const) }),
  amountTolerance: fc.record({ visible: fc.constant(true as const), suggestion: fc.constant(0) }),
  dateTolerance: fc.record({ visible: fc.constant(true as const), suggestion: fc.constant(0) }),
  quantityRateTolerance: fc.record({
    visible: fc.boolean(),
    toleranceType: fc.constantFrom('rate' as const, 'quantity' as const, null),
  }),
  recordEditing: fc.record({ visible: fc.constant(true as const), suggestion: fc.boolean() }),
  regulatoryFlags: fc.record({ visible: fc.constant(true as const), promptFlags: fc.array(fc.string(), { maxLength: 3 }) }),
  goldenSource: fc.record({ visible: fc.constant(true as const) }),
  piiEncryption: fc.record({ visible: fc.boolean() }),
  intradayProofing: fc.record({ visible: fc.boolean(), detectedFormat: fc.constantFrom('MT942', 'camt.052', null) }),
  cashProofFormula: fc.record({ visible: fc.boolean(), autoConfigured: fc.boolean() }),
});

const arbFormValues: fc.Arbitrary<PropertiesFormValues> = fc.record({
  writeOffsEnabled: fc.boolean(),
  writeOffThreshold: fc.oneof(fc.constant(null), fc.double({ min: -100, max: 1000, noNaN: true })),
  amountTolerance: fc.double({ min: -10, max: 100, noNaN: true }),
  dateTolerance: fc.double({ min: -10, max: 100, noNaN: true }),
  quantityRateTolerance: fc.oneof(fc.constant(null), fc.double({ min: -10, max: 100, noNaN: true })),
  recordEditingEnabled: fc.boolean(),
  editableFields: fc.array(fc.string(), { maxLength: 3 }),
  regulatoryFlags: fc.constant([]),
  goldenSource: fc.constantFrom('LEFT' as const, 'RIGHT' as const),
  piiEncryption: fc.oneof(fc.constant(null), arbPiiConfig),
  intradayProofingEnabled: fc.oneof(fc.constant(null), fc.boolean()),
  cashProofFormula: fc.constant(null),
});

// ---------------------------------------------------------------------------
// Property 9: Form validation correctness
// ---------------------------------------------------------------------------

describe('Property 9: Form validation correctness', () => {
  it('returns valid: false when any violation exists, valid: true otherwise', () => {
    /**
     * **Validates: Requirements 4.3, 4.4, 5.6, 7.3, 7.4, 11.1, 11.2, 11.3, 11.4, 11.5**
     */
    fc.assert(
      fc.property(arbFormValues, arbVisibility, (values, visibility) => {
        const result = validatePropertiesForm(values, visibility);

        const hasWriteOffViolation =
          values.writeOffsEnabled && (values.writeOffThreshold === null || values.writeOffThreshold <= 0);
        const hasAmountViolation = values.amountTolerance < 0;
        const hasDateViolation = values.dateTolerance < 0;
        const hasQuantityNullViolation =
          visibility.quantityRateTolerance.visible && values.quantityRateTolerance === null;
        const hasQuantityNegViolation =
          visibility.quantityRateTolerance.visible && values.quantityRateTolerance !== null && values.quantityRateTolerance < 0;
        const hasPiiViolation =
          visibility.piiEncryption.visible && values.piiEncryption === null;

        const hasAnyViolation =
          hasWriteOffViolation || hasAmountViolation || hasDateViolation ||
          hasQuantityNullViolation || hasQuantityNegViolation || hasPiiViolation;

        if (hasAnyViolation) {
          expect(result.valid).toBe(false);
          expect(result.errors).toBeDefined();
          expect(result.errors!.length).toBeGreaterThan(0);
        } else {
          expect(result.valid).toBe(true);
        }
      }),
      { numRuns: 1000 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 8: Safe default suggestions
// ---------------------------------------------------------------------------

describe('Property 8: Safe default suggestions', () => {
  it('buildPropertySuggestions sets amountTolerance=0, dateTolerance=0, intradayProofingEnabled=true when visible', () => {
    /**
     * **Validates: Requirements 5.2, 5.3, 8.3**
     */
    fc.assert(
      fc.property(arbRecType, arbFormat, fc.boolean(), (recType, format, writeOffSuggestion) => {
        const visibility = getVisibleFields(recType, { detectedFormat: format });
        const suggestions = buildPropertySuggestions(recType, visibility, null, writeOffSuggestion);

        expect(suggestions.amountTolerance).toBe(0);
        expect(suggestions.dateTolerance).toBe(0);

        if (visibility.intradayProofing.visible) {
          expect(suggestions.intradayProofingEnabled).toBe(true);
        } else {
          expect(suggestions.intradayProofingEnabled).toBeNull();
        }
      }),
      { numRuns: 500 },
    );
  });
});
