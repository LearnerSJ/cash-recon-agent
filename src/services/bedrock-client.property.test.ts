import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import {
  invokeHaiku,
  invokeSonnet,
  setDefaultBedrockClient,
  CLAUDE_HAIKU_MODEL_ID,
  CLAUDE_SONNET_MODEL_ID,
} from './bedrock-client.js';

/**
 * **Property 30: LLM invocation contract**
 *
 * *For any* Claude model invocation in any step, the invocation SHALL
 * (a) send only structured JSON evidence as input,
 * (b) accept only structured JSON as output,
 * (c) include no conversational context or memory from previous steps, and
 * (d) be the only Claude call within its micro-step (unless the step contract
 *     explicitly allows a second).
 *
 * **Validates: Requirements 12.4, 12.5, 12.6, 12.7**
 */
describe('Property 30: LLM invocation contract', () => {
  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /**
   * Creates a mock Bedrock client whose `send` resolves with a well-formed
   * Claude response containing the given JSON payload.
   */
  function mockClientWithJsonResponse(payload: object) {
    const responseBody = {
      content: [{ type: 'text', text: JSON.stringify(payload) }],
    };
    const mockSend = vi.fn().mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify(responseBody)),
    });
    setDefaultBedrockClient({ send: mockSend } as never);
    return mockSend;
  }

  /**
   * Creates a mock Bedrock client whose `send` resolves with a response
   * containing the given raw text (not necessarily valid JSON).
   */
  function mockClientWithRawTextResponse(rawText: string) {
    const responseBody = {
      content: [{ type: 'text', text: rawText }],
    };
    const mockSend = vi.fn().mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify(responseBody)),
    });
    setDefaultBedrockClient({ send: mockSend } as never);
    return mockSend;
  }

  /** Arbitrary for non-empty JSON objects (structured evidence). */
  const arbJsonObject = fc.dictionary(
    fc.string({ minLength: 1, maxLength: 20 }),
    fc.oneof(
      fc.string(),
      fc.integer(),
      fc.double({ noNaN: true, noDefaultInfinity: true }).filter((n) => !Object.is(n, -0)),
      fc.boolean(),
      fc.constant(null),
      fc.array(fc.oneof(fc.string(), fc.integer(), fc.boolean()), { maxLength: 5 }),
    ),
    { minKeys: 1, maxKeys: 10 },
  );

  /** Arbitrary for valid JSON response objects. */
  const arbResponseObject = fc.dictionary(
    fc.string({ minLength: 1, maxLength: 20 }),
    fc.oneof(
      fc.string(),
      fc.integer(),
      fc.double({ noNaN: true, noDefaultInfinity: true }).filter((n) => !Object.is(n, -0)),
      fc.boolean(),
      fc.constant(null),
    ),
    { minKeys: 1, maxKeys: 10 },
  );

  /** Arbitrary for the two invoke functions (Haiku and Sonnet). */
  const arbInvokeFn = fc.constantFrom(
    { fn: invokeHaiku, modelId: CLAUDE_HAIKU_MODEL_ID, name: 'Haiku' },
    { fn: invokeSonnet, modelId: CLAUDE_SONNET_MODEL_ID, name: 'Sonnet' },
  );

  beforeEach(() => {
    setDefaultBedrockClient(undefined as never);
  });

  // -------------------------------------------------------------------------
  // Property (a): Structured JSON input is accepted
  // -------------------------------------------------------------------------

  it('accepts any structured JSON object as input', () => {
    /**
     * **Validates: Requirements 12.6**
     *
     * Every invocation sends structured JSON evidence as input.
     * Any valid JSON object must be accepted without error.
     */
    fc.assert(
      fc.asyncProperty(
        arbInvokeFn,
        arbJsonObject,
        arbResponseObject,
        async ({ fn }, input, responsePayload) => {
          mockClientWithJsonResponse(responsePayload);
          const result = await fn(input);
          expect(typeof result).toBe('object');
          expect(result).not.toBeNull();
        },
      ),
      { numRuns: 100 },
    );
  });

  // -------------------------------------------------------------------------
  // Property (a) cont'd: Request body is structured JSON with correct model
  // -------------------------------------------------------------------------

  it('sends structured JSON request body with the correct model ID', () => {
    /**
     * **Validates: Requirements 12.4, 12.6**
     *
     * The request body sent to Bedrock is valid JSON containing the input
     * as a stringified message, and uses the correct model ID.
     */
    fc.assert(
      fc.asyncProperty(
        arbInvokeFn,
        arbJsonObject,
        arbResponseObject,
        async ({ fn, modelId }, input, responsePayload) => {
          const mockSend = mockClientWithJsonResponse(responsePayload);
          await fn(input);

          expect(mockSend).toHaveBeenCalledTimes(1);

          const sentCommand = mockSend.mock.calls[0][0];
          expect(sentCommand.input.modelId).toBe(modelId);
          expect(sentCommand.input.contentType).toBe('application/json');

          // Parse the request body and verify it's structured JSON
          const requestBody = JSON.parse(
            new TextDecoder().decode(sentCommand.input.body),
          );
          expect(requestBody).toHaveProperty('messages');
          expect(Array.isArray(requestBody.messages)).toBe(true);

          // Verify the user message content is the stringified input
          const userMessage = requestBody.messages.find(
            (m: { role: string }) => m.role === 'user',
          );
          expect(userMessage).toBeDefined();
          const parsedContent = JSON.parse(userMessage.content);
          expect(parsedContent).toEqual(input);
        },
      ),
      { numRuns: 100 },
    );
  });

  // -------------------------------------------------------------------------
  // Property (b): Only structured JSON output is accepted
  // -------------------------------------------------------------------------

  it('rejects non-JSON text responses', () => {
    /**
     * **Validates: Requirements 12.5, 12.7**
     *
     * When the Claude model returns non-JSON text, the client must reject
     * the response. Unstructured or free-form text outputs are not accepted.
     */
    const arbNonJsonText = fc.oneof(
      fc.string({ minLength: 1 }).filter((s) => {
        try {
          JSON.parse(s);
          return false;
        } catch {
          return true;
        }
      }),
      fc.constant('This is a plain text response'),
      fc.constant('I cannot process this request'),
      fc.constant('<html>not json</html>'),
    );

    fc.assert(
      fc.asyncProperty(
        arbInvokeFn,
        arbJsonObject,
        arbNonJsonText,
        async ({ fn }, input, badText) => {
          mockClientWithRawTextResponse(badText);
          await expect(fn(input)).rejects.toThrow();
        },
      ),
      { numRuns: 100 },
    );
  });

  it('rejects JSON responses that are not objects (arrays, strings, numbers)', () => {
    /**
     * **Validates: Requirements 12.5, 12.7**
     *
     * Even valid JSON that is not a JSON object (e.g., arrays, strings,
     * numbers, booleans, null) must be rejected.
     */
    const arbNonObjectJson = fc.oneof(
      fc.array(fc.integer()).map((arr) => JSON.stringify(arr)),
      fc.string().map((s) => JSON.stringify(s)),
      fc.integer().map((n) => JSON.stringify(n)),
      fc.boolean().map((b) => JSON.stringify(b)),
      fc.constant('null'),
    );

    fc.assert(
      fc.asyncProperty(
        arbInvokeFn,
        arbJsonObject,
        arbNonObjectJson,
        async ({ fn }, input, nonObjectJson) => {
          mockClientWithRawTextResponse(nonObjectJson);
          await expect(fn(input)).rejects.toThrow();
        },
      ),
      { numRuns: 100 },
    );
  });

  it('accepts valid JSON object responses', () => {
    /**
     * **Validates: Requirements 12.5, 12.7**
     *
     * When the Claude model returns a valid JSON object, the client must
     * parse and return it successfully.
     */
    fc.assert(
      fc.asyncProperty(
        arbInvokeFn,
        arbJsonObject,
        arbResponseObject,
        async ({ fn }, input, responsePayload) => {
          mockClientWithJsonResponse(responsePayload);
          const result = await fn(input);
          expect(result).toEqual(responsePayload);
        },
      ),
      { numRuns: 100 },
    );
  });

  // -------------------------------------------------------------------------
  // Property (c): No conversational context — each call is stateless
  // -------------------------------------------------------------------------

  it('each invocation is stateless with no conversational context', () => {
    /**
     * **Validates: Requirements 12.4, 12.5**
     *
     * Each LLM invocation is self-contained. The request body contains
     * exactly one user message with no system/assistant history, confirming
     * no conversational context or memory from previous steps.
     */
    fc.assert(
      fc.asyncProperty(
        arbInvokeFn,
        arbJsonObject,
        arbResponseObject,
        async ({ fn }, input, responsePayload) => {
          const mockSend = mockClientWithJsonResponse(responsePayload);
          await fn(input);

          const sentCommand = mockSend.mock.calls[0][0];
          const requestBody = JSON.parse(
            new TextDecoder().decode(sentCommand.input.body),
          );

          // Exactly one message — no prior conversation history
          expect(requestBody.messages).toHaveLength(1);
          expect(requestBody.messages[0].role).toBe('user');
        },
      ),
      { numRuns: 100 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: Retry behaviour — 1 retry on failure
  // -------------------------------------------------------------------------

  it('retries exactly once on transient failure then succeeds', () => {
    /**
     * **Validates: Requirements 12.6**
     *
     * The Bedrock client is configured with maxRetries=1. On a transient
     * failure, it retries once. If the second attempt succeeds, the result
     * is returned.
     */
    fc.assert(
      fc.asyncProperty(
        arbInvokeFn,
        arbJsonObject,
        arbResponseObject,
        async ({ fn }, input, responsePayload) => {
          const successResponse = {
            content: [{ type: 'text', text: JSON.stringify(responsePayload) }],
          };

          let callCount = 0;
          const mockSend = vi.fn().mockImplementation(() => {
            callCount++;
            if (callCount === 1) {
              return Promise.reject(new Error('Transient failure'));
            }
            return Promise.resolve({
              body: new TextEncoder().encode(JSON.stringify(successResponse)),
            });
          });

          setDefaultBedrockClient({ send: mockSend } as never);
          const result = await fn(input);

          expect(result).toEqual(responsePayload);
          expect(mockSend).toHaveBeenCalledTimes(2);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('throws after exhausting retry budget (1 retry)', () => {
    /**
     * **Validates: Requirements 12.6**
     *
     * When both the initial attempt and the single retry fail, the error
     * is propagated. The client does not retry indefinitely.
     */
    fc.assert(
      fc.asyncProperty(
        arbInvokeFn,
        arbJsonObject,
        async ({ fn }, input) => {
          const mockSend = vi.fn().mockRejectedValue(new Error('Persistent failure'));
          setDefaultBedrockClient({ send: mockSend } as never);

          await expect(fn(input)).rejects.toThrow('Persistent failure');
          // 1 initial + 1 retry = 2 total calls
          expect(mockSend).toHaveBeenCalledTimes(2);
        },
      ),
      { numRuns: 50 },
    );
  });
});
