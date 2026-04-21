import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  handleIngest,
  handleGetStatus,
  handleGetStepDetail,
  handleGetHITLPayload,
  handleResolveHITL,
  handleGetDraft,
  handleGetAuditTrail,
} from './routes.js';
import type { PipelineState, AuditLogEntry } from '../types/index.js';
import { PipelineStateEnum, AuditEntryType, HITLAction } from '../types/index.js';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('uuid', () => ({
  v4: () => 'test-ingestion-id-1234',
}));

vi.mock('../engine/orchestrator.js', () => ({
  startPipeline: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../engine/state-machine.js', () => ({
  getPipelineState: vi.fn(),
}));

vi.mock('../services/dynamodb-client.js', () => ({
  STEP_EVENTS_TABLE: 'StepEvents',
  CONFIG_DRAFTS_TABLE: 'ConfigDrafts',
  getItem: vi.fn(),
}));

vi.mock('../services/audit-logger.js', () => ({
  getAuditTrail: vi.fn(),
}));

vi.mock('../services/hitl-gateway.js', () => ({
  resolveHITLT: vi.fn(),
  resolveHITLR: vi.fn(),
}));

// Import mocked modules for assertions
import { startPipeline } from '../engine/orchestrator.js';
import { getPipelineState } from '../engine/state-machine.js';
import { getItem } from '../services/dynamodb-client.js';
import { getAuditTrail } from '../services/audit-logger.js';
import { resolveHITLT, resolveHITLR } from '../services/hitl-gateway.js';

const mockedGetPipelineState = vi.mocked(getPipelineState);
const mockedGetItem = vi.mocked(getItem);
const mockedGetAuditTrail = vi.mocked(getAuditTrail);
const mockedStartPipeline = vi.mocked(startPipeline);
const mockedResolveHITLT = vi.mocked(resolveHITLT);
const mockedResolveHITLR = vi.mocked(resolveHITLR);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePipelineState(overrides: Partial<PipelineState> = {}): PipelineState {
  return {
    ingestionId: 'ing-001',
    currentState: PipelineStateEnum.STEP1_COMPLETED,
    currentStep: 1,
    gateStatus: {},
    stepOutputs: {},
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:01:00.000Z',
    version: 1,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/pipeline/ingest — handleIngest', () => {
  it('returns 201 with ingestion ID on valid request', async () => {
    const result = await handleIngest({
      fileName: 'data.csv',
      fileSize: 1024,
      sourceIdentifier: 'src-1',
    });

    expect(result.statusCode).toBe(201);
    expect(result.body).toEqual({
      ingestionId: 'test-ingestion-id-1234',
      status: 'PIPELINE_STARTED',
    });
    expect(mockedStartPipeline).toHaveBeenCalledWith('test-ingestion-id-1234');
  });

  it('returns 400 when fileName is missing', async () => {
    const result = await handleIngest({
      fileName: '',
      fileSize: 1024,
      sourceIdentifier: 'src-1',
    });

    expect(result.statusCode).toBe(400);
  });

  it('returns 400 when fileSize is missing', async () => {
    const result = await handleIngest({
      fileName: 'data.csv',
      fileSize: 0,
      sourceIdentifier: 'src-1',
    });

    expect(result.statusCode).toBe(400);
  });

  it('returns 500 when startPipeline throws', async () => {
    mockedStartPipeline.mockRejectedValueOnce(new Error('DynamoDB timeout'));

    const result = await handleIngest({
      fileName: 'data.csv',
      fileSize: 1024,
      sourceIdentifier: 'src-1',
    });

    expect(result.statusCode).toBe(500);
    expect((result.body as { error: string }).error).toBe('DynamoDB timeout');
  });
});

describe('GET /api/pipeline/{ingestionId}/status — handleGetStatus', () => {
  it('returns 200 with current state', async () => {
    const state = makePipelineState({
      ingestionId: 'ing-001',
      currentState: PipelineStateEnum.STEP3_EXECUTING,
      currentStep: 3,
    });
    mockedGetPipelineState.mockResolvedValueOnce(state);

    const result = await handleGetStatus('ing-001');

    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({
      ingestionId: 'ing-001',
      currentState: PipelineStateEnum.STEP3_EXECUTING,
      currentStep: 3,
      createdAt: state.createdAt,
      updatedAt: state.updatedAt,
    });
  });

  it('returns 404 when pipeline not found', async () => {
    mockedGetPipelineState.mockResolvedValueOnce(undefined);

    const result = await handleGetStatus('nonexistent');

    expect(result.statusCode).toBe(404);
  });

  it('returns 400 when ingestionId is empty', async () => {
    const result = await handleGetStatus('');

    expect(result.statusCode).toBe(400);
  });
});

