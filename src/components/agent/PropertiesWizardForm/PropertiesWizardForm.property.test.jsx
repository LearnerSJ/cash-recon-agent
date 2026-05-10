// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { render } from '@testing-library/react';
import { PropertiesWizardForm } from './PropertiesWizardForm.jsx';
import { validatePropertiesForm } from '../../../engine/properties-validation.js';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const arbVisibility = fc.record({
  writeOffsEnable: fc.record({ visible: fc.constant(true), suggestion: fc.boolean() }),
  writeOffThreshold: fc.record({ visible: fc.boolean(), requiredIf: fc.constant('writeOffsEnabled') }),
  amountTolerance: fc.record({ visible: fc.constant(true), suggestion: fc.constant(0) }),
  dateTolerance: fc.record({ visible: fc.constant(true), suggestion: fc.constant(0) }),
  quantityRateTolerance: fc.record({
    visible: fc.boolean(),
    toleranceType: fc.constantFrom('rate', 'quantity', null),
  }),
  recordEditing: fc.record({ visible: fc.constant(true), suggestion: fc.boolean() }),
  regulatoryFlags: fc.record({ visible: fc.constant(true), promptFlags: fc.array(fc.string({ minLength: 1, maxLength: 8 }), { maxLength: 3 }) }),
  goldenSource: fc.record({ visible: fc.constant(true) }),
  piiEncryption: fc.record({ visible: fc.boolean() }),
  intradayProofing: fc.record({ visible: fc.boolean(), detectedFormat: fc.constantFrom('MT942', 'camt.052', null) }),
  cashProofFormula: fc.record({ visible: fc.boolean(), autoConfigured: fc.boolean() }),
});

function buildPayload(visibility) {
  return {
    visibility,
    recommendation: {
      summary: 'Test',
      suggestedAction: 'APPROVE',
      suggestedValue: {
        writeOffsEnabled: false,
        writeOffThreshold: null,
        amountTolerance: 0,
        dateTolerance: 0,
        quantityRateTolerance: null,
        recordEditingEnabled: false,
        editableFields: [],
        regulatoryFlags: [],
        goldenSource: 'LEFT',
        piiEncryption: null,
        intradayProofingEnabled: null,
        cashProofFormula: null,
      },
    },
    recType: { code: 'C1', category: 'C_CASH', name: 'Test' },
    upstreamContext: {
      detectedFormat: 'MT940',
      inferredRoles: [],
      balanceIndicators: [],
    },
  };
}

// ---------------------------------------------------------------------------
// Property 14: Wizard form renders only visible fields
// ---------------------------------------------------------------------------

