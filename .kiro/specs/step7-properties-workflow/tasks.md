# Implementation Plan: Step 7 — Properties & Workflow Configuration

## Overview

Extend the existing Step 7 (Validation Setup) with micro-steps 7.4–7.14 covering property configuration decisions driven by reconciliation type. Implements a wizard-style HITL-T interaction, rec-type visibility matrix, form validation, draft assembly, and audit logging.

## Tasks

- [ ] 1. Define data models and types
  - [x] 1.1 Create type definitions for ReconciliationType, ReconciliationCategory, PropertyVisibility, PropertiesFormValues, PropertiesConfig, PropertiesHITLTPayload, CashProofFormula, PiiEncryptionConfig, RegulatoryFlag
    - Add to `src/types/` following existing patterns
    - Include ValidationResult type with field-level errors
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 10.1_

- [ ] 2. Implement RecTypeVisibilityMatrix
  - [x] 2.1 Implement `getVisibleFields` pure function
    - Map rec type code to category via `resolveCategory`
    - Return complete PropertyVisibility with conditional fields (PII for D29, intraday for C_CASH+MT942/camt.052, quantity/rate for D_FX/D_SECURITIES, cash proof for C_CASH)
    - File: `src/engine/rec-type-visibility-matrix.ts`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8_

  - [x] 2.2 Write property test: Visibility matrix totality
    - **Property 1: Visibility matrix totality**
    - **Validates: Requirement 1.1**

  - [x] 2.3 Write property test: PII encryption visibility biconditional
    - **Property 2: PII encryption visibility biconditional**
    - **Validates: Requirements 1.2, 7.1, 7.2**

  - [x] 2.4 Write property test: Cash proof formula visibility biconditional
    - **Property 3: Cash proof formula visibility biconditional**
    - **Validates: Requirements 1.3, 2.4**

  - [x] 2.5 Write property test: Intraday proofing visibility biconditional
    - **Property 4: Intraday proofing visibility biconditional**
    - **Validates: Requirements 1.4, 8.1, 8.2**

  - [x] 2.6 Write property test: Quantity/rate tolerance visibility and type mapping
    - **Property 5: Quantity/rate tolerance visibility and type mapping**
    - **Validates: Requirements 1.5, 1.6, 1.7, 5.4, 5.5**

- [ ] 3. Implement write-off suggestion inference
  - [x] 3.1 Implement `inferWriteOffSuggestion` function
    - Returns true for C_CASH and D1/D3/D4, false for D_SECURITIES and D_SANCTIONS
    - File: `src/engine/rec-type-visibility-matrix.ts`
    - _Requirements: 4.1, 4.2_

  - [x] 3.2 Write property test: Write-off suggestion correctness
    - **Property 7: Write-off suggestion correctness**
    - **Validates: Requirements 4.1, 4.2**

- [ ] 4. Implement form validation and suggestion builder
  - [x] 4.1 Implement `validatePropertiesForm` function
    - Enforce: threshold > 0 when write-offs enabled, tolerances >= 0, PII non-null when visible, quantity/rate non-null when visible
    - Return field-level errors
    - File: `src/engine/properties-validation.ts`
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_

  - [x] 4.2 Implement `buildPropertySuggestions` function
    - Safe defaults: amountTolerance=0, dateTolerance=0, intradayProofingEnabled=true when visible
    - Non-visible fields set to null
    - File: `src/engine/properties-validation.ts`
    - _Requirements: 5.2, 5.3, 8.3_

  - [x] 4.3 Write property test: Form validation correctness
    - **Property 9: Form validation correctness**
    - **Validates: Requirements 4.3, 4.4, 5.6, 7.3, 7.4, 11.1, 11.2, 11.3, 11.4, 11.5**

  - [x] 4.4 Write property test: Safe default suggestions
    - **Property 8: Safe default suggestions**
    - **Validates: Requirements 5.2, 5.3, 8.3**

- [ ] 5. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Implement cash proof formula auto-configuration
  - [x] 6.1 Implement `computeCashProofFormula` function
    - Derive formula from upstream balance indicators and inferred roles
    - Only invoked for C_CASH category
    - File: `src/engine/properties-configurator.ts`
    - _Requirements: 2.4_

- [ ] 7. Implement PropertiesConfigurator step executor
  - [x] 7.1 Implement `PropertiesConfigurator` class extending StepExecutor
    - Register as step 7 executor
    - Execute existing validation logic (7.1–7.3), then property configuration (7.4–7.14)
    - Handle re-execution path after HITL-T resolution (wizard form → settings summary → draft assembly)
    - File: `src/engine/properties-configurator.ts`
    - _Requirements: 2.1, 2.2, 2.3, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10_

  - [x] 7.2 Register Gate A condition for unknown rec type
    - Trigger HALT when rec type code is unrecognized
    - _Requirements: 1.9, 13.1_

  - [x] 7.3 Register Gate B condition for wizard form HITL-T pause
    - Generate PropertiesHITLTPayload with visibility, suggestions, upstream context
    - _Requirements: 2.5, 2.6, 3.2, 3.7_

  - [x] 7.4 Write property test: Unknown rec type triggers HALT
    - **Property 6: Unknown rec type triggers HALT**
    - **Validates: Requirements 1.9, 13.1**

  - [x] 7.5 Write property test: HITL-T payload completeness
    - **Property 13: HITL-T payload completeness**
    - **Validates: Requirements 2.5, 3.2, 3.7**

