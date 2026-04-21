# Implementation Plan: React Frontend

## Overview

Build a React 18 SPA that provides an operator-facing UI for the Agentic AI Cash Onboarding pipeline. The frontend consumes the existing REST API and delegates state derivation to the existing `src/ui/` view-model layer. Implementation proceeds bottom-up: API client → hooks → context → shared components → screen components → app shell with routing.

## Tasks

- [x] 1. Set up React project structure and dependencies
  - Install React 18, React Router v6, React DOM, and their type definitions
  - Install `@testing-library/react`, `@testing-library/jest-dom`, and `jsdom` as dev dependencies
  - Update `vitest` config to support `jsdom` environment for component tests
  - Create the `src/ui/react/` directory structure as specified in the design (screens/, components/, hooks/, context/, styles/)
  - _Requirements: 1.1, 1.2_

- [x] 2. Implement API client and core hooks
  - [x] 2.1 Create the typed API client (`src/ui/react/api-client.ts`)
    - Implement `createApiClient` factory function with `baseUrl` config
    - Implement all seven endpoint functions: `ingestFile`, `getStatus`, `getStepDetail`, `getHITLPayload`, `resolveHITL`, `getDraft`, `getAuditTrail`
    - Set `Content-Type: application/json` header on all POST requests
    - Parse non-2xx responses into typed `ApiError` with `statusCode` and `message`
    - Forward `AbortSignal` parameter to all `fetch` calls
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_

  - [ ]* 2.2 Write property test: API client POST request correctness
    - **Property 1: API client POST request correctness**
    - **Validates: Requirements 2.3, 4.8, 5.7, 7.4**

  - [ ]* 2.3 Write property test: API client non-2xx error parsing
    - **Property 2: API client non-2xx error parsing**
    - **Validates: Requirements 7.3**

  - [ ]* 2.4 Write property test: API client AbortSignal forwarding
    - **Property 3: API client AbortSignal forwarding**
    - **Validates: Requirements 7.5**

  - [x] 2.5 Create the generic fetch-with-state hook (`src/ui/react/hooks/use-api.ts`)
    - Implement a reusable hook that wraps async API calls with loading, data, and error state
    - Handle AbortController cleanup on unmount
    - _Requirements: 7.5, 8.4_

  - [x] 2.6 Create the polling status hook (`src/ui/react/hooks/use-polling-status.ts`)
    - Implement `usePollingStatus` hook accepting `ingestionId` and optional `intervalMs` (default 3000)
    - Poll `getStatus` at the configured interval using `setInterval`
    - Stop polling when `currentState` is `DRAFT_PRODUCED` or `PIPELINE_REJECTED`
    - Cancel in-flight requests on unmount via `AbortController`
    - Catch errors without crashing; set `error` field and continue polling on next interval
    - Expose `refetch` function for manual refresh
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_

  - [ ]* 2.7 Write property test: Polling interval correctness
    - **Property 4: Polling interval correctness**
    - **Validates: Requirements 3.9, 8.2**

  - [ ]* 2.8 Write property test: Polling stops on terminal states
    - **Property 5: Polling stops on terminal states**
    - **Validates: Requirements 8.3**

  - [ ]* 2.9 Write property test: Polling error resilience
    - **Property 6: Polling error resilience**
    - **Validates: Requirements 8.5**

- [x] 3. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Implement context and shared components
  - [x] 4.1 Create the IngestionContext (`src/ui/react/context/ingestion-context.ts`)
    - Implement `IngestionContext`, `IngestionProvider`, and `useIngestion` hook
    - Store and expose `ingestionId` and `setIngestionId`
    - _Requirements: 1.4, 2.4_

  - [x] 4.2 Create the ErrorBoundary component (`src/ui/react/ErrorBoundary.tsx`)
    - Implement a class-based error boundary wrapping the main content area
    - Display fallback UI with error message and a "Retry" button that resets error state
    - _Requirements: 1.5_

  - [x] 4.3 Create shared UI components
    - Implement `LoadingSpinner` (`src/ui/react/components/LoadingSpinner.tsx`)
    - Implement `NavSidebar` (`src/ui/react/components/NavSidebar.tsx`) with links to Ingestion, Step Progress, and PreMatch screens using semantic `<nav>` element
    - Implement `StepNode` (`src/ui/react/components/StepNode.tsx`) with status icon → CSS class mapping (⏳→executing, ✅→completed, ⛔→gate-a-halted, ⚠️→gate-b-paused, ⬜→pending) and ARIA labels containing step name and status
    - Implement `CTAButton` (`src/ui/react/components/CTAButton.tsx`)
    - Implement `ConfidenceIndicator` (`src/ui/react/components/ConfidenceIndicator.tsx`) with visual indicator for high/medium/low levels
    - Implement `EvidenceItem` (`src/ui/react/components/EvidenceItem.tsx`) with type label, description, and expandable data section
    - _Requirements: 1.1, 3.1, 3.3, 3.4, 3.5, 3.6, 3.7, 4.4, 4.5, 4.6, 9.1, 9.2_

  - [ ]* 4.4 Write property test: Step node ARIA labels contain name and status
    - **Property 8: Step node ARIA labels contain name and status**
    - **Validates: Requirements 9.2**

  - [ ]* 4.5 Write property test: Evidence item rendering completeness
    - **Property 9: Evidence item rendering completeness**
    - **Validates: Requirements 4.5**

