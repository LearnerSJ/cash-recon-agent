import type { PipelineState } from '../../types/pipeline.js';
import type { StepEvent } from '../../types/events.js';
import type { AuditLogEntry } from '../../types/audit.js';
import type { PreMatchConfigDraft } from '../../types/draft.js';
import type {
  HITLTriagePayload,
  HITLReviewPayload,
} from '../../types/hitl.js';

// ---------------------------------------------------------------------------
// Config & Error types
// ---------------------------------------------------------------------------

export interface ApiClientConfig {
  baseUrl: string;
}

export interface ApiError {
  statusCode: number;
  message: string;
}

// ---------------------------------------------------------------------------
// API response types (frontend-facing)
// ---------------------------------------------------------------------------

export interface PipelineStatusResponse {
  ingestionId: string;
  currentState: string;
  currentStep: number;
  createdAt: string;
  updatedAt: string;
}

export interface HITLPayloadResponse {
  gateType: 'GATE_A' | 'GATE_B';
  stepNumber: number;
  payload: HITLTriagePayload | HITLReviewPayload;
}

export interface HITLResolveBody {
  action: string;
  operatorId: string;
  reason?: string;
  editedValue?: unknown;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function createApiError(statusCode: number, message: string): ApiError {
  const error = new Error(message) as Error & ApiError;
  error.statusCode = statusCode;
  error.message = message;
  return error as unknown as ApiError;
}

async function throwIfNotOk(response: Response): Promise<void> {
  if (response.ok) return;
  let message = `HTTP ${response.status}`;
  try {
    const body = await response.json();
    message = body.error ?? body.message ?? message;
  } catch {
    // body wasn't JSON — keep the default message
  }
  throw createApiError(response.status, message);
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createApiClient(config: ApiClientConfig) {
  const base = config.baseUrl.replace(/\/+$/, '');

  async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await fetch(`${base}${path}`, { signal });
    await throwIfNotOk(response);
    return response.json() as Promise<T>;
  }

  async function post<T>(
    path: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    await throwIfNotOk(response);
    return response.json() as Promise<T>;
  }

  return {
    ingestFile(
      params: { fileName: string; fileSize: number; sourceIdentifier: string },
      signal?: AbortSignal,
    ): Promise<{ ingestionId: string }> {
      return post<{ ingestionId: string }>(
        '/api/pipeline/ingest',
        params,
        signal,
      );
    },

    getStatus(
      ingestionId: string,
      signal?: AbortSignal,
    ): Promise<PipelineStatusResponse> {
      return get<PipelineStatusResponse>(
        `/api/pipeline/${ingestionId}/status`,
        signal,
      );
    },

    getStepDetail(
      ingestionId: string,
      stepNumber: number,
      signal?: AbortSignal,
    ): Promise<StepEvent<unknown>> {
      return get<StepEvent<unknown>>(
        `/api/pipeline/${ingestionId}/step/${stepNumber}`,
        signal,
      );
    },

    getHITLPayload(
      ingestionId: string,
      stepNumber: number,
      signal?: AbortSignal,
    ): Promise<HITLPayloadResponse> {
      return get<HITLPayloadResponse>(
        `/api/pipeline/${ingestionId}/hitl/${stepNumber}`,
        signal,
      );
    },

    resolveHITL(
      ingestionId: string,
      stepNumber: number,
      body: HITLResolveBody,
      signal?: AbortSignal,
    ): Promise<{ resolved: boolean }> {
      return post<{ resolved: boolean }>(
        `/api/pipeline/${ingestionId}/hitl/${stepNumber}/resolve`,
        body,
        signal,
      );
    },

    getDraft(
      ingestionId: string,
      signal?: AbortSignal,
    ): Promise<PreMatchConfigDraft> {
      return get<PreMatchConfigDraft>(
        `/api/pipeline/${ingestionId}/draft`,
        signal,
      );
    },

    getAuditTrail(
      ingestionId: string,
      signal?: AbortSignal,
    ): Promise<{ entries: AuditLogEntry[] }> {
      return get<{ entries: AuditLogEntry[] }>(
        `/api/pipeline/${ingestionId}/audit`,
        signal,
      );
    },
  };
}
