# Design Document: React Frontend

## Overview

This design describes a React single-page application (SPA) that provides an operator-facing UI for the Agentic AI Cash Onboarding pipeline. The frontend renders six screens — file upload/ingestion, step progress stepper, HITL-T review panel, HITL-R review panel, PreMatch review, and audit trail — by consuming the existing REST API (`src/api/routes.ts`) and delegating display-state derivation to the existing view-model layer (`src/ui/`).

The key architectural decision is a thin React layer: React components own rendering and user interaction, while all business-logic-heavy state derivation stays in the existing pure TypeScript view-model functions. This keeps the React layer testable, avoids duplicating logic, and preserves the investment in the current `src/ui/` module.

Technology choices:
- React 18 with functional components and hooks
- React Router v6 for client-side routing
- Native `fetch` API wrapped in a typed API client (no axios — keeps bundle small)
- CSS Modules for scoped styling (no heavy UI framework — keeps control over accessibility)
- Vitest + React Testing Library for component tests
- fast-check (already in devDependencies) for property-based tests on the API client and hook logic

## Architecture

### High-Level Data Flow

```mermaid
graph LR
    subgraph Browser
        A[React Components] -->|call| B[Custom Hooks]
        B -->|call| C[API Client]
        B -->|call| D[View-Model Layer<br/>src/ui/*]
        A -->|render| E[DOM]
    end
    C -->|HTTP| F[REST API<br/>src/api/routes.ts]
    F -->|DynamoDB| G[(Pipeline State)]
```

### Routing Structure

```mermaid
graph TD
    AppShell --> Router
    Router -->|/| IngestionScreen
    Router -->|/progress/:ingestionId| StepProgressView
    Router -->|/hitl-t/:ingestionId/:stepNumber| HITLTPanel
    Router -->|/hitl-r/:ingestionId/:stepNumber| HITLRPanel
    Router -->|/draft/:ingestionId| PreMatchReviewScreen
    Router -->|/audit/:ingestionId| AuditTrailView
```

### Component Hierarchy

```mermaid
graph TD
    AppShell --> ErrorBoundary
    ErrorBoundary --> NavSidebar
    ErrorBoundary --> MainContent
    MainContent --> IngestionScreen
    MainContent --> StepProgressView
    MainContent --> HITLTPanel
    MainContent --> HITLRPanel
    MainContent --> PreMatchReviewScreen
    MainContent --> AuditTrailView

    IngestionScreen --> FileUploadArea
    IngestionScreen --> FileMetadataDisplay
    IngestionScreen --> SubmitButton

    StepProgressView --> StepperBar
    StepperBar --> StepNode["StepNode (×7)"]
    StepProgressView --> CTAButtonGroup

    HITLTPanel --> RecommendationSummary
    HITLTPanel --> ConfidenceIndicator
    HITLTPanel --> EvidenceList
    HITLTPanel --> ActionButtonGroup
    HITLTPanel --> EditValueInput

    HITLRPanel --> TriggerReasonDisplay
    HITLRPanel --> ContextDataDisplay
    HITLRPanel --> ActionInput
    HITLRPanel --> ReasonTextArea
    HITLRPanel --> SubmitResolveButton

    PreMatchReviewScreen --> SchemaSummaryTable
    PreMatchReviewScreen --> AccountsSidednessSection
    PreMatchReviewScreen --> BalanceHandlingSection
    PreMatchReviewScreen --> EnabledValidationsTable
    PreMatchReviewScreen --> ConfidenceSummarySection
```

### State Management Approach

No external state library (Redux, Zustand) is needed. The application state is server-driven — the pipeline state lives in DynamoDB and is fetched via polling. Local state is minimal and component-scoped.

State strategy per concern:

| Concern | Strategy | Location |
|---|---|---|
| Current ingestion ID | React Context (`IngestionContext`) | `AppShell` provider |
| Pipeline status | `usePollingStatus` hook → local state | `StepProgressView` |
| HITL payloads | `useEffect` fetch on mount → local state | `HITLTPanel`, `HITLRPanel` |
| Draft data | `useEffect` fetch on mount → local state | `PreMatchReviewScreen` |
| File upload form | `useState` | `IngestionScreen` |
| Form inputs (HITL) | `useState` | Panel components |
| Error state | `useState` per screen + `ErrorBoundary` | Each screen |
| Loading state | `useState` per async operation | Each screen |

