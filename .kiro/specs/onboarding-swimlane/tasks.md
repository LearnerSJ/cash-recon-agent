# Implementation Plan: Agentic AI Cash Onboarding Swimlane (Steps 1–7)

## Overview

Incremental implementation of the Agentic AI Cash Onboarding pipeline — a state-machine-driven workflow that ingests files, detects formats, profiles schemas, discovers accounts, assigns selectiveness, applies defaults, and configures validation rules to produce a PreMatchConfigDraft. Infrastructure and shared components are built first, then each pipeline step in order, followed by the HITL gateway, REST API, UI screens, and tests.

## Tasks

- [x] 1. Project scaffolding and shared infrastructure
  - [x] 1.1 Initialize TypeScript project with package.json, tsconfig.json, and install dependencies (aws-sdk v3 for DynamoDB/S3/Bedrock, uuid, fast-check, vitest)
    - Create `src/` directory structure: `src/types/`, `src/engine/`, `src/steps/`, `src/services/`, `src/api/`, `src/ui/`
    - _Requirements: 11.1, 21.1_

  - [x] 1.2 Define shared TypeScript types and interfaces
    - Define `PipelineState`, `StepEvent`, `AuditLogEntry`, `GateResult`, `HITLTriagePayload`, `HITLTriageResolution`, `HITLReviewPayload`, `HITLReviewResolution` interfaces
    - Define event payload interfaces: `IngestionRegisteredPayload`, `FormatDetectedPayload`, `SchemaProfiledPayload`, `AccountDiscoveredPayload`, `SelectivenessAssignedPayload`, `DefaultsAppliedPayload`, `ValidationConfiguredPayload`
    - Define `PreMatchConfigDraft` interface matching the JSON schema from the design
    - Define enums for `PipelineStateEnum`, `GateType`, `EventType`, `ExecutionMode`
    - _Requirements: 8.2, 15.2, 15.4_

  - [x] 1.3 Create DynamoDB table definitions and client helpers
    - Define table schemas for `PipelineState`, `StepEvents`, `AuditLog`, `SchemaSnapshots`, `ConfigDrafts`, `ChecksumIndex`
    - Implement DynamoDB client wrapper with optimistic locking support (version counter)
    - _Requirements: 11.4, 10.1_

  - [x] 1.4 Create S3 bucket configuration and client helpers
    - Implement S3 client wrapper for file upload, download, and URI generation
    - _Requirements: 1.1_

  - [x] 1.5 Implement retry utility with exponential backoff
    - Implement `retryWithBackoff(fn, maxRetries, initialBackoffMs, maxBackoffMs, backoffMultiplier)` utility
    - Default config: maxRetries=3, initialBackoffMs=500, maxBackoffMs=10000, backoffMultiplier=2.0
    - _Requirements: 1.12_

- [x] 2. State machine engine and workflow orchestrator
  - [x] 2.1 Implement state machine engine
    - Define all states: `FILE_RECEIVED`, `STEP{N}_EXECUTING`, `STEP{N}_GATE_A_HITLR`, `STEP{N}_GATE_B_HITLT`, `STEP{N}_COMPLETED`, `PIPELINE_REJECTED`, `DRAFT_PRODUCED`
    - Implement transition rules: only sequential step progression (1→2→3→4→5→6→7), gate states require human resolution before returning to EXECUTING
    - Persist state transitions to DynamoDB `PipelineState` table with optimistic locking
    - _Requirements: 8.1, 11.1, 11.2, 11.3, 11.4, 11.5_

  - [x] 2.2 Write property test: Sequential step execution enforcement
    - **Property 24: Sequential step execution enforcement**
    - **Validates: Requirements 8.1, 11.2, 11.3**

  - [x] 2.3 Write property test: Ingestion ID propagation
    - **Property 25: Ingestion ID propagation**
    - **Validates: Requirements 8.3**

  - [x] 2.4 Implement workflow orchestrator
    - Implement `executeStep(ingestionId, stepNumber)` that loads state, runs the step executor, evaluates gates, emits events, and transitions state
    - Implement `advancePipeline(ingestionId)` that determines the next step and triggers execution
    - Ensure output event is persisted to `StepEvents` table before transitioning to next step
    - _Requirements: 8.2, 8.4, 11.2, 11.6_

  - [x] 2.5 Write property test: Gate trigger suspends downstream steps
    - **Property 26: Gate trigger suspends downstream steps**
    - **Validates: Requirements 8.4, 9.1, 9.2**

