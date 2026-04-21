import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';
import { retryWithBackoff } from './retry.js';

// ---------------------------------------------------------------------------
// Model ID constants
// ---------------------------------------------------------------------------

export const CLAUDE_HAIKU_MODEL_ID =
  'anthropic.claude-3-haiku-20240307-v1:0';

export const CLAUDE_SONNET_MODEL_ID =
  'anthropic.claude-3-5-sonnet-20241022-v2:0';

// ---------------------------------------------------------------------------
// Client factory
// ---------------------------------------------------------------------------

export interface BedrockClientConfig {
  region?: string;
}

/**
 * Creates a BedrockRuntimeClient with configurable region.
 */
export function createBedrockClient(
  config: BedrockClientConfig = {},
): BedrockRuntimeClient {
  return new BedrockRuntimeClient({
    region: config.region ?? 'us-east-1',
  });
}

// ---------------------------------------------------------------------------
// Default client instance
// ---------------------------------------------------------------------------

let defaultClient: BedrockRuntimeClient | undefined;

function getClient(): BedrockRuntimeClient {
  if (!defaultClient) {
    defaultClient = createBedrockClient();
  }
  return defaultClient;
}

/**
 * Replace the default client (useful for testing).
 */
export function setDefaultBedrockClient(
  client: BedrockRuntimeClient,
): void {
  defaultClient = client;
}

// ---------------------------------------------------------------------------
// Internal invoke helper
// ---------------------------------------------------------------------------

/**
 * Invokes a Claude model via Bedrock with structured JSON I/O.
 * Parses the response body and extracts the text content as JSON.
 *
 * @throws Error if the response is not valid JSON.
 */
async function invokeModel(
  modelId: string,
  structuredInput: object,
): Promise<object> {
  const requestBody = JSON.stringify({
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: 4096,
    messages: [
      {
        role: 'user',
        content: JSON.stringify(structuredInput),
      },
    ],
  });

  const command = new InvokeModelCommand({
    modelId,
    contentType: 'application/json',
    accept: 'application/json',
    body: new TextEncoder().encode(requestBody),
  });

  const response = await getClient().send(command);

  // Parse the response body
  const responseBody = JSON.parse(
    new TextDecoder().decode(response.body),
  ) as {
    content?: Array<{ type: string; text?: string }>;
  };

  // Extract text content from the response
  const textContent = responseBody.content?.find(
    (block) => block.type === 'text',
  );

  if (!textContent?.text) {
    throw new Error('No text content in Bedrock response');
  }

  // Parse the text content as structured JSON output
  const parsed: unknown = JSON.parse(textContent.text);

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(
      'Bedrock response text is not a valid JSON object',
    );
  }

  return parsed as object;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Invokes Claude 3 Haiku via Amazon Bedrock with structured JSON I/O.
 * Uses retry with backoff: maxRetries=1, 30s timeout.
 */
export async function invokeHaiku(
  structuredInput: object,
): Promise<object> {
  return retryWithBackoff(
    () => invokeModel(CLAUDE_HAIKU_MODEL_ID, structuredInput),
    { maxRetries: 1, maxBackoffMs: 30000 },
  );
}

/**
 * Invokes Claude 3.5 Sonnet via Amazon Bedrock with structured JSON I/O.
 * Uses retry with backoff: maxRetries=1, 30s timeout.
 */
export async function invokeSonnet(
  structuredInput: object,
): Promise<object> {
  return retryWithBackoff(
    () => invokeModel(CLAUDE_SONNET_MODEL_ID, structuredInput),
    { maxRetries: 1, maxBackoffMs: 30000 },
  );
}