### Polling Architecture

```mermaid
sequenceDiagram
    participant C as StepProgressView
    participant H as usePollingStatus
    participant API as API Client
    participant S as Server

    C->>H: usePollingStatus(ingestionId, 3000)
    loop Every 3s
        H->>API: getStatus(ingestionId, signal)
        API->>S: GET /api/pipeline/{id}/status
        S-->>API: PipelineState
        API-->>H: typed response
        H->>H: Update state, check terminal
    end
    Note over H: Stops on DRAFT_PRODUCED or PIPELINE_REJECTED
    C->>H: unmount → cleanup AbortController
```

## Components and Interfaces

### API Client (`src/ui/react/api-client.ts`)

```typescript
export interface ApiClientConfig {
  baseUrl: string;
}

export interface ApiError {
  statusCode: number;
  message: string;
}

export function createApiClient(config: ApiClientConfig): {
  ingestFile(params: { fileName: string; fileSize: number; sourceIdentifier: string }, signal?: AbortSignal): Promise<{ ingestionId: string }>;
  getStatus(ingestionId: string, signal?: AbortSignal): Promise<PipelineStatusResponse>;
  getStepDetail(ingestionId: string, stepNumber: number, signal?: AbortSignal): Promise<StepEvent<unknown>>;
  getHITLPayload(ingestionId: string, stepNumber: number, signal?: AbortSignal): Promise<HITLPayloadResponse>;
  resolveHITL(ingestionId: string, stepNumber: number, body: HITLResolveBody, signal?: AbortSignal): Promise<{ resolved: boolean }>;
  getDraft(ingestionId: string, signal?: AbortSignal): Promise<PreMatchConfigDraft>;
  getAuditTrail(ingestionId: string, signal?: AbortSignal): Promise<{ entries: AuditLogEntry[] }>;
};
```

### Polling Hook (`src/ui/react/hooks/use-polling-status.ts`)

```typescript
export interface UsePollingStatusResult {
  pipelineState: PipelineStatusResponse | null;
  isPolling: boolean;
  error: ApiError | null;
  /** Force an immediate refetch */
  refetch: () => void;
}

export function usePollingStatus(
  ingestionId: string | null,
  intervalMs?: number,  // default 3000
): UsePollingStatusResult;
```

### Ingestion Context (`src/ui/react/context/ingestion-context.ts`)

```typescript
export interface IngestionContextValue {
  ingestionId: string | null;
  setIngestionId: (id: string | null) => void;
}

export const IngestionContext: React.Context<IngestionContextValue>;
export function IngestionProvider(props: { children: React.ReactNode }): JSX.Element;
export function useIngestion(): IngestionContextValue;
```

### Screen Components

Each screen component follows the same pattern:
1. Fetch data from API client (or receive via polling hook)
2. Pass raw API response to the existing view-model builder function
3. Render the view-model fields

Example interface for `StepProgressView`:

```typescript
// Consumes usePollingStatus → passes PipelineState to buildStepProgressViewModel
// Renders StepNode[] and CTAButton[] from the view model
export function StepProgressViewScreen(): JSX.Element;
```

### View-Model Integration Points

| Screen | View-Model Function | Source Module |
|---|---|---|
| IngestionScreen | `buildIngestionScreenViewModel` | `src/ui/ingestion-screen.ts` |
| StepProgressView | `buildStepProgressViewModel` | `src/ui/step-progress-view.ts` |
| HITL-T Panel | `buildHITLReviewPanelViewModel` | `src/ui/hitl-review-panel.ts` |
| HITL-R Panel | (direct field mapping from `HITLReviewPayload`) | `src/types/hitl.ts` |
| PreMatch Review | `buildPreMatchReviewScreenViewModel` | `src/ui/prematch-review-screen.ts` |

## Data Models

### API Response Types (frontend-facing)