- [x] 3. Gate evaluator
  - [x] 3.1 Implement Gate Evaluator module
    - Implement `evaluateGates(step, microStepResults)` function per the design pseudocode
    - Gate A checked first (returns HALT), then Gate B (returns PAUSE), else CONTINUE
    - Each step registers its gate conditions via a gate configuration map
    - _Requirements: 9.1, 9.2, 9.3, 9.4_

  - [x] 3.2 Write property test: Gate B evaluation routes correctly on confidence threshold
    - **Property 8: Gate B evaluation routes correctly on confidence threshold**
    - **Validates: Requirements 2.7, 2.8, 3.7, 3.8, 5.3, 5.4**

- [x] 4. Amazon Bedrock client wrapper
  - [x] 4.1 Implement Bedrock client wrapper
    - Implement `invokeHaiku(structuredInput: object): Promise<object>` — calls Claude 3 Haiku via Bedrock InvokeModel API with JSON I/O
    - Implement `invokeSonnet(structuredInput: object): Promise<object>` — calls Claude 3.5 Sonnet via Bedrock InvokeModel API with JSON I/O
    - Validate that input is structured JSON, output is structured JSON; reject non-JSON responses
    - Implement LLM-specific retry: 1 retry on failure, 30s timeout
    - _Requirements: 12.1, 12.2, 12.3, 12.6, 12.7_

  - [x] 4.2 Write property test: LLM invocation contract
    - **Property 30: LLM invocation contract**
    - **Validates: Requirements 12.4, 12.5, 12.6, 12.7**

  - [x] 4.3 Write property test: Confidence scores are bounded
    - **Property 13: Confidence scores are bounded**
    - **Validates: Requirements 2.4, 3.6, 4.2, 5.2, 7.2**

- [x] 5. Audit logger
  - [x] 5.1 Implement audit logger service
    - Implement `logMicroStep(ingestionId, stepNumber, microStep, outcome, details)` — writes to AuditLog table
    - Implement `logGateEvaluation(ingestionId, stepNumber, gateType, result, scores)` — writes gate evaluation entry
    - Implement `logHumanIntervention(ingestionId, stepNumber, operatorId, decision, reason)` — writes human intervention entry
    - Implement `getAuditTrail(ingestionId): Promise<AuditLogEntry[]>` — retrieves full audit trail by Ingestion ID
    - _Requirements: 10.1, 10.2, 10.3, 10.4_

  - [x] 5.2 Write property test: Audit trail retrievable by Ingestion ID
    - **Property 32: Audit trail retrievable by Ingestion ID**
    - **Validates: Requirements 10.4**

- [x] 6. Checkpoint — Ensure all infrastructure tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Step 1: Ingestion Service (deterministic, no LLM)
  - [x] 7.1 Implement Ingestion Service step executor
    - Micro-step 1.1: Receive file event (poll/receive from S3 event or API upload)
    - Micro-step 1.2: Validate file is non-empty and structurally intact
    - Micro-step 1.3: Compute SHA-256 checksum
    - Micro-step 1.4: Compare checksum against ChecksumIndex table for deduplication
    - Micro-step 1.5: Assign UUID v4 Ingestion ID
    - Micro-step 1.6: Extract metadata (fileName, fileSize, timestamp, sourceIdentifier)
    - Micro-step 1.7: Write audit log entry
    - Micro-step 1.8: Emit IngestionRegistered event
    - Gate A: Trigger HITL-R if file is empty, corrupt, or duplicate
    - Ensure zero LLM invocations
    - _Requirements: 1.1–1.13_

  - [x] 7.2 Write property test: File validation correctly classifies inputs
    - **Property 1: File validation correctly classifies inputs**
    - **Validates: Requirements 1.2, 1.3**

  - [x] 7.3 Write property test: Checksum-based deduplication is correct
    - **Property 2: Checksum-based deduplication is correct**
    - **Validates: Requirements 1.4, 1.5, 1.6**

  - [x] 7.4 Write property test: Ingestion ID uniqueness
    - **Property 3: Ingestion ID uniqueness**
    - **Validates: Requirements 1.7**

  - [x] 7.5 Write property test: Ingestion idempotence
    - **Property 4: Ingestion idempotence**
    - **Validates: Requirements 1.11**

  - [x] 7.6 Write property test: Metadata extraction completeness
    - **Property 5: Metadata extraction completeness**
    - **Validates: Requirements 1.8**

  - [x] 7.7 Write unit tests for Ingestion Service
    - Test empty file rejection (Gate A)
    - Test corrupt file rejection (Gate A)
    - Test duplicate file rejection (Gate A)
    - Test successful ingestion happy path
    - Test retry on transient failure
    - Test idempotent reprocessing
    - _Requirements: 1.2, 1.3, 1.5, 1.6, 1.11, 1.12_

