# Design Document: Step 7 — Properties & Workflow Configuration

## Overview

This design extends the existing Step 7 (Validation Setup) to cover the full "Set Properties / Workflow Configuration" stage from the Reconciliation Type Library. The current Step 7 handles balance-row detection and validation rule enablement (micro-steps 7.1–7.3). This extension adds property configuration decisions (7.4–7.14) driven by the reconciliation type (C1–C8 Air Cash, D1–D29 Air Data), culminating in a sealed PreMatchConfigDraft.

The extension introduces a wizard-style HITL-T interaction that presents only fields relevant to the detected rec type, pre-populated with agent suggestions. The rec-type → visible-fields mapping is a deterministic lookup (no LLM needed). Three disposition categories govern each property: Auto (no interaction), Agent-suggests → confirm (HITL-T pattern), and Must-confirm (blocks until user provides value).

Excluded from this spec: matching logic (strategy, stages, netting, sign convention) and exception management (case fields, priority, escalation, sign-off).

## Architecture

### Extended Step 7 Sub-step Flow

```mermaid
graph TD
    subgraph "Step 7: Properties & Workflow Configuration"
        S7_IN[DefaultsApplied Event] --> MS71[7.1 Detect Balance Rows]
        MS71 --> MS72[7.2 Assess Rule Applicability]
        MS72 --> MS73[7.3 Enable Validation Rules]
        MS73 --> GA_CHECK{Gate A: All rules disabled?}
        GA_CHECK -->|Yes| GA_HALT[HALT → HITL-R]
        GA_CHECK -->|No| MS74[7.4 Auto-configure Cash Proof Formula]
        MS74 --> MS75[7.5 Agent-suggests Write-off Enable]
        MS75 --> MS76[7.6 Must-confirm Write-off Threshold]
        MS76 --> MS77[7.7 Must-confirm Tolerances]
        MS77 --> MS78[7.8 Must-confirm Record Editing]
        MS78 --> MS79[7.9 Must-confirm Regulatory Flags]
        MS79 --> MS710[7.10 Must-confirm Golden Source]
        MS710 --> MS711[7.11 Must-confirm PII Encryption]
        MS711 --> MS712[7.12 Agent-suggests Intraday Proofing]
        MS712 --> MS713[7.13 Settings Summary → Final Confirm]
        MS713 --> MS714[7.14 Assemble PreMatchConfigDraft]
        MS714 --> S7_OUT[PropertiesConfigured Event]
    end
```

### Wizard-Form HITL-T Interaction Model

```mermaid
sequenceDiagram
    participant Engine as Orchestrator
    participant PropConfig as PropertiesConfigurator
    participant Matrix as RecTypeMatrix
    participant UI as Wizard Form (HITL-T)
    participant User as Operator

    Engine->>PropConfig: execute(ingestionId, DefaultsApplied)
    PropConfig->>PropConfig: Run 7.1–7.3 (existing validation logic)
    PropConfig->>Matrix: getVisibleFields(recType)
    Matrix-->>PropConfig: VisibleFieldSet
    PropConfig->>PropConfig: 7.4 Auto-configure cash proof (if C-series)
    PropConfig->>PropConfig: 7.5 Infer write-off suggestion
    PropConfig->>UI: Present wizard form (HITL-T payload)
    Note over UI: Form shows only visible fields<br/>Pre-populated with agent suggestions<br/>Submit disabled until all required fields filled
    UI->>User: Display form
    User->>UI: Fill required fields + submit
    UI->>PropConfig: Resolution (all property values)
    PropConfig->>PropConfig: 7.13 Generate settings summary
    PropConfig->>UI: Present summary (HITL-T confirm)
    User->>UI: Confirm summary
    UI->>PropConfig: Final confirmation
    PropConfig->>PropConfig: 7.14 Assemble PreMatchConfigDraft
    PropConfig->>Engine: PropertiesConfigured event
```

## Components and Interfaces

