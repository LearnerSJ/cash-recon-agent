# Requirements Document — Agentic AI Cash Onboarding Swimlane (Steps 1–7)

## Introduction

This document is the authoritative, self-contained textual specification for the Agentic AI Cash Onboarding Swimlane pipeline, covering Steps 1 through 7. It replaces the original draw.io swimlane diagram; no external visual reference is required after this document is finalised.

The system is a governed, low-cost, explainable prototype that:
- Uses Claude models via Amazon Bedrock for all AI reasoning
- Mirrors the draw.io swimlane exactly (Steps 1–7)
- Results in a draft pre-match configuration (PreMatchConfigDraft)
- Can later be taken over by engineering without redesign

The pipeline ingests raw data files, detects their format, profiles their schema, discovers accounts, assigns selectiveness, applies configuration defaults, and sets up validation rules. The architecture is a **state machine**: workflow state is external to the LLM, each step executes independently, and LLMs never hold memory across steps.

Each step is gated by up to two quality gates:

- **Gate A (Hard Stop / HITL-R):** A blocking gate. When tripped, the pipeline halts and requires human-in-the-loop review before resumption. The human must act explicitly; no recommendation is provided. These protect against data corruption, duplication, or irreversible actions.
- **Gate B (Confidence / Ambiguity / HITL-T):** A confidence-threshold gate. When the system's confidence score falls below a configured threshold (or ambiguity is detected), the pipeline pauses for human-in-the-loop triage. A recommendation with confidence score and supporting evidence is provided. These protect against silent misclassification.

Every step follows a uniform structure: Step Contract → Inputs/Signals → Gate evaluation → Micro-step execution → Output event → Operability properties.

## Glossary

- **Pipeline**: The end-to-end onboarding workflow comprising Steps 1–7 defined in this document.
- **State_Machine**: The architectural pattern governing the Pipeline. Workflow state is external to the LLM; each step executes independently with explicit state transitions. The LLM never orchestrates the workflow, decides state transitions, or carries long-term memory.
- **Gate_A**: A hard-stop gate (HITL-R) that blocks pipeline progression and requires human review before the step may continue or retry.
- **Gate_B**: A confidence/ambiguity gate (HITL-T) that pauses pipeline progression when a computed confidence score falls below a configured threshold or when ambiguity is detected, requiring human triage.
- **HITL-R**: Human-in-the-loop — Review. A mandatory human review triggered by a hard-stop condition. No recommendation is generated; the human must act explicitly. The action and reason are logged.
- **HITL-T**: Human-in-the-loop — Triage. A human triage triggered by low confidence or ambiguity. A recommendation is generated with confidence score and supporting evidence. The human may approve, edit, or reject. The workflow resumes after explicit human decision.
- **AUTO**: Fully automated execution mode; no human intervention required when all gates pass.
- **Confidence_Threshold**: A configurable numeric boundary (0.0–1.0). Scores at or above the threshold pass Gate_B automatically; scores below trigger HITL-T.
- **Micro-Step**: An atomic, ordered sub-operation within a pipeline step. Micro-steps execute sequentially within their parent step.
- **Step_Contract**: A formal declaration for each step specifying: Step ID, Purpose, Inputs, Deterministic outputs, and whether an LLM is used (and which model).
- **Claude_Haiku**: The lightweight Claude model via Amazon Bedrock used for extraction, classification, and candidate generation tasks.
- **Claude_Sonnet**: The reasoning-capable Claude model via Amazon Bedrock used for reasoning, confidence evaluation, and explanation tasks.
- **PreMatchConfigDraft**: The versioned, immutable output object produced at the end of Step 7 with status DRAFT_PRE_MATCH. JSON-first format; human-reviewable and machine-consumable.
- **Ingestion_Service**: The subsystem responsible for receiving, validating, deduplicating, and registering incoming data files (Step 1). LLM usage: None.
- **Format_Detector**: The subsystem responsible for inspecting file headers, encoding, and structure to classify the file format (Step 2). LLM usage: Claude_Haiku for header/encoding classification; Claude_Sonnet for confidence scoring when ambiguous.
- **Schema_Profiler**: The subsystem responsible for extracting columns, sampling rows, inferring types, and scoring schema completeness (Step 3). LLM usage: Claude_Haiku for type inference from sampled rows; Claude_Sonnet for completeness evaluation.
- **Account_Discoverer**: The subsystem responsible for detecting account keys, scoring cardinality, selecting keys, and resolving merge candidates (Step 4). LLM usage: Claude_Haiku for candidate key detection; Claude_Sonnet for cardinality scoring and ambiguity resolution.
- **Selectiveness_Engine**: The subsystem responsible for counting feeds, detecting balances, inferring roles, and scoring selectiveness confidence (Step 5). LLM usage: Claude_Haiku for feed/balance detection; Claude_Sonnet for role inference and confidence scoring.
- **Defaults_Applicator**: The subsystem responsible for loading templates and applying default configuration values to create a draft (Step 6). LLM usage: None.
- **Validation_Configurator**: The subsystem responsible for detecting balance rows, enabling validation rules, and verifying rule configuration (Step 7). LLM usage: Claude_Haiku for balance row detection; Claude_Sonnet for rule applicability assessment.
- **Ingestion_Screen**: The UI screen displaying upload/ingest status, file metadata, Ingestion ID, and Step 1 completion indicator.
- **Step_Progress_View**: The UI component displaying a stepper for Steps 1–7 with current step highlighted and execution mode (AUTO, HITL-T, HITL-R) indicated.
- **HITL-T_Review_Panel**: The UI panel displayed during HITL-T triage, showing recommendation summary, confidence score, evidence, and Approve/Edit/Reject actions.
- **PreMatch_Review_Screen**: The UI screen displayed after Step 7 completion, showing the PreMatchConfigDraft contents and DRAFT_PRE_MATCH status.
- **Checksum**: A computed hash value used to verify file integrity and detect duplicates.
- **Idempotent**: A property guaranteeing that repeating the same operation produces the same result without side effects.
- **Draft**: A non-production configuration state. Drafts are never activated in production without explicit promotion.

