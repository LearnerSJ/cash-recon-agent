# Requirements Document — Step 7 Properties & Workflow Configuration

## Introduction

This document specifies the requirements for extending Step 7 (Validation Setup) to include property and workflow configuration decisions driven by reconciliation type. The extension adds micro-steps 7.4–7.14 covering write-offs, tolerances, record editing, regulatory flags, golden source designation, PII encryption, intraday proofing, and cash proof formula configuration. A wizard-style HITL-T interaction presents only fields relevant to the detected rec type, pre-populated with agent suggestions. The final output is a sealed PreMatchConfigDraft with a propertiesConfig section.

## Glossary

- **Properties_Configurator**: The step executor component orchestrating micro-steps 7.1–7.14 within Step 7. Extends the existing Validation_Configurator.
- **RecType_Visibility_Matrix**: A deterministic lookup component that maps a reconciliation type code to the set of visible and required property fields for the wizard form. No LLM is used.
- **Properties_Wizard_Form**: The React component rendering the wizard-style HITL-T form within the existing HITL-T panel, showing only fields relevant to the detected reconciliation type.
- **Reconciliation_Type**: A classification code (C1–C8 for Air Cash, D1–D29 for Air Data) that determines which property fields are visible and which defaults apply.
- **ReconciliationCategory**: One of C_CASH, D_FX_PAYMENTS, D_SECURITIES, D_GL_INTERSYSTEM, or D_SANCTIONS, derived from the reconciliation type code.
- **PropertyVisibility**: The output of the RecType_Visibility_Matrix specifying which form fields are visible, required, and conditionally shown.
- **PropertiesFormValues**: The structured object containing all property decisions submitted by the operator via the wizard form.
- **PropertiesConfig**: The section added to PreMatchConfigDraft containing all resolved property values (write-offs, tolerances, record editing, regulatory flags, golden source, PII encryption, intraday proofing, cash proof formula).
- **Settings_Summary**: A confirmation screen presented after form submission showing all property decisions for final operator approval before the draft is sealed.
- **Cash_Proof_Formula**: A deterministic formula (opening + credits - debits = closing) auto-configured for C_CASH reconciliation types from upstream balance indicators.
- **Write_Off_Threshold**: A monetary threshold above which unmatched items require manual review rather than automatic write-off.
- **Golden_Source**: The designation of LEFT or RIGHT feed as the authoritative data source for reconciliation discrepancies.

---

## Requirements

### Requirement 1: Reconciliation Type Visibility Matrix

**User Story:** As a data operations engineer, I want the system to determine which property fields are relevant based on the reconciliation type, so that I only see and configure fields applicable to my specific reconciliation scenario.

#### Acceptance Criteria

1. WHEN the Properties_Configurator receives a reconciliation type code, THE RecType_Visibility_Matrix SHALL return a complete PropertyVisibility object with all fields defined (no undefined values).
2. THE RecType_Visibility_Matrix SHALL set `piiEncryption.visible` to true if and only if the reconciliation type code is D29.
3. THE RecType_Visibility_Matrix SHALL set `cashProofFormula.visible` to true if and only if the reconciliation category is C_CASH.
4. THE RecType_Visibility_Matrix SHALL set `intradayProofing.visible` to true if and only if the reconciliation category is C_CASH AND the detected format from Step 2 is MT942 or camt.052.
5. THE RecType_Visibility_Matrix SHALL set `quantityRateTolerance.visible` to true if and only if the reconciliation category is D_FX_PAYMENTS or D_SECURITIES.
6. WHEN the reconciliation category is D_FX_PAYMENTS, THE RecType_Visibility_Matrix SHALL set `quantityRateTolerance.toleranceType` to 'rate'.
7. WHEN the reconciliation category is D_SECURITIES, THE RecType_Visibility_Matrix SHALL set `quantityRateTolerance.toleranceType` to 'quantity'.
8. THE RecType_Visibility_Matrix SHALL execute as a pure function with no side effects, no I/O, and no LLM invocation.
9. IF the reconciliation type code does not match any known category mapping, THEN THE Properties_Configurator SHALL trigger Gate A HALT with a descriptive reason indicating the unrecognized code.