### Component: RecTypeVisibilityMatrix

Purpose: Deterministic lookup that maps a reconciliation type to the set of visible/required property fields for the wizard form.

```typescript
interface RecTypeVisibilityMatrix {
  getVisibleFields(recType: ReconciliationType): PropertyVisibility;
  getDefaultSuggestions(recType: ReconciliationType, upstreamOutputs: UpstreamOutputs): PropertySuggestions;
}
```

Responsibilities:
- Map rec type to visible property fields (no LLM)
- Determine conditional visibility (PII for D29, intraday for MT942/camt.052, quantity tolerance for securities)
- Provide default suggestion values per rec type

### Component: PropertiesConfigurator

Purpose: Step executor for the extended Step 7. Orchestrates micro-steps 7.1–7.14, generates HITL-T payloads for the wizard form, and assembles the final PreMatchConfigDraft.

```typescript
interface PropertiesConfigurator extends StepExecutor {
  stepNumber: 7;
  execute(ingestionId: string, inputEvent: StepEvent<DefaultsAppliedPayload>): Promise<StepExecutorResult>;
}
```

Responsibilities:
- Execute existing validation logic (7.1–7.3)
- Auto-configure cash proof formula for C-series (7.4)
- Generate wizard-form HITL-T payload with visible fields and suggestions (7.5–7.12)
- Present settings summary for final confirmation (7.13)
- Assemble and persist PreMatchConfigDraft (7.14)

### Component: PropertiesWizardForm (Frontend)

Purpose: React component rendering the wizard-style form within the existing HITL-T panel. Shows only fields relevant to the detected rec type.

```typescript
interface PropertiesWizardFormProps {
  payload: PropertiesHITLTPayload;
  onConfirm: (resolution: { action: HITLAction; editedValue: PropertiesFormValues }) => void;
  onSkip: () => void;
}
```

Responsibilities:
- Render form fields based on visibility set from payload
- Pre-populate agent suggestions
- Conditionally show/hide fields (PII, intraday, quantity tolerance)
- Disable submit until all required fields have values
- Emit structured resolution with all property values

## Data Models

### ReconciliationType

```typescript
type ReconciliationCategory =
  | 'C_CASH'           // C1–C8
  | 'D_FX_PAYMENTS'    // D1–D5
  | 'D_SECURITIES'     // D6–D9, D14–D16
  | 'D_GL_INTERSYSTEM' // D18–D22
  | 'D_SANCTIONS';     // D29

interface ReconciliationType {
  code: string;          // e.g. "C1", "D7", "D29"
  category: ReconciliationCategory;
  name: string;          // e.g. "Air Cash — Nostro"
}
```

### PropertyVisibility

```typescript
interface PropertyVisibility {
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
```

### PropertiesFormValues

```typescript
interface PropertiesFormValues {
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

interface RegulatoryFlag {
  code: string;       // e.g. "CASS_7", "CSDR", "EMIR", "MIFID_II", "COMPLIANCE"
  enabled: boolean;
  applicableRecTypes: string[];
}

interface PiiEncryptionConfig {
  enabled: boolean;
  encryptedFields: string[];
  roleBasedDecryption: { role: string; fields: string[] }[];
}

interface CashProofFormula {
  openingBalance: string;
  closingBalance: string;
  formula: string;   // e.g. "opening + credits - debits = closing"
  sourceFields: Record<string, string>;
}
```

### PropertiesHITLTPayload (extends HITLTriagePayload)

```typescript
interface PropertiesHITLTPayload extends HITLTriagePayload {
  recommendation: {
    summary: string;
    suggestedAction: HITLAction.APPROVE;
    suggestedValue: PropertiesFormValues;
  };
  /** Visibility matrix result for this rec type. */
  visibility: PropertyVisibility;
  /** The detected reconciliation type. */
  recType: ReconciliationType;
  /** Upstream outputs needed for context display. */
  upstreamContext: {
    detectedFormat: string;
    inferredRoles: Array<{ feedId: string; role: string }>;
    balanceIndicators: Array<{ column: string; indicatorType: string }>;
  };
}
```