---

## Requirements

### Requirement 1: File Ingestion (Step 1)

**User Story:** As a data operations engineer, I want incoming data files to be received, validated, deduplicated, and registered with a unique identifier, so that only intact, unique files enter the pipeline.

**Step Contract:**
| Field | Value |
|---|---|
| Step ID | Step 1 |
| Purpose | Receive, validate, deduplicate, and register incoming data files |
| Inputs | File arrival event, file size, file checksum |
| Deterministic Outputs | IngestionRegistered event (Ingestion ID, checksum, metadata, processing status) |
| LLM Used | None — purely deterministic |

**Gate A (Hard Stop — HITL-R):** The file is empty, corrupt, or a duplicate of an already-ingested file.

**Gate B (Confidence — HITL-T):** Not applicable for this step.

**Execution Mode:** AUTO when all gates pass; HITL-R when Gate A trips.

**Operability / Prod+:** Idempotent and retry-safe. Re-submitting the same file produces no duplicate records or side effects.

#### Acceptance Criteria

1. WHEN a file arrival event is received, THE Ingestion_Service SHALL poll or receive the file event within the configured polling interval (Micro-Step 1.1).
2. WHEN a file has been received, THE Ingestion_Service SHALL validate that the file is non-empty and structurally intact (Micro-Step 1.2).
3. IF the file is empty or corrupt, THEN THE Ingestion_Service SHALL reject the file, record the rejection reason in the audit log, and halt processing for that file (Gate A — hard stop, HITL-R contract: no recommendation, human must act explicitly, action and reason logged).
4. WHEN the file passes validation, THE Ingestion_Service SHALL compute a checksum for the file (Micro-Step 1.3).
5. WHEN the checksum has been computed, THE Ingestion_Service SHALL compare the checksum against all previously ingested checksums to detect duplicates (Micro-Step 1.4).
6. IF the file checksum matches an already-ingested file, THEN THE Ingestion_Service SHALL reject the file as a duplicate, record the duplicate detection in the audit log, and halt processing for that file (Gate A — hard stop, HITL-R contract).
7. WHEN the file passes deduplication, THE Ingestion_Service SHALL assign a globally unique Ingestion ID to the file (Micro-Step 1.5).
8. WHEN an Ingestion ID has been assigned, THE Ingestion_Service SHALL extract metadata from the file including file name, size, timestamp, and source identifier (Micro-Step 1.6).
9. WHEN metadata extraction is complete, THE Ingestion_Service SHALL write an audit log entry containing the Ingestion ID, checksum, metadata, and processing status (Micro-Step 1.7).
10. WHEN the audit log entry has been written, THE Ingestion_Service SHALL emit an "IngestionRegistered" event containing the Ingestion ID and extracted metadata (Micro-Step 1.8).
11. THE Ingestion_Service SHALL be idempotent: reprocessing the same file with the same checksum SHALL produce no new records, no duplicate events, and no side effects.
12. IF a transient failure occurs during any micro-step, THEN THE Ingestion_Service SHALL retry the failed micro-step up to the configured retry limit before escalating to HITL-R.
13. THE Ingestion_Service SHALL execute all micro-steps without invoking any LLM. All operations in Step 1 SHALL be purely deterministic.

---

### Requirement 2: Format Detection (Step 2)

**User Story:** As a data operations engineer, I want the system to automatically detect the format of an ingested file, so that downstream steps can parse the file correctly.

