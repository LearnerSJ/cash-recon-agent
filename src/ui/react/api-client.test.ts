import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createApiClient } from './api-client.js';
import type { ApiError } from './api-client.js';

describe('createApiClient', () => {
  const baseUrl = 'http://localhost:3000';
  const client = createApiClient({ baseUrl });

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockFetch(status: number, body: unknown) {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
    });
  }

  // --- ingestFile (POST) ---

  it('ingestFile sends POST with Content-Type and correct body', async () => {
    mockFetch(201, { ingestionId: 'abc-123' });

    const result = await client.ingestFile({
      fileName: 'test.csv',
      fileSize: 1024,
      sourceIdentifier: 'src-1',
    });

    expect(result).toEqual({ ingestionId: 'abc-123' });
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/pipeline/ingest',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: 'test.csv',
          fileSize: 1024,
          sourceIdentifier: 'src-1',
        }),
      }),
    );
  });

  // --- getStatus (GET) ---

  it('getStatus sends GET and returns parsed response', async () => {
    const body = {
      ingestionId: 'id-1',
      currentState: 'STEP1_EXECUTING',
      currentStep: 1,
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:01Z',
    };
    mockFetch(200, body);

    const result = await client.getStatus('id-1');
    expect(result).toEqual(body);
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/pipeline/id-1/status',
      expect.objectContaining({}),
    );
  });

  // --- getStepDetail (GET) ---

  it('getStepDetail sends GET with step number in path', async () => {
    const body = { eventType: 'FormatDetected', ingestionId: 'id-1', stepNumber: 2, timestamp: '', payload: {} };
    mockFetch(200, body);

    const result = await client.getStepDetail('id-1', 2);
    expect(result).toEqual(body);
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/pipeline/id-1/step/2',
      expect.objectContaining({}),
    );
  });

  // --- getHITLPayload (GET) ---

  it('getHITLPayload sends GET with step number', async () => {
    const body = { gateType: 'GATE_B', stepNumber: 3, payload: {} };
    mockFetch(200, body);

    const result = await client.getHITLPayload('id-1', 3);
    expect(result).toEqual(body);
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/pipeline/id-1/hitl/3',
      expect.objectContaining({}),
    );
  });

  // --- resolveHITL (POST) ---

  it('resolveHITL sends POST with body and Content-Type', async () => {
    mockFetch(200, { resolved: true });

    const body = { action: 'APPROVE', operatorId: 'op-1' };
    const result = await client.resolveHITL('id-1', 3, body);

    expect(result).toEqual({ resolved: true });
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/pipeline/id-1/hitl/3/resolve',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  });

  // --- getDraft (GET) ---

  it('getDraft sends GET and returns draft', async () => {
    const body = { preMatchConfigDraftId: 'draft-1', ingestionId: 'id-1' };
    mockFetch(200, body);

    const result = await client.getDraft('id-1');
    expect(result).toEqual(body);
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/pipeline/id-1/draft',
      expect.objectContaining({}),
    );
  });

  // --- getAuditTrail (GET) ---

  it('getAuditTrail sends GET and returns entries', async () => {
    const body = { entries: [{ auditId: 'a1' }] };
    mockFetch(200, body);

    const result = await client.getAuditTrail('id-1');
    expect(result).toEqual(body);
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/pipeline/id-1/audit',
      expect.objectContaining({}),
    );
  });

  // --- Error handling ---

  it('throws ApiError with statusCode and message on non-2xx', async () => {
    mockFetch(404, { error: 'Pipeline not found' });

    try {
      await client.getStatus('missing-id');
      expect.fail('should have thrown');
    } catch (err) {
      const apiErr = err as ApiError;
      expect(apiErr.statusCode).toBe(404);
      expect(apiErr.message).toBe('Pipeline not found');
    }
  });

  it('throws ApiError with fallback message when body has no error field', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.reject(new Error('not json')),
    });

    try {
      await client.getStatus('id-1');
      expect.fail('should have thrown');
    } catch (err) {
      const apiErr = err as ApiError;
      expect(apiErr.statusCode).toBe(500);
      expect(apiErr.message).toBe('HTTP 500');
    }
  });

  // --- AbortSignal forwarding ---

  it('forwards AbortSignal to fetch on GET requests', async () => {
    mockFetch(200, { ingestionId: 'id-1', currentState: 'STEP1_EXECUTING', currentStep: 1, createdAt: '', updatedAt: '' });
    const controller = new AbortController();

    await client.getStatus('id-1', controller.signal);

    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  it('forwards AbortSignal to fetch on POST requests', async () => {
    mockFetch(201, { ingestionId: 'abc' });
    const controller = new AbortController();

    await client.ingestFile(
      { fileName: 'f.csv', fileSize: 100, sourceIdentifier: 's' },
      controller.signal,
    );

    expect(fetch).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  // --- baseUrl trailing slash handling ---

  it('strips trailing slashes from baseUrl', async () => {
    const c = createApiClient({ baseUrl: 'http://localhost:3000/' });
    mockFetch(200, { entries: [] });

    await c.getAuditTrail('id-1');

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/pipeline/id-1/audit',
      expect.objectContaining({}),
    );
  });
});