- [x] 5. Implement screen components
  - [x] 5.1 Implement IngestionScreen (`src/ui/react/screens/IngestionScreen.tsx`)
    - Render file upload area accepting a single file via drag-and-drop or file picker
    - Display file name and size after selection
    - On submit, call `ingestFile` via API client; on 201 success, set ingestion ID in context and navigate to Step Progress View
    - On error, display error message inline and keep form active
    - Disable submit button and show loading indicator while request is in progress
    - Integrate with `buildIngestionScreenViewModel` from `src/ui/ingestion-screen.ts`
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

  - [x] 5.2 Implement StepProgressView screen (`src/ui/react/screens/StepProgressView.tsx`)
    - Use `usePollingStatus` hook to fetch and auto-update pipeline state
    - Pass pipeline state to `buildStepProgressViewModel` from `src/ui/step-progress-view.ts`
    - Render 7 `StepNode` components from the view model
    - Render CTA buttons: "Review Required" navigates to appropriate HITL panel, "View Draft" navigates to PreMatch screen
    - On `DRAFT_PRODUCED`, show "View Draft" CTA; on `PIPELINE_REJECTED`, show rejection message with failed step highlighted
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11_

  - [x] 5.3 Implement HITLTPanel screen (`src/ui/react/screens/HITLTPanel.tsx`)
    - Fetch HITL payload on mount via `getHITLPayload`
    - Pass payload to `buildHITLReviewPanelViewModel` from `src/ui/hitl-review-panel.ts`
    - Render recommendation summary, confidence indicator, evidence items, and action buttons
    - On "Edit" action, show input field pre-populated with suggested value
    - On submit, call `resolveHITL`; on success, show confirmation and navigate to Step Progress View
    - On error, display error message and keep action buttons active
    - Announce loading state to screen readers via ARIA live region
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 9.3, 9.5_

  - [x] 5.4 Implement HITLRPanel screen (`src/ui/react/screens/HITLRPanel.tsx`)
    - Fetch HITL payload on mount via `getHITLPayload`
    - Display trigger reason and context data in structured format
    - Render action input field and mandatory reason text area
    - Disable submit button while reason is empty or whitespace-only
    - On submit, call `resolveHITL`; on success, show confirmation and navigate to Step Progress View
    - On error, display error message and keep form active
    - Associate form labels with inputs using `htmlFor`/`id`; announce loading via ARIA live region
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 9.3, 9.5_

  - [ ]* 5.5 Write property test: HITL-R submit disabled for empty reason
    - **Property 7: HITL-R submit disabled for empty reason**
    - **Validates: Requirements 5.6**

  - [x] 5.6 Implement PreMatchReviewScreen (`src/ui/react/screens/PreMatchReviewScreen.tsx`)
    - Fetch draft on mount via `getDraft`
    - Pass draft to `buildPreMatchReviewScreenViewModel` from `src/ui/prematch-review-screen.ts`
    - Render schema summary table, accounts & sidedness section, balance handling section, enabled validations table, and confidence summary section
    - Render disabled "Proceed to Mapping" button with tooltip indicating Step 8 is out of scope
    - On 404 error, display "No draft available" message
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9_

  - [x] 5.7 Implement AuditTrailView screen (`src/ui/react/screens/AuditTrailView.tsx`)
    - Fetch audit trail on mount via `getAuditTrail`
    - Render audit log entries in a chronological list with entry type, timestamp, and details
    - _Requirements: 7.1_

- [x] 6. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Wire up App shell, routing, and styles
  - [x] 7.1 Create the App component with routing (`src/ui/react/App.tsx`)
    - Wrap application in `IngestionProvider` and `ErrorBoundary`
    - Configure React Router v6 with routes: `/` → IngestionScreen, `/progress/:ingestionId` → StepProgressView, `/hitl-t/:ingestionId/:stepNumber` → HITLTPanel, `/hitl-r/:ingestionId/:stepNumber` → HITLRPanel, `/draft/:ingestionId` → PreMatchReviewScreen, `/audit/:ingestionId` → AuditTrailView
    - Render `NavSidebar` persistently alongside main content
    - Default to Ingestion Screen when no active ingestion exists; display ingestion ID in nav header when active
    - Use semantic HTML: `<nav>`, `<main>`, `<header>`, `<section>`
    - Implement responsive layout that stacks navigation above content on viewports < 768px
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 9.1, 9.4_

  - [x] 7.2 Create CSS Module stylesheets
    - Create `src/ui/react/styles/app.module.css` for app shell layout and responsive breakpoints
    - Create `src/ui/react/styles/stepper.module.css` for step node status styles (executing, completed, gate-a-halted, gate-b-paused, pending)
    - Create `src/ui/react/styles/hitl.module.css` for HITL panel layouts, action button variants, and confidence indicator
    - Create `src/ui/react/styles/prematch.module.css` for PreMatch review tables and sections
    - _Requirements: 3.3, 3.4, 3.5, 3.6, 3.7, 9.4_

  - [ ]* 7.3 Write unit tests for App shell and routing
    - Test that NavSidebar renders correct links
    - Test that routes render correct screen components
    - Test error boundary fallback rendering
    - Test responsive layout behavior
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 9.4_

- [x] 8. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate universal correctness properties from the design document
- Unit tests validate specific examples and edge cases
- The React layer is intentionally thin — all business-logic state derivation uses the existing `src/ui/` view-model functions
