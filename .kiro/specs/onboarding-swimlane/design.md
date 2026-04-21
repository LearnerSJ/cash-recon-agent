# Design Document — Agentic AI Cash Onboarding Swimlane (Steps 1–7)

## Overview

This design document specifies the technical architecture for the Agentic AI Cash Onboarding Swimlane pipeline covering Steps 1 through 7. The system ingests raw data files, detects their format, profiles their schema, discovers accounts, assigns selectiveness, applies configuration defaults, and configures validation rules — producing a versioned, immutable `PreMatchConfigDraft` object.

### Design Principles

1. **State Machine First**: All workflow state is external to the LLM. Each step is an independent execution unit with explicit transitions. The LLM never orchestrates, decides transitions, or carries memory.
2. **Structured I/O Only**: Every Claude invocation receives structured JSON evidence and returns structured JSON. No conversational prompts, no free-form text.
3. **Cost-Controlled AI**: Claude Haiku for extraction/classification (cheap, fast). Claude Sonnet for reasoning/confidence (used only when needed). At most one Claude call per micro-step.
4. **Dual-Gate Governance**: Gate A (HITL-R) for hard stops requiring explicit human action. Gate B (HITL-T) for confidence-threshold triage with recommendations.
5. **Draft-Only Output**: The pipeline produces only draft configurations. Production activation is explicitly out of scope.

### Key Research Findings

- **Amazon Bedrock Claude Models**: Claude 3 Haiku (`anthropic.claude-3-haiku-20240307-v1:0`) for low-latency extraction tasks; Claude 3.5 Sonnet (`anthropic.claude-3-5-sonnet-20241022-v2:0`) for reasoning tasks. Both accessed via the Bedrock `InvokeModel` API with JSON request/response bodies.
- **State Machine**: AWS Step Functions is the natural fit for orchestrating the pipeline steps with explicit state transitions, wait-for-callback patterns (for HITL gates), and built-in retry/error handling. However, a lightweight custom state machine using a state table in DynamoDB is also viable and avoids Step Functions cost at low volume.
- **Persistence**: DynamoDB for workflow state, audit logs, and configuration drafts. S3 for raw file storage and schema snapshots.

---

## Architecture

### High-Level Architecture

The system follows a **step-based state machine** pattern where each pipeline step is an independent processing unit. A central **Workflow Orchestrator** manages state transitions, gate evaluation, and event routing.

```mermaid
graph TB
    subgraph "Client Layer"
        UI[Web UI]
    end

    subgraph "API Layer"
        API[REST API Gateway]
    end

    subgraph "Orchestration Layer"
        WO[Workflow Orchestrator]
        SM[State Machine Engine]
        GE[Gate Evaluator]
    end

    subgraph "Step Executors"
        S1[Step 1: Ingestion Service]
        S2[Step 2: Format Detector]
        S3[Step 3: Schema Profiler]
        S4[Step 4: Account Discoverer]
        S5[Step 5: Selectiveness Engine]
        S6[Step 6: Defaults Applicator]
        S7[Step 7: Validation Configurator]
    end

    subgraph "AI Layer"
        BR[Amazon Bedrock Client]
        HAI[Claude Haiku]
        SON[Claude Sonnet]
    end

    subgraph "Persistence Layer"
        DDB[(DynamoDB)]
        S3B[(S3)]
        AL[Audit Log Store]
    end

    UI --> API
    API --> WO
    WO --> SM
    WO --> GE
    SM --> S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7
    S2 & S3 & S4 & S5 & S7 --> BR
    BR --> HAI
    BR --> SON
    S1 & S2 & S3 & S4 & S5 & S6 & S7 --> DDB
    S1 --> S3B
    S1 & S2 & S3 & S4 & S5 & S6 & S7 --> AL
    GE --> UI
```

### State Machine Definition

The pipeline is modeled as a finite state machine with the following states and transitions:

```mermaid
stateDiagram-v2
    [*] --> FILE_RECEIVED
    FILE_RECEIVED --> STEP1_EXECUTING: Start Ingestion
    STEP1_EXECUTING --> STEP1_GATE_A_HITLR: Gate A tripped (empty/corrupt/duplicate)
    STEP1_EXECUTING --> STEP1_COMPLETED: Gates pass
    STEP1_GATE_A_HITLR --> STEP1_EXECUTING: Human resolves (retry)
    STEP1_GATE_A_HITLR --> PIPELINE_REJECTED: Human resolves (reject)
    STEP1_COMPLETED --> STEP2_EXECUTING: IngestionRegistered event

    STEP2_EXECUTING --> STEP2_GATE_B_HITLT: Gate B tripped (low confidence)
    STEP2_EXECUTING --> STEP2_COMPLETED: Gates pass
    STEP2_GATE_B_HITLT --> STEP2_EXECUTING: Human resolves
    STEP2_COMPLETED --> STEP3_EXECUTING: FormatDetected event

    STEP3_EXECUTING --> STEP3_GATE_A_HITLR: Gate A tripped (unreadable schema)
    STEP3_EXECUTING --> STEP3_GATE_B_HITLT: Gate B tripped (low completeness)
    STEP3_EXECUTING --> STEP3_COMPLETED: Gates pass
    STEP3_GATE_A_HITLR --> STEP3_EXECUTING: Human resolves (retry)
    STEP3_GATE_A_HITLR --> PIPELINE_REJECTED: Human resolves (reject)
    STEP3_GATE_B_HITLT --> STEP3_EXECUTING: Human resolves
    STEP3_COMPLETED --> STEP4_EXECUTING: SchemaProfiled event

    STEP4_EXECUTING --> STEP4_GATE_A_HITLR: Gate A tripped (merge approval)
    STEP4_EXECUTING --> STEP4_GATE_B_HITLT: Gate B tripped (ambiguous key)
    STEP4_EXECUTING --> STEP4_COMPLETED: Gates pass
    STEP4_GATE_A_HITLR --> STEP4_EXECUTING: Human approves merge
    STEP4_GATE_A_HITLR --> PIPELINE_REJECTED: Human rejects merge
    STEP4_GATE_B_HITLT --> STEP4_EXECUTING: Human resolves
    STEP4_COMPLETED --> STEP5_EXECUTING: AccountDiscovered event

    STEP5_EXECUTING --> STEP5_GATE_B_HITLT: Gate B tripped (low confidence)
    STEP5_EXECUTING --> STEP5_COMPLETED: Gates pass
    STEP5_GATE_B_HITLT --> STEP5_EXECUTING: Human resolves
    STEP5_COMPLETED --> STEP6_EXECUTING: SelectivenessAssigned event

    STEP6_EXECUTING --> STEP6_GATE_A_HITLR: Gate A tripped (template not found)
    STEP6_EXECUTING --> STEP6_COMPLETED: Gates pass
    STEP6_GATE_A_HITLR --> STEP6_EXECUTING: Human resolves
    STEP6_COMPLETED --> STEP7_EXECUTING: DefaultsApplied event

    STEP7_EXECUTING --> STEP7_GATE_A_HITLR: Gate A tripped (all rules disabled)
    STEP7_EXECUTING --> STEP7_GATE_B_HITLT: Gate B tripped (ambiguous rule)
    STEP7_EXECUTING --> STEP7_COMPLETED: Gates pass
    STEP7_GATE_A_HITLR --> STEP7_EXECUTING: Human resolves
    STEP7_GATE_B_HITLT --> STEP7_EXECUTING: Human resolves
    STEP7_COMPLETED --> DRAFT_PRODUCED: PreMatchConfigDraft emitted

    DRAFT_PRODUCED --> [*]
    PIPELINE_REJECTED --> [*]
```

#### State Definitions

| State | Description |
|---|---|
| `FILE_RECEIVED` | Initial state. A file arrival event has been detected. |
| `STEP{N}_EXECUTING` | Step N is actively processing its micro-steps. |
| `STEP{N}_GATE_A_HITLR` | Step N is halted at Gate A. Awaiting HITL-R resolution. |
| `STEP{N}_GATE_B_HITLT` | Step N is paused at Gate B. Awaiting HITL-T triage. |
| `STEP{N}_COMPLETED` | Step N has completed successfully and emitted its output event. |
| `PIPELINE_REJECTED` | Terminal state. The file was rejected during processing. |
| `DRAFT_PRODUCED` | Terminal state. The PreMatchConfigDraft has been produced. |

#### Transition Rules

1. A step may only transition to `COMPLETED` if all its gates pass.
2. A gate state (`GATE_A_HITLR` or `GATE_B_HITLT`) may only transition back to `EXECUTING` after explicit human resolution.
3. The next step's `EXECUTING` state is entered only after the previous step's output event is persisted.
4. `PIPELINE_REJECTED` is a terminal state reachable from any `GATE_A_HITLR` state if the human rejects.