**Step Contract:**
| Field | Value |
|---|---|
| Step ID | Step 2 |
| Purpose | Inspect file headers, encoding, and structure to classify the file format |
| Inputs | File headers, file encoding (from IngestionRegistered event) |
| Deterministic Outputs | FormatDetected event (Ingestion ID, detected format, encoding, confidence score) |
| LLM Used | Claude_Haiku for header/encoding classification; Claude_Sonnet for confidence scoring when ambiguous |

**Gate A (Hard Stop — HITL-R):** None for this step.

**Gate B (Confidence — HITL-T):** The format detection confidence score is below the configured Confidence_Threshold.

**Execution Mode:** AUTO when Gate B passes; HITL-T when Gate B trips.

**Operability / Prod+:** Confidence score is logged for every classification attempt.

#### Acceptance Criteria

1. WHEN an "IngestionRegistered" event is received, THE Format_Detector SHALL invoke Claude_Haiku with the file headers and encoding as structured evidence input to identify candidate formats (Micro-Step 2.1).
2. WHEN Claude_Haiku returns candidate formats as structured JSON, THE Format_Detector SHALL detect the file encoding (Micro-Step 2.2).
3. WHEN encoding has been detected, THE Format_Detector SHALL identify the structural pattern of the file content (Micro-Step 2.3).
4. WHEN the structural pattern has been identified, THE Format_Detector SHALL score each candidate format with a confidence value between 0.0 and 1.0 (Micro-Step 2.4).
5. IF the highest confidence score is below the Confidence_Threshold, THEN THE Format_Detector SHALL invoke Claude_Sonnet with the candidate list and scores as structured evidence input to produce a refined confidence assessment as structured JSON (Micro-Step 2.4a).
6. WHEN candidate scores have been computed, THE Format_Detector SHALL classify the file as the highest-scoring candidate format (Micro-Step 2.5).
7. WHILE the highest confidence score is at or above the Confidence_Threshold, THE Format_Detector SHALL proceed in AUTO mode and emit a "FormatDetected" event containing the Ingestion ID, detected format, encoding, and confidence score.
8. IF the highest confidence score remains below the Confidence_Threshold after Claude_Sonnet evaluation, THEN THE Format_Detector SHALL pause processing and escalate to HITL-T with the candidate list, scores, recommendation, confidence score, and supporting evidence for human triage (Gate B — HITL-T contract).
9. THE Format_Detector SHALL log the confidence score, selected format, and all candidate scores for every classification attempt regardless of outcome.
10. THE Format_Detector SHALL send only structured evidence as input to Claude models and SHALL accept only structured JSON as output from Claude models.

---

### Requirement 3: Schema Profiling (Step 3)

**User Story:** As a data operations engineer, I want the system to profile the schema of a detected file, so that column types, formats, and completeness are known before downstream processing.

**Step Contract:**
| Field | Value |
|---|---|
| Step ID | Step 3 |
| Purpose | Extract columns, sample rows, infer types, and score schema completeness |
| Inputs | Column definitions, sample rows (from FormatDetected event) |
| Deterministic Outputs | SchemaProfiled event (Ingestion ID, column definitions, inferred types, detected formats, completeness score) |
| LLM Used | Claude_Haiku for type inference from sampled rows; Claude_Sonnet for completeness evaluation |

**Gate A (Hard Stop — HITL-R):** The data cannot be ingested (schema is unreadable or fundamentally incompatible).

**Gate B (Confidence — HITL-T):** Mandatory field completeness score is below the configured Confidence_Threshold.

**Execution Mode:** AUTO when all gates pass; HITL-R when Gate A trips; HITL-T when Gate B trips.

**Operability / Prod+:** A versioned snapshot of the schema profile is persisted for every profiling run.

#### Acceptance Criteria

1. WHEN a "FormatDetected" event is received, THE Schema_Profiler SHALL extract column definitions from the file (Micro-Step 3.1).
2. WHEN columns have been extracted, THE Schema_Profiler SHALL sample a representative set of rows from the file (Micro-Step 3.2).
3. IF column extraction fails or the file structure is unreadable, THEN THE Schema_Profiler SHALL reject the file, record the reason, and halt processing (Gate A — hard stop, HITL-R contract: no recommendation, human must act explicitly).
4. WHEN sample rows have been collected, THE Schema_Profiler SHALL invoke Claude_Haiku with the sampled rows as structured evidence input to infer the data type for each column, receiving structured JSON output (Micro-Step 3.3).
5. WHEN types have been inferred, THE Schema_Profiler SHALL detect date, currency, and numeric formats present in each column (Micro-Step 3.4).
6. WHEN formats have been detected, THE Schema_Profiler SHALL invoke Claude_Sonnet with the column definitions, inferred types, and format data as structured evidence input to evaluate and score the completeness of mandatory fields as a value between 0.0 and 1.0, receiving structured JSON output (Micro-Step 3.5).
7. IF the mandatory field completeness score is below the Confidence_Threshold, THEN THE Schema_Profiler SHALL pause processing and escalate to HITL-T with the completeness report, recommendation, confidence score, and supporting evidence for human triage (Gate B — HITL-T contract).
8. WHILE the mandatory field completeness score is at or above the Confidence_Threshold, THE Schema_Profiler SHALL proceed in AUTO mode and emit a "SchemaProfiled" event containing the Ingestion ID, column definitions, inferred types, detected formats, and completeness score.
9. THE Schema_Profiler SHALL persist a versioned snapshot of the schema profile for every profiling run, including the run timestamp and profile version number.
10. THE Schema_Profiler SHALL send only structured evidence as input to Claude models and SHALL accept only structured JSON as output from Claude models.