describe('GET /api/pipeline/{ingestionId}/step/{stepNumber} — handleGetStepDetail', () => {
  it('returns 200 with step output event', async () => {
    const event = {
      eventType: 'IngestionRegistered',
      ingestionId: 'ing-001',
      stepNumber: 1,
      timestamp: '2025-01-01T00:00:00.000Z',
      payload: { checksum: 'abc123' },
    };
    mockedGetItem.mockResolvedValueOnce(event as unknown as Record<string, unknown>);

    const result = await handleGetStepDetail('ing-001', 1);

    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual(event);
  });

  it('returns 404 when step event not found', async () => {
    mockedGetItem.mockResolvedValueOnce(undefined);

    const result = await handleGetStepDetail('ing-001', 2);

    expect(result.statusCode).toBe(404);
  });

  it('returns 400 for invalid step number', async () => {
    const result = await handleGetStepDetail('ing-001', 8);

    expect(result.statusCode).toBe(400);
  });
});

describe('GET /api/pipeline/{ingestionId}/hitl/{stepNumber} — handleGetHITLPayload', () => {
  it('returns 200 with HITL-T payload when pipeline is paused at Gate B', async () => {
    const gatePayload = {
      action: 'PAUSE',
      gate: 'GATE_B',
      reason: 'Low confidence',
      confidence: 0.4,
    };
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP2_GATE_B_HITLT,
      currentStep: 2,
      gateStatus: { step2: gatePayload },
    });
    mockedGetPipelineState.mockResolvedValueOnce(state);

    const result = await handleGetHITLPayload('ing-001', 2);

    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({
      gateType: 'GATE_B',
      stepNumber: 2,
      payload: gatePayload,
    });
  });

  it('returns 400 when pipeline is not in a HITL state', async () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP2_EXECUTING,
      currentStep: 2,
    });
    mockedGetPipelineState.mockResolvedValueOnce(state);

    const result = await handleGetHITLPayload('ing-001', 2);

    expect(result.statusCode).toBe(400);
  });

  it('returns 400 when requesting HITL for wrong step', async () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP3_GATE_A_HITLR,
      currentStep: 3,
    });
    mockedGetPipelineState.mockResolvedValueOnce(state);

    const result = await handleGetHITLPayload('ing-001', 2);

    expect(result.statusCode).toBe(400);
  });
});

