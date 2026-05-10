import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { GateType, DraftStatus } from '../types/index.js';
import type { ReconciliationType, ReconciliationCategory, PropertiesFormValues, ValidationRule } from '../types/index.js';
import { resolveCategory } from './rec-type-visibility-matrix.js';
import { checkRecTypeOrHalt, generatePropertiesHITLTPayload, assemblePreMatchConfigDraft } from './properties-configurator.js';
import { buildPropertySuggestions, validatePropertiesForm } from './properties-validation.js';
import { getVisibleFields } from './rec-type-visibility-matrix.js';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const KNOWN_CODES = [
  'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8',
  'D1', 'D2', 'D3', 'D4', 'D5',
  'D6', 'D7', 'D8', 'D9', 'D14', 'D15', 'D16',
  'D18', 'D19', 'D20', 'D21', 'D22',
  'D29',
] as const;

const knownCodeSet = new Set<string>(KNOWN_CODES);

/** Generates strings that do NOT match any known rec type code. */
const arbUnknownCode = fc.string({ minLength: 1, maxLength: 10 }).filter(
  (s) => !knownCodeSet.has(s),
);

const arbKnownCode = fc.constantFrom(...KNOWN_CODES);

const arbFormat = fc.constantFrom(
  'MT940', 'MT942', 'camt.052', 'camt.053', 'BAI2', 'CSV', 'XLSX',
);

function buildRecType(code: string): ReconciliationType {
  const category = resolveCategory(code) as ReconciliationCategory;
  return { code, category, name: `Test — ${code}` };
}

// ---------------------------------------------------------------------------
// Property 6: Unknown rec type triggers HALT
// ---------------------------------------------------------------------------

