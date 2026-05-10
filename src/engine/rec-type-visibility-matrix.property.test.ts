import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import type { ReconciliationType, ReconciliationCategory } from '../types/index.js';
import { getVisibleFields, resolveCategory } from './rec-type-visibility-matrix.js';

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

const arbFormat = fc.constantFrom(
  'MT940', 'MT942', 'camt.052', 'camt.053', 'BAI2', 'CSV', 'XLSX',
);

function buildRecType(code: string): ReconciliationType {
  const category = resolveCategory(code) as ReconciliationCategory;
  return { code, category, name: `Test — ${code}` };
}

const arbRecType = arbCode.map(buildRecType);

// ---------------------------------------------------------------------------
// Property 1: Visibility matrix totality
// ---------------------------------------------------------------------------

describe('Property 1: Visibility matrix totality', () => {
  it('getVisibleFields returns a PropertyVisibility with every field defined', () => {
    /**
     * **Validates: Requirement 1.1**
     */
    fc.assert(
      fc.property(arbRecType, arbFormat, (recType, format) => {
        const vis = getVisibleFields(recType, { detectedFormat: format });

        expect(vis.writeOffsEnable).toBeDefined();
        expect(vis.writeOffThreshold).toBeDefined();
        expect(vis.amountTolerance).toBeDefined();
        expect(vis.dateTolerance).toBeDefined();
        expect(vis.quantityRateTolerance).toBeDefined();
        expect(vis.recordEditing).toBeDefined();
        expect(vis.regulatoryFlags).toBeDefined();
        expect(vis.goldenSource).toBeDefined();
        expect(vis.piiEncryption).toBeDefined();
        expect(vis.intradayProofing).toBeDefined();
        expect(vis.cashProofFormula).toBeDefined();

        // Each sub-field has the expected shape
        expect(typeof vis.piiEncryption.visible).toBe('boolean');
        expect(typeof vis.cashProofFormula.visible).toBe('boolean');
        expect(typeof vis.intradayProofing.visible).toBe('boolean');
        expect(typeof vis.quantityRateTolerance.visible).toBe('boolean');
      }),
      { numRuns: 500 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 2: PII encryption visibility biconditional
// ---------------------------------------------------------------------------

describe('Property 2: PII encryption visibility biconditional', () => {
  it('piiEncryption.visible === true iff code === D29', () => {
    /**
     * **Validates: Requirements 1.2, 7.1, 7.2**
     */
    fc.assert(
      fc.property(arbRecType, arbFormat, (recType, format) => {
        const vis = getVisibleFields(recType, { detectedFormat: format });
        expect(vis.piiEncryption.visible).toBe(recType.code === 'D29');
      }),
      { numRuns: 500 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 3: Cash proof formula visibility biconditional
// ---------------------------------------------------------------------------

describe('Property 3: Cash proof formula visibility biconditional', () => {
  it('cashProofFormula.visible === true iff category === C_CASH', () => {
    /**
     * **Validates: Requirements 1.3, 2.4**
     */
    fc.assert(
      fc.property(arbRecType, arbFormat, (recType, format) => {
        const vis = getVisibleFields(recType, { detectedFormat: format });
        expect(vis.cashProofFormula.visible).toBe(recType.category === 'C_CASH');
      }),
      { numRuns: 500 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 4: Intraday proofing visibility biconditional
// ---------------------------------------------------------------------------

describe('Property 4: Intraday proofing visibility biconditional', () => {
  it('intradayProofing.visible === true iff category === C_CASH AND format in {MT942, camt.052}', () => {
    /**
     * **Validates: Requirements 1.4, 8.1, 8.2**
     */
    fc.assert(
      fc.property(arbRecType, arbFormat, (recType, format) => {
        const vis = getVisibleFields(recType, { detectedFormat: format });
        const expected =
          recType.category === 'C_CASH' &&
          (format === 'MT942' || format === 'camt.052');
        expect(vis.intradayProofing.visible).toBe(expected);
      }),
      { numRuns: 500 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 5: Quantity/rate tolerance visibility and type mapping
// ---------------------------------------------------------------------------

describe('Property 5: Quantity/rate tolerance visibility and type mapping', () => {
  it('quantityRateTolerance.visible iff category in {D_FX_PAYMENTS, D_SECURITIES}; type maps correctly', () => {
    /**
     * **Validates: Requirements 1.5, 1.6, 1.7, 5.4, 5.5**
     */
    fc.assert(
      fc.property(arbRecType, arbFormat, (recType, format) => {
        const vis = getVisibleFields(recType, { detectedFormat: format });
        const shouldBeVisible =
          recType.category === 'D_FX_PAYMENTS' ||
          recType.category === 'D_SECURITIES';

        expect(vis.quantityRateTolerance.visible).toBe(shouldBeVisible);

        if (recType.category === 'D_FX_PAYMENTS') {
          expect(vis.quantityRateTolerance.toleranceType).toBe('rate');
        } else if (recType.category === 'D_SECURITIES') {
          expect(vis.quantityRateTolerance.toleranceType).toBe('quantity');
        } else {
          expect(vis.quantityRateTolerance.toleranceType).toBeNull();
        }
      }),
      { numRuns: 500 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 7: Write-off suggestion correctness
// ---------------------------------------------------------------------------

import { inferWriteOffSuggestion } from './rec-type-visibility-matrix.js';

describe('Property 7: Write-off suggestion correctness', () => {
  it('inferWriteOffSuggestion returns true iff category === C_CASH OR code in {D1, D3, D4}; false for D_SECURITIES and D_SANCTIONS', () => {
    /**
     * **Validates: Requirements 4.1, 4.2**
     */
    fc.assert(
      fc.property(arbRecType, (recType) => {
        const result = inferWriteOffSuggestion(recType);

        if (recType.category === 'C_CASH') {
          expect(result).toBe(true);
        } else if (recType.category === 'D_SECURITIES' || recType.category === 'D_SANCTIONS') {
          expect(result).toBe(false);
        } else if (recType.category === 'D_FX_PAYMENTS') {
          const expected = recType.code === 'D1' || recType.code === 'D3' || recType.code === 'D4';
          expect(result).toBe(expected);
        } else {
          // D_GL_INTERSYSTEM — default true
          expect(result).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });
});