### Extended PreMatchConfigDraft

```typescript
interface PropertiesConfig {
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
```

Validation Rules:
- `writeOffThreshold` must be > 0 when `writeOffsEnabled` is true
- `amountTolerance` >= 0 (0 = exact match)
- `dateTolerance` >= 0 (0 = same day)
- `quantityRateTolerance` required only for D_FX_PAYMENTS (rate) and D_SECURITIES (quantity)
- `piiEncryption` required only for D29
- `intradayProofing` applicable only when MT942/camt.052 detected AND C_CASH category

## Algorithmic Pseudocode

### Rec-Type Visibility Matrix Lookup

```typescript
function getVisibleFields(recType: ReconciliationType, upstreamOutputs: UpstreamOutputs): PropertyVisibility
```

**Preconditions:**
- `recType` is a valid ReconciliationType with non-empty `code` and valid `category`
- `upstreamOutputs` contains Step 2 format detection and Step 5 selectiveness results

**Postconditions:**
- Returns a PropertyVisibility object with all fields populated
- `piiEncryption.visible` is true if and only if `recType.code === 'D29'`
- `intradayProofing.visible` is true if and only if `recType.category === 'C_CASH'` AND detected format is MT942 or camt.052
- `quantityRateTolerance.visible` is true if and only if category is D_FX_PAYMENTS or D_SECURITIES
- `cashProofFormula.visible` is true if and only if category is C_CASH

**Loop Invariants:** N/A (pure lookup, no loops)

### Main Properties Configuration Algorithm

```typescript
async function executePropertiesConfiguration(
  ingestionId: string,
  inputEvent: StepEvent<DefaultsAppliedPayload>,
): Promise<StepExecutorResult>
```

**Preconditions:**
- Pipeline is in STEP7_EXECUTING state
- inputEvent contains valid DefaultsAppliedPayload with draftConfigurationId
- Rec type is known from upstream step outputs (determined in Steps 2–5)

**Postconditions:**
- If Gate A trips (all validation rules disabled): returns HALT result
- If wizard form submitted and summary confirmed: returns CONTINUE with PropertiesConfigured event
- PreMatchConfigDraft is persisted with all property values from user confirmation
- All property decisions are logged to audit trail

**Algorithm:**

```typescript
// Phase 1: Existing validation logic (unchanged)
const balanceRows = await detectBalanceRows(ingestionId, draftConfig);       // 7.1
const ruleAssessments = await assessRuleApplicability(balanceRows, rules);   // 7.2
const { enabledRules, disabledRules } = enableApplicableRules(ruleAssessments); // 7.3

// Gate A check: all rules disabled?
if (enabledRules.length === 0) {
  return { outputEvent: null, gateResult: { action: 'HALT', gate: GateType.GATE_A, reason: 'All validation rules disabled' } };
}

// Phase 2: Properties configuration
const recType = resolveRecType(ingestionId);  // from upstream step outputs
const visibility = getVisibleFields(recType, upstreamOutputs);

// 7.4: Auto-configure cash proof formula (C-series only, no HITL)
const cashProofFormula = visibility.cashProofFormula.visible
  ? computeCashProofFormula(upstreamOutputs.balanceIndicators, upstreamOutputs.inferredRoles)
  : null;

// 7.5: Infer write-off suggestion
const writeOffSuggestion = inferWriteOffSuggestion(recType);

// Build wizard form payload with all suggestions
const suggestions = buildPropertySuggestions(recType, visibility, cashProofFormula, writeOffSuggestion);
const wizardPayload = generatePropertiesHITLTPayload(ingestionId, visibility, recType, suggestions);

// PAUSE for wizard form (HITL-T) — covers 7.5–7.12
return { outputEvent: null, gateResult: { action: 'PAUSE', gate: GateType.GATE_B, ...wizardPayload } };

// --- After HITL-T resolution (re-execution path) ---

// 7.13: Settings summary confirmation (second HITL-T pause)
const settingsSummary = buildSettingsSummary(resolvedValues, enabledRules, recType);
// PAUSE for summary confirmation

// 7.14: Assemble and persist PreMatchConfigDraft
const draft = assemblePreMatchConfigDraft(ingestionId, resolvedValues, enabledRules, disabledRules);
await persistDraft(draft);

return { outputEvent: buildPropertiesConfiguredEvent(ingestionId, draft), gateResult: undefined };
```