```typescript
/** Response from GET /api/pipeline/{id}/status */
export interface PipelineStatusResponse {
  ingestionId: string;
  currentState: PipelineStateEnum;
  currentStep: number;
  createdAt: string;
  updatedAt: string;
}

/** Response from GET /api/pipeline/{id}/hitl/{step} */
export interface HITLPayloadResponse {
  gateType: 'GATE_A' | 'GATE_B';
  stepNumber: number;
  payload: HITLTriagePayload | HITLReviewPayload;
}

/** Body for POST /api/pipeline/{id}/hitl/{step}/resolve */
export interface HITLResolveBody {
  action: string;
  operatorId: string;
  reason?: string;
  editedValue?: unknown;
}
```

### Component Props Types

```typescript
export interface StepNodeProps {
  stepNumber: number;
  stepName: string;
  statusIcon: StepStatusIcon;
  executionMode: ExecutionMode | null;
  isCurrent: boolean;
}

export interface CTAButtonProps {
  label: string;
  type: CTAType;
  enabled: boolean;
  onClick: () => void;
}

export interface EvidenceItemProps {
  type: string;
  description: string;
  data: unknown;
  expanded: boolean;
  onToggle: () => void;
}

export interface ConfidenceIndicatorProps {
  score: number;
  level: 'high' | 'medium' | 'low';
}
```

### File Structure

```
src/ui/react/
├── api-client.ts              # Typed fetch wrapper
├── App.tsx                     # AppShell + Router + IngestionProvider
├── ErrorBoundary.tsx           # Global error boundary
├── context/
│   └── ingestion-context.ts    # IngestionContext + provider + hook
├── hooks/
│   ├── use-polling-status.ts   # Polling hook
│   └── use-api.ts              # Generic fetch-with-state hook
├── screens/
│   ├── IngestionScreen.tsx
│   ├── StepProgressView.tsx
│   ├── HITLTPanel.tsx
│   ├── HITLRPanel.tsx
│   ├── PreMatchReviewScreen.tsx
│   └── AuditTrailView.tsx
├── components/
│   ├── NavSidebar.tsx
│   ├── StepNode.tsx
│   ├── CTAButton.tsx
│   ├── ConfidenceIndicator.tsx
│   ├── EvidenceItem.tsx
│   └── LoadingSpinner.tsx
└── styles/
    ├── app.module.css
    ├── stepper.module.css
    ├── hitl.module.css
    └── prematch.module.css
```


## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: API client POST request correctness

*For any* valid POST request payload (ingest file params or HITL resolve body), the API client SHALL send a request with the `Content-Type: application/json` header and a JSON body containing all required fields with their exact provided values.

**Validates: Requirements 2.3, 4.8, 5.7, 7.4**

### Property 2: API client non-2xx error parsing

*For any* non-2xx HTTP status code (400–599) and any error message string, when the API client receives such a response, it SHALL throw a typed `ApiError` containing the exact status code and the error message parsed from the response body.

**Validates: Requirements 7.3**

### Property 3: API client AbortSignal forwarding

*For any* API client function call where an `AbortSignal` is provided, the underlying `fetch` call SHALL receive that same signal, and aborting the signal SHALL cause the fetch to reject with an abort error.

**Validates: Requirements 7.5**

### Property 4: Polling interval correctness

*For any* positive polling interval and active ingestion ID, the `usePollingStatus` hook SHALL call the status API endpoint approximately `floor(elapsed / interval)` times within the elapsed duration.

**Validates: Requirements 3.9, 8.2**

### Property 5: Polling stops on terminal states

*For any* sequence of pipeline state responses where the final response has `currentState` equal to `DRAFT_PRODUCED` or `PIPELINE_REJECTED`, the polling hook SHALL stop making further API calls after receiving that terminal state.

**Validates: Requirements 8.3**

### Property 6: Polling error resilience

*For any* error response (network failure, non-2xx status) during a polling cycle, the polling hook SHALL not throw or crash, and SHALL continue polling on the next interval.

**Validates: Requirements 8.5**

### Property 7: HITL-R submit disabled for empty reason

*For any* string that is empty or composed entirely of whitespace characters, the HITL-R panel submit button SHALL be disabled. For any string containing at least one non-whitespace character, the submit button SHALL be enabled.

**Validates: Requirements 5.6**

### Property 8: Step node ARIA labels contain name and status

*For any* step node with a given step name and status icon, the rendered ARIA label SHALL contain both the step name text and a human-readable status description corresponding to the status icon.