- [x] 8. Step 2: Format Detector (Haiku + conditional Sonnet)
  - [x] 8.1 Implement Format Detector step executor
    - Micro-step 2.1: Invoke Claude Haiku with file headers/encoding to classify candidate formats (structured JSON I/O)
    - Micro-step 2.2: Detect file encoding
    - Micro-step 2.3: Identify structural pattern (CSV, TSV, JSON, XML, etc.)
    - Micro-step 2.4: Score each candidate format with confidence 0.0–1.0
    - Micro-step 2.4a: Conditionally invoke Claude Sonnet if highest score < Confidence_Threshold
    - Micro-step 2.5: Select highest-scoring candidate format
    - Gate B: Trigger HITL-T if confidence remains below threshold after Sonnet evaluation
    - Log confidence score, selected format, and all candidate scores for every attempt
    - _Requirements: 2.1–2.10_

  - [x] 8.2 Write property test: Format candidate selection is highest-scoring
    - **Property 7: Format candidate selection is highest-scoring**
    - **Validates: Requirements 2.6**

  - [x] 8.3 Write property test: Encoding detection consistency
    - **Property 9: Encoding detection consistency**
    - **Validates: Requirements 2.2**

  - [x] 8.4 Write property test: Structural pattern identification consistency
    - **Property 10: Structural pattern identification consistency**
    - **Validates: Requirements 2.3**

  - [x] 8.5 Write unit tests for Format Detector
    - Test Sonnet invoked when confidence < threshold, NOT invoked when ≥ threshold
    - Test correct model selection (Haiku for extraction, Sonnet for reasoning)
    - _Requirements: 2.5, 2.7, 2.8_

- [x] 9. Step 3: Schema Profiler (Haiku + Sonnet)
  - [x] 9.1 Implement Schema Profiler step executor
    - Micro-step 3.1: Extract column definitions from parsed file
    - Micro-step 3.2: Sample representative rows
    - Micro-step 3.3: Invoke Claude Haiku with sampled rows to infer column types (structured JSON I/O)
    - Micro-step 3.4: Detect date, currency, and numeric formats
    - Micro-step 3.5: Invoke Claude Sonnet to evaluate mandatory field completeness score (structured JSON I/O)
    - Gate A: Trigger HITL-R if column extraction fails or file is unreadable
    - Gate B: Trigger HITL-T if completeness score < Confidence_Threshold
    - Persist versioned schema snapshot to SchemaSnapshots table
    - _Requirements: 3.1–3.10_

  - [x] 9.2 Write property test: Schema column extraction produces valid definitions
    - **Property 11: Schema column extraction produces valid definitions**
    - **Validates: Requirements 3.1**

  - [x] 9.3 Write property test: Row sampling produces representative subset
    - **Property 12: Row sampling produces representative subset**
    - **Validates: Requirements 3.2**

  - [x] 9.4 Write unit tests for Schema Profiler
    - Test unreadable schema triggers Gate A halt
    - Test low completeness triggers Gate B HITL-T
    - Test versioned snapshot persistence
    - _Requirements: 3.3, 3.7, 3.9_

- [x] 10. Step 4: Account Discoverer (Haiku + Sonnet)
  - [x] 10.1 Implement Account Discoverer step executor
    - Micro-step 4.1: Invoke Claude Haiku with schema columns to detect candidate account keys (structured JSON I/O)
    - Micro-step 4.2: Invoke Claude Sonnet with candidate keys and column stats to score cardinality (structured JSON I/O)
    - Micro-step 4.3: Designate primary key (highest cardinality or HITL-T resolution)
    - Micro-step 4.4: Identify merge candidates against existing accounts
    - Gate B: Trigger HITL-T if multiple keys have similar cardinality scores (ambiguous)
    - Gate A: Trigger HITL-R if merge candidates are identified (no recommendation, human must approve)
    - Record merge approver identity in audit log
    - _Requirements: 4.1–4.9_

  - [x] 10.2 Write property test: Account key selection is highest-cardinality
    - **Property 14: Account key selection is highest-cardinality**
    - **Validates: Requirements 4.4**

  - [x] 10.3 Write property test: Merge candidates trigger Gate A
    - **Property 15: Merge candidates trigger Gate A**
    - **Validates: Requirements 4.6**

  - [x] 10.4 Write unit tests for Account Discoverer
    - Test ambiguous keys with similar scores trigger HITL-T
    - Test merge candidates trigger HITL-R with no recommendation
    - _Requirements: 4.3, 4.6_