#### Gate Evaluation Logic

```
function evaluateGates(step, microStepResults):
    // Gate A: Hard-stop conditions (checked first)
    if step.gateA is defined:
        gateAResult = step.gateA.evaluate(microStepResults)
        if gateAResult.tripped:
            return { action: "HALT", gate: "A", reason: gateAResult.reason }

    // Gate B: Confidence threshold (checked second)
    if step.gateB is defined:
        gateBResult = step.gateB.evaluate(microStepResults)
        if gateBResult.tripped:
            return {
                action: "PAUSE",
                gate: "B",
                reason: gateBResult.reason,
                recommendation: gateBResult.recommendation,
                confidence: gateBResult.confidenceScore,
                evidence: gateBResult.evidence
            }

    return { action: "CONTINUE" }
```

#### Workflow State Persistence

Workflow state is stored in DynamoDB with the following key structure:

| Attribute | Type | Description |
|---|---|---|
| `ingestionId` (PK) | String | Globally unique file identifier |
| `currentState` | String | Current state machine state |
| `currentStep` | Number | Current step number (1–7) |
| `gateStatus` | Map | Gate evaluation results for current step |
| `stepOutputs` | Map | Accumulated output events from completed steps |
| `createdAt` | String (ISO 8601) | Pipeline run creation timestamp |
| `updatedAt` | String (ISO 8601) | Last state transition timestamp |
| `version` | Number | Optimistic locking version counter |


---

## Components and Interfaces

### Component Overview

The system is composed of the following major components:

| Component | Responsibility | LLM Usage |
|---|---|---|
| **Workflow Orchestrator** | Manages state transitions, event routing, gate evaluation | None |
| **Gate Evaluator** | Evaluates Gate A and Gate B conditions per step | None |
| **Ingestion Service** (Step 1) | File receipt, validation, dedup, registration | None (deterministic) |
| **Format Detector** (Step 2) | File format classification | Haiku + Sonnet (conditional) |
| **Schema Profiler** (Step 3) | Column extraction, type inference, completeness scoring | Haiku + Sonnet |
| **Account Discoverer** (Step 4) | Account key detection, cardinality scoring, merge resolution | Haiku + Sonnet |
| **Selectiveness Engine** (Step 5) | Feed counting, balance detection, role inference | Haiku + Sonnet |
| **Defaults Applicator** (Step 6) | Template loading, default value application | None (deterministic) |
| **Validation Configurator** (Step 7) | Balance row detection, rule configuration, PreMatchConfigDraft assembly | Haiku + Sonnet |
| **Bedrock Client** | Wrapper for Amazon Bedrock InvokeModel API | N/A (infrastructure) |
| **Audit Logger** | Structured audit log writes | None |
| **HITL Gateway** | Manages human-in-the-loop interactions | None |

### Step-by-Step Workflow Specification

---

#### Step 1: File Ingestion (Deterministic — No LLM)

**Subsystem:** Ingestion Service

| Micro-Step | Operation | Deterministic? | Claude Model | Input | Output |
|---|---|---|---|---|---|
| 1.1 | Poll/receive file event | Yes | None | File arrival event | Raw file reference |
| 1.2 | Validate file (non-empty, intact) | Yes | None | Raw file | Validation result |
| 1.3 | Compute checksum | Yes | None | Raw file bytes | SHA-256 checksum |
| 1.4 | Deduplicate (compare checksums) | Yes | None | Checksum, checksum index | Dedup result |
| 1.5 | Assign Ingestion ID | Yes | None | — | UUID v4 Ingestion ID |
| 1.6 | Extract metadata | Yes | None | Raw file | File metadata object |
| 1.7 | Write audit log entry | Yes | None | Ingestion ID, checksum, metadata | Audit log record |
| 1.8 | Emit IngestionRegistered event | Yes | None | All above | IngestionRegistered event |

**Gate A Evaluation (after 1.2 and 1.4):**
- Condition: File is empty, corrupt, or checksum matches existing record
- Action: HALT → HITL-R (no recommendation, human must act)

**Gate B:** Not applicable.

**Retry Policy:** Transient failures retry up to 3 times with exponential backoff before escalating to HITL-R.

**Idempotency:** Reprocessing the same file (same checksum) produces no new records or events.

---

#### Step 2: Format Detection (Haiku + Conditional Sonnet)

**Subsystem:** Format Detector

| Micro-Step | Operation | Deterministic? | Claude Model | Structured Input | Structured Output |
|---|---|---|---|---|---|
| 2.1 | Classify candidate formats | No | **Haiku** | `{ "fileHeaders": [...], "encoding": "...", "sampleBytes": "..." }` | `{ "candidates": [{ "format": "...", "indicators": [...] }] }` |
| 2.2 | Detect encoding | Yes | None | Raw file bytes | Encoding identifier |
| 2.3 | Identify structural pattern | Yes | None | File content sample | Structural pattern descriptor |
| 2.4 | Score candidates | Yes | None | Candidates + structural pattern | Scored candidate list |
| 2.4a | Refine confidence (conditional) | No | **Sonnet** | `{ "candidates": [...], "scores": [...], "structuralPattern": "..." }` | `{ "refinedScores": [...], "explanation": "..." }` |
| 2.5 | Select highest-scoring format | Yes | None | Scored candidates | Selected format |

**Gate A:** Not applicable.

**Gate B Evaluation (after 2.4 or 2.4a):**
- Condition: Highest confidence score < `Confidence_Threshold`
- Action: PAUSE → HITL-T (recommendation + confidence + evidence provided)

**LLM Call Budget:** 1 Haiku call (2.1) + conditionally 1 Sonnet call (2.4a) = max 2 calls.

---

#### Step 3: Schema Profiling (Haiku + Sonnet)

**Subsystem:** Schema Profiler

| Micro-Step | Operation | Deterministic? | Claude Model | Structured Input | Structured Output |
|---|---|---|---|---|---|
| 3.1 | Extract column definitions | Yes | None | Parsed file (from format) | Column definition array |
| 3.2 | Sample representative rows | Yes | None | Parsed file | Row sample array |
| 3.3 | Infer column types | No | **Haiku** | `{ "columns": [...], "sampleRows": [...] }` | `{ "inferredTypes": [{ "column": "...", "type": "...", "confidence": 0.0 }] }` |
| 3.4 | Detect date/currency/numeric formats | Yes | None | Column data + inferred types | Format detection results |
| 3.5 | Evaluate completeness | No | **Sonnet** | `{ "columns": [...], "inferredTypes": [...], "formats": [...], "mandatoryFields": [...] }` | `{ "completenessScore": 0.0, "missingFields": [...], "explanation": "..." }` |

**Gate A Evaluation (after 3.1):**
- Condition: Column extraction fails or file structure is unreadable
- Action: HALT → HITL-R

**Gate B Evaluation (after 3.5):**
- Condition: Mandatory field completeness score < `Confidence_Threshold`
- Action: PAUSE → HITL-T

**LLM Call Budget:** 1 Haiku call (3.3) + 1 Sonnet call (3.5) = 2 calls.

**Versioned Snapshot:** A schema profile snapshot is persisted with run timestamp and version number after every profiling run.

---

#### Step 4: Account Discovery (Haiku + Sonnet)

**Subsystem:** Account Discoverer

| Micro-Step | Operation | Deterministic? | Claude Model | Structured Input | Structured Output |
|---|---|---|---|---|---|
| 4.1 | Detect candidate account keys | No | **Haiku** | `{ "schemaColumns": [...], "columnStats": {...} }` | `{ "candidateKeys": [{ "column": "...", "keyIndicators": [...] }] }` |
| 4.2 | Score cardinality | No | **Sonnet** | `{ "candidateKeys": [...], "columnStats": {...}, "rowCount": N }` | `{ "scoredKeys": [{ "column": "...", "cardinalityScore": 0.0, "explanation": "..." }] }` |
| 4.3 | Designate primary key | Yes | None | Scored keys (or HITL-T resolution) | Selected primary key |
| 4.4 | Identify merge candidates | Yes | None | Primary key + existing accounts | Merge candidate list |

**Gate B Evaluation (after 4.2):**
- Condition: Multiple candidate keys with similar cardinality scores (ambiguous)
- Action: PAUSE → HITL-T

**Gate A Evaluation (after 4.4):**
- Condition: Merge candidates identified
- Action: HALT → HITL-R (no recommendation, human must explicitly approve merge)

**LLM Call Budget:** 1 Haiku call (4.1) + 1 Sonnet call (4.2) = 2 calls.

**Audit:** Merge approver identity is recorded for every merge decision.

---

#### Step 5: Selectiveness Assignment (Haiku + Sonnet)

**Subsystem:** Selectiveness Engine

