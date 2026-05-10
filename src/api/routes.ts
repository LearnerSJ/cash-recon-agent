import { v4 as uuidv4 } from 'uuid';
import { HITLAction } from '../types/index.js';
import type {
  PipelineState,
  StepEvent,
  AuditLogEntry,
  PreMatchConfigDraft,
  HITLTriagePayload,
  HITLReviewPayload,
  PropertiesFormValues,
  PropertyVisibility,
} from '../types/index.js';
import { getPipelineState } from '../engine/state-machine.js';
import { startPipeline } from '../engine/orchestrator.js';
import {
  STEP_EVENTS_TABLE,
  CONFIG_DRAFTS_TABLE,
  getItem,
} from '../services/dynamodb-client.js';
import { getAuditTrail, logPropertyDecision, logSettingsConfirmation } from '../services/audit-logger.js';
import {
  resolveHITLT,
  resolveHITLR,
} from '../services/hitl-gateway.js';
import { validatePropertiesForm } from '../engine/properties-validation.js';

// ---------------------------------------------------------------------------
// Shared response types
// ---------------------------------------------------------------------------

export interface ApiResponse<T = unknown> {
  statusCode: number;
  body: T;
}

export interface ErrorBody {
  error: string;
}

// ---------------------------------------------------------------------------
// Request types
// ---------------------------------------------------------------------------

export interface IngestRequest {
  fileName: string;
  fileSize: number;
  sourceIdentifier: string;
  /** Base-64 encoded file content or S3 reference. */
  fileContent?: string;
}

