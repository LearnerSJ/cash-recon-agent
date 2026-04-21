# Requirements Document

## Introduction

This document specifies the requirements for a React-based frontend application that provides a visual, interactive interface for the Agentic AI Cash Onboarding Swimlane pipeline. The frontend integrates with the existing REST API (`src/api/routes.ts`) and leverages the existing view-model derivation layer (`src/ui/`) to render pipeline state across six core screens: file upload/ingestion, step progress stepper, HITL-T review panel, HITL-R review panel, PreMatch review screen, and an audit trail view. The application enables operators to monitor pipeline execution, respond to human-in-the-loop gates, and review the final PreMatchConfigDraft output.

## Glossary

- **App_Shell**: The top-level React component that provides layout, routing, and global state context for the frontend application.
- **Ingestion_Screen**: The React screen component for uploading files and initiating the onboarding pipeline.
- **Step_Progress_View**: The React component that renders a 7-step stepper with status indicators, execution mode badges, and CTA buttons.
- **HITL_T_Panel**: The React component for reviewing and resolving Gate B (confidence-threshold triage) suspensions, displaying recommendations, evidence, and approve/edit/reject actions.
- **HITL_R_Panel**: The React component for reviewing and resolving Gate A (hard-stop review) suspensions, displaying context and requiring explicit operator action with a mandatory reason.
- **PreMatch_Review_Screen**: The React screen component that renders the final PreMatchConfigDraft output in a structured, read-only summary view.
- **API_Client**: A TypeScript module that encapsulates all HTTP calls to the backend REST API endpoints.
- **Pipeline_State**: The server-side state object tracking the current step, gate status, and outputs for a given ingestion run.
- **Gate_A**: A hard-stop human-in-the-loop gate (HITL-R) that halts the pipeline and requires explicit operator review with a mandatory reason.
- **Gate_B**: A confidence-threshold triage gate (HITL-T) that pauses the pipeline and presents a recommendation with approve/edit/reject actions.
- **PreMatchConfigDraft**: The versioned, immutable JSON output produced at the end of Step 7, summarizing all pipeline decisions.
- **View_Model**: A derived data structure produced by the existing `src/ui/` layer that transforms raw Pipeline_State or domain objects into display-ready shapes.
- **Polling_Service**: A mechanism within the frontend that periodically fetches Pipeline_State from the API to reflect real-time pipeline progress.

## Requirements

### Requirement 1: Application Shell and Routing

**User Story:** As an operator, I want a single-page application with navigation so that I can move between pipeline screens without full page reloads.

#### Acceptance Criteria

1. THE App_Shell SHALL render a persistent navigation sidebar with links to the Ingestion_Screen, Step_Progress_View, and PreMatch_Review_Screen.
2. THE App_Shell SHALL use client-side routing to render the correct screen component based on the current URL path.
3. WHEN no active ingestion exists, THE App_Shell SHALL default to the Ingestion_Screen route.
4. WHEN an ingestion is active, THE App_Shell SHALL display the current ingestion ID in the navigation header.
5. THE App_Shell SHALL provide a global error boundary that catches rendering errors and displays a fallback error message with a retry action.

### Requirement 2: File Upload and Ingestion

**User Story:** As an operator, I want to upload a file and start the onboarding pipeline so that the system begins processing my data.

#### Acceptance Criteria

1. THE Ingestion_Screen SHALL render a file upload area that accepts a single file via drag-and-drop or file picker.
2. WHEN a file is selected, THE Ingestion_Screen SHALL display the file name and file size before submission.
3. WHEN the operator submits the file, THE API_Client SHALL send a POST request to `/api/pipeline/ingest` with the fileName, fileSize, and sourceIdentifier fields.
4. WHEN the API returns a 201 response with an ingestionId, THE Ingestion_Screen SHALL display the assigned ingestion ID and transition to the Step_Progress_View.
5. IF the API returns a 400 or 500 error, THEN THE Ingestion_Screen SHALL display the error message from the response body and keep the upload form active.
6. WHILE a file upload request is in progress, THE Ingestion_Screen SHALL disable the submit button and display a loading indicator.
7. THE Ingestion_Screen SHALL leverage the existing `buildIngestionScreenViewModel` function from `src/ui/ingestion-screen.ts` to derive display state from Pipeline_State.

### Requirement 3: Step Progress Stepper

**User Story:** As an operator, I want to see a visual 7-step progress stepper so that I can monitor which pipeline step is currently executing and which steps have completed.

#### Acceptance Criteria