---

### Requirement 2: Properties Configurator Orchestration

**User Story:** As a data operations engineer, I want the system to orchestrate property configuration decisions in a structured sequence after validation rules are set, so that all required property decisions are captured before the draft is sealed.

#### Acceptance Criteria

1. WHEN a DefaultsApplied event is received, THE Properties_Configurator SHALL execute micro-steps 7.1–7.3 (existing validation logic) before proceeding to property configuration.
2. WHEN micro-steps 7.1–7.3 complete and Gate A does not trip, THE Properties_Configurator SHALL resolve the reconciliation type from upstream step outputs.
3. WHEN the reconciliation type is resolved, THE Properties_Configurator SHALL invoke the RecType_Visibility_Matrix to determine visible fields.
4. WHEN the reconciliation category is C_CASH, THE Properties_Configurator SHALL auto-configure the cash proof formula from upstream balance indicators without requiring operator input (micro-step 7.4).
5. THE Properties_Configurator SHALL generate a wizard-form HITL-T payload containing the visibility set, agent suggestions, and upstream context (micro-steps 7.5–7.12).
6. THE Properties_Configurator SHALL pause execution (Gate B PAUSE) to present the wizard form to the operator.
7. WHEN the operator submits the wizard form, THE Properties_Configurator SHALL generate a settings summary for final confirmation (micro-step 7.13).
8. THE Properties_Configurator SHALL pause execution a second time (Gate B PAUSE) to present the settings summary for operator confirmation.
9. WHEN the operator confirms the settings summary, THE Properties_Configurator SHALL assemble and persist the PreMatchConfigDraft with the propertiesConfig section (micro-step 7.14).
10. IF upstream step outputs (Step 2 format detection or Step 5 selectiveness results) are not available, THEN THE Properties_Configurator SHALL retry up to 3 times before triggering Gate A HALT for operator investigation.

---

### Requirement 3: Wizard-Form HITL-T Interaction

**User Story:** As a data operations engineer, I want a single wizard form showing only the property fields relevant to my reconciliation type with agent-suggested defaults, so that I can efficiently configure all required properties in one interaction.

#### Acceptance Criteria

1. WHEN the Properties_Configurator pauses for the wizard form, THE Properties_Wizard_Form SHALL render only fields where `PropertyVisibility` indicates `visible: true`.
2. THE Properties_Wizard_Form SHALL pre-populate all visible fields with agent-suggested default values from the Properties_Configurator.
3. THE Properties_Wizard_Form SHALL disable the submit button until all required visible fields have valid values.
4. WHEN `writeOffsEnabled` is set to true by the operator, THE Properties_Wizard_Form SHALL show the write-off threshold field as required.
5. WHEN `writeOffsEnabled` is set to false, THE Properties_Wizard_Form SHALL hide the write-off threshold field.
6. THE Properties_Wizard_Form SHALL emit a structured resolution containing all property values when the operator submits.
7. THE Properties_Wizard_Form SHALL display upstream context (detected format, inferred roles, balance indicators) for operator reference.

---

### Requirement 4: Write-Off Configuration

**User Story:** As a data operations engineer, I want to configure write-off settings appropriate to my reconciliation type, so that unmatched items below a threshold can be automatically resolved.

#### Acceptance Criteria

1. THE Properties_Configurator SHALL suggest write-offs enabled for C_CASH (C1–C8) and D_FX_PAYMENTS codes D1, D3, and D4.
2. THE Properties_Configurator SHALL suggest write-offs disabled for D_SECURITIES (D6–D9, D14–D16) and D_SANCTIONS (D29).
3. WHEN write-offs are enabled, THE Properties_Wizard_Form SHALL require the operator to provide a write-off threshold value greater than zero.
4. IF the operator submits a write-off threshold of zero or negative while write-offs are enabled, THEN THE Properties_Wizard_Form SHALL reject the submission with a field-level error.