describe('Property 14: Wizard form renders only visible fields', () => {
  /**
   * **Validates: Requirements 3.1, 5.1, 6.1, 6.3**
   */
  it('renders a conditional field if and only if its visible property is true', () => {
    fc.assert(
      fc.property(arbVisibility, (visibility) => {
        const payload = buildPayload(visibility);
        const { container, unmount } = render(
          <PropertiesWizardForm payload={payload} onConfirm={() => {}} onSkip={() => {}} />
        );

        // Conditional fields: quantityRateTolerance, piiEncryption, intradayProofing, cashProofFormula
        const qrtField = container.querySelector('[data-testid="field-quantityRateTolerance"]');
        const piiField = container.querySelector('[data-testid="field-piiEncryption"]');
        const intradayField = container.querySelector('[data-testid="field-intradayProofing"]');
        const cashProofField = container.querySelector('[data-testid="field-cashProofFormula"]');

        if (visibility.quantityRateTolerance.visible) {
          expect(qrtField).not.toBeNull();
        } else {
          expect(qrtField).toBeNull();
        }

        if (visibility.piiEncryption.visible) {
          expect(piiField).not.toBeNull();
        } else {
          expect(piiField).toBeNull();
        }

        if (visibility.intradayProofing.visible) {
          expect(intradayField).not.toBeNull();
        } else {
          expect(intradayField).toBeNull();
        }

        if (visibility.cashProofFormula.visible) {
          expect(cashProofField).not.toBeNull();
        } else {
          expect(cashProofField).toBeNull();
        }

        // Always-visible fields should always be present
        expect(container.querySelector('[data-testid="field-amountTolerance"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="field-dateTolerance"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="field-recordEditing"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="field-regulatoryFlags"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="field-goldenSource"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="field-writeOffsEnable"]')).not.toBeNull();

        unmount();
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 15: Submit disabled until valid
// ---------------------------------------------------------------------------

describe('Property 15: Submit disabled until valid', () => {
  /**
   * **Validates: Requirements 3.3, 9.3**
   */
  it('submit button is disabled when validatePropertiesForm returns invalid', () => {
    // Generate form values that produce invalid results
    const arbInvalidFormValues = fc.record({
      writeOffsEnabled: fc.constant(true),
      writeOffThreshold: fc.constantFrom(null, 0, -1), // all invalid when writeOffsEnabled
      amountTolerance: fc.constant(0),
      dateTolerance: fc.constant(0),
      quantityRateTolerance: fc.constant(null),
      recordEditingEnabled: fc.boolean(),
      editableFields: fc.constant([]),
      regulatoryFlags: fc.constant([]),
      goldenSource: fc.constantFrom('LEFT', 'RIGHT'),
      piiEncryption: fc.constant(null),
      intradayProofingEnabled: fc.constant(null),
      cashProofFormula: fc.constant(null),
    });

    // Use a visibility where conditional fields don't add extra requirements
    const safeVisibility = {
      writeOffsEnable: { visible: true, suggestion: false },
      writeOffThreshold: { visible: true, requiredIf: 'writeOffsEnabled' },
      amountTolerance: { visible: true, suggestion: 0 },
      dateTolerance: { visible: true, suggestion: 0 },
      quantityRateTolerance: { visible: false, toleranceType: null },
      recordEditing: { visible: true, suggestion: false },
      regulatoryFlags: { visible: true, promptFlags: [] },
      goldenSource: { visible: true },
      piiEncryption: { visible: false },
      intradayProofing: { visible: false, detectedFormat: null },
      cashProofFormula: { visible: false, autoConfigured: false },
    };

    fc.assert(
      fc.property(arbInvalidFormValues, (formValues) => {
        // Confirm these values are actually invalid
        const result = validatePropertiesForm(formValues, safeVisibility);
        if (!result.valid) {
          const payload = {
            visibility: safeVisibility,
            recommendation: {
              summary: 'Test',
              suggestedAction: 'APPROVE',
              suggestedValue: formValues,
            },
            recType: { code: 'C1', category: 'C_CASH', name: 'Test' },
            upstreamContext: {
              detectedFormat: 'MT940',
              inferredRoles: [],
              balanceIndicators: [],
            },
          };

          const { container, unmount } = render(
            <PropertiesWizardForm payload={payload} onConfirm={() => {}} onSkip={() => {}} />
          );

          const submitBtn = container.querySelector('[data-testid="submit-btn"]');
          expect(submitBtn).not.toBeNull();
          expect(submitBtn.disabled).toBe(true);

          unmount();
        }
      }),
      { numRuns: 100 },
    );
  });

  it('submit button is enabled when validatePropertiesForm returns valid', () => {
    const safeVisibility = {
      writeOffsEnable: { visible: true, suggestion: false },
      writeOffThreshold: { visible: true, requiredIf: 'writeOffsEnabled' },
      amountTolerance: { visible: true, suggestion: 0 },
      dateTolerance: { visible: true, suggestion: 0 },
      quantityRateTolerance: { visible: false, toleranceType: null },
      recordEditing: { visible: true, suggestion: false },
      regulatoryFlags: { visible: true, promptFlags: [] },
      goldenSource: { visible: true },
      piiEncryption: { visible: false },
      intradayProofing: { visible: false, detectedFormat: null },
      cashProofFormula: { visible: false, autoConfigured: false },
    };

    const validFormValues = {
      writeOffsEnabled: false,
      writeOffThreshold: null,
      amountTolerance: 0,
      dateTolerance: 0,
      quantityRateTolerance: null,
      recordEditingEnabled: false,
      editableFields: [],
      regulatoryFlags: [],
      goldenSource: 'LEFT',
      piiEncryption: null,
      intradayProofingEnabled: null,
      cashProofFormula: null,
    };

    // Confirm valid
    const result = validatePropertiesForm(validFormValues, safeVisibility);
    expect(result.valid).toBe(true);

    const payload = {
      visibility: safeVisibility,
      recommendation: {
        summary: 'Test',
        suggestedAction: 'APPROVE',
        suggestedValue: validFormValues,
      },
      recType: { code: 'C1', category: 'C_CASH', name: 'Test' },
      upstreamContext: {
        detectedFormat: 'MT940',
        inferredRoles: [],
        balanceIndicators: [],
      },
    };

    const { container, unmount } = render(
      <PropertiesWizardForm payload={payload} onConfirm={() => {}} onSkip={() => {}} />
    );

    const submitBtn = container.querySelector('[data-testid="submit-btn"]');
    expect(submitBtn).not.toBeNull();
    expect(submitBtn.disabled).toBe(false);

    unmount();
  });
});