- [x] 11. Step 5: Selectiveness Engine (Haiku + Sonnet)
  - [x] 11.1 Implement Selectiveness Engine step executor
    - Micro-step 5.1–5.2: Invoke Claude Haiku with account data and feed definitions to count feeds and detect balance indicators (structured JSON I/O)
    - Micro-step 5.3–5.4: Invoke Claude Sonnet with feed counts, balance indicators, and feed characteristics to infer roles and compute confidence score (structured JSON I/O)
    - Gate B: Trigger HITL-T if selectiveness confidence < Confidence_Threshold
    - Track manual overrides with original value, new value, operator identity, and timestamp
    - _Requirements: 5.1–5.6_

  - [x] 11.2 Write unit tests for Selectiveness Engine
    - Test low confidence triggers HITL-T
    - Test override tracking records all required fields
    - _Requirements: 5.3, 5.5_

- [x] 12. Step 6: Defaults Applicator (deterministic, no LLM)
  - [x] 12.1 Implement Defaults Applicator step executor
    - Micro-step 6.1: Load configuration template by identifier and version
    - Micro-step 6.2: Apply default values from template, merging with prior step outputs (prior values take precedence)
    - Micro-step 6.3: Create draft configuration record with status "DRAFT"
    - Gate A: Trigger HITL-R if template not found or invalid
    - Block any production activation attempt and log to audit
    - Ensure zero LLM invocations
    - _Requirements: 6.1–6.8_

  - [x] 12.2 Write property test: Default application merges all template values
    - **Property 16: Default application merges all template values**
    - **Validates: Requirements 6.3**

  - [x] 12.3 Write property test: Draft configurations always have DRAFT status
    - **Property 17: Draft configurations always have DRAFT status**
    - **Validates: Requirements 6.4, 6.6**

  - [x] 12.4 Write property test: Production activation is blocked
    - **Property 18: Production activation is blocked**
    - **Validates: Requirements 6.6, 6.7**

  - [x] 12.5 Write unit tests for Defaults Applicator
    - Test missing template triggers HITL-R
    - Test zero LLM calls during execution
    - Test production activation blocked and logged
    - _Requirements: 6.2, 6.7, 6.8_

- [x] 13. Step 7: Validation Configurator (Haiku + Sonnet) + PreMatchConfigDraft assembly
  - [x] 13.1 Implement Validation Configurator step executor
    - Micro-step 7.1: Invoke Claude Haiku with draft config and balance data to detect balance rows (structured JSON I/O)
    - Micro-step 7.2: Invoke Claude Sonnet with balance rows and available rules to assess rule applicability (structured JSON I/O)
    - Micro-step 7.2a: Enable applicable rules based on assessment
    - Micro-step 7.3: Execute validation pass against draft config to verify rule coherence
    - Micro-step 7.4: Assemble and persist PreMatchConfigDraft object
    - Gate A: Trigger HITL-R if all validation rules would be disabled
    - Gate B: Trigger HITL-T if rule applicability is ambiguous
    - Log every rule decision with policy reference, operator identity, and timestamp
    - _Requirements: 7.1–7.10_

  - [x] 13.2 Write property test: Validation rule enablement matches assessments
    - **Property 19: Validation rule enablement matches assessments**
    - **Validates: Requirements 7.3**

  - [x] 13.3 Write property test: All-rules-disabled triggers Gate A
    - **Property 20: All-rules-disabled triggers Gate A**
    - **Validates: Requirements 7.5**

  - [x] 13.4 Write property test: PreMatchConfigDraft completeness and correctness
    - **Property 21: PreMatchConfigDraft completeness and correctness**
    - **Validates: Requirements 15.1, 15.4, 15.5, 15.6**

  - [x] 13.5 Write property test: PreMatchConfigDraft JSON round-trip
    - **Property 22: PreMatchConfigDraft JSON round-trip**
    - **Validates: Requirements 15.2**

  - [x] 13.6 Write property test: PreMatchConfigDraft immutability
    - **Property 23: PreMatchConfigDraft immutability**
    - **Validates: Requirements 15.3**

  - [x] 13.7 Write unit tests for Validation Configurator
    - Test ambiguous rule applicability triggers HITL-T
    - Test all-rules-disabled triggers HITL-R
    - Test PreMatchConfigDraft has status DRAFT_PRE_MATCH and all required sections
    - _Requirements: 7.4, 7.5, 15.1, 15.4_