| Micro-Step | Operation | Deterministic? | Claude Model | Structured Input | Structured Output |
|---|---|---|---|---|---|
| 5.1 | Count feeds | No | **Haiku** | `{ "accountData": {...}, "feedDefinitions": [...] }` | `{ "feedCounts": {...}, "balanceIndicators": [...] }` |
| 5.2 | Detect balance indicators | No | **Haiku** | (combined with 5.1) | (combined with 5.1) |
| 5.3 | Infer roles | No | **Sonnet** | `{ "feedCounts": {...}, "balanceIndicators": [...], "feedCharacteristics": [...] }` | `{ "inferredRoles": [...], "confidenceScore": 0.0, "explanation": "..." }` |
| 5.4 | Score selectiveness confidence | No | **Sonnet** | (combined with 5.3) | (combined with 5.3) |

**Gate A:** Not applicable.

**Gate B Evaluation (after 5.3/5.4):**
- Condition: Selectiveness confidence score < `Confidence_Threshold`
- Action: PAUSE → HITL-T

**LLM Call Budget:** 1 Haiku call (5.1+5.2) + 1 Sonnet call (5.3+5.4) = 2 calls.

**Override Tracking:** All manual overrides recorded with original value, new value, operator identity, and timestamp.

---

#### Step 6: Apply Defaults (Deterministic — No LLM)

**Subsystem:** Defaults Applicator

| Micro-Step | Operation | Deterministic? | Claude Model | Input | Output |
|---|---|---|---|---|---|
| 6.1 | Load configuration template | Yes | None | Template ID + version | Template object |
| 6.2 | Apply default values | Yes | None | Template + prior step outputs | Merged configuration |
| 6.3 | Create draft configuration record | Yes | None | Merged configuration | Draft config (status: DRAFT) |

**Gate A Evaluation (after 6.1):**
- Condition: Template not found or invalid
- Action: HALT → HITL-R

**Gate A (Production Activation Guard):**
- Condition: Any attempt to activate a draft in production
- Action: BLOCK + audit log entry

**Gate B:** Not applicable.

**LLM Call Budget:** 0 calls. Purely deterministic.

---

#### Step 7: Validation Setup (Haiku + Sonnet)

**Subsystem:** Validation Configurator

| Micro-Step | Operation | Deterministic? | Claude Model | Structured Input | Structured Output |
|---|---|---|---|---|---|
| 7.1 | Detect balance rows | No | **Haiku** | `{ "draftConfig": {...}, "balanceData": [...] }` | `{ "balanceRows": [...], "detectionConfidence": 0.0 }` |
| 7.2 | Assess rule applicability | No | **Sonnet** | `{ "balanceRows": [...], "availableRules": [...], "draftConfig": {...} }` | `{ "ruleAssessments": [{ "ruleId": "...", "applicable": true/false, "confidence": 0.0, "explanation": "..." }] }` |
| 7.2a | Enable applicable rules | Yes | None | Rule assessments | Enabled/disabled rule lists |
| 7.3 | Execute validation pass | Yes | None | Draft config + enabled rules | Validation pass result |
| 7.4 | Assemble PreMatchConfigDraft | Yes | None | All accumulated step outputs | PreMatchConfigDraft object |

**Gate A Evaluation (after 7.2a):**
- Condition: All validation rules would be disabled
- Action: HALT → HITL-R

**Gate B Evaluation (after 7.2):**
- Condition: Rule applicability is ambiguous
- Action: PAUSE → HITL-T

**LLM Call Budget:** 1 Haiku call (7.1) + 1 Sonnet call (7.2) = 2 calls.

**Audit:** Every rule decision (enabled, disabled, overridden) logged with policy reference.

---

### Deterministic vs. Claude Usage Summary

| Step | Deterministic Micro-Steps | Claude Haiku Micro-Steps | Claude Sonnet Micro-Steps | Max LLM Calls |
|---|---|---|---|---|
| Step 1 | 1.1–1.8 (all) | — | — | 0 |
| Step 2 | 2.2, 2.3, 2.4, 2.5 | 2.1 | 2.4a (conditional) | 1–2 |
| Step 3 | 3.1, 3.2, 3.4 | 3.3 | 3.5 | 2 |
| Step 4 | 4.3, 4.4 | 4.1 | 4.2 | 2 |
| Step 5 | — | 5.1+5.2 | 5.3+5.4 | 2 |
| Step 6 | 6.1–6.3 (all) | — | — | 0 |
| Step 7 | 7.2a, 7.3, 7.4 | 7.1 | 7.2 | 2 |
| **Total** | | | | **8–10** |


### Inter-Step Event Schemas

Each step emits a typed event consumed by the next step. All events share a common envelope.

#### Event Envelope

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "required": ["eventType", "ingestionId", "stepNumber", "timestamp", "payload"],
  "properties": {
    "eventType": { "type": "string", "enum": ["IngestionRegistered", "FormatDetected", "SchemaProfiled", "AccountDiscovered", "SelectivenessAssigned", "DefaultsApplied", "ValidationConfigured"] },
    "ingestionId": { "type": "string", "format": "uuid" },
    "stepNumber": { "type": "integer", "minimum": 1, "maximum": 7 },
    "timestamp": { "type": "string", "format": "date-time" },
    "payload": { "type": "object" }
  }
}
```

#### IngestionRegistered (Step 1 → Step 2)

```json
{
  "eventType": "IngestionRegistered",
  "ingestionId": "uuid",
  "stepNumber": 1,
  "timestamp": "ISO-8601",
  "payload": {
    "checksum": { "type": "string", "description": "SHA-256 hash of the file" },
    "metadata": {
      "type": "object",
      "properties": {
        "fileName": { "type": "string" },
        "fileSize": { "type": "integer", "description": "Size in bytes" },
        "timestamp": { "type": "string", "format": "date-time" },
        "sourceIdentifier": { "type": "string" }
      },
      "required": ["fileName", "fileSize", "timestamp", "sourceIdentifier"]
    },
    "processingStatus": { "type": "string", "enum": ["REGISTERED", "REJECTED"] },
    "fileReference": { "type": "string", "description": "S3 URI to the stored file" }
  }
}
```

#### FormatDetected (Step 2 → Step 3)

```json
{
  "eventType": "FormatDetected",
  "ingestionId": "uuid",
  "stepNumber": 2,
  "timestamp": "ISO-8601",
  "payload": {
    "detectedFormat": { "type": "string", "description": "e.g., CSV, TSV, XLSX, XML, JSON, SWIFT-MT940" },
    "encoding": { "type": "string", "description": "e.g., UTF-8, ISO-8859-1" },
    "confidenceScore": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
    "candidateScores": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "format": { "type": "string" },
          "score": { "type": "number" }
        }
      }
    },
    "fileReference": { "type": "string" }
  }
}
```

#### SchemaProfiled (Step 3 → Step 4)

```json
{
  "eventType": "SchemaProfiled",
  "ingestionId": "uuid",
  "stepNumber": 3,
  "timestamp": "ISO-8601",
  "payload": {
    "columns": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "name": { "type": "string" },
          "inferredType": { "type": "string", "enum": ["STRING", "INTEGER", "DECIMAL", "DATE", "DATETIME", "CURRENCY", "BOOLEAN", "UNKNOWN"] },
          "detectedFormat": { "type": ["string", "null"] },
          "nullable": { "type": "boolean" },
          "sampleValues": { "type": "array", "items": { "type": "string" } }
        }
      }
    },
    "completenessScore": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
    "rowCount": { "type": "integer" },
    "profileVersion": { "type": "integer" },
    "profileTimestamp": { "type": "string", "format": "date-time" }
  }
}
```

#### AccountDiscovered (Step 4 → Step 5)

```json
{
  "eventType": "AccountDiscovered",
  "ingestionId": "uuid",
  "stepNumber": 4,
  "timestamp": "ISO-8601",
  "payload": {
    "selectedAccountKey": { "type": "string", "description": "Column name selected as primary account key" },
    "cardinalityScore": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
    "candidateKeys": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "column": { "type": "string" },
          "cardinalityScore": { "type": "number" }
        }
      }
    },
    "mergeResolution": {
      "type": "object",
      "properties": {
        "mergesIdentified": { "type": "boolean" },
        "mergeCount": { "type": "integer" },
        "approvedBy": { "type": ["string", "null"] },
        "approvedAt": { "type": ["string", "null"], "format": "date-time" }
      }
    }
  }
}
```

#### SelectivenessAssigned (Step 5 → Step 6)

```json
{
  "eventType": "SelectivenessAssigned",
  "ingestionId": "uuid",
  "stepNumber": 5,
  "timestamp": "ISO-8601",
  "payload": {
    "feedCounts": { "type": "object", "additionalProperties": { "type": "integer" } },
    "balanceIndicators": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "column": { "type": "string" },
          "indicatorType": { "type": "string" }
        }
      }
    },
    "inferredRoles": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "feedId": { "type": "string" },
          "role": { "type": "string" },
          "confidence": { "type": "number" }
        }
      }
    },
    "confidenceScore": { "type": "number", "minimum": 0.0, "maximum": 1.0 }
  }
}
```

#### DefaultsApplied (Step 6 → Step 7)

```json
{
  "eventType": "DefaultsApplied",
  "ingestionId": "uuid",
  "stepNumber": 6,
  "timestamp": "ISO-8601",
  "payload": {
    "templateIdentifier": { "type": "string" },
    "templateVersion": { "type": "string" },
    "draftConfigurationId": { "type": "string", "format": "uuid" },
    "draftStatus": { "type": "string", "enum": ["DRAFT"] },
    "appliedDefaults": {
      "type": "object",
      "description": "Key-value map of default configuration values applied"
    }
  }
}
```

#### ValidationConfigured (Step 7 → Terminal)

```json
{
  "eventType": "ValidationConfigured",
  "ingestionId": "uuid",
  "stepNumber": 7,
  "timestamp": "ISO-8601",
  "payload": {
    "enabledRules": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "ruleId": { "type": "string" },
          "ruleName": { "type": "string" },
          "policyReference": { "type": "string" }
        }
      }
    },
    "disabledRules": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "ruleId": { "type": "string" },
          "ruleName": { "type": "string" },
          "reason": { "type": "string" }
        }
      }
    },
    "validationPassResult": { "type": "string", "enum": ["PASS", "FAIL"] },
    "preMatchConfigDraftId": { "type": "string", "format": "uuid" }
  }
}
```

### HITL-T Payload Schema

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "HITLTriagePayload",
  "type": "object",
  "required": ["ingestionId", "stepNumber", "gateType", "recommendation", "confidenceScore", "evidence", "availableActions", "createdAt"],
  "properties": {
    "ingestionId": { "type": "string", "format": "uuid" },
    "stepNumber": { "type": "integer", "minimum": 1, "maximum": 7 },
    "gateType": { "type": "string", "const": "GATE_B" },
    "microStep": { "type": "string", "description": "The micro-step that triggered the gate" },
    "recommendation": {
      "type": "object",
      "properties": {
        "summary": { "type": "string", "description": "Human-readable recommendation" },
        "suggestedAction": { "type": "string", "enum": ["APPROVE", "EDIT", "REJECT"] },
        "suggestedValue": { "type": "object", "description": "The value the system recommends" }
      },
      "required": ["summary", "suggestedAction"]
    },
    "confidenceScore": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
    "evidence": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "type": { "type": "string", "description": "Evidence category" },
          "description": { "type": "string" },
          "data": { "type": "object" }
        },
        "required": ["type", "description"]
      }
    },
    "availableActions": {
      "type": "array",
      "items": { "type": "string", "enum": ["APPROVE", "EDIT", "REJECT"] }
    },
    "createdAt": { "type": "string", "format": "date-time" }
  }
}
```

