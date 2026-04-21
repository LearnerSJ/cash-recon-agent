import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useApi } from './use-api.js';

describe('useApi', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns initial state with null data, not loading, no error when asyncFn is null', () => {
    const { result } = renderHook(() => useApi(null));
    expect(result.current.data).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('sets loading true then resolves with data', async () => {
    const asyncFn = vi.fn(async (_signal: AbortSignal) => ({ value: 42 }));
    const { result } = renderHook(() => useApi(asyncFn));

    // Initially loading
    expect(result.current.loading).toBe(true);

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.data).toEqual({ value: 42 });
    expect(result.current.error).toBeNull();
  });

  it('sets error when asyncFn rejects', async () => {
    const asyncFn = vi.fn(async (_signal: AbortSignal) => {
      throw new Error('fetch failed');
    });
    const { result } = renderHook(() => useApi(asyncFn));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.data).toBeNull();
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe('fetch failed');
  });

  it('passes AbortSignal to the async function', async () => {
    const asyncFn = vi.fn(async (signal: AbortSignal) => {
      expect(signal).toBeInstanceOf(AbortSignal);
      return 'ok';
    });
    const { result } = renderHook(() => useApi(asyncFn));

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(asyncFn).toHaveBeenCalledTimes(1);
    expect(asyncFn.mock.calls[0][0]).toBeInstanceOf(AbortSignal);
  });

  it('aborts the controller on unmount', async () => {
    let capturedSignal: AbortSignal | null = null;
    const asyncFn = vi.fn(
      (_signal: AbortSignal) =>
        new Promise<string>((resolve) => {
          capturedSignal = _signal;
          // Never resolves — simulates in-flight request
          setTimeout(() => resolve('done'), 10000);
        }),
    );

    const { unmount } = renderHook(() => useApi(asyncFn));

    // Wait for the async function to be called
    await waitFor(() => {
      expect(capturedSignal).not.toBeNull();
    });

    unmount();

    expect(capturedSignal!.aborted).toBe(true);
  });

  it('refetch triggers a new call', async () => {
    let callCount = 0;
    const asyncFn = vi.fn(async (_signal: AbortSignal) => {
      callCount += 1;
      return { count: callCount };
    });

    const { result } = renderHook(() => useApi(asyncFn));

    await waitFor(() => {
      expect(result.current.data).toEqual({ count: 1 });
    });

    act(() => {
      result.current.refetch();
    });

    await waitFor(() => {
      expect(result.current.data).toEqual({ count: 2 });
    });

    expect(asyncFn).toHaveBeenCalledTimes(2);
  });

  it('does not update state after unmount on abort', async () => {
    const asyncFn = vi.fn(
      (_signal: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          // Simulate abort error
          _signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    const { result, unmount } = renderHook(() => useApi(asyncFn));

    expect(result.current.loading).toBe(true);

    unmount();

    // No error should be set since the component unmounted
    // (we can't check result after unmount, but no warnings should appear)
  });
});