---

### Requirement 5: Tolerance Configuration

**User Story:** As a data operations engineer, I want to set amount, date, and quantity/rate tolerances for my reconciliation, so that minor discrepancies within acceptable bounds are handled automatically.

#### Acceptance Criteria

1. THE Properties_Wizard_Form SHALL always display amount tolerance and date tolerance fields for all reconciliation types.
2. THE Properties_Configurator SHALL suggest 0 (exact match) as the default for amount tolerance.
3. THE Properties_Configurator SHALL suggest 0 (same day) as the default for date tolerance.
4. WHEN the reconciliation category is D_FX_PAYMENTS, THE Properties_Wizard_Form SHALL display a rate tolerance field.
5. WHEN the reconciliation category is D_SECURITIES, THE Properties_Wizard_Form SHALL display a quantity tolerance field.
6. IF the operator submits a negative value for any tolerance field, THEN THE Properties_Wizard_Form SHALL reject the submission with a field-level error.

---

### Requirement 6: Record Editing, Regulatory Flags, and Golden Source

**User Story:** As a data operations engineer, I want to configure record editing permissions, regulatory compliance flags, and golden source designation, so that the reconciliation respects operational and compliance constraints.

#### Acceptance Criteria

1. THE Properties_Wizard_Form SHALL display a record editing toggle and editable fields selector for all reconciliation types.
2. THE Properties_Wizard_Form SHALL display regulatory flag checkboxes with flags appropriate to the reconciliation type (CASS_7, CASS_9 for C5; CSDR for D_SECURITIES; EMIR, MIFID_II as applicable).
3. THE Properties_Wizard_Form SHALL display a golden source selector (LEFT or RIGHT) for all reconciliation types.
4. THE Properties_Wizard_Form SHALL treat golden source as a must-confirm field requiring explicit operator selection.

---

### Requirement 7: PII Encryption Configuration

**User Story:** As a data operations engineer handling sanctions reconciliation, I want to configure PII encryption settings, so that personally identifiable information is protected according to policy.

#### Acceptance Criteria

1. WHEN the reconciliation type code is D29, THE Properties_Wizard_Form SHALL display PII encryption configuration fields.
2. WHEN the reconciliation type code is not D29, THE Properties_Wizard_Form SHALL hide PII encryption configuration fields.
3. WHEN PII encryption is visible, THE Properties_Wizard_Form SHALL require the operator to specify encrypted fields and role-based decryption rules.
4. IF the operator submits the form with PII encryption visible but not configured, THEN THE Properties_Wizard_Form SHALL reject the submission with a field-level error.
5. THE Properties_Configurator SHALL validate PII encryption configuration server-side regardless of frontend validation.

---

### Requirement 8: Intraday Proofing Configuration

**User Story:** As a data operations engineer handling cash reconciliation with intraday statements, I want to configure intraday proofing, so that interim balance checks are performed when the data format supports it.

#### Acceptance Criteria

1. WHEN the reconciliation category is C_CASH AND the detected format is MT942 or camt.052, THE Properties_Wizard_Form SHALL display the intraday proofing toggle.
2. WHEN the detected format is not MT942 or camt.052, THE Properties_Wizard_Form SHALL hide the intraday proofing toggle regardless of category.
3. THE Properties_Configurator SHALL suggest intraday proofing enabled when the field is visible.

---

### Requirement 9: Settings Summary Confirmation Gate

**User Story:** As a data operations engineer, I want to review a summary of all property decisions before the draft is sealed, so that I can catch errors before the configuration becomes immutable.

#### Acceptance Criteria

1. WHEN the operator submits the wizard form, THE Properties_Configurator SHALL generate a settings summary containing all resolved property values, enabled validation rules, and the reconciliation type.
2. THE Properties_Configurator SHALL present the settings summary as a second HITL-T pause requiring explicit operator confirmation.
3. THE Properties_Configurator SHALL NOT assemble the PreMatchConfigDraft until the operator confirms the settings summary.
4. WHEN the operator confirms the settings summary, THE Properties_Configurator SHALL proceed to assemble and persist the draft.