- [x] 14. Checkpoint — Ensure all step executor tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 15. Inter-step event schemas and validation
  - [x] 15.1 Implement event envelope and per-step payload validators
    - Create JSON Schema validators (or Zod schemas) for the event envelope and each step's payload: IngestionRegistered, FormatDetected, SchemaProfiled, AccountDiscovered, SelectivenessAssigned, DefaultsApplied, ValidationConfigured
    - Validate events at emission time and at consumption time (next step input)
    - _Requirements: 8.2, 8.3_

  - [x] 15.2 Write property test: Step output events contain all required fields
    - **Property 6: Step output events contain all required fields**
    - **Validates: Requirements 1.10, 2.7, 3.8, 4.7, 5.4, 6.5, 7.7, 8.2**

- [x] 16. HITL Gateway
  - [x] 16.1 Implement HITL-T payload generation and resolution handling
    - Implement `generateHITLTPayload(ingestionId, stepNumber, microStep, recommendation, confidenceScore, evidence)` — produces HITLTriagePayload
    - Implement `resolveHITLT(ingestionId, stepNumber, action, operatorId, editedValue?, reason?)` — processes resolution, logs decision, resumes pipeline
    - Available actions: APPROVE, EDIT, REJECT
    - _Requirements: 13.1–13.5_

  - [x] 16.2 Implement HITL-R payload generation and resolution handling
    - Implement `generateHITLRPayload(ingestionId, stepNumber, microStep, context)` — produces HITLReviewPayload with NO recommendation
    - Implement `resolveHITLR(ingestionId, stepNumber, action, reason, operatorId)` — processes resolution, logs action and reason, resumes pipeline
    - _Requirements: 14.1–14.4_

  - [x] 16.3 Write property test: HITL-T payload contract
    - **Property 27: HITL-T payload contract**
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.4**

  - [x] 16.4 Write property test: HITL-R payload contract
    - **Property 28: HITL-R payload contract**
    - **Validates: Requirements 14.1, 14.2**

  - [x] 16.5 Write property test: Pipeline resumes from halted step after gate resolution
    - **Property 29: Pipeline resumes from halted step after gate resolution**
    - **Validates: Requirements 11.5, 14.4**

- [x] 17. REST API endpoints
  - [x] 17.1 Implement REST API routes
    - `POST /api/pipeline/ingest` — Upload file and start pipeline (calls Ingestion Service)
    - `GET /api/pipeline/{ingestionId}/status` — Get current pipeline state from PipelineState table
    - `GET /api/pipeline/{ingestionId}/step/{stepNumber}` — Get step detail and output event from StepEvents table
    - `GET /api/pipeline/{ingestionId}/hitl/{stepNumber}` — Get HITL payload for a paused/halted step
    - `POST /api/pipeline/{ingestionId}/hitl/{stepNumber}/resolve` — Submit HITL resolution (delegates to HITL Gateway)
    - `GET /api/pipeline/{ingestionId}/draft` — Get PreMatchConfigDraft from ConfigDrafts table
    - `GET /api/pipeline/{ingestionId}/audit` — Get full audit trail from AuditLog table
    - _Requirements: 16.1–16.4, 17.1–17.5, 18.1–18.5, 19.1–19.6_

  - [x] 17.2 Write unit tests for API endpoints
    - Test ingest endpoint returns Ingestion ID
    - Test status endpoint returns current state
    - Test HITL resolve endpoint updates pipeline state
    - _Requirements: 16.3, 17.4, 18.5_