describe('POST /api/pipeline/{ingestionId}/hitl/{stepNumber}/resolve — handleResolveHITL', () => {
  it('resolves HITL-T with APPROVE action and updates pipeline state', async () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP2_GATE_B_HITLT,
      currentStep: 2,
    });
    mockedGetPipelineState.mockResolvedValueOnce(state);

    const resolution = {
      ingestionId: 'ing-001',
      stepNumber: 2,
      action: HITLAction.APPROVE,
      operatorId: 'operator-1',
      resolvedAt: '2025-01-01T00:05:00.000Z',
    };
    mockedResolveHITLT.mockResolvedValueOnce(resolution);

    const result = await handleResolveHITL('ing-001', 2, {
      action: 'APPROVE',
      operatorId: 'operator-1',
    });

    expect(result.statusCode).toBe(200);
    expect((result.body as any).resolved).toBe(true);
    expect((result.body as any).gateType).toBe('GATE_B');
    expect(mockedResolveHITLT).toHaveBeenCalledWith(
      'ing-001',
      2,
      HITLAction.APPROVE,
      'operator-1',
      undefined,
      undefined,
    );
  });

  it('resolves HITL-R with action and reason', async () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP1_GATE_A_HITLR,
      currentStep: 1,
    });
    mockedGetPipelineState.mockResolvedValueOnce(state);

    const resolution = {
      ingestionId: 'ing-001',
      stepNumber: 1,
      action: 'RETRY',
      reason: 'File was re-uploaded',
      operatorId: 'operator-1',
      resolvedAt: '2025-01-01T00:05:00.000Z',
    };
    mockedResolveHITLR.mockResolvedValueOnce(resolution);

    const result = await handleResolveHITL('ing-001', 1, {
      action: 'RETRY',
      operatorId: 'operator-1',
      reason: 'File was re-uploaded',
    });

    expect(result.statusCode).toBe(200);
    expect((result.body as any).resolved).toBe(true);
    expect((result.body as any).gateType).toBe('GATE_A');
    expect(mockedResolveHITLR).toHaveBeenCalledWith(
      'ing-001',
      1,
      'RETRY',
      'File was re-uploaded',
      'operator-1',
    );
  });

  it('returns 400 when reason is missing for HITL-R', async () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP1_GATE_A_HITLR,
      currentStep: 1,
    });
    mockedGetPipelineState.mockResolvedValueOnce(state);

    const result = await handleResolveHITL('ing-001', 1, {
      action: 'RETRY',
      operatorId: 'operator-1',
    });

    expect(result.statusCode).toBe(400);
    expect((result.body as { error: string }).error).toContain('reason is required');
  });

  it('returns 400 when operatorId is missing', async () => {
    const result = await handleResolveHITL('ing-001', 1, {
      action: 'RETRY',
      operatorId: '',
    });

    expect(result.statusCode).toBe(400);
  });

  it('returns 400 for invalid HITL-T action', async () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP2_GATE_B_HITLT,
      currentStep: 2,
    });
    mockedGetPipelineState.mockResolvedValueOnce(state);

    const result = await handleResolveHITL('ing-001', 2, {
      action: 'INVALID_ACTION',
      operatorId: 'operator-1',
    });

    expect(result.statusCode).toBe(400);
    expect((result.body as { error: string }).error).toContain('Invalid HITL-T action');
  });
});

describe('GET /api/pipeline/{ingestionId}/draft — handleGetDraft', () => {
  it('returns 200 with draft when found', async () => {
    const draft = {
      preMatchConfigDraftId: 'draft-001',
      ingestionId: 'ing-001',
      version: 1,
      status: 'DRAFT_PRE_MATCH',
    };
    mockedGetItem.mockResolvedValueOnce(draft as unknown as Record<string, unknown>);

    const result = await handleGetDraft('ing-001');

    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual(draft);
  });

  it('returns 404 when no draft exists', async () => {
    mockedGetItem.mockResolvedValueOnce(undefined);

    const result = await handleGetDraft('ing-001');

    expect(result.statusCode).toBe(404);
  });
});

describe('GET /api/pipeline/{ingestionId}/audit — handleGetAuditTrail', () => {
  it('returns 200 with audit entries', async () => {
    const entries: AuditLogEntry[] = [
      {
        auditId: 'a-1',
        ingestionId: 'ing-001',
        entryType: AuditEntryType.MICRO_STEP_EXECUTION,
        stepNumber: 1,
        microStep: '1.1',
        outcome: 'SUCCESS',
        timestamp: '2025-01-01T00:00:00.000Z',
      },
      {
        auditId: 'a-2',
        ingestionId: 'ing-001',
        entryType: AuditEntryType.STATE_TRANSITION,
        stepNumber: 1,
        outcome: 'FILE_RECEIVED → STEP1_EXECUTING',
        timestamp: '2025-01-01T00:00:01.000Z',
      },
    ];
    mockedGetAuditTrail.mockResolvedValueOnce(entries);

    const result = await handleGetAuditTrail('ing-001');

    expect(result.statusCode).toBe(200);
    expect((result.body as any).ingestionId).toBe('ing-001');
    expect((result.body as any).entries).toHaveLength(2);
  });

  it('returns 200 with empty entries when no audit trail', async () => {
    mockedGetAuditTrail.mockResolvedValueOnce([]);

    const result = await handleGetAuditTrail('ing-001');

    expect(result.statusCode).toBe(200);
    expect((result.body as any).entries).toHaveLength(0);
  });

  it('returns 400 when ingestionId is empty', async () => {
    const result = await handleGetAuditTrail('');

    expect(result.statusCode).toBe(400);
  });
});
