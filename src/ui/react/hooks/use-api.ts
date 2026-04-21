import { useState, useEffect, useCallback, useRef } from 'react';

export interface UseApiState<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
  /** Re-run the async call manually */
  refetch: () => void;
}

/**
 * Generic hook that wraps an async API call with loading, data, and error state.
 * Handles AbortController cleanup on unmount.
 *
 * @param asyncFn - A function that receives an AbortSignal and returns a Promise.
 *                  Pass `null` to skip execution.
 * @param deps   - Dependency array that triggers re-execution (like useEffect deps).
 */
export function useApi<T>(
  asyncFn: ((signal: AbortSignal) => Promise<T>) | null,
  deps: unknown[] = [],
): UseApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<Error | null>(null);
  const [fetchCount, setFetchCount] = useState(0);
  const fnRef = useRef(asyncFn);
  fnRef.current = asyncFn;

  useEffect(() => {
    const fn = fnRef.current;
    if (!fn) return;

    const controller = new AbortController();
    let cancelled = false;

    setLoading(true);
    setError(null);

    fn(controller.signal)
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled && !controller.signal.aborted) {
          setError(err instanceof Error ? err : new Error(String(err)));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchCount, ...deps]);

  const refetch = useCallback(() => {
    setFetchCount((c) => c + 1);
  }, []);

  return { data, loading, error, refetch };
}