---

### Requirement 4: Account Discovery (Step 4)

**User Story:** As a data operations engineer, I want the system to discover account keys in the profiled data and resolve merge candidates, so that records are correctly associated with accounts before downstream processing.

**Step Contract:**
| Field | Value |
|---|---|
| Step ID | Step 4 |
| Purpose | Detect account keys, score cardinality, select keys, and resolve merge candidates |
| Inputs | Account key columns (from SchemaProfiled event) |
| Deterministic Outputs | AccountDiscovered event (Ingestion ID, selected account key, cardinality score, merge resolution details) |
| LLM Used | Claude_Haiku for candidate key detection; Claude_Sonnet for cardinality scoring and ambiguity resolution |

**Gate A (Hard Stop — HITL-R):** No account merge may proceed without explicit human approval.

**Gate B (Confidence — HITL-T):** An ambiguous account key is detected (multiple plausible keys with similar cardinality scores).

**Execution Mode:** AUTO when all gates pass; HITL-R when Gate A trips (merge approval); HITL-T when Gate B trips (ambiguous key).

**Operability / Prod+:** User-centric design; all merge decisions are attributable to a specific user or automated rule.

#### Acceptance Criteria

1. WHEN a "SchemaProfiled" event is received, THE Account_Discoverer SHALL invoke Claude_Haiku with the profiled schema columns as structured evidence input to detect candidate account key columns, receiving structured JSON output (Micro-Step 4.1).
2. WHEN candidate keys have been detected, THE Account_Discoverer SHALL invoke Claude_Sonnet with the candidate keys and column statistics as structured evidence input to score the cardinality of each candidate key, receiving structured JSON output (Micro-Step 4.2).
3. IF multiple candidate keys have similar cardinality scores (ambiguous key), THEN THE Account_Discoverer SHALL pause processing and escalate to HITL-T with the candidate keys, scores, recommendation, confidence score, and supporting evidence for human triage (Gate B — HITL-T contract).
4. WHEN a single key has been selected (either automatically or via HITL-T resolution), THE Account_Discoverer SHALL designate that key as the primary account key (Micro-Step 4.3).
5. WHEN the primary account key has been designated, THE Account_Discoverer SHALL identify records that are candidates for merging with existing accounts (Micro-Step 4.4).
6. IF merge candidates are identified, THEN THE Account_Discoverer SHALL halt the merge operation and require explicit human approval before proceeding (Gate A — hard stop, HITL-R contract: no recommendation, human must act explicitly, action and reason logged).
7. WHEN merge approval has been granted (or no merges are needed), THE Account_Discoverer SHALL emit an "AccountDiscovered" event containing the Ingestion ID, selected account key, cardinality score, and merge resolution details.
8. THE Account_Discoverer SHALL record the identity of the approver for every merge decision in the audit log.
9. THE Account_Discoverer SHALL send only structured evidence as input to Claude models and SHALL accept only structured JSON as output from Claude models.

---

### Requirement 5: Selectiveness Assignment (Step 5)

**User Story:** As a data operations engineer, I want the system to assign selectiveness attributes (feed counts, balance detection, role inference) to discovered accounts, so that downstream configuration reflects the correct data scope.

**Step Contract:**
| Field | Value |
|---|---|
| Step ID | Step 5 |
| Purpose | Count feeds, detect balances, infer roles, and score selectiveness confidence |
| Inputs | Feed definitions, balance indicators (from AccountDiscovered event) |
| Deterministic Outputs | SelectivenessAssigned event (Ingestion ID, feed counts, balance indicators, inferred roles, confidence score) |
| LLM Used | Claude_Haiku for feed/balance detection; Claude_Sonnet for role inference and confidence scoring |

**Gate A (Hard Stop — HITL-R):** None for this step.

**Gate B (Confidence — HITL-T):** The selectiveness confidence score is below the configured Confidence_Threshold.

**Execution Mode:** AUTO when Gate B passes; HITL-T when Gate B trips.

**Operability / Prod+:** All manual overrides to selectiveness assignments are tracked with timestamp and user identity.

#### Acceptance Criteria

