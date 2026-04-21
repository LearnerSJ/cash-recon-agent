import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePollingStatus } from './use-polling-status.js';
import type { PipelineStatusResponse } from '../api-client.js';

function makeStatusResponse(
  overrides: Partial<PipelineStatusResponse> = {},
): PipelineStatusResponse {
  return {
    ingestionId: 'test-id',
    currentState: 'STEP1_EXECUTING',
    currentStep: 1,
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:01Z',
    ...overrides,
  };
}

describe('usePollingStatus', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function mockFetch(status: number, body: unknown) {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
    });
  }

  function mockFetchSequence(responses: Array<{ status: number; body: unknown }>) {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    for (const resp of responses) {
      fetchMock.mockResolvedValueOnce({
        ok: resp.status >= 200 && resp.status < 300,
        status: resp.status,
        json: () => Promise.resolve(resp.body),
      });
    }
  }

  /** Flush all pending microtasks (resolved promises) */
  async function flushPromises() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it('returns null state when ingestionId is null', () => {
    const { result } = renderHook(() =>
      usePollingStatus(null, 1000, { apiConfig: { baseUrl: 'http://localhost' } }),
    );

    expect(result.current.pipelineState).toBeNull();
    expect(result.current.isPolling).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('fetches status immediately on mount', async () => {
    const response = makeStatusResponse();
    mockFetch(200, response);

    const { result } = renderHook(() =>
      usePollingStatus('test-id', 3000, {
        apiConfig: { baseUrl: 'http://localhost' },
      }),
    );

    await flushPromises();

    expect(result.current.pipelineState).toEqual(response);
    expect(result.current.isPolling).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('polls at the configured interval', async () => {
    const response = makeStatusResponse();
    mockFetch(200, response);

    renderHook(() =>
      usePollingStatus('test-id', 1000, {
        apiConfig: { baseUrl: 'http://localhost' },
      }),
    );

    // Initial fetch
    await flushPromises();
    expect(fetch).toHaveBeenCalledTimes(1);

    // After 1 interval
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(fetch).toHaveBeenCalledTimes(2);

    // After 2 intervals
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('stops polling when DRAFT_PRODUCED is received', async () => {
    mockFetchSequence([
      { status: 200, body: makeStatusResponse({ currentState: 'STEP3_EXECUTING' }) },
      { status: 200, body: makeStatusResponse({ currentState: 'DRAFT_PRODUCED' }) },
    ]);

    const { result } = renderHook(() =>
      usePollingStatus('test-id', 1000, {
        apiConfig: { baseUrl: 'http://localhost' },
      }),
    );

    // Initial fetch
    await flushPromises();
    expect(result.current.pipelineState?.currentState).toBe('STEP3_EXECUTING');

    // Next interval — terminal state
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.pipelineState?.currentState).toBe('DRAFT_PRODUCED');
    expect(result.current.isPolling).toBe(false);

    // No more fetches after terminal
    const callCount = (fetch as ReturnType<typeof vi.fn>).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(fetch).toHaveBeenCalledTimes(callCount);
  });

  it('stops polling when PIPELINE_REJECTED is received', async () => {
    mockFetchSequence([
      { status: 200, body: makeStatusResponse({ currentState: 'STEP2_EXECUTING' }) },
      { status: 200, body: makeStatusResponse({ currentState: 'PIPELINE_REJECTED' }) },
    ]);

    const { result } = renderHook(() =>
      usePollingStatus('test-id', 1000, {
        apiConfig: { baseUrl: 'http://localhost' },
      }),
    );

    await flushPromises();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(result.current.pipelineState?.currentState).toBe('PIPELINE_REJECTED');
    expect(result.current.isPolling).toBe(false);
  });

  it('sets error on fetch failure but continues polling', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    // First call fails
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ error: 'Server error' }),
    });
    // Second call succeeds
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: () => Promise.resolve(makeStatusResponse()),
    });

    const { result } = renderHook(() =>
      usePollingStatus('test-id', 1000, {
        apiConfig: { baseUrl: 'http://localhost' },
      }),
    );

    // Initial fetch fails
    await flushPromises();
    expect(result.current.error).not.toBeNull();
    expect(result.current.isPolling).toBe(true);

    // Next interval succeeds
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.pipelineState).not.toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('exposes refetch for manual refresh', async () => {
    mockFetch(200, makeStatusResponse({ currentStep: 1 }));

    const { result } = renderHook(() =>
      usePollingStatus('test-id', 5000, {
        apiConfig: { baseUrl: 'http://localhost' },
      }),
    );

    await flushPromises();
    expect(result.current.pipelineState).not.toBeNull();

    const callsBefore = (fetch as ReturnType<typeof vi.fn>).mock.calls.length;

    mockFetch(200, makeStatusResponse({ currentStep: 3 }));

    await act(async () => {
      result.current.refetch();
    });
    await flushPromises();

    expect(result.current.pipelineState?.currentStep).toBe(3);
    expect(fetch).toHaveBeenCalledTimes(callsBefore + 1);
  });

  it('cleans up on unmount', async () => {
    mockFetch(200, makeStatusResponse());

    const { unmount } = renderHook(() =>
      usePollingStatus('test-id', 1000, {
        apiConfig: { baseUrl: 'http://localhost' },
      }),
    );

    await flushPromises();

    const callsBefore = (fetch as ReturnType<typeof vi.fn>).mock.calls.length;
    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    // No more fetches after unmount
    expect(fetch).toHaveBeenCalledTimes(callsBefore);
  });
});