---

### Requirement 10: Extended PreMatchConfigDraft

**User Story:** As a data operations engineer, I want the final PreMatchConfigDraft to include all property configuration decisions, so that the complete onboarding result is captured in a single reviewable artifact.

#### Acceptance Criteria

1. WHEN the Properties_Configurator assembles the PreMatchConfigDraft, THE draft SHALL include a `propertiesConfig` section containing write-off settings, tolerance values, record editing configuration, regulatory flags, golden source designation, PII encryption settings (if applicable), intraday proofing settings (if applicable), and cash proof formula (if applicable).
2. THE PreMatchConfigDraft SHALL have status DRAFT_PRE_MATCH.
3. THE PreMatchConfigDraft SHALL include at least one enabled validation rule (Gate A invariant from micro-steps 7.1–7.3).
4. THE PreMatchConfigDraft SHALL be immutable after creation; any changes SHALL result in a new version.
5. FOR ALL property values in the assembled draft, the values SHALL match exactly what the operator confirmed in the settings summary.

---

### Requirement 11: Form Validation Rules

**User Story:** As a data operations engineer, I want the system to validate my property inputs before accepting them, so that invalid configurations cannot enter the draft.

#### Acceptance Criteria

1. WHEN write-offs are enabled, THE Properties_Configurator SHALL require write-off threshold to be greater than zero.
2. THE Properties_Configurator SHALL require all tolerance values (amount, date, quantity/rate) to be greater than or equal to zero.
3. WHEN PII encryption is visible (D29), THE Properties_Configurator SHALL require PII encryption configuration to be non-null.
4. WHEN quantity/rate tolerance is visible (D_FX_PAYMENTS or D_SECURITIES), THE Properties_Configurator SHALL require the tolerance value to be provided.
5. IF the frontend submits values that fail validation, THEN THE Properties_Configurator SHALL reject the submission at the API layer with HTTP 400 and field-level error messages.
6. THE Properties_Configurator SHALL validate all form submissions server-side regardless of frontend validation state.

---

### Requirement 12: Audit Logging for Property Decisions

**User Story:** As a compliance officer, I want every property decision to be logged with operator identity and timestamp, so that the full decision history is auditable.

#### Acceptance Criteria

1. WHEN the operator submits the wizard form, THE Properties_Configurator SHALL log an audit entry containing the operator identity, timestamp, and all submitted property values.
2. WHEN the operator confirms the settings summary, THE Properties_Configurator SHALL log an audit entry containing the operator identity, timestamp, and confirmation action.
3. THE Properties_Configurator SHALL log write-off threshold changes with the operator identity who confirmed the value.
4. THE Properties_Configurator SHALL log regulatory flag assignments with the exact flags enabled and the operator who confirmed them.
5. THE Properties_Configurator SHALL log golden source designation with the operator identity.
6. THE Properties_Configurator SHALL make all property decision audit entries retrievable by Ingestion ID.

---

### Requirement 13: Error Handling

**User Story:** As a data operations engineer, I want the system to handle error conditions gracefully during property configuration, so that I can investigate and recover from failures without data loss.

#### Acceptance Criteria

1. IF the reconciliation type code does not match any known category mapping, THEN THE Properties_Configurator SHALL trigger Gate A HALT with context showing the unrecognized code for operator investigation.
2. IF upstream step outputs (Step 2 or Step 5) are unavailable, THEN THE Properties_Configurator SHALL retry up to 3 times before triggering Gate A HALT.
3. WHILE the wizard form remains unresolved, THE Properties_Configurator SHALL keep the pipeline paused indefinitely (no auto-timeout for must-confirm fields).
4. IF the frontend submits invalid form values, THEN THE Properties_Configurator SHALL return HTTP 400 with field-level errors and the form SHALL re-display with error indicators.
5. THE Properties_Configurator SHALL NOT auto-reject or auto-timeout the wizard form; operator notification SHALL occur via existing alerting mechanisms.