1. WHEN an "AccountDiscovered" event is received, THE Selectiveness_Engine SHALL invoke Claude_Haiku with the account data and feed definitions as structured evidence input to count the number of feeds and detect balance indicators, receiving structured JSON output (Micro-Step 5.1–5.2).
2. WHEN feed counts and balance indicators have been determined, THE Selectiveness_Engine SHALL invoke Claude_Sonnet with the feed counts, balance indicators, and feed characteristics as structured evidence input to infer roles for each feed and compute a selectiveness confidence score between 0.0 and 1.0, receiving structured JSON output (Micro-Step 5.3–5.4).
3. IF the selectiveness confidence score is below the Confidence_Threshold, THEN THE Selectiveness_Engine SHALL pause processing and escalate to HITL-T with the inferred roles, confidence score, recommendation, and supporting evidence for human triage (Gate B — HITL-T contract).
4. WHILE the selectiveness confidence score is at or above the Confidence_Threshold, THE Selectiveness_Engine SHALL proceed in AUTO mode and emit a "SelectivenessAssigned" event containing the Ingestion ID, feed counts, balance indicators, inferred roles, and confidence score.
5. WHEN a human operator overrides any selectiveness assignment, THE Selectiveness_Engine SHALL record the override with the original value, new value, operator identity, and timestamp.
6. THE Selectiveness_Engine SHALL send only structured evidence as input to Claude models and SHALL accept only structured JSON as output from Claude models.

---

### Requirement 6: Apply Defaults (Step 6)

**User Story:** As a data operations engineer, I want the system to apply default configuration values from a template to create a draft configuration, so that a baseline configuration exists before validation setup.

**Step Contract:**
| Field | Value |
|---|---|
| Step ID | Step 6 |
| Purpose | Load templates and apply default configuration values to create a draft |
| Inputs | Template identifier, template version (from SelectivenessAssigned event) |
| Deterministic Outputs | DefaultsApplied event (Ingestion ID, template identifier, template version, draft configuration ID) |
| LLM Used | None — purely deterministic |

**Gate A (Hard Stop — HITL-R):** No draft configuration may be activated in production. Draft creation is permitted; production activation is blocked.

**Gate B (Confidence — HITL-T):** Not applicable for this step.

**Execution Mode:** AUTO (Draft mode only).

**Operability / Prod+:** Output is always a draft. Production activation requires a separate, explicit promotion step outside this pipeline scope.

#### Acceptance Criteria

1. WHEN a "SelectivenessAssigned" event is received, THE Defaults_Applicator SHALL load the configuration template identified by the template identifier and version (Micro-Step 6.1).
2. IF the specified template is not found or is invalid, THEN THE Defaults_Applicator SHALL halt processing and escalate to HITL-R with the template identifier and error details (HITL-R contract: no recommendation, human must act explicitly).
3. WHEN the template has been loaded, THE Defaults_Applicator SHALL apply default values from the template to the onboarding configuration, merging them with any values derived from previous steps (Micro-Step 6.2).
4. WHEN defaults have been applied, THE Defaults_Applicator SHALL create a draft configuration record marked with a "DRAFT" status (Micro-Step 6.3).
5. THE Defaults_Applicator SHALL emit a "DefaultsApplied" event containing the Ingestion ID, template identifier, template version, and draft configuration ID.
6. THE Defaults_Applicator SHALL mark every configuration record created in this step with "DRAFT" status. No configuration record from this step SHALL be activated in production (Gate A — hard stop on activation).
7. IF any process attempts to activate a draft configuration in production, THEN THE Defaults_Applicator SHALL block the activation and record the blocked attempt in the audit log.
8. THE Defaults_Applicator SHALL execute all micro-steps without invoking any LLM. All operations in Step 6 SHALL be purely deterministic.

---

### Requirement 7: Validation Setup (Step 7)

**User Story:** As a data operations engineer, I want the system to configure validation rules based on detected balance rows and produce the final PreMatchConfigDraft, so that the onboarding configuration is validated and ready for downstream review.

**Step Contract:**
| Field | Value |
|---|---|
| Step ID | Step 7 |
| Purpose | Detect balance rows, enable validation rules, verify rule configuration, and produce the PreMatchConfigDraft |
| Inputs | Balance rules, balance row indicators (from DefaultsApplied event) |
| Deterministic Outputs | ValidationConfigured event (Ingestion ID, enabled rules, disabled rules, validation pass result); PreMatchConfigDraft object |
| LLM Used | Claude_Haiku for balance row detection; Claude_Sonnet for rule applicability assessment |

**Gate A (Hard Stop — HITL-R):** All validation rules may not be disabled simultaneously. At least one rule must remain active.

**Gate B (Confidence — HITL-T):** A validation rule override is needed (rule applicability is ambiguous).

**Execution Mode:** AUTO when all gates pass; HITL-T when Gate B trips.

**Operability / Prod+:** All validation rule decisions (enabled, disabled, overridden) are logged with policy reference.

#### Acceptance Criteria