1. THE Step_Progress_View SHALL render seven step nodes in a horizontal or vertical stepper layout, each displaying the step number, step name, and a status icon.
2. THE Step_Progress_View SHALL leverage the existing `buildStepProgressViewModel` function from `src/ui/step-progress-view.ts` to derive step nodes, current step, and CTA buttons from Pipeline_State.
3. WHEN a step has status icon ⏳, THE Step_Progress_View SHALL render that step node with an "executing" visual style.
4. WHEN a step has status icon ✅, THE Step_Progress_View SHALL render that step node with a "completed" visual style.
5. WHEN a step has status icon ⛔, THE Step_Progress_View SHALL render that step node with a "gate-a-halted" visual style and display a "Review Required" badge.
6. WHEN a step has status icon ⚠️, THE Step_Progress_View SHALL render that step node with a "gate-b-paused" visual style and display a "Triage Required" badge.
7. WHEN a step has status icon ⬜, THE Step_Progress_View SHALL render that step node with a "pending" visual style.
8. WHEN the CTA button array contains a button with type "review_required", THE Step_Progress_View SHALL render a prominent action button that navigates to the appropriate HITL panel (HITL_T_Panel for Gate B, HITL_R_Panel for Gate A).
9. THE Polling_Service SHALL fetch Pipeline_State from `GET /api/pipeline/{ingestionId}/status` at a configurable interval (default 3 seconds) and update the Step_Progress_View accordingly.
10. WHEN Pipeline_State reaches DRAFT_PRODUCED, THE Polling_Service SHALL stop polling and THE Step_Progress_View SHALL display a "View Draft" CTA that navigates to the PreMatch_Review_Screen.
11. WHEN Pipeline_State reaches PIPELINE_REJECTED, THE Polling_Service SHALL stop polling and THE Step_Progress_View SHALL display a rejection message with the failed step highlighted.

### Requirement 4: HITL-T Review Panel (Gate B)

**User Story:** As an operator, I want to review confidence-threshold triage recommendations so that I can approve, edit, or reject the system's suggestion before the pipeline continues.

#### Acceptance Criteria

1. WHEN the operator navigates to the HITL_T_Panel for a given ingestion and step, THE API_Client SHALL fetch the HITL payload from `GET /api/pipeline/{ingestionId}/hitl/{stepNumber}`.
2. THE HITL_T_Panel SHALL leverage the existing `buildHITLReviewPanelViewModel` function from `src/ui/hitl-review-panel.ts` to derive the display model from the HITL triage payload.
3. THE HITL_T_Panel SHALL display the recommendation summary, suggested action, and suggested value.
4. THE HITL_T_Panel SHALL display the confidence score with a visual indicator reflecting the confidence level (high, medium, or low).
5. THE HITL_T_Panel SHALL render each evidence item with a type label, description, and an expandable data section.
6. THE HITL_T_Panel SHALL render action buttons for each available action (Approve, Edit, Reject) with distinct visual variants.
7. WHEN the operator selects the "Edit" action, THE HITL_T_Panel SHALL display an input field pre-populated with the suggested value, allowing the operator to provide an edited value.
8. WHEN the operator submits a resolution, THE API_Client SHALL send a POST request to `/api/pipeline/{ingestionId}/hitl/{stepNumber}/resolve` with the action, operatorId, and optional editedValue and reason fields.
9. WHEN the resolution API returns a success response, THE HITL_T_Panel SHALL display a confirmation message and navigate back to the Step_Progress_View.
10. IF the resolution API returns an error, THEN THE HITL_T_Panel SHALL display the error message and keep the action buttons active.

### Requirement 5: HITL-R Review Panel (Gate A)

**User Story:** As an operator, I want to review hard-stop gate context so that I can provide an explicit action and reason before the pipeline can proceed or be rejected.

#### Acceptance Criteria

1. WHEN the operator navigates to the HITL_R_Panel for a given ingestion and step, THE API_Client SHALL fetch the HITL payload from `GET /api/pipeline/{ingestionId}/hitl/{stepNumber}`.
2. THE HITL_R_Panel SHALL display the trigger reason from the context object.
3. THE HITL_R_Panel SHALL display any affected data and step state from the context object in a structured, readable format.
4. THE HITL_R_Panel SHALL render an action input field where the operator provides a free-form action string.
5. THE HITL_R_Panel SHALL render a mandatory reason text area that the operator must fill before submission.
6. WHILE the reason text area is empty, THE HITL_R_Panel SHALL disable the submit button.
7. WHEN the operator submits a resolution, THE API_Client SHALL send a POST request to `/api/pipeline/{ingestionId}/hitl/{stepNumber}/resolve` with the action, operatorId, and reason fields.
8. WHEN the resolution API returns a success response, THE HITL_R_Panel SHALL display a confirmation message and navigate back to the Step_Progress_View.
9. IF the resolution API returns an error, THEN THE HITL_R_Panel SHALL display the error message and keep the form active.