### Write-Off Suggestion Inference

```typescript
function inferWriteOffSuggestion(recType: ReconciliationType): boolean
```

**Preconditions:**
- `recType` is valid with known category

**Postconditions:**
- Returns `true` for C_CASH (C1–C8) and D_FX_PAYMENTS where code is D1, D3, or D4
- Returns `false` for D_SECURITIES (D6–D9, D14–D16) and D_SANCTIONS (D29)
- Returns category-dependent default for D_GL_INTERSYSTEM

**Loop Invariants:** N/A

### Rec-Type Category Resolution

```typescript
function resolveCategory(code: string): ReconciliationCategory
```

**Preconditions:**
- `code` matches pattern /^[CD]\d{1,2}$/

**Postconditions:**
- C1–C8 → 'C_CASH'
- D1–D5 → 'D_FX_PAYMENTS'
- D6–D9, D14–D16 → 'D_SECURITIES'
- D18–D22 → 'D_GL_INTERSYSTEM'
- D29 → 'D_SANCTIONS'

## Key Functions with Formal Specifications

### Function: getVisibleFields()

```typescript
function getVisibleFields(recType: ReconciliationType, upstreamOutputs: UpstreamOutputs): PropertyVisibility
```

**Preconditions:**
- `recType.code` is non-empty and matches a known reconciliation type
- `upstreamOutputs.detectedFormat` is a valid format string from Step 2

**Postconditions:**
- All fields in returned PropertyVisibility are defined (no undefined values)
- Conditional fields correctly reflect rec type and upstream data
- Pure function — no side effects, no I/O

### Function: buildPropertySuggestions()

```typescript
function buildPropertySuggestions(
  recType: ReconciliationType,
  visibility: PropertyVisibility,
  cashProofFormula: CashProofFormula | null,
  writeOffSuggestion: boolean,
): PropertiesFormValues
```

**Preconditions:**
- `visibility` was produced by `getVisibleFields` for the same `recType`
- `cashProofFormula` is non-null only when `visibility.cashProofFormula.visible` is true

**Postconditions:**
- Returns a complete PropertiesFormValues with safe defaults for all visible fields
- `amountTolerance` defaults to 0 (exact match — safe default)
- `dateTolerance` defaults to 0 (same day — safe default)
- `writeOffsEnabled` matches `writeOffSuggestion`
- Non-visible fields are set to null

### Function: validatePropertiesForm()

```typescript
function validatePropertiesForm(values: PropertiesFormValues, visibility: PropertyVisibility): ValidationResult
```

**Preconditions:**
- `values` is a complete PropertiesFormValues object
- `visibility` is the PropertyVisibility for the current rec type

**Postconditions:**
- Returns `{ valid: true }` if and only if all required visible fields have valid values
- Returns `{ valid: false, errors: [...] }` with specific field-level errors otherwise
- `writeOffThreshold` must be > 0 when `writeOffsEnabled` is true
- `piiEncryption` must be non-null when `visibility.piiEncryption.visible` is true
- All tolerance values must be >= 0

**Loop Invariants:**
- For each field checked: all previously validated fields remain valid

### Function: assemblePreMatchConfigDraft()

```typescript
function assemblePreMatchConfigDraft(
  ingestionId: string,
  properties: PropertiesFormValues,
  enabledRules: ValidationRule[],
  disabledRules: ValidationRule[],
): PreMatchConfigDraft
```