1. WHEN a "DefaultsApplied" event is received, THE Validation_Configurator SHALL invoke Claude_Haiku with the draft configuration and balance data as structured evidence input to detect balance rows, receiving structured JSON output (Micro-Step 7.1).
2. WHEN balance rows have been detected, THE Validation_Configurator SHALL invoke Claude_Sonnet with the detected balance rows and available validation rules as structured evidence input to assess rule applicability, receiving structured JSON output (Micro-Step 7.2).
3. WHEN rule applicability has been assessed, THE Validation_Configurator SHALL enable the applicable validation rules based on the assessment (Micro-Step 7.2a).
4. IF the applicability of a validation rule is ambiguous, THEN THE Validation_Configurator SHALL pause processing and escalate to HITL-T with the rule details, ambiguity reason, recommendation, confidence score, and supporting evidence for human triage (Gate B — HITL-T contract).
5. IF an operation would result in all validation rules being disabled, THEN THE Validation_Configurator SHALL block the operation and escalate to HITL-R (Gate A — hard stop, HITL-R contract: no recommendation, human must act explicitly).
6. WHEN all applicable rules have been enabled, THE Validation_Configurator SHALL execute a validation pass against the draft configuration to verify rule coherence (Micro-Step 7.3).
7. WHEN the validation pass completes successfully, THE Validation_Configurator SHALL emit a "ValidationConfigured" event containing the Ingestion ID, list of enabled rules, list of disabled rules, and validation pass result.
8. WHEN the "ValidationConfigured" event has been emitted, THE Validation_Configurator SHALL assemble and persist the PreMatchConfigDraft object (Micro-Step 7.4).
9. THE Validation_Configurator SHALL log every rule decision (enabled, disabled, overridden) with the associated policy reference, operator identity (if human-triggered), and timestamp.
10. THE Validation_Configurator SHALL send only structured evidence as input to Claude models and SHALL accept only structured JSON as output from Claude models.

---

## Cross-Cutting Requirements

### Requirement 8: Pipeline Event Chain Integrity

**User Story:** As a data operations engineer, I want every step to consume the output event of its predecessor and produce its own output event, so that the pipeline maintains a traceable, ordered event chain.

#### Acceptance Criteria

1. THE Pipeline SHALL execute steps in strict sequential order: Step 1 → Step 2 → Step 3 → Step 4 → Step 5 → Step 6 → Step 7.
2. WHEN a step completes successfully, THE Pipeline SHALL emit the designated output event for that step before the next step begins.
3. THE Pipeline SHALL propagate the Ingestion ID assigned in Step 1 through every subsequent step's output event.
4. IF any step halts due to Gate A or Gate B, THEN THE Pipeline SHALL suspend all downstream steps until the gate condition is resolved.

### Requirement 9: Gate Behaviour Consistency

**User Story:** As a data operations engineer, I want all gates to behave consistently across steps, so that I can rely on uniform escalation and resolution procedures.

#### Acceptance Criteria

1. WHEN Gate A (Hard Stop) is triggered in any step, THE Pipeline SHALL halt processing for the affected file and require HITL-R resolution before resumption.
2. WHEN Gate B (Confidence/Ambiguity) is triggered in any step, THE Pipeline SHALL pause processing for the affected file and require HITL-T triage before resumption.
3. THE Pipeline SHALL log every gate trigger with the step number, gate type, trigger reason, and timestamp.
4. WHEN a gate condition is resolved by a human operator, THE Pipeline SHALL record the resolution decision, operator identity, and timestamp before resuming.

### Requirement 10: Auditability and Observability

**User Story:** As a compliance officer, I want every pipeline action, gate trigger, and human decision to be logged, so that the full processing history of any file is auditable.

#### Acceptance Criteria

1. THE Pipeline SHALL maintain an audit log entry for every micro-step execution, including the step number, micro-step number, Ingestion ID, timestamp, and outcome.
2. THE Pipeline SHALL maintain an audit log entry for every gate evaluation, including the gate type, evaluation result, and any associated scores or reasons.
3. THE Pipeline SHALL maintain an audit log entry for every human intervention, including the operator identity, decision made, and timestamp.
4. THE Pipeline SHALL make the complete audit trail for any Ingestion ID retrievable by Ingestion ID.

---

## Architectural Requirements

### Requirement 11: State Machine Architecture

**User Story:** As a systems architect, I want the pipeline to use a state machine architecture where workflow state is external to the LLM, so that each step executes independently, state transitions are explicit, and the system is deterministic and explainable.

#### Acceptance Criteria

1. THE State_Machine SHALL maintain all workflow state externally to any LLM. No LLM invocation SHALL carry conversational context or memory from a previous step.
2. THE State_Machine SHALL execute each pipeline step as an independent unit that receives its inputs from the previous step's output event and produces its own output event.
3. THE State_Machine SHALL define explicit state transitions between steps. The LLM SHALL NOT orchestrate the workflow, decide state transitions, or carry long-term memory.
4. WHEN a step completes, THE State_Machine SHALL persist the step's output state before transitioning to the next step.
5. IF a step fails or is halted by a gate, THEN THE State_Machine SHALL preserve the current state and allow resumption from the halted step after gate resolution, without re-executing prior steps.
6. THE State_Machine SHALL make the current pipeline state (current step, gate status, completion status) queryable at any time.