### HITL-T Resolution Schema

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "HITLTriageResolution",
  "type": "object",
  "required": ["ingestionId", "stepNumber", "action", "operatorId", "resolvedAt"],
  "properties": {
    "ingestionId": { "type": "string", "format": "uuid" },
    "stepNumber": { "type": "integer" },
    "action": { "type": "string", "enum": ["APPROVE", "EDIT", "REJECT"] },
    "editedValue": { "type": "object", "description": "Present only when action is EDIT" },
    "reason": { "type": "string", "description": "Optional operator-provided reason" },
    "operatorId": { "type": "string" },
    "resolvedAt": { "type": "string", "format": "date-time" }
  }
}
```

### HITL-R Payload Schema

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "HITLReviewPayload",
  "type": "object",
  "required": ["ingestionId", "stepNumber", "gateType", "context", "createdAt"],
  "properties": {
    "ingestionId": { "type": "string", "format": "uuid" },
    "stepNumber": { "type": "integer", "minimum": 1, "maximum": 7 },
    "gateType": { "type": "string", "const": "GATE_A" },
    "microStep": { "type": "string" },
    "context": {
      "type": "object",
      "description": "Relevant data and context for the human reviewer. No recommendation is provided.",
      "properties": {
        "triggerReason": { "type": "string" },
        "affectedData": { "type": "object" },
        "stepState": { "type": "object" }
      },
      "required": ["triggerReason"]
    },
    "createdAt": { "type": "string", "format": "date-time" }
  }
}
```

### HITL-R Resolution Schema

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "HITLReviewResolution",
  "type": "object",
  "required": ["ingestionId", "stepNumber", "action", "reason", "operatorId", "resolvedAt"],
  "properties": {
    "ingestionId": { "type": "string", "format": "uuid" },
    "stepNumber": { "type": "integer" },
    "action": { "type": "string", "description": "The explicit action taken by the human operator" },
    "reason": { "type": "string", "description": "Mandatory reason provided by the operator" },
    "operatorId": { "type": "string" },
    "resolvedAt": { "type": "string", "format": "date-time" }
  }
}
```

### Audit Log Schema

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "AuditLogEntry",
  "type": "object",
  "required": ["auditId", "ingestionId", "entryType", "stepNumber", "timestamp"],
  "properties": {
    "auditId": { "type": "string", "format": "uuid", "description": "Unique audit entry identifier" },
    "ingestionId": { "type": "string", "format": "uuid" },
    "entryType": {
      "type": "string",
      "enum": ["MICRO_STEP_EXECUTION", "GATE_EVALUATION", "HUMAN_INTERVENTION", "STATE_TRANSITION", "ERROR", "OVERRIDE"]
    },
    "stepNumber": { "type": "integer", "minimum": 1, "maximum": 7 },
    "microStep": { "type": ["string", "null"], "description": "e.g., '1.2', '3.5'" },
    "outcome": { "type": "string", "description": "Result of the operation" },
    "details": {
      "type": "object",
      "description": "Context-specific details",
      "properties": {
        "gateType": { "type": "string", "enum": ["GATE_A", "GATE_B"] },
        "gateResult": { "type": "string" },
        "confidenceScore": { "type": "number" },
        "operatorId": { "type": "string" },
        "decision": { "type": "string" },
        "reason": { "type": "string" },
        "originalValue": { "type": "object" },
        "newValue": { "type": "object" },
        "policyReference": { "type": "string" },
        "errorMessage": { "type": "string" }
      }
    },
    "timestamp": { "type": "string", "format": "date-time" }
  }
}
```


---

## Data Models