### Requirement 6: PreMatch Review Screen

**User Story:** As an operator, I want to review the final PreMatchConfigDraft output so that I can verify all pipeline decisions before the configuration proceeds to matching.

#### Acceptance Criteria

1. WHEN the operator navigates to the PreMatch_Review_Screen, THE API_Client SHALL fetch the draft from `GET /api/pipeline/{ingestionId}/draft`.
2. THE PreMatch_Review_Screen SHALL leverage the existing `buildPreMatchReviewScreenViewModel` function from `src/ui/prematch-review-screen.ts` to derive the display model from the PreMatchConfigDraft.
3. THE PreMatch_Review_Screen SHALL display a schema summary section with a table of columns showing name, inferred type, detected format, and nullable status.
4. THE PreMatch_Review_Screen SHALL display an accounts and sidedness section showing the selected account key, cardinality score, feed roles with confidence, and merge resolution details.
5. THE PreMatch_Review_Screen SHALL display a balance handling section showing balance indicator columns and balance row detection status.
6. THE PreMatch_Review_Screen SHALL display an enabled validations section with a table of rules showing rule name, enabled status, policy reference, and reason.
7. THE PreMatch_Review_Screen SHALL display a confidence summary section with per-step confidence scores, HITL trigger indicators, and an overall confidence score.
8. THE PreMatch_Review_Screen SHALL render a "Proceed to Mapping" button that is disabled, with a tooltip indicating that Step 8 is out of scope.
9. IF the draft API returns a 404 error, THEN THE PreMatch_Review_Screen SHALL display a message indicating that no draft is available for the current ingestion.

### Requirement 7: API Client Integration

**User Story:** As a developer, I want a centralized API client module so that all REST API calls are consistent, typed, and easy to maintain.

#### Acceptance Criteria

1. THE API_Client SHALL export typed functions for each backend endpoint: `ingestFile`, `getStatus`, `getStepDetail`, `getHITLPayload`, `resolveHITL`, `getDraft`, and `getAuditTrail`.
2. THE API_Client SHALL use the base URL from an environment variable or configuration constant.
3. WHEN an API call receives a non-2xx response, THE API_Client SHALL parse the error body and throw a typed error containing the status code and error message.
4. THE API_Client SHALL set the `Content-Type` header to `application/json` for all POST requests.
5. THE API_Client SHALL accept and forward an `AbortSignal` parameter on all fetch calls to support request cancellation.

### Requirement 8: Polling and Real-Time State Updates

**User Story:** As an operator, I want the pipeline status to update automatically so that I can see progress without manually refreshing the page.

#### Acceptance Criteria

1. THE Polling_Service SHALL expose a React hook (`usePollingStatus`) that accepts an ingestion ID and a polling interval in milliseconds.
2. WHEN the hook is active, THE Polling_Service SHALL call `GET /api/pipeline/{ingestionId}/status` at the specified interval.
3. WHEN the Pipeline_State reaches a terminal state (DRAFT_PRODUCED or PIPELINE_REJECTED), THE Polling_Service SHALL stop polling automatically.
4. WHEN the component using the hook unmounts, THE Polling_Service SHALL cancel any in-flight requests and stop polling.
5. IF a polling request fails, THEN THE Polling_Service SHALL retry on the next interval without crashing the application.

### Requirement 9: Accessibility and Responsive Layout

**User Story:** As an operator, I want the application to be usable on different screen sizes and with assistive technologies so that all team members can operate the pipeline.

#### Acceptance Criteria

1. THE App_Shell SHALL use semantic HTML elements (nav, main, header, section) for the application layout.
2. THE Step_Progress_View SHALL provide ARIA labels on each step node indicating the step name and current status.
3. THE HITL_T_Panel and HITL_R_Panel SHALL associate form labels with their input fields using `htmlFor` and `id` attributes.
4. THE App_Shell SHALL render a responsive layout that stacks the navigation above the content area on viewports narrower than 768 pixels.
5. WHEN a form submission is in progress, THE HITL_T_Panel and HITL_R_Panel SHALL announce the loading state to screen readers using an ARIA live region.