export interface HITLResolveRequest {
  /** For HITL-T: APPROVE | EDIT | REJECT. For HITL-R: free-form action string. */
  action: string;
  operatorId: string;
  reason?: string;
  editedValue?: unknown;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function ok<T>(body: T): ApiResponse<T> {
  return { statusCode: 200, body };
}

function created<T>(body: T): ApiResponse<T> {
  return { statusCode: 201, body };
}

function badRequest(message: string): ApiResponse<ErrorBody> {
  return { statusCode: 400, body: { error: message } };
}

function notFound(message: string): ApiResponse<ErrorBody> {
  return { statusCode: 404, body: { error: message } };
}

function serverError(message: string): ApiResponse<ErrorBody> {
  return { statusCode: 500, body: { error: message } };
}

/**
 * Determines whether a pipeline state is in a HITL gate state and returns
 * the gate type ('GATE_A' | 'GATE_B') or null.
 */
function getGateType(state: PipelineState): 'GATE_A' | 'GATE_B' | null {
  const s = state.currentState;
  if (s.includes('GATE_A_HITLR')) return 'GATE_A';
  if (s.includes('GATE_B_HITLT')) return 'GATE_B';
  return null;
}

// ---------------------------------------------------------------------------
// POST /api/pipeline/ingest
// ---------------------------------------------------------------------------

/**
 * Upload a file and start the pipeline.
 * Returns the assigned Ingestion ID.
 */
export async function handleIngest(
  request: IngestRequest,
): Promise<ApiResponse> {
  try {
    if (!request.fileName || !request.fileSize || !request.sourceIdentifier) {
      return badRequest('Missing required fields: fileName, fileSize, sourceIdentifier');
    }

    const ingestionId = uuidv4();
    await startPipeline(ingestionId);

    return created({ ingestionId, status: 'PIPELINE_STARTED' });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return serverError(message);
  }
}

// ---------------------------------------------------------------------------
// GET /api/pipeline/{ingestionId}/status
// ---------------------------------------------------------------------------

/**
 * Get the current pipeline state for an ingestion.
 */
export async function handleGetStatus(
  ingestionId: string,
): Promise<ApiResponse> {
  try {
    if (!ingestionId) {
      return badRequest('Missing required parameter: ingestionId');
    }

    const state = await getPipelineState(ingestionId);
    if (!state) {
      return notFound(`Pipeline not found for ingestionId: ${ingestionId}`);
    }

    return ok({
      ingestionId: state.ingestionId,
      currentState: state.currentState,
      currentStep: state.currentStep,
      createdAt: state.createdAt,
      updatedAt: state.updatedAt,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return serverError(message);
  }
}

// ---------------------------------------------------------------------------
// GET /api/pipeline/{ingestionId}/step/{stepNumber}
// ---------------------------------------------------------------------------

/**
 * Get step detail and output event for a specific step.
 */
export async function handleGetStepDetail(
  ingestionId: string,
  stepNumber: number,
): Promise<ApiResponse> {
  try {
    if (!ingestionId) {
      return badRequest('Missing required parameter: ingestionId');
    }
    if (!stepNumber || stepNumber < 1 || stepNumber > 7) {
      return badRequest('stepNumber must be between 1 and 7');
    }

    const event = await getItem(STEP_EVENTS_TABLE, {
      ingestionId,
      stepNumber,
    });

    if (!event) {
      return notFound(
        `No output event found for ingestionId: ${ingestionId}, step: ${stepNumber}`,
      );
    }

    return ok(event);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return serverError(message);
  }
}

// ---------------------------------------------------------------------------
// GET /api/pipeline/{ingestionId}/hitl/{stepNumber}
// ---------------------------------------------------------------------------

/**
 * Get the HITL payload for a paused or halted step.
 */
export async function handleGetHITLPayload(
  ingestionId: string,
  stepNumber: number,
): Promise<ApiResponse> {
  try {
    if (!ingestionId) {
      return badRequest('Missing required parameter: ingestionId');
    }
    if (!stepNumber || stepNumber < 1 || stepNumber > 7) {
      return badRequest('stepNumber must be between 1 and 7');
    }

    const state = await getPipelineState(ingestionId);
    if (!state) {
      return notFound(`Pipeline not found for ingestionId: ${ingestionId}`);
    }

    const gateType = getGateType(state);
    if (!gateType) {
      return badRequest(
        `Pipeline is not in a HITL state. Current state: ${state.currentState}`,
      );
    }

    // Verify the gate is for the requested step
    if (state.currentStep !== stepNumber) {
      return badRequest(
        `HITL gate is active for step ${state.currentStep}, not step ${stepNumber}`,
      );
    }

    // Retrieve the gate payload from the pipeline state's gateStatus
    const gatePayload = state.gateStatus[`step${stepNumber}`];
    if (!gatePayload) {
      return notFound(
        `No HITL payload found for ingestionId: ${ingestionId}, step: ${stepNumber}`,
      );
    }

    return ok({ gateType, stepNumber, payload: gatePayload });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return serverError(message);
  }
}

// ---------------------------------------------------------------------------
// POST /api/pipeline/{ingestionId}/hitl/{stepNumber}/resolve
// ---------------------------------------------------------------------------

/**
 * Submit a HITL resolution for a paused or halted step.
 */
export async function handleResolveHITL(
  ingestionId: string,
  stepNumber: number,
  request: HITLResolveRequest,
): Promise<ApiResponse> {
  try {
    if (!ingestionId) {
      return badRequest('Missing required parameter: ingestionId');
    }
    if (!stepNumber || stepNumber < 1 || stepNumber > 7) {
      return badRequest('stepNumber must be between 1 and 7');
    }
    if (!request.action || !request.operatorId) {
      return badRequest('Missing required fields: action, operatorId');
    }

    const state = await getPipelineState(ingestionId);
    if (!state) {
      return notFound(`Pipeline not found for ingestionId: ${ingestionId}`);
    }

    const gateType = getGateType(state);
    if (!gateType) {
      return badRequest(
        `Pipeline is not in a HITL state. Current state: ${state.currentState}`,
      );
    }

    if (state.currentStep !== stepNumber) {
      return badRequest(
        `HITL gate is active for step ${state.currentStep}, not step ${stepNumber}`,
      );
    }

    if (gateType === 'GATE_B') {
      // HITL-T resolution
      const action = request.action as HITLAction;
      if (![HITLAction.APPROVE, HITLAction.EDIT, HITLAction.REJECT].includes(action)) {
        return badRequest(
          `Invalid HITL-T action: ${request.action}. Must be APPROVE, EDIT, or REJECT`,
        );
      }

      const resolution = await resolveHITLT(
        ingestionId,
        stepNumber,
        action,
        request.operatorId,
        request.editedValue,
        request.reason,
      );

      return ok({ resolved: true, gateType, resolution });
    }

    // HITL-R resolution
    if (!request.reason) {
      return badRequest('reason is required for HITL-R resolution');
    }

    const resolution = await resolveHITLR(
      ingestionId,
      stepNumber,
      request.action,
      request.reason,
      request.operatorId,
    );

    return ok({ resolved: true, gateType, resolution });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return serverError(message);
  }
}

// ---------------------------------------------------------------------------
// GET /api/pipeline/{ingestionId}/draft
// ---------------------------------------------------------------------------

/**
 * Get the PreMatchConfigDraft for an ingestion.
 */
export async function handleGetDraft(
  ingestionId: string,
): Promise<ApiResponse> {
  try {
    if (!ingestionId) {
      return badRequest('Missing required parameter: ingestionId');
    }

    // Fetch the latest draft (version 1 as default — could be extended to query latest)
    const draft = await getItem(CONFIG_DRAFTS_TABLE, {
      ingestionId,
      version: 1,
    });

    if (!draft) {
      return notFound(`No draft found for ingestionId: ${ingestionId}`);
    }

    return ok(draft);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return serverError(message);
  }
}

// ---------------------------------------------------------------------------
// GET /api/pipeline/{ingestionId}/audit
// ---------------------------------------------------------------------------

/**
 * Get the full audit trail for an ingestion.
 */
export async function handleGetAuditTrail(
  ingestionId: string,
): Promise<ApiResponse> {
  try {
    if (!ingestionId) {
      return badRequest('Missing required parameter: ingestionId');
    }

    const entries = await getAuditTrail(ingestionId);

    return ok({ ingestionId, entries });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return serverError(message);
  }
}

// ---------------------------------------------------------------------------
// Request types for properties workflow
// ---------------------------------------------------------------------------

export interface PropertiesFormRequest {
  operatorId: string;
  formValues: PropertiesFormValues;
}

export interface SettingsConfirmRequest {
  operatorId: string;
}

// ---------------------------------------------------------------------------
// POST /api/pipeline/{ingestionId}/properties/resolve
// ---------------------------------------------------------------------------

/**
 * Submit the properties wizard form. Validates server-side and resolves HITL-T.
 */
export async function handleResolvePropertiesForm(
  ingestionId: string,
  request: PropertiesFormRequest,
): Promise<ApiResponse> {
  try {
    if (!ingestionId) {
      return badRequest('Missing required parameter: ingestionId');
    }
    if (!request.operatorId || !request.formValues) {
      return badRequest('Missing required fields: operatorId, formValues');
    }

    const state = await getPipelineState(ingestionId);
    if (!state) {
      return notFound(`Pipeline not found for ingestionId: ${ingestionId}`);
    }

    if (!state.currentState.includes('GATE_B_HITLT')) {
      return badRequest(
        `Pipeline is not in a HITL-T state. Current state: ${state.currentState}`,
      );
    }

    // Extract visibility from the gate payload
    const gatePayload = state.gateStatus[`step${state.currentStep}`];
    if (!gatePayload) {
      return notFound(`No gate payload found for ingestionId: ${ingestionId}`);
    }
    const visibility = (gatePayload as { visibility?: PropertyVisibility }).visibility;
    if (!visibility) {
      return serverError('Gate payload missing visibility configuration');
    }

    // Server-side validation
    const result = validatePropertiesForm(request.formValues, visibility);
    if (!result.valid) {
      return { statusCode: 400, body: { error: 'Validation failed', fieldErrors: result.errors } };
    }

    // Log the property decision
    await logPropertyDecision(
      ingestionId,
      state.currentStep,
      request.operatorId,
      request.formValues,
    );

    // Resolve HITL-T with EDIT action containing the form values
    await resolveHITLT(
      ingestionId,
      state.currentStep,
      HITLAction.EDIT,
      request.operatorId,
      request.formValues,
    );

    return ok({ resolved: true, formValues: request.formValues });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return serverError(message);
  }
}

// ---------------------------------------------------------------------------
// POST /api/pipeline/{ingestionId}/properties/confirm
// ---------------------------------------------------------------------------

/**
 * Confirm the settings summary. Resolves the second HITL-T pause.
 */
export async function handleConfirmSettingsSummary(
  ingestionId: string,
  request: SettingsConfirmRequest,
): Promise<ApiResponse> {
  try {
    if (!ingestionId) {
      return badRequest('Missing required parameter: ingestionId');
    }
    if (!request.operatorId) {
      return badRequest('Missing required field: operatorId');
    }

    const state = await getPipelineState(ingestionId);
    if (!state) {
      return notFound(`Pipeline not found for ingestionId: ${ingestionId}`);
    }

    if (!state.currentState.includes('GATE_B_HITLT')) {
      return badRequest(
        `Pipeline is not in a HITL-T state. Current state: ${state.currentState}`,
      );
    }

    // Log the settings confirmation
    await logSettingsConfirmation(
      ingestionId,
      state.currentStep,
      request.operatorId,
    );

    // Resolve HITL-T with APPROVE action
    await resolveHITLT(
      ingestionId,
      state.currentStep,
      HITLAction.APPROVE,
      request.operatorId,
    );

    return ok({ resolved: true, confirmed: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return serverError(message);
  }
}