### PreMatchConfigDraft JSON Schema

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "PreMatchConfigDraft",
  "description": "Versioned, immutable output object produced at the end of Step 7. JSON-first format; human-reviewable and machine-consumable.",
  "type": "object",
  "required": [
    "preMatchConfigDraftId",
    "ingestionId",
    "version",
    "status",
    "createdAt",
    "pipelineRunId",
    "dataFormatUnderstanding",
    "schemaProfile",
    "accountDiscovery",
    "sidednessModel",
    "balanceHandling",
    "enabledValidations",
    "confidenceMetadata",
    "auditMetadata"
  ],
  "properties": {
    "preMatchConfigDraftId": {
      "type": "string",
      "format": "uuid",
      "description": "Unique identifier for this draft version"
    },
    "ingestionId": {
      "type": "string",
      "format": "uuid",
      "description": "The Ingestion ID assigned in Step 1"
    },
    "version": {
      "type": "integer",
      "minimum": 1,
      "description": "Monotonically increasing version number. New versions are created; existing versions are never modified."
    },
    "status": {
      "type": "string",
      "enum": ["DRAFT_PRE_MATCH"],
      "description": "Always DRAFT_PRE_MATCH for this pipeline output"
    },
    "createdAt": {
      "type": "string",
      "format": "date-time",
      "description": "ISO 8601 timestamp of draft creation"
    },
    "pipelineRunId": {
      "type": "string",
      "format": "uuid",
      "description": "Identifier of the pipeline run that produced this draft"
    },
    "dataFormatUnderstanding": {
      "type": "object",
      "description": "Output from Step 2: Format Detection",
      "required": ["detectedFormat", "encoding", "confidenceScore"],
      "properties": {
        "detectedFormat": { "type": "string" },
        "encoding": { "type": "string" },
        "confidenceScore": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
        "candidateFormats": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "format": { "type": "string" },
              "score": { "type": "number" }
            }
          }
        }
      }
    },
    "schemaProfile": {
      "type": "object",
      "description": "Output from Step 3: Schema Profiling",
      "required": ["columns", "completenessScore", "profileVersion"],
      "properties": {
        "columns": {
          "type": "array",
          "items": {
            "type": "object",
            "required": ["name", "inferredType"],
            "properties": {
              "name": { "type": "string" },
              "inferredType": { "type": "string" },
              "detectedFormat": { "type": ["string", "null"] },
              "nullable": { "type": "boolean" }
            }
          }
        },
        "completenessScore": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
        "rowCount": { "type": "integer" },
        "profileVersion": { "type": "integer" }
      }
    },
    "accountDiscovery": {
      "type": "object",
      "description": "Output from Step 4: Account Discovery",
      "required": ["selectedAccountKey", "cardinalityScore"],
      "properties": {
        "selectedAccountKey": { "type": "string" },
        "cardinalityScore": { "type": "number", "minimum": 0.0, "maximum": 1.0 },
        "candidateKeys": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "column": { "type": "string" },
              "cardinalityScore": { "type": "number" }
            }
          }
        },
        "mergeResolution": {
          "type": "object",
          "properties": {
            "mergesIdentified": { "type": "boolean" },
            "mergeCount": { "type": "integer" },
            "approvedBy": { "type": ["string", "null"] },
            "approvedAt": { "type": ["string", "null"], "format": "date-time" }
          }
        }
      }
    },
    "sidednessModel": {
      "type": "object",
      "description": "Derived from Step 5: Selectiveness Assignment — describes the feed roles and data flow direction",
      "required": ["feeds"],
      "properties": {
        "feeds": {
          "type": "array",
          "items": {
            "type": "object",
            "required": ["feedId", "role"],
            "properties": {
              "feedId": { "type": "string" },
              "role": { "type": "string", "description": "e.g., SOURCE, TARGET, REFERENCE" },
              "confidence": { "type": "number", "minimum": 0.0, "maximum": 1.0 }
            }
          }
        },
        "feedCount": { "type": "integer" }
      }
    },
    "balanceHandling": {
      "type": "object",
      "description": "Derived from Steps 5 and 7: balance indicators and validation rules related to balances",
      "required": ["balanceIndicators", "balanceRowsDetected"],
      "properties": {
        "balanceIndicators": {
          "type": "array",
          "items": {
            "type": "object",
            "properties": {
              "column": { "type": "string" },
              "indicatorType": { "type": "string" }
            }
          }
        },
        "balanceRowsDetected": { "type": "boolean" },
        "balanceRowCount": { "type": "integer" }
      }
    },
    "enabledValidations": {
      "type": "object",
      "description": "Output from Step 7: Validation Setup",
      "required": ["rules", "validationPassResult"],
      "properties": {
        "rules": {
          "type": "array",
          "items": {
            "type": "object",
            "required": ["ruleId", "ruleName", "enabled"],
            "properties": {
              "ruleId": { "type": "string" },
              "ruleName": { "type": "string" },
              "enabled": { "type": "boolean" },
              "policyReference": { "type": "string" },
              "reason": { "type": "string", "description": "Why the rule was enabled or disabled" }
            }
          }
        },
        "validationPassResult": { "type": "string", "enum": ["PASS", "FAIL"] }
      }
    },
    "confidenceMetadata": {
      "type": "object",
      "description": "Aggregated confidence scores from all steps",
      "required": ["stepConfidenceScores", "overallConfidence"],
      "properties": {
        "stepConfidenceScores": {
          "type": "array",
          "items": {
            "type": "object",
            "required": ["stepNumber", "confidenceScore"],
            "properties": {
              "stepNumber": { "type": "integer" },
              "stepName": { "type": "string" },
              "confidenceScore": { "type": ["number", "null"], "minimum": 0.0, "maximum": 1.0 },
              "hitlTriggered": { "type": "boolean" },
              "hitlType": { "type": ["string", "null"], "enum": ["HITL-T", "HITL-R", null] }
            }
          }
        },
        "overallConfidence": {
          "type": "number",
          "minimum": 0.0,
          "maximum": 1.0,
          "description": "Weighted average of step confidence scores"
        }
      }
    },
    "auditMetadata": {
      "type": "object",
      "description": "Audit trail summary for this draft",
      "required": ["totalMicroStepsExecuted", "gateTriggersCount", "humanInterventionsCount", "pipelineStartedAt", "pipelineCompletedAt"],
      "properties": {
        "totalMicroStepsExecuted": { "type": "integer" },
        "gateTriggersCount": { "type": "integer" },
        "humanInterventionsCount": { "type": "integer" },
        "pipelineStartedAt": { "type": "string", "format": "date-time" },
        "pipelineCompletedAt": { "type": "string", "format": "date-time" },
        "auditTrailReference": { "type": "string", "description": "Reference to the full audit log for this ingestion" }
      }
    }
  },
  "additionalProperties": false
}
```

**Excluded Fields (per Requirement 15.5):** The PreMatchConfigDraft intentionally does NOT include: tolerances, write-offs, match rules, or activation flags. These are out of scope for Steps 1–7.

### Example Step-7 Output Payload (PreMatchConfigDraft)

```json
{
  "preMatchConfigDraftId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "ingestionId": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "version": 1,
  "status": "DRAFT_PRE_MATCH",
  "createdAt": "2025-01-15T14:30:00.000Z",
  "pipelineRunId": "run-98765432-abcd-ef01-2345-678901234567",
  "dataFormatUnderstanding": {
    "detectedFormat": "CSV",
    "encoding": "UTF-8",
    "confidenceScore": 0.95,
    "candidateFormats": [
      { "format": "CSV", "score": 0.95 },
      { "format": "TSV", "score": 0.03 },
      { "format": "FIXED_WIDTH", "score": 0.02 }
    ]
  },
  "schemaProfile": {
    "columns": [
      { "name": "AccountID", "inferredType": "STRING", "detectedFormat": null, "nullable": false },
      { "name": "TransactionDate", "inferredType": "DATE", "detectedFormat": "YYYY-MM-DD", "nullable": false },
      { "name": "Amount", "inferredType": "DECIMAL", "detectedFormat": "#,##0.00", "nullable": false },
      { "name": "Currency", "inferredType": "STRING", "detectedFormat": "ISO-4217", "nullable": false },
      { "name": "Description", "inferredType": "STRING", "detectedFormat": null, "nullable": true },
      { "name": "Balance", "inferredType": "DECIMAL", "detectedFormat": "#,##0.00", "nullable": true },
      { "name": "Reference", "inferredType": "STRING", "detectedFormat": null, "nullable": true }
    ],
    "completenessScore": 0.92,
    "rowCount": 15420,
    "profileVersion": 1
  },
  "accountDiscovery": {
    "selectedAccountKey": "AccountID",
    "cardinalityScore": 0.98,
    "candidateKeys": [
      { "column": "AccountID", "cardinalityScore": 0.98 },
      { "column": "Reference", "cardinalityScore": 0.45 }
    ],
    "mergeResolution": {
      "mergesIdentified": false,
      "mergeCount": 0,
      "approvedBy": null,
      "approvedAt": null
    }
  },
  "sidednessModel": {
    "feeds": [
      { "feedId": "feed-bank-statement", "role": "SOURCE", "confidence": 0.91 },
      { "feedId": "feed-internal-ledger", "role": "TARGET", "confidence": 0.88 }
    ],
    "feedCount": 2
  },
  "balanceHandling": {
    "balanceIndicators": [
      { "column": "Balance", "indicatorType": "RUNNING_BALANCE" }
    ],
    "balanceRowsDetected": true,
    "balanceRowCount": 15420
  },
  "enabledValidations": {
    "rules": [
      { "ruleId": "VAL-001", "ruleName": "Balance Continuity Check", "enabled": true, "policyReference": "POL-BAL-001", "reason": "Running balance column detected" },
      { "ruleId": "VAL-002", "ruleName": "Currency Consistency Check", "enabled": true, "policyReference": "POL-CUR-001", "reason": "Single currency detected across all rows" },
      { "ruleId": "VAL-003", "ruleName": "Date Sequence Validation", "enabled": true, "policyReference": "POL-DATE-001", "reason": "Date column with consistent format detected" },
      { "ruleId": "VAL-004", "ruleName": "Duplicate Transaction Detection", "enabled": true, "policyReference": "POL-DUP-001", "reason": "Reference column available for dedup" },
      { "ruleId": "VAL-005", "ruleName": "Cross-Feed Balance Reconciliation", "enabled": false, "policyReference": "POL-XBAL-001", "reason": "Requires two-sided balance data; only one side has balance column" }
    ],
    "validationPassResult": "PASS"
  },
  "confidenceMetadata": {
    "stepConfidenceScores": [
      { "stepNumber": 1, "stepName": "File Ingestion", "confidenceScore": null, "hitlTriggered": false, "hitlType": null },
      { "stepNumber": 2, "stepName": "Format Detection", "confidenceScore": 0.95, "hitlTriggered": false, "hitlType": null },
      { "stepNumber": 3, "stepName": "Schema Profiling", "confidenceScore": 0.92, "hitlTriggered": false, "hitlType": null },
      { "stepNumber": 4, "stepName": "Account Discovery", "confidenceScore": 0.98, "hitlTriggered": false, "hitlType": null },
      { "stepNumber": 5, "stepName": "Selectiveness Assignment", "confidenceScore": 0.88, "hitlTriggered": false, "hitlType": null },
      { "stepNumber": 6, "stepName": "Apply Defaults", "confidenceScore": null, "hitlTriggered": false, "hitlType": null },
      { "stepNumber": 7, "stepName": "Validation Setup", "confidenceScore": 0.90, "hitlTriggered": false, "hitlType": null }
    ],
    "overallConfidence": 0.926
  },
  "auditMetadata": {
    "totalMicroStepsExecuted": 28,
    "gateTriggersCount": 0,
    "humanInterventionsCount": 0,
    "pipelineStartedAt": "2025-01-15T14:25:00.000Z",
    "pipelineCompletedAt": "2025-01-15T14:30:00.000Z",
    "auditTrailReference": "audit://ingestion/f47ac10b-58cc-4372-a567-0e02b2c3d479"
  }
}
```

### Workflow State Model (DynamoDB)

| Table | Partition Key | Sort Key | Purpose |
|---|---|---|---|
| `PipelineState` | `ingestionId` | — | Current workflow state per file |
| `StepEvents` | `ingestionId` | `stepNumber` | Output events from each completed step |
| `AuditLog` | `ingestionId` | `auditId` | Ordered audit trail per file |
| `SchemaSnapshots` | `ingestionId` | `profileVersion` | Versioned schema profile snapshots |
| `ConfigDrafts` | `ingestionId` | `version` | Versioned PreMatchConfigDraft objects |
| `ChecksumIndex` | `checksum` | — | Deduplication lookup (GSI on PipelineState) |


---

## UI/UX Flow Description

### Component Hierarchy

```mermaid
graph TB
    subgraph "Application Shell"
        AppShell[App Shell / Layout]
    end

    subgraph "Screen: Ingestion"
        IS[Ingestion Screen]
        IS --> FUC[File Upload Component]
        IS --> FML[File Metadata List]
        IS --> IID[Ingestion ID Display]
        IS --> S1I[Step 1 Completion Indicator]
    end

    subgraph "Screen: Pipeline Progress"
        PP[Pipeline Progress Screen]
        PP --> SPV[Step Progress View]
        PP --> SDP[Step Detail Panel]
        PP --> CTA[CTA Button Bar]
        SPV --> SS1[Step 1 Node]
        SPV --> SS2[Step 2 Node]
        SPV --> SS3[Step 3 Node]
        SPV --> SS4[Step 4 Node]
        SPV --> SS5[Step 5 Node]
        SPV --> SS6[Step 6 Node]
        SPV --> SS7[Step 7 Node]
    end

    subgraph "Screen: HITL-T Review"
        HTP[HITL-T Review Panel]
        HTP --> RS[Recommendation Summary]
        HTP --> CS[Confidence Score Display]
        HTP --> EV[Evidence Viewer]
        HTP --> AB[Action Buttons: Approve / Edit / Reject]
    end

    subgraph "Screen: PreMatch Review"
        PMR[PreMatch Review Screen]
        PMR --> SSM[Schema Summary]
        PMR --> ASD[Accounts & Sidedness]
        PMR --> BHC[Balance Handling Config]
        PMR --> EVL[Enabled Validations List]
        PMR --> CSM[Confidence Summary]
        PMR --> DST[DRAFT_PRE_MATCH Status Badge]
        PMR --> OOS[Proceed to Step 8 — Disabled / Out of Scope]
    end

    AppShell --> IS
    AppShell --> PP
    AppShell --> HTP
    AppShell --> PMR