- [ ] 8. Implement PreMatchConfigDraft assembly
  - [x] 8.1 Implement `assemblePreMatchConfigDraft` function
    - Include propertiesConfig section with all resolved values
    - Set status to DRAFT_PRE_MATCH, ensure enabledRules.length > 0
    - File: `src/engine/properties-configurator.ts`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_

  - [x] 8.2 Write property test: Draft assembly round-trip
    - **Property 10: Draft assembly round-trip**
    - **Validates: Requirements 10.1, 10.5**

  - [x] 8.3 Write property test: Draft invariants
    - **Property 11: Draft invariants**
    - **Validates: Requirements 10.2, 10.3**

- [ ] 9. Implement audit logging for property decisions
  - [x] 9.1 Add `logPropertyDecision` and `logSettingsConfirmation` functions to audit-logger
    - Log operator identity, timestamp, submitted values, regulatory flags, golden source
    - Retrievable by Ingestion ID
    - File: `src/services/audit-logger.ts`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6_

  - [x] 9.2 Write property test: Audit logging completeness
    - **Property 12: Audit logging completeness**
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6**

- [ ] 10. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 11. Implement API endpoint for properties form submission
  - [x] 11.1 Add `handleResolvePropertiesForm` route handler
    - Validate form values server-side via `validatePropertiesForm`
    - Return 400 with field-level errors on invalid submission
    - On valid submission, resolve HITL-T and trigger re-execution
    - File: `src/api/routes.ts`
    - _Requirements: 11.5, 11.6, 13.4_

  - [x] 11.2 Add `handleConfirmSettingsSummary` route handler
    - Accept confirmation, resolve second HITL-T pause
    - File: `src/api/routes.ts`
    - _Requirements: 9.2, 9.3, 9.4_

- [ ] 12. Implement PropertiesWizardForm frontend component
  - [x] 12.1 Create PropertiesWizardForm component
    - Render only fields where visibility is true
    - Pre-populate with agent suggestions
    - Conditionally show/hide write-off threshold based on writeOffsEnabled toggle
    - Display upstream context (detected format, inferred roles, balance indicators)
    - Disable submit until validatePropertiesForm returns valid
    - File: `src/components/agent/PropertiesWizardForm/PropertiesWizardForm.jsx`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 5.1, 5.4, 5.5, 6.1, 6.2, 6.3, 6.4, 7.1, 7.2, 8.1_

  - [x] 12.2 Create PropertiesWizardForm.module.css
    - Style using CSS Modules following existing patterns
    - _Requirements: 3.1_

  - [x] 12.3 Write property test: Wizard form renders only visible fields
    - **Property 14: Wizard form renders only visible fields**
    - **Validates: Requirements 3.1, 5.1, 6.1, 6.3**

  - [x] 12.4 Write property test: Submit disabled until valid
    - **Property 15: Submit disabled until valid**
    - **Validates: Requirements 3.3, 9.3**

- [ ] 13. Implement settings summary confirmation view
  - [x] 13.1 Create SettingsSummaryConfirm component
    - Display all resolved property values, enabled rules, rec type
    - Require explicit confirm button click before draft assembly
    - File: `src/components/agent/SettingsSummaryConfirm/SettingsSummaryConfirm.jsx`
    - _Requirements: 9.1, 9.2, 9.3, 9.4_

  - [x] 13.2 Create SettingsSummaryConfirm.module.css
    - _Requirements: 9.1_

- [ ] 14. Integrate with existing HITLReviewPanel
  - [x] 14.1 Add case for properties wizard in HITLReviewPanel switch
    - Route step 7 properties HITL-T to PropertiesWizardForm or SettingsSummaryConfirm based on payload type
    - File: `src/components/agent/HITLReviewPanel/HITLReviewPanel.jsx`
    - _Requirements: 2.6, 2.8, 3.1_

- [ ] 15. Wire PropertiesConfigurator into orchestrator
  - [x] 15.1 Register PropertiesConfigurator as step 7 executor
    - Replace or extend existing step 7 registration
    - Ensure gate evaluator config includes new Gate A/B conditions
    - _Requirements: 2.1, 13.1, 13.2_

  - [x] 15.2 Write unit tests for end-to-end step 7 flow
    - Test: validation logic → properties wizard HITL-T → summary confirmation → draft assembly
    - Test: unknown rec type → HALT
    - Test: missing upstream outputs → retry → HALT
    - _Requirements: 2.1, 2.10, 13.1, 13.2_

- [ ] 16. Final checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Property tests use fast-check and validate universal correctness properties from the design
- The design uses TypeScript throughout — all implementations in TypeScript
- Frontend components use React 18 with CSS Modules (no Tailwind, no component libraries)
