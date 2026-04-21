import { useState, useEffect, useCallback, useRef } from 'react';
import {
  createApiClient,
  type ApiClientConfig,
  type ApiError,
  type PipelineStatusResponse,
} from '../api-client.js';

const TERMINAL_STATES = new Set(['DRAFT_PRODUCED', 'PIPELINE_REJECTED']);
const DEFAULT_INTERVAL_MS = 3000;
const DEFAULT_CONFIG: ApiClientConfig = { baseUrl: '' };

export interface UsePollingStatusResult {
  pipelineState: PipelineStatusResponse | null;
  isPolling: boolean;
  error: ApiError | null;
  /** Force an immediate refetch */
  refetch: () => void;
}

export interface UsePollingStatusOptions {
  /** API client config override (useful for testing) */
  apiConfig?: ApiClientConfig;
}

export function usePollingStatus(
  ingestionId: string | null,
  intervalMs: number = DEFAULT_INTERVAL_MS,
  options?: UsePollingStatusOptions,
): UsePollingStatusResult {
  const [pipelineState, setPipelineState] =
    useState<PipelineStatusResponse | null>(null);
  const [isPolling, setIsPolling] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const terminalRef = useRef(false);
  const configRef = useRef(options?.apiConfig ?? DEFAULT_CONFIG);
  configRef.current = options?.apiConfig ?? DEFAULT_CONFIG;

  const fetchStatus = useCallback(
    async (signal: AbortSignal) => {
      if (!ingestionId) return;

      const client = createApiClient(configRef.current);
      try {
        const result = await client.getStatus(ingestionId, signal);
        setError(null);
        setPipelineState(result);

        if (TERMINAL_STATES.has(result.currentState)) {
          terminalRef.current = true;
          setIsPolling(false);
        }
      } catch (err: unknown) {
        // Ignore abort errors — they're expected on cleanup
        if (signal.aborted) return;
        setError(err as ApiError);
      }
    },
    [ingestionId],
  );

  useEffect(() => {
    if (!ingestionId) {
      setIsPolling(false);
      return;
    }

    terminalRef.current = false;
    setIsPolling(true);

    // Immediate first fetch
    const initialController = new AbortController();
    fetchStatus(initialController.signal);

    const id = setInterval(() => {
      if (terminalRef.current) {
        clearInterval(id);
        return;
      }
      const controller = new AbortController();
      fetchStatus(controller.signal);
    }, intervalMs);

    return () => {
      clearInterval(id);
      initialController.abort();
      setIsPolling(false);
    };
  }, [ingestionId, intervalMs, fetchStatus]);

  const refetch = useCallback(() => {
    if (!ingestionId) return;
    const controller = new AbortController();
    fetchStatus(controller.signal);
  }, [ingestionId, fetchStatus]);

  return { pipelineState, isPolling, error, refetch };
}