**Preconditions:**
- `properties` has passed `validatePropertiesForm` (valid = true)
- `enabledRules.length > 0` (Gate A ensures this)
- All upstream step outputs are available in pipeline state

**Postconditions:**
- Returns a complete PreMatchConfigDraft with status DRAFT_PRE_MATCH
- `propertiesConfig` section contains all resolved property values
- `enabledValidations` reflects the final rule set
- Draft is immutable after creation (new version for changes)

## Example Usage

```typescript
// Example 1: C5 (CASS Cash) — full visibility
const recType: ReconciliationType = { code: 'C5', category: 'C_CASH', name: 'Air Cash — CASS' };
const visibility = getVisibleFields(recType, { detectedFormat: 'MT940', inferredRoles: [...] });
// visibility.cashProofFormula.visible === true
// visibility.regulatoryFlags.promptFlags === ['CASS_7', 'CASS_9']
// visibility.piiEncryption.visible === false
// visibility.intradayProofing.visible === false (MT940 is not MT942/camt.052)

// Example 2: D29 (Sanctions) — PII encryption required
const recType: ReconciliationType = { code: 'D29', category: 'D_SANCTIONS', name: 'Air Data — Sanctions' };
const visibility = getVisibleFields(recType, { detectedFormat: 'CSV', inferredRoles: [...] });
// visibility.piiEncryption.visible === true
// visibility.writeOffsEnable.suggestion === false
// visibility.cashProofFormula.visible === false
// visibility.intradayProofing.visible === false

// Example 3: C1 with MT942 — intraday proofing visible
const recType: ReconciliationType = { code: 'C1', category: 'C_CASH', name: 'Air Cash — Nostro' };
const visibility = getVisibleFields(recType, { detectedFormat: 'MT942', inferredRoles: [...] });
// visibility.intradayProofing.visible === true
// visibility.intradayProofing.detectedFormat === 'MT942'

// Example 4: D7 (Securities Settlement) — quantity tolerance + CSDR
const recType: ReconciliationType = { code: 'D7', category: 'D_SECURITIES', name: 'Air Data — Settlement' };
const visibility = getVisibleFields(recType, { detectedFormat: 'CSV', inferredRoles: [...] });
// visibility.quantityRateTolerance.visible === true
// visibility.quantityRateTolerance.toleranceType === 'quantity'
// visibility.regulatoryFlags.promptFlags === ['CSDR']
// visibility.writeOffsEnable.suggestion === false

// Example 5: Form validation
const values: PropertiesFormValues = {
  writeOffsEnabled: true,
  writeOffThreshold: 0,  // INVALID — must be > 0 when enabled
  amountTolerance: 0,
  dateTolerance: 0,
  // ...
};
const result = validatePropertiesForm(values, visibility);
// result.valid === false
// result.errors === [{ field: 'writeOffThreshold', message: 'Must be > 0 when write-offs enabled' }]
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Visibility matrix totality

*For any* valid reconciliation type code and upstream outputs, `getVisibleFields` SHALL return a PropertyVisibility object with every field defined (no undefined values).

**Validates: Requirement 1.1**

### Property 2: PII encryption visibility biconditional

*For any* reconciliation type r, `getVisibleFields(r, _).piiEncryption.visible === true` if and only if `r.code === 'D29'`.

**Validates: Requirements 1.2, 7.1, 7.2**

### Property 3: Cash proof formula visibility biconditional

*For any* reconciliation type r, `getVisibleFields(r, _).cashProofFormula.visible === true` if and only if `r.category === 'C_CASH'`.

**Validates: Requirements 1.3, 2.4**

### Property 4: Intraday proofing visibility biconditional

*For any* reconciliation type r and upstream format f, `getVisibleFields(r, {detectedFormat: f}).intradayProofing.visible === true` if and only if `r.category === 'C_CASH'` AND `f ∈ {'MT942', 'camt.052'}`.

**Validates: Requirements 1.4, 8.1, 8.2**

### Property 5: Quantity/rate tolerance visibility and type mapping

*For any* reconciliation type r, `getVisibleFields(r, _).quantityRateTolerance.visible === true` if and only if `r.category ∈ {'D_FX_PAYMENTS', 'D_SECURITIES'}`. When visible, `toleranceType === 'rate'` for D_FX_PAYMENTS and `toleranceType === 'quantity'` for D_SECURITIES.

**Validates: Requirements 1.5, 1.6, 1.7, 5.4, 5.5**

### Property 6: Unknown rec type triggers HALT

*For any* string that does not match a known reconciliation type code pattern, the Properties_Configurator SHALL produce a Gate A HALT result with a descriptive reason.

**Validates: Requirements 1.9, 13.1**

### Property 7: Write-off suggestion correctness

*For any* reconciliation type r, `inferWriteOffSuggestion(r)` returns true if and only if `r.category === 'C_CASH'` OR `r.code ∈ {'D1', 'D3', 'D4'}`. It returns false for D_SECURITIES and D_SANCTIONS.

**Validates: Requirements 4.1, 4.2**

### Property 8: Safe default suggestions

*For any* reconciliation type r and visibility v, `buildPropertySuggestions(r, v, ...)` SHALL set `amountTolerance` to 0, `dateTolerance` to 0, and `intradayProofingEnabled` to true when intraday is visible.

**Validates: Requirements 5.2, 5.3, 8.3**

### Property 9: Form validation correctness

*For any* PropertiesFormValues v and PropertyVisibility vis, `validatePropertiesForm(v, vis)` returns `valid: false` if any of: (a) `writeOffsEnabled === true` and `writeOffThreshold <= 0`, (b) any tolerance value < 0, (c) `vis.piiEncryption.visible === true` and `piiEncryption === null`, (d) `vis.quantityRateTolerance.visible === true` and `quantityRateTolerance === null`. Conversely, if none of these conditions hold and all required fields are present, it returns `valid: true`.

**Validates: Requirements 4.3, 4.4, 5.6, 7.3, 7.4, 11.1, 11.2, 11.3, 11.4, 11.5**

### Property 10: Draft assembly round-trip

*For any* valid PropertiesFormValues v that passes validation, `assemblePreMatchConfigDraft(_, v, rules, _).propertiesConfig` SHALL contain values equivalent to v (write-offs, tolerances, record editing, regulatory flags, golden source, PII encryption, intraday proofing, cash proof formula all preserved).

**Validates: Requirements 10.1, 10.5**

### Property 11: Draft invariants

*For any* assembled PreMatchConfigDraft d, `d.status === 'DRAFT_PRE_MATCH'` AND `d.enabledValidations.rules.length > 0`.

**Validates: Requirements 10.2, 10.3**

### Property 12: Audit logging completeness

*For any* property decision submission (wizard form or settings summary confirmation), an audit log entry SHALL exist containing the operator identity, timestamp, and the submitted/confirmed values, and SHALL be retrievable by Ingestion ID.

**Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6**

### Property 13: HITL-T payload completeness

*For any* valid reconciliation type and upstream context, the generated wizard-form HITL-T payload SHALL contain the visibility set, agent suggestions (PropertiesFormValues), and upstream context (detected format, inferred roles, balance indicators).

**Validates: Requirements 2.5, 3.2, 3.7**

### Property 14: Wizard form renders only visible fields

*For any* PropertyVisibility configuration, the Properties_Wizard_Form SHALL render a field if and only if that field's `visible` property is true in the visibility configuration.

**Validates: Requirements 3.1, 5.1, 6.1, 6.3**

### Property 15: Submit disabled until valid

*For any* form state where `validatePropertiesForm(currentValues, visibility).valid === false`, the submit button SHALL be disabled.

**Validates: Requirements 3.3, 9.3**

## Error Handling

### Error Scenario 1: Unknown Reconciliation Type Code

Condition: `recType.code` does not match any known category mapping
Response: Gate A HALT — pipeline cannot proceed without valid rec type
Recovery: HITL-R with context showing the unrecognized code; operator must correct upstream data or manually assign category

### Error Scenario 2: Missing Upstream Outputs

Condition: Step 5 outputs (inferredRoles, balanceIndicators) or Step 2 outputs (detectedFormat) are not available when Step 7 executes
Response: Throw with descriptive error; orchestrator retries up to 3 times
Recovery: If retries exhausted, Gate A HALT for operator investigation

### Error Scenario 3: Wizard Form Timeout

Condition: HITL-T wizard form remains unresolved beyond configured timeout (e.g. 24h)
Response: Pipeline remains paused (no auto-timeout for must-confirm fields)
Recovery: Operator notification via existing alerting; no automatic rejection

### Error Scenario 4: Invalid Form Submission

Condition: Frontend submits values that fail `validatePropertiesForm`
Response: Reject submission at API layer with 400 and field-level errors
Recovery: Frontend re-displays form with error indicators; submit remains disabled

## Testing Strategy

### Unit Testing Approach

- `getVisibleFields`: Test all 5 category groups with representative rec types; verify conditional fields
- `inferWriteOffSuggestion`: Test each category boundary (C8→D1 transition, D5→D6, etc.)
- `validatePropertiesForm`: Test valid/invalid combinations for each conditional rule
- `buildPropertySuggestions`: Verify safe defaults (0 for tolerances, false for write-offs on securities)
- `assemblePreMatchConfigDraft`: Verify all sections populated, status is DRAFT_PRE_MATCH

### Property-Based Testing Approach

Property Test Library: fast-check

- Generate arbitrary ReconciliationType codes and verify visibility matrix is total (no undefined fields)
- Generate arbitrary PropertiesFormValues and verify validation is consistent (valid values always pass, invalid always fail)
- Generate random category assignments and verify write-off suggestion matches the documented matrix
- Verify that for any valid form submission, the assembled draft contains all submitted values unchanged

### Integration Testing Approach

- End-to-end: Ingest a file through Steps 1–6, then verify Step 7 produces correct HITL-T payload for each rec type category
- Verify wizard form resolution flows through to PreMatchConfigDraft persistence
- Verify settings summary confirmation gate blocks draft assembly until confirmed
- Verify audit trail contains entries for all property decisions

## Performance Considerations

- The rec-type visibility matrix is a pure in-memory lookup (O(1)) — no database or LLM call needed
- The wizard form is a single HITL-T interaction covering micro-steps 7.5–7.12, avoiding multiple round-trips
- Cash proof formula computation (7.4) is deterministic from Step 5 outputs — no LLM call
- The settings summary (7.13) is a second HITL-T pause but renders from already-computed values

## Security Considerations

- PII encryption settings (D29 only) must be validated server-side — frontend cannot bypass
- Write-off thresholds are sensitive financial parameters; all changes logged with operator identity
- Regulatory flag assignments are compliance-critical; audit trail must capture the exact flags enabled and the operator who confirmed them
- Golden source designation affects data authority; changes require explicit confirmation (must-confirm disposition)
- Role-based decryption configuration for PII fields must be validated against the organization's role hierarchy

## Dependencies

- Existing: `src/engine/orchestrator.ts`, `src/engine/state-machine.ts`, `src/engine/gate-evaluator.ts`
- Existing: `src/services/hitl-gateway.ts`, `src/services/audit-logger.ts`
- Existing: `src/types/` (enums, pipeline, events, hitl, draft)
- Existing: `src/components/agent/HITLReviewPanel/` (will add new case for properties wizard)
- Existing: `src/components/agent/HITLTCard/` (card wrapper for HITL-T interactions)
- New: Rec Type Library data (static JSON or TypeScript const — no external service)
- No new external dependencies required
