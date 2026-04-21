// ---------------------------------------------------------------------------
// Retry configuration
// ---------------------------------------------------------------------------

export interface RetryConfig {
  /** Maximum number of retries. Default: 3 */
  maxRetries: number;
  /** Initial backoff delay in milliseconds. Default: 500 */
  initialBackoffMs: number;
  /** Maximum backoff delay in milliseconds. Default: 10000 */
  maxBackoffMs: number;
  /** Multiplier applied to the delay after each attempt. Default: 2.0 */
  backoffMultiplier: number;
}

export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  initialBackoffMs: 500,
  maxBackoffMs: 10000,
  backoffMultiplier: 2.0,
};

// ---------------------------------------------------------------------------
// Retry utility
// ---------------------------------------------------------------------------

/**
 * Retries an async function with exponential backoff and jitter.
 *
 * On failure the delay is calculated as:
 *   delay = min(initialBackoffMs * (backoffMultiplier ^ attempt), maxBackoffMs)
 * A random jitter factor between 0.5 and 1.5 is applied to the delay.
 *
 * If all retries are exhausted the last error is thrown.
 */
export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  config?: Partial<RetryConfig>,
): Promise<T> {
  const resolved: RetryConfig = { ...DEFAULT_RETRY_CONFIG, ...config };

  let lastError: unknown;

  for (let attempt = 0; attempt <= resolved.maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;

      if (attempt >= resolved.maxRetries) {
        break;
      }

      const rawDelay =
        resolved.initialBackoffMs *
        Math.pow(resolved.backoffMultiplier, attempt);
      const cappedDelay = Math.min(rawDelay, resolved.maxBackoffMs);
      const jitter = 0.5 + Math.random(); // 0.5 – 1.5
      const finalDelay = cappedDelay * jitter;

      await sleep(finalDelay);
    }
  }

  throw lastError;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