```

### Screen 1: Ingestion Screen

**Purpose:** Displays upload/ingest status, file metadata, Ingestion ID, and Step 1 completion indicator.

**Data Flow:**
1. User uploads a file via the File Upload Component.
2. The component calls `POST /api/pipeline/ingest` with the file.
3. The API returns the Ingestion ID and processing status.
4. The screen polls `GET /api/pipeline/{ingestionId}/status` for Step 1 completion.

**Components:**
- **File Upload Component**: Drag-and-drop or file picker. Displays upload progress.
- **File Metadata List**: Shows file name, size, timestamp, source identifier (from IngestionRegistered event).
- **Ingestion ID Display**: Shows the assigned UUID after Step 1 completes.
- **Step 1 Completion Indicator**: Status badge — `IN_PROGRESS`, `COMPLETED`, or `FAILED`.

**CTA:** "Continue to Format Detection" button (enabled when Step 1 completes successfully).

### Screen 2: Step Progress View

**Purpose:** Displays a stepper for Steps 1–7 with current step highlighted and execution mode indicated.

**Data Flow:**
1. Screen subscribes to `GET /api/pipeline/{ingestionId}/status` (polling or WebSocket).
2. Each step node renders based on the `PipelineState` record.

**Components:**
- **Step Progress View (Stepper)**: Vertical or horizontal stepper with 7 nodes.
  - Each node shows: step number, step name, status icon, execution mode badge.
  - Status icons: ⏳ (in progress), ✅ (completed), ⛔ (halted — HITL-R), ⚠️ (paused — HITL-T), ⬜ (pending).
  - Execution mode badges: `AUTO` (green), `HITL-T` (amber), `HITL-R` (red).
- **Step Detail Panel**: Expands when a step node is clicked. Shows micro-step progress, confidence scores, and gate status.
- **CTA Button Bar**:
  - AUTO mode completed: "Continue to Next Step" button.
  - Gate triggered: "Review Required" button (navigates to HITL-T or HITL-R panel).
  - Step 7 completed: "Proceed to Mapping (Step 8 — Out of Scope)" button (disabled, labelled out of scope).

### Screen 3: HITL-T Review Panel

**Purpose:** Displays recommendation summary, confidence score, evidence, and action buttons for triage decisions.

**Data Flow:**
1. Triggered when a step enters `GATE_B_HITLT` state.
2. Panel fetches `GET /api/pipeline/{ingestionId}/hitl/{stepNumber}` to load the HITL-T payload.
3. Operator selects an action. The panel calls `POST /api/pipeline/{ingestionId}/hitl/{stepNumber}/resolve` with the resolution payload.
4. The Step Progress View updates to reflect the resumed step.

**Components:**
- **Recommendation Summary**: Displays the `recommendation.summary` text and `suggestedAction`.
- **Confidence Score Display**: Numeric score (0.0–1.0) with a visual gauge (green ≥ threshold, amber < threshold).
- **Evidence Viewer**: Expandable list of evidence items with type, description, and data.
- **Action Buttons**: Three buttons — Approve (green), Edit (amber), Reject (red). Edit opens an inline editor for the suggested value.

### Screen 4: Pre-Match Configuration Review Screen

**Purpose:** Displays the complete PreMatchConfigDraft after Step 7 completion.

**Data Flow:**
1. Triggered when pipeline reaches `DRAFT_PRODUCED` state.
2. Screen fetches `GET /api/pipeline/{ingestionId}/draft` to load the PreMatchConfigDraft.

**Components:**
- **Schema Summary**: Table showing column names, inferred types, formats, and completeness score.
- **Accounts & Sidedness**: Shows selected account key, cardinality score, feed roles, and merge resolution.
- **Balance Handling Config**: Shows balance indicators, balance row detection status, and row count.
- **Enabled Validations List**: Table of rules with enabled/disabled status, policy reference, and reason.
- **Confidence Summary**: Aggregated view of step confidence scores with overall confidence. Visual bar chart.
- **DRAFT_PRE_MATCH Status Badge**: Prominent badge showing the draft status.
- **Proceed to Step 8 Button**: Visually disabled button labelled "Proceed to Mapping (Step 8 — Out of Scope)".

### API Endpoints Summary

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/pipeline/ingest` | Upload file and start pipeline |
| `GET` | `/api/pipeline/{ingestionId}/status` | Get current pipeline state |
| `GET` | `/api/pipeline/{ingestionId}/step/{stepNumber}` | Get step detail and output event |
| `GET` | `/api/pipeline/{ingestionId}/hitl/{stepNumber}` | Get HITL payload for a paused/halted step |
| `POST` | `/api/pipeline/{ingestionId}/hitl/{stepNumber}/resolve` | Submit HITL resolution |
| `GET` | `/api/pipeline/{ingestionId}/draft` | Get PreMatchConfigDraft |
| `GET` | `/api/pipeline/{ingestionId}/audit` | Get full audit trail |


---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: File validation correctly classifies inputs