describe('Property 6: Unknown rec type triggers HALT', () => {
  it('for any string that does not match a known rec type code, checkRecTypeOrHalt returns a HALT GateResult', () => {
    /**
     * **Validates: Requirements 1.9, 13.1**
     */
    fc.assert(
      fc.property(arbUnknownCode, (code) => {
        const result = checkRecTypeOrHalt(code);
        expect(result).not.toBeNull();
        expect(result!.action).toBe('HALT');
        expect(result!.gate).toBe(GateType.GATE_A);
        expect(result!.reason).toContain(code);
      }),
      { numRuns: 200 },
    );
  });

  it('for any known rec type code, checkRecTypeOrHalt returns null (no halt)', () => {
    fc.assert(
      fc.property(arbKnownCode, (code) => {
        const result = checkRecTypeOrHalt(code);
        expect(result).toBeNull();
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 13: HITL-T payload completeness
// ---------------------------------------------------------------------------

describe('Property 13: HITL-T payload completeness', () => {
  it('for any valid rec type and upstream context, the HITL-T payload contains visibility, suggestions, and upstream context', () => {
    /**
     * **Validates: Requirements 2.5, 3.2, 3.7**
     */
    const arbBalanceIndicator = fc.record({
      column: fc.string({ minLength: 1, maxLength: 20 }),
      indicatorType: fc.constantFrom('opening', 'closing', 'credits', 'debits'),
    });

    const arbInferredRole = fc.record({
      feedId: fc.string({ minLength: 1, maxLength: 10 }),
      role: fc.constantFrom('LEFT', 'RIGHT'),
    });

    fc.assert(
      fc.property(
        arbKnownCode,
        arbFormat,
        fc.array(arbBalanceIndicator, { minLength: 0, maxLength: 4 }),
        fc.array(arbInferredRole, { minLength: 0, maxLength: 3 }),
        (code, format, balanceIndicators, inferredRoles) => {
          const recType = buildRecType(code);
          const visibility = getVisibleFields(recType, { detectedFormat: format });
          const suggestions = buildPropertySuggestions(recType, visibility, null, true);
          const upstreamContext = { detectedFormat: format, inferredRoles, balanceIndicators };

          const payload = generatePropertiesHITLTPayload(
            'test-ingestion-id',
            recType,
            visibility,
            suggestions,
            upstreamContext,
          );

          // Payload contains visibility set
          expect(payload.visibility).toBeDefined();
          expect(payload.visibility).toEqual(visibility);

          // Payload contains agent suggestions
          expect(payload.recommendation).toBeDefined();
          expect(payload.recommendation.suggestedValue).toEqual(suggestions);

          // Payload contains upstream context
          expect(payload.upstreamContext).toBeDefined();
          expect(payload.upstreamContext.detectedFormat).toBe(format);
          expect(payload.upstreamContext.inferredRoles).toEqual(inferredRoles);
          expect(payload.upstreamContext.balanceIndicators).toEqual(balanceIndicators);

          // Payload has correct rec type
          expect(payload.recType).toEqual(recType);

          // Payload has required HITL-T fields
          expect(payload.gateType).toBe(GateType.GATE_B);
          expect(payload.stepNumber).toBe(7);
          expect(payload.ingestionId).toBe('test-ingestion-id');
        },
      ),
      { numRuns: 200 },
    );
  });
});


// ---------------------------------------------------------------------------
// Shared arbitraries for draft tests
// ---------------------------------------------------------------------------

const arbValidFormValues: fc.Arbitrary<PropertiesFormValues> = fc.record({
  writeOffsEnabled: fc.boolean(),
  writeOffThreshold: fc.constant(null),
  amountTolerance: fc.double({ min: 0, max: 100, noNaN: true }),
  dateTolerance: fc.double({ min: 0, max: 100, noNaN: true }),
  quantityRateTolerance: fc.oneof(fc.constant(null), fc.double({ min: 0, max: 100, noNaN: true })),
  recordEditingEnabled: fc.boolean(),
  editableFields: fc.array(fc.string({ minLength: 1, maxLength: 10 }), { maxLength: 3 }),
  regulatoryFlags: fc.constant([]),
  goldenSource: fc.constantFrom('LEFT' as const, 'RIGHT' as const),
  piiEncryption: fc.constant(null),
  intradayProofingEnabled: fc.oneof(fc.constant(null), fc.boolean()),
  cashProofFormula: fc.oneof(
    fc.constant(null),
    fc.constant({
      openingBalance: 'opening_balance',
      closingBalance: 'closing_balance',
      formula: 'opening + credits - debits = closing',
      sourceFields: { opening: 'opening_balance', closing: 'closing_balance', credits: 'credits', debits: 'debits' },
    }),
  ),
}).map((v) => {
  // Ensure writeOffThreshold > 0 when enabled so form passes validation
  if (v.writeOffsEnabled) {
    return { ...v, writeOffThreshold: 50 };
  }
  return v;
});

const arbEnabledRule: fc.Arbitrary<ValidationRule> = fc.record({
  ruleId: fc.string({ minLength: 1, maxLength: 10 }),
  ruleName: fc.string({ minLength: 1, maxLength: 20 }),
  enabled: fc.constant(true),
});

const arbDisabledRule: fc.Arbitrary<ValidationRule> = fc.record({
  ruleId: fc.string({ minLength: 1, maxLength: 10 }),
  ruleName: fc.string({ minLength: 1, maxLength: 20 }),
  enabled: fc.constant(false),
});

// ---------------------------------------------------------------------------
// Property 10: Draft assembly round-trip
// ---------------------------------------------------------------------------

describe('Property 10: Draft assembly round-trip', () => {
  it('for any valid PropertiesFormValues, assemblePreMatchConfigDraft preserves all values in propertiesConfig', () => {
    /**
     * **Validates: Requirements 10.1, 10.5**
     */
    fc.assert(
      fc.property(
        arbValidFormValues,
        fc.array(arbEnabledRule, { minLength: 1, maxLength: 5 }),
        fc.array(arbDisabledRule, { minLength: 0, maxLength: 3 }),
        (formValues, enabledRules, disabledRules) => {
          const draft = assemblePreMatchConfigDraft('test-ingestion', formValues, enabledRules, disabledRules);
          const config = draft.propertiesConfig!;

          // Write-offs round-trip
          expect(config.writeOffs.enabled).toBe(formValues.writeOffsEnabled);
          expect(config.writeOffs.threshold).toBe(formValues.writeOffThreshold);

          // Tolerances round-trip
          expect(config.tolerances.amount).toBe(formValues.amountTolerance);
          expect(config.tolerances.date).toBe(formValues.dateTolerance);
          expect(config.tolerances.quantityRate).toBe(formValues.quantityRateTolerance);

          // Record editing round-trip
          expect(config.recordEditing.enabled).toBe(formValues.recordEditingEnabled);
          expect(config.recordEditing.editableFields).toEqual(formValues.editableFields);

          // Regulatory flags round-trip
          expect(config.regulatoryFlags).toEqual(formValues.regulatoryFlags);

          // Golden source round-trip
          expect(config.goldenSource).toBe(formValues.goldenSource);

          // PII encryption round-trip
          expect(config.piiEncryption).toEqual(formValues.piiEncryption);

          // Intraday proofing round-trip
          if (formValues.intradayProofingEnabled !== null) {
            expect(config.intradayProofing).not.toBeNull();
            expect(config.intradayProofing!.enabled).toBe(formValues.intradayProofingEnabled);
          } else {
            expect(config.intradayProofing).toBeNull();
          }

          // Cash proof formula round-trip
          expect(config.cashProofFormula).toEqual(formValues.cashProofFormula);
        },
      ),
      { numRuns: 500 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 11: Draft invariants
// ---------------------------------------------------------------------------

describe('Property 11: Draft invariants', () => {
  it('for any assembled draft, status is DRAFT_PRE_MATCH and enabledValidations.rules.length > 0', () => {
    /**
     * **Validates: Requirements 10.2, 10.3**
     */
    fc.assert(
      fc.property(
        arbValidFormValues,
        fc.array(arbEnabledRule, { minLength: 1, maxLength: 5 }),
        fc.array(arbDisabledRule, { minLength: 0, maxLength: 3 }),
        (formValues, enabledRules, disabledRules) => {
          const draft = assemblePreMatchConfigDraft('test-ingestion', formValues, enabledRules, disabledRules);

          expect(draft.status).toBe(DraftStatus.DRAFT_PRE_MATCH);
          expect(draft.enabledValidations.rules.length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 500 },
    );
  });
});