### Requirement 12: LLM Usage and Cost Control

**User Story:** As a product owner, I want all AI reasoning to use Claude models via Amazon Bedrock with strict cost controls, so that the prototype remains low-cost, governed, and explainable.

#### Acceptance Criteria

1. THE Pipeline SHALL use only Claude models via Amazon Bedrock for all AI reasoning. No other LLM provider or model family SHALL be used.
2. THE Pipeline SHALL use Claude_Haiku for extraction, classification, and candidate generation tasks.
3. THE Pipeline SHALL use Claude_Sonnet for reasoning, confidence evaluation, and explanation tasks.
4. THE Pipeline SHALL invoke at most one Claude model call per micro-step unless the step contract explicitly requires a second call (e.g., Haiku for extraction followed by Sonnet for confidence scoring).
5. THE Pipeline SHALL NOT maintain conversational context across steps. Each LLM invocation SHALL be stateless and self-contained.
6. THE Pipeline SHALL send only structured evidence as input to Claude models. Free-form or conversational prompts SHALL NOT be used.
7. THE Pipeline SHALL require all Claude model outputs to be structured JSON. Unstructured or free-form text outputs SHALL NOT be accepted.
8. THE Pipeline SHALL NOT allow any Claude model to orchestrate the workflow, decide state transitions, or carry long-term memory.
9. Step 1 (Ingestion) and Step 6 (Apply Defaults) SHALL NOT invoke any LLM. All operations in these steps SHALL be purely deterministic.

### Requirement 13: HITL-T Contract

**User Story:** As a data operations engineer, I want HITL-T (triage) interactions to always include a recommendation with confidence score and supporting evidence, so that I can make informed decisions efficiently.

#### Acceptance Criteria

1. WHEN Gate B triggers HITL-T in any step, THE Pipeline SHALL generate a recommendation for the human operator.
2. WHEN Gate B triggers HITL-T in any step, THE Pipeline SHALL include a confidence score (0.0–1.0) with the recommendation.
3. WHEN Gate B triggers HITL-T in any step, THE Pipeline SHALL include the supporting evidence used to generate the recommendation.
4. WHEN Gate B triggers HITL-T in any step, THE Pipeline SHALL wait for an explicit human decision before resuming the workflow. The available actions SHALL be: Approve, Edit, or Reject.
5. WHEN the human operator provides a decision, THE Pipeline SHALL record the decision, operator identity, and timestamp, and resume the workflow accordingly.

### Requirement 14: HITL-R Contract

**User Story:** As a data operations engineer, I want HITL-R (review) interactions to require explicit human action without system recommendations, so that critical decisions are fully human-driven.

#### Acceptance Criteria

1. WHEN Gate A triggers HITL-R in any step, THE Pipeline SHALL NOT generate a recommendation. The human operator must act explicitly.
2. WHEN Gate A triggers HITL-R in any step, THE Pipeline SHALL present the relevant data and context to the human operator without suggesting a course of action.
3. WHEN the human operator provides an action, THE Pipeline SHALL record the action, the reason provided by the operator, operator identity, and timestamp.
4. WHEN the human operator's action has been recorded, THE Pipeline SHALL resume the workflow based on the operator's explicit decision.

### Requirement 15: PreMatchConfigDraft Output

**User Story:** As a data operations engineer, I want Step 7 to produce a versioned, immutable PreMatchConfigDraft object, so that the onboarding result is reviewable, auditable, and ready for downstream handoff.

#### Acceptance Criteria

1. WHEN Step 7 completes successfully, THE Validation_Configurator SHALL produce a PreMatchConfigDraft object with status set to DRAFT_PRE_MATCH.
2. THE PreMatchConfigDraft SHALL be in JSON-first format that is both human-reviewable and machine-consumable.
3. THE PreMatchConfigDraft SHALL be versioned and immutable. Once created, the PreMatchConfigDraft SHALL NOT be modified; any changes SHALL result in a new version.
4. THE PreMatchConfigDraft SHALL include the following sections: data format understanding, schema profile, account discovery results, sidedness model, balance handling configuration, enabled validations, and confidence and audit metadata.
5. THE PreMatchConfigDraft SHALL NOT include: tolerances, write-offs, match rules, or activation flags. These are out of scope for Steps 1–7.
6. THE PreMatchConfigDraft SHALL include the Ingestion ID, a version identifier, a creation timestamp, and the identity of the pipeline run that produced the draft.
7. THE PreMatchConfigDraft SHALL be retrievable by Ingestion ID and by version identifier.