- [x] 18. Checkpoint — Ensure all backend tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 19. UI screens
  - [x] 19.1 Implement Ingestion Screen
    - File Upload Component (drag-and-drop or file picker with upload progress)
    - File Metadata List (file name, size, timestamp, source identifier)
    - Ingestion ID Display (shown after Step 1 completes)
    - Step 1 Completion Indicator (IN_PROGRESS, COMPLETED, FAILED)
    - CTA: "Continue to Format Detection" button (enabled on Step 1 success)
    - _Requirements: 16.1–16.4, 20.1_

  - [x] 19.2 Implement Step Progress View
    - Vertical or horizontal stepper showing Steps 1–7
    - Current step highlighted, execution mode badge per step (AUTO green, HITL-T amber, HITL-R red)
    - Status icons: ⏳ in progress, ✅ completed, ⛔ halted HITL-R, ⚠️ paused HITL-T, ⬜ pending
    - Step Detail Panel (expandable: micro-step progress, confidence scores, gate status)
    - CTA Button Bar: "Continue to Next Step" (AUTO), "Review Required" (gate triggered), "Proceed to Mapping (Step 8 — Out of Scope)" (disabled, after Step 7)
    - _Requirements: 17.1–17.5, 20.1–20.3_
run the 
  - [x] 19.3 Implement HITL-T Review Panel
    - Recommendation Summary (summary text + suggested action)
    - Confidence Score Display (numeric 0.0–1.0 with visual gauge)
    - Evidence Viewer (expandable list of evidence items)
    - Action Buttons: Approve (green), Edit (amber), Reject (red)
    - Edit opens inline editor for suggested value
    - Submits resolution to `POST /api/pipeline/{ingestionId}/hitl/{stepNumber}/resolve`
    - _Requirements: 18.1–18.5_

  - [x] 19.4 Implement PreMatch Review Screen
    - Schema Summary table (columns, inferred types, formats, completeness score)
    - Accounts & Sidedness (selected key, cardinality, feed roles, merge resolution)
    - Balance Handling Config (balance indicators, detection status, row count)
    - Enabled Validations List (rules table with enabled/disabled, policy reference, reason)
    - Confidence Summary (step scores + overall confidence, visual bar chart)
    - DRAFT_PRE_MATCH Status Badge
    - "Proceed to Mapping (Step 8 — Out of Scope)" button (disabled)
    - _Requirements: 19.1–19.6, 20.3_

  - [x] 19.5 Write property test: Step Progress View reflects pipeline state
    - **Property 31: Step Progress View reflects pipeline state**
    - **Validates: Requirements 17.2, 17.3**

  - [x] 19.6 Write unit tests for UI screens
    - Test Ingestion Screen renders file metadata and Ingestion ID
    - Test Step Progress View renders 7 steps with correct status icons
    - Test HITL-T panel renders recommendation, confidence, evidence, and action buttons
    - Test PreMatch Review Screen renders all sections
    - Test CTA buttons: Continue in AUTO, Review Required on gate, disabled Step 8 button
    - _Requirements: 16.1–16.4, 17.1–17.5, 18.1–18.5, 19.1–19.6, 20.1–20.3_

- [x] 20. Checkpoint — Ensure all UI tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 21. Integration tests and final wiring
  - [x] 21.1 Write integration test: End-to-end happy path
    - File upload → Steps 1–7 → PreMatchConfigDraft produced
    - Verify all 7 step events emitted in order with correct Ingestion ID
    - Verify PreMatchConfigDraft has status DRAFT_PRE_MATCH and all required sections
    - _Requirements: 8.1, 8.3, 15.1, 15.4_

  - [x] 21.2 Write integration test: HITL-R flow
    - Trigger Gate A → pipeline halts → human resolves → pipeline resumes from halted step
    - _Requirements: 9.1, 14.1–14.4_

  - [x] 21.3 Write integration test: HITL-T flow
    - Trigger Gate B → pipeline pauses → human triages (approve/edit/reject) → pipeline resumes
    - _Requirements: 9.2, 13.1–13.5_

  - [x] 21.4 Write integration test: Audit trail completeness
    - Full pipeline run → query audit log by Ingestion ID → verify all micro-step, gate, and human intervention entries present
    - _Requirements: 10.1–10.4_

  - [x] 21.5 Write integration test: State persistence and retry
    - Simulate transient failure → verify retry with backoff → verify state survives restart
    - _Requirements: 1.12, 11.4, 11.5_

- [x] 22. Final checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation after infrastructure, step executors, backend, and UI phases
- Property tests validate the 32 universal correctness properties from the design document using fast-check
- Unit tests validate specific examples and edge cases
- TypeScript is used throughout (backend + UI) as specified in the design's technology stack
- Steps 1 and 6 are purely deterministic (zero LLM calls); all other steps use Haiku + conditional/mandatory Sonnet