*For any* file payload, the Ingestion Service validation function SHALL classify the file as valid if and only if the file is non-empty and structurally intact. Empty files and corrupt files SHALL be classified as invalid.

**Validates: Requirements 1.2, 1.3**

### Property 2: Checksum-based deduplication is correct

*For any* file and any checksum index, the deduplication function SHALL flag the file as a duplicate if and only if the file's computed checksum already exists in the checksum index.

**Validates: Requirements 1.4, 1.5, 1.6**

### Property 3: Ingestion ID uniqueness

*For any* set of N successfully ingested files, all N assigned Ingestion IDs SHALL be distinct.

**Validates: Requirements 1.7**

### Property 4: Ingestion idempotence

*For any* file, processing it through the Ingestion Service twice (same checksum) SHALL produce no new records, no duplicate events, and no side effects. The pipeline state after the second processing SHALL be identical to the state after the first.

**Validates: Requirements 1.11**

### Property 5: Metadata extraction completeness

*For any* valid file, the extracted metadata SHALL contain a non-empty fileName, a positive fileSize, a valid timestamp, and a non-empty sourceIdentifier.

**Validates: Requirements 1.8**

### Property 6: Step output events contain all required fields

*For any* successfully completed step, the emitted output event SHALL conform to the event schema for that step — containing the correct eventType, the Ingestion ID, the step number, a valid timestamp, and all required payload fields.

**Validates: Requirements 1.10, 2.7, 3.8, 4.7, 5.4, 6.5, 7.7, 8.2**

### Property 7: Format candidate selection is highest-scoring

*For any* non-empty list of scored format candidates, the selected format SHALL be the candidate with the highest confidence score.

**Validates: Requirements 2.6**

### Property 8: Gate B evaluation routes correctly on confidence threshold

*For any* step with a Gate B and any confidence score, the gate SHALL pass (AUTO mode) when the score is at or above the configured Confidence_Threshold, and SHALL trip (HITL-T) when the score is below the threshold.

**Validates: Requirements 2.7, 2.8, 3.7, 3.8, 5.3, 5.4**

### Property 9: Encoding detection consistency

*For any* file with a deterministic encoding, the encoding detection function SHALL return the same encoding identifier on every invocation.

**Validates: Requirements 2.2**

### Property 10: Structural pattern identification consistency

*For any* file content sample with a known structure (CSV, TSV, JSON, XML), the structural pattern identifier SHALL correctly classify the structure.

**Validates: Requirements 2.3**

### Property 11: Schema column extraction produces valid definitions

*For any* parseable file, column extraction SHALL produce a non-empty list of column definitions where each column has a non-empty name.

**Validates: Requirements 3.1**

### Property 12: Row sampling produces representative subset

*For any* file with at least one data row, the sampling function SHALL produce a non-empty sample whose size is within the configured bounds.

**Validates: Requirements 3.2**

### Property 13: Confidence scores are bounded

*For any* LLM-produced confidence score in any step, the score SHALL be a number in the range [0.0, 1.0].

**Validates: Requirements 2.4, 3.6, 4.2, 5.2, 7.2**

### Property 14: Account key selection is highest-cardinality

*For any* list of scored candidate account keys with a clear winner (no ambiguity), the designated primary key SHALL be the candidate with the highest cardinality score.

**Validates: Requirements 4.4**

### Property 15: Merge candidates trigger Gate A

*For any* Step 4 execution where merge candidates are identified, Gate A SHALL trigger and the pipeline SHALL halt, requiring HITL-R with no recommendation.

**Validates: Requirements 4.6**

### Property 16: Default application merges all template values

*For any* valid configuration template and prior step outputs, the defaults application function SHALL produce a merged configuration containing every default value from the template, with prior step values taking precedence where they overlap.

**Validates: Requirements 6.3**

### Property 17: Draft configurations always have DRAFT status

*For any* configuration record created by the Defaults Applicator, the status field SHALL be "DRAFT". No configuration from this step SHALL have any other status.

**Validates: Requirements 6.4, 6.6**

### Property 18: Production activation is blocked

*For any* draft configuration, any attempt to activate it in production SHALL be blocked and the blocked attempt SHALL be recorded in the audit log.

**Validates: Requirements 6.6, 6.7**

### Property 19: Validation rule enablement matches assessments

*For any* set of rule applicability assessments, the enabled rules list SHALL contain exactly the rules assessed as applicable, and the disabled rules list SHALL contain exactly the rules assessed as not applicable.

**Validates: Requirements 7.3**

### Property 20: All-rules-disabled triggers Gate A

*For any* rule configuration where all validation rules would be disabled, Gate A SHALL trigger and the pipeline SHALL halt.

**Validates: Requirements 7.5**

### Property 21: PreMatchConfigDraft completeness and correctness

*For any* successful pipeline run, the assembled PreMatchConfigDraft SHALL have status "DRAFT_PRE_MATCH", SHALL contain all required sections (dataFormatUnderstanding, schemaProfile, accountDiscovery, sidednessModel, balanceHandling, enabledValidations, confidenceMetadata, auditMetadata), SHALL include the Ingestion ID, version, creation timestamp, and pipeline run ID, and SHALL NOT contain tolerances, write-offs, match rules, or activation flags.

**Validates: Requirements 15.1, 15.4, 15.5, 15.6**

### Property 22: PreMatchConfigDraft JSON round-trip

*For any* valid PreMatchConfigDraft object, serializing it to JSON and deserializing it back SHALL produce an equivalent object.

**Validates: Requirements 15.2**

### Property 23: PreMatchConfigDraft immutability

*For any* persisted PreMatchConfigDraft, modifying it SHALL be rejected. Any change SHALL result in a new version with an incremented version number, leaving the original version unchanged.

**Validates: Requirements 15.3**

### Property 24: Sequential step execution enforcement

*For any* pipeline state, the state machine SHALL only allow transitioning to the next step in sequence (1→2→3→4→5→6→7). Attempting to execute a step out of order SHALL be rejected.

**Validates: Requirements 8.1, 11.2, 11.3**

### Property 25: Ingestion ID propagation

*For any* pipeline run, every output event from Steps 1 through 7 SHALL carry the same Ingestion ID that was assigned in Step 1.

**Validates: Requirements 8.3**

### Property 26: Gate trigger suspends downstream steps

*For any* gate trigger (Gate A or Gate B) at step N, no step after N SHALL execute until the gate condition is resolved.

**Validates: Requirements 8.4, 9.1, 9.2**

### Property 27: HITL-T payload contract

*For any* Gate B trigger in any step, the generated HITL-T payload SHALL contain a recommendation with a summary and suggested action, a confidence score in [0.0, 1.0], a non-empty evidence array, and the available actions [APPROVE, EDIT, REJECT].

**Validates: Requirements 13.1, 13.2, 13.3, 13.4**

### Property 28: HITL-R payload contract

*For any* Gate A trigger in any step, the generated HITL-R payload SHALL contain context data (trigger reason and affected data) and SHALL NOT contain a recommendation or suggested action.

**Validates: Requirements 14.1, 14.2**

### Property 29: Pipeline resumes from halted step after gate resolution

*For any* pipeline halted or paused at step N due to a gate trigger, after human resolution, the pipeline SHALL resume execution from step N without re-executing any prior steps (1 through N-1).

**Validates: Requirements 11.5, 14.4**

### Property 30: LLM invocation contract

*For any* Claude model invocation in any step, the invocation SHALL (a) send only structured JSON evidence as input, (b) accept only structured JSON as output, (c) include no conversational context or memory from previous steps, and (d) be the only Claude call within its micro-step (unless the step contract explicitly allows a second).

**Validates: Requirements 12.4, 12.5, 12.6, 12.7**

### Property 31: Step Progress View reflects pipeline state

*For any* pipeline state, the Step Progress View SHALL highlight the correct current step and display the correct execution mode badge (AUTO, HITL-T, or HITL-R) for each step.

**Validates: Requirements 17.2, 17.3**

### Property 32: Audit trail retrievable by Ingestion ID

*For any* completed or in-progress pipeline run, querying the audit log by Ingestion ID SHALL return all audit entries for that run, including micro-step executions, gate evaluations, and human interventions.

**Validates: Requirements 10.4**


---

## Error Handling

### Error Categories