---

## UI/UX Requirements

### Requirement 16: Ingestion Screen

**User Story:** As a data operations engineer, I want an ingestion screen that shows upload/ingest status, file metadata, Ingestion ID, and Step 1 completion indicator, so that I can confirm file intake before the pipeline proceeds.

#### Acceptance Criteria

1. THE Ingestion_Screen SHALL display the current upload and ingest status for each file submitted to the pipeline.
2. THE Ingestion_Screen SHALL display file metadata including file name, size, timestamp, and source identifier.
3. WHEN Step 1 completes successfully, THE Ingestion_Screen SHALL display the assigned Ingestion ID.
4. THE Ingestion_Screen SHALL display a Step 1 completion indicator that reflects the current processing state (in progress, completed, or failed).

### Requirement 17: Step Progress View

**User Story:** As a data operations engineer, I want a step progress view showing Steps 1–7 with the current step highlighted and execution mode indicated, so that I can track pipeline progress at a glance.

#### Acceptance Criteria

1. THE Step_Progress_View SHALL display a vertical or horizontal stepper showing all seven steps (Steps 1–7).
2. THE Step_Progress_View SHALL highlight the current active step.
3. THE Step_Progress_View SHALL visibly indicate the execution mode for each step: AUTO, HITL-T, or HITL-R.
4. WHEN a step completes, THE Step_Progress_View SHALL update the step status to reflect completion.
5. WHEN a gate is triggered, THE Step_Progress_View SHALL update the step status to reflect the paused or halted state and the gate type.

### Requirement 18: HITL-T Review Panel

**User Story:** As a data operations engineer, I want a HITL-T review panel that shows the recommendation summary, confidence score, evidence used, and action buttons, so that I can make triage decisions efficiently.

#### Acceptance Criteria

1. WHEN HITL-T is triggered, THE HITL-T_Review_Panel SHALL display the recommendation summary generated by the pipeline.
2. THE HITL-T_Review_Panel SHALL display the confidence score associated with the recommendation.
3. THE HITL-T_Review_Panel SHALL display the evidence used to generate the recommendation.
4. THE HITL-T_Review_Panel SHALL provide three action buttons: Approve, Edit, and Reject.
5. WHEN the operator selects an action, THE HITL-T_Review_Panel SHALL submit the decision to the pipeline and update the Step_Progress_View accordingly.

### Requirement 19: Pre-Match Configuration Review Screen

**User Story:** As a data operations engineer, I want a pre-match configuration review screen at Step 7 that displays the schema summary, accounts and sidedness, balance handling, enabled validations, confidence summary, and DRAFT_PRE_MATCH status, so that I can review the complete onboarding result.

#### Acceptance Criteria

1. WHEN Step 7 completes and the PreMatchConfigDraft is produced, THE PreMatch_Review_Screen SHALL display the schema summary.
2. THE PreMatch_Review_Screen SHALL display the discovered accounts and sidedness model.
3. THE PreMatch_Review_Screen SHALL display the balance handling configuration.
4. THE PreMatch_Review_Screen SHALL display the list of enabled validations.
5. THE PreMatch_Review_Screen SHALL display a confidence summary aggregating confidence scores from all steps.
6. THE PreMatch_Review_Screen SHALL display the status as DRAFT_PRE_MATCH.

### Requirement 20: Primary Call-to-Action Buttons

**User Story:** As a data operations engineer, I want clear primary call-to-action buttons throughout the UI, so that I can navigate the pipeline workflow efficiently.

#### Acceptance Criteria

1. WHILE a step is in AUTO mode and completes successfully, THE UI SHALL display a "Continue to Next Step" button.
2. WHEN a gate triggers HITL-T or HITL-R, THE UI SHALL display a "Review Required" button that navigates to the appropriate review panel.
3. WHEN Step 7 completes and the PreMatchConfigDraft is produced, THE UI SHALL display a "Proceed to Mapping (Step 8 – Out of Scope)" button that is visually disabled and labelled as out of scope.

---

## Scope Boundary Requirements

### Requirement 21: Hard Scope Boundaries

**User Story:** As a product owner, I want explicit scope boundaries defined, so that the team builds only what is in scope and defers out-of-scope work.

#### Acceptance Criteria

1. THE Pipeline SHALL implement Steps 1 through 7 only. No step beyond Step 7 SHALL be implemented.
2. THE Pipeline SHALL implement deterministic micro-steps, confidence-based agent reasoning, HITL-T, HITL-R, and draft configuration output as defined in this document.
3. THE Pipeline SHALL NOT implement field mapping (Step 8 or beyond).
4. THE Pipeline SHALL NOT implement matching logic, tolerances, write-offs, go-live activation, or production execution.
5. IF any component references functionality beyond Step 7, THEN THE Pipeline SHALL treat that reference as out of scope and SHALL NOT implement the referenced functionality.