**Validates: Requirements 9.2**

### Property 9: Evidence item rendering completeness

*For any* evidence item with a type string, description string, and data payload, the rendered evidence component SHALL display the type as a label, the description as text, and provide an expandable section containing the data.

**Validates: Requirements 4.5**

## Error Handling

### API Client Errors

- All API client functions throw a typed `ApiError` with `statusCode` and `message` fields on non-2xx responses.
- Components catch `ApiError` in their fetch handlers and display the `message` to the user.
- Network errors (fetch rejects) are caught and displayed as a generic "Network error — please check your connection" message.

### Error Boundary

- A global `ErrorBoundary` wraps the main content area in `AppShell`.
- On unhandled render errors, it displays a fallback UI with the error message and a "Retry" button that resets the error state.
- The error boundary does NOT catch errors in event handlers or async code — those are handled per-component.

### Polling Errors

- The `usePollingStatus` hook catches all errors from `getStatus` calls.
- On error, it sets an `error` field in its return value but does NOT stop polling.
- The `StepProgressView` can display a non-blocking warning when `error` is set while still showing the last known state.

### Form Submission Errors

- HITL panels and the ingestion screen catch API errors on form submission.
- On error, the error message is displayed inline and the form remains active for retry.
- The submit button is re-enabled after an error so the operator can retry.

### Request Cancellation

- All API calls accept an `AbortSignal`.
- The polling hook creates an `AbortController` per interval cycle and aborts it on cleanup.
- Component unmount triggers abort of any in-flight requests via `useEffect` cleanup.

## Testing Strategy

### Unit Tests (Example-Based)

Unit tests cover specific rendering scenarios, routing, and UI interactions using React Testing Library:

- **AppShell**: Renders sidebar with correct links, routes to correct screens, displays ingestion ID, error boundary fallback
- **IngestionScreen**: File upload area rendering, file metadata display, submit button states, success/error flows
- **StepProgressView**: 7 step nodes render, status icon → CSS class mapping (⏳→executing, ✅→completed, ⛔→halted, ⚠️→paused, ⬜→pending), CTA button navigation, terminal state displays
- **HITLTPanel**: Recommendation display, confidence indicator, action buttons, edit input, success/error flows
- **HITLRPanel**: Trigger reason display, context data, action input, reason textarea, submit disabled/enabled, success/error flows
- **PreMatchReviewScreen**: Schema table, accounts section, balance section, validations table, confidence summary, disabled proceed button, 404 handling
- **Accessibility**: Semantic HTML elements, label-input associations, ARIA live regions

### Property-Based Tests (fast-check)

Property-based tests use `fast-check` (already in devDependencies) with a minimum of 100 iterations per property. Each test is tagged with its design property reference.

| Property | Test File | What It Generates |
|---|---|---|
| Property 1: POST correctness | `api-client.property.test.ts` | Random file names, sizes, source IDs, HITL actions, operator IDs, reasons |
| Property 2: Error parsing | `api-client.property.test.ts` | Random status codes (400–599), random error message strings |
| Property 3: AbortSignal | `api-client.property.test.ts` | Random API function selection, random params |
| Property 4: Polling interval | `use-polling-status.property.test.ts` | Random positive intervals (100–10000ms), random elapsed durations |
| Property 5: Terminal states | `use-polling-status.property.test.ts` | Random sequences of non-terminal states followed by DRAFT_PRODUCED or PIPELINE_REJECTED |
| Property 6: Error resilience | `use-polling-status.property.test.ts` | Random error types (network, 4xx, 5xx) at random positions in polling sequence |
| Property 7: Empty reason | `hitl-r-panel.property.test.ts` | Random whitespace-only strings and random non-empty strings |
| Property 8: ARIA labels | `step-node.property.test.ts` | Random step names and all 5 status icon values |
| Property 9: Evidence items | `evidence-item.property.test.ts` | Random type strings, description strings, and JSON data payloads |

### Test Configuration

- Test runner: Vitest (existing)
- Component testing: `@testing-library/react` + `jsdom` environment
- Property testing: `fast-check` with `numRuns: 100` minimum
- Mocking: `vi.fn()` for fetch, fake timers for polling tests
- Tag format: `Feature: react-frontend, Property {N}: {title}`