| Category | Description | Handling Strategy |
|---|---|---|
| **Transient Infrastructure** | Network timeouts, DynamoDB throttling, S3 temporary unavailability | Retry with exponential backoff (max 3 retries per micro-step). Escalate to HITL-R if retries exhausted. |
| **LLM Invocation Failure** | Bedrock API errors, malformed JSON response, timeout | Retry once. If second attempt fails, escalate to HITL-R with the error context. |
| **LLM Output Validation** | Claude returns non-JSON, missing required fields, out-of-range values | Reject the output. Log the raw response. Retry with the same input once. Escalate to HITL-R if retry fails. |
| **Gate A Trigger** | Hard-stop condition detected (empty file, duplicate, merge needed, etc.) | Halt pipeline. Transition to HITL-R state. No recommendation. Human must act. |
| **Gate B Trigger** | Confidence below threshold or ambiguity detected | Pause pipeline. Transition to HITL-T state. Provide recommendation + evidence. |
| **Data Corruption** | Checksum mismatch after storage, state inconsistency | Halt pipeline immediately. Log corruption details. Escalate to HITL-R. |
| **Template Not Found** | Step 6 cannot locate the specified configuration template | Halt pipeline. Escalate to HITL-R with template identifier and error. |
| **All Rules Disabled** | Step 7 would result in zero enabled validation rules | Block the operation. Escalate to HITL-R. |
| **Production Activation Attempt** | Any attempt to activate a DRAFT configuration in production | Block unconditionally. Log the blocked attempt. No pipeline state change. |
| **Concurrent Modification** | Optimistic locking conflict on DynamoDB state update | Retry the state transition. If conflict persists after 3 retries, escalate to HITL-R. |

### Error Flow

```mermaid
flowchart TD
    E[Error Occurs] --> C{Error Category?}
    C -->|Transient| R[Retry with Backoff]
    C -->|LLM Failure| RL[Retry LLM Once]
    C -->|Gate A| HA[Halt → HITL-R]
    C -->|Gate B| HB[Pause → HITL-T]
    C -->|Data Corruption| DC[Halt → HITL-R]
    C -->|Activation Attempt| BL[Block + Audit Log]

    R -->|Success| CONT[Continue Pipeline]
    R -->|Retries Exhausted| HA
    RL -->|Success| CONT
    RL -->|Retry Fails| HA
    HA --> HR[Human Reviews]
    HB --> HT[Human Triages]
    HR -->|Approve/Retry| CONT
    HR -->|Reject| REJ[Pipeline Rejected]
    HT -->|Approve/Edit| CONT
    HT -->|Reject| REJ
```

### Retry Configuration

| Parameter | Default Value | Description |
|---|---|---|
| `maxRetries` | 3 | Maximum retry attempts per micro-step |
| `initialBackoffMs` | 500 | Initial backoff delay in milliseconds |
| `maxBackoffMs` | 10000 | Maximum backoff delay |
| `backoffMultiplier` | 2.0 | Exponential backoff multiplier |
| `llmTimeoutMs` | 30000 | Timeout for Claude model invocations |
| `llmMaxRetries` | 1 | Maximum retries for LLM failures |

### Error Logging

Every error is logged as an audit entry with `entryType: "ERROR"` containing:
- Step number and micro-step where the error occurred
- Error category and message
- Retry attempt number (if applicable)
- Stack trace or error code
- Whether the error was resolved by retry or escalated

---

## Testing Strategy

### Dual Testing Approach

The testing strategy combines unit tests for specific examples and edge cases with property-based tests for universal correctness guarantees.

### Property-Based Testing

**Library:** [fast-check](https://github.com/dubzzz/fast-check) (TypeScript/JavaScript)

**Configuration:**
- Minimum 100 iterations per property test
- Each property test references its design document property number
- Tag format: `Feature: onboarding-swimlane, Property {number}: {property_text}`

**Properties to implement as PBT (from Correctness Properties section):**

| Property | Description | Generator Strategy |
|---|---|---|
| 1 | File validation classifies inputs | Generate random byte arrays (empty, corrupt headers, valid CSV/JSON) |
| 2 | Checksum deduplication correctness | Generate random checksum indexes and file checksums |
| 3 | Ingestion ID uniqueness | Generate N file ingestion runs, collect IDs |
| 4 | Ingestion idempotence | Generate random valid files, process twice |
| 5 | Metadata extraction completeness | Generate random valid files with known metadata |
| 6 | Step output events schema conformance | Generate random step outputs, validate against event schemas |
| 7 | Format candidate selection | Generate random scored candidate lists |
| 8 | Gate B threshold routing | Generate random confidence scores and thresholds |
| 9 | Encoding detection consistency | Generate files with various encodings |
| 10 | Structural pattern identification | Generate file samples with known structures |
| 11 | Column extraction validity | Generate parseable file structures |
| 12 | Row sampling bounds | Generate files with varying row counts |
| 13 | Confidence score bounds | Generate random LLM response payloads |
| 14 | Account key selection | Generate scored candidate key lists |
| 15 | Merge candidates trigger Gate A | Generate step 4 outputs with/without merge candidates |
| 16 | Default application merge | Generate random templates and prior outputs |
| 17 | Draft status invariant | Generate random configuration records |
| 18 | Production activation blocking | Generate random activation attempts |
| 19 | Rule enablement matches assessments | Generate random rule assessment lists |
| 20 | All-rules-disabled Gate A | Generate rule configs with all rules disabled |
| 21 | PreMatchConfigDraft completeness | Generate random pipeline run outputs |
| 22 | PreMatchConfigDraft JSON round-trip | Generate random PreMatchConfigDraft objects |
| 23 | PreMatchConfigDraft immutability | Generate drafts and modification attempts |
| 24 | Sequential step execution | Generate random step transition attempts |
| 25 | Ingestion ID propagation | Generate multi-step pipeline runs |
| 26 | Gate trigger suspends downstream | Generate gate triggers at various steps |
| 27 | HITL-T payload contract | Generate Gate B triggers across steps |
| 28 | HITL-R payload contract | Generate Gate A triggers across steps |
| 29 | Resume from halted step | Generate halt-then-resolve sequences |
| 30 | LLM invocation contract | Generate mock LLM invocations |
| 31 | Step Progress View state | Generate random pipeline states |
| 32 | Audit trail retrieval | Generate pipeline runs with audit entries |

### Unit Tests (Example-Based)

Unit tests cover specific scenarios, edge cases, and integration points:

| Area | Test Cases |
|---|---|
| **Step 1 Gate A** | Empty file rejection, corrupt file rejection, duplicate file rejection |
| **Step 2 Sonnet conditional** | Sonnet invoked when confidence < threshold, NOT invoked when ≥ threshold |
| **Step 3 Gate A** | Unreadable schema triggers halt |
| **Step 4 Gate B** | Ambiguous keys with similar scores trigger HITL-T |
| **Step 6 template** | Missing template triggers HITL-R |
| **Step 7 ambiguous rule** | Ambiguous rule applicability triggers HITL-T |
| **No LLM in Steps 1, 6** | Verify zero Bedrock calls during Step 1 and Step 6 execution |
| **Model selection** | Haiku used for extraction, Sonnet used for reasoning |
| **UI Screens** | Ingestion Screen renders metadata, Step Progress View renders 7 steps, HITL-T panel renders actions, PreMatch Review renders all sections |
| **CTA buttons** | Continue button in AUTO, Review Required on gate, disabled Step 8 button |

### Integration Tests

| Area | Test Cases |
|---|---|
| **End-to-end pipeline** | Happy path: file → Steps 1–7 → PreMatchConfigDraft |
| **HITL-R flow** | Gate A trigger → human resolves → pipeline resumes |
| **HITL-T flow** | Gate B trigger → human triages (approve/edit/reject) → pipeline resumes |
| **Audit trail** | Full pipeline run produces complete, retrievable audit trail |
| **State persistence** | Pipeline state survives service restart |
| **Retry behavior** | Transient failure → retry → success |
| **DynamoDB operations** | CRUD for PipelineState, StepEvents, AuditLog, ConfigDrafts |

### Technology Stack

| Component | Technology | Rationale |
|---|---|---|
| **AI Models** | Claude 3 Haiku + Claude 3.5 Sonnet via Amazon Bedrock | Cost-controlled AI: Haiku for cheap extraction, Sonnet for reasoning |
| **State Machine** | Custom implementation backed by DynamoDB | Explicit state transitions, wait-for-callback for HITL, lower cost than Step Functions at prototype volume |
| **Event Persistence** | DynamoDB | Low-latency reads/writes, single-table design for pipeline state |
| **File Storage** | Amazon S3 | Durable storage for ingested files and schema snapshots |
| **Audit Log** | DynamoDB (AuditLog table) | Queryable by Ingestion ID, ordered by timestamp |
| **API Layer** | REST API (API Gateway or Express.js) | Standard HTTP interface for UI and external consumers |
| **UI Framework** | React (or equivalent SPA framework) | Component-based UI for screens and panels |
| **Testing (PBT)** | fast-check | Mature property-based testing library for TypeScript |
| **Testing (Unit)** | Jest or Vitest | Standard unit test runner |
| **Language** | TypeScript | Type safety for JSON schemas, shared types between API and UI |

