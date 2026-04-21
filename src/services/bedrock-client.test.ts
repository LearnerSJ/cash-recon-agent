import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  CLAUDE_HAIKU_MODEL_ID,
  CLAUDE_SONNET_MODEL_ID,
  createBedrockClient,
  setDefaultBedrockClient,
  invokeHaiku,
  invokeSonnet,
} from './bedrock-client.js';

describe('Bedrock Client', () => {
  describe('Model ID constants', () => {
    it('CLAUDE_HAIKU_MODEL_ID is correct', () => {
      expect(CLAUDE_HAIKU_MODEL_ID).toBe(
        'anthropic.claude-3-haiku-20240307-v1:0',
      );
    });

    it('CLAUDE_SONNET_MODEL_ID is correct', () => {
      expect(CLAUDE_SONNET_MODEL_ID).toBe(
        'anthropic.claude-3-5-sonnet-20241022-v2:0',
      );
    });
  });

  describe('createBedrockClient', () => {
    it('creates a client with default region', () => {
      const client = createBedrockClient();
      expect(client).toBeDefined();
    });

    it('creates a client with custom region', () => {
      const client = createBedrockClient({ region: 'eu-west-1' });
      expect(client).toBeDefined();
    });
  });

  describe('invokeHaiku', () => {
    beforeEach(() => {
      // Reset the default client before each test
      setDefaultBedrockClient(undefined as never);
    });

    it('sends structured input and parses structured JSON output', async () => {
      const mockResponse = {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ format: 'CSV', confidence: 0.95 }),
          },
        ],
      };

      const mockSend = vi.fn().mockResolvedValue({
        body: new TextEncoder().encode(JSON.stringify(mockResponse)),
      });

      setDefaultBedrockClient({ send: mockSend } as never);

      const result = await invokeHaiku({ fileHeaders: ['col1', 'col2'] });
      expect(result).toEqual({ format: 'CSV', confidence: 0.95 });

      // Verify the command was sent with Haiku model ID
      const sentCommand = mockSend.mock.calls[0][0];
      expect(sentCommand.input.modelId).toBe(CLAUDE_HAIKU_MODEL_ID);
    });

    it('throws when response has no text content', async () => {
      const mockResponse = { content: [] };
      const mockSend = vi.fn().mockResolvedValue({
        body: new TextEncoder().encode(JSON.stringify(mockResponse)),
      });

      setDefaultBedrockClient({ send: mockSend } as never);

      await expect(invokeHaiku({ test: true })).rejects.toThrow(
        'No text content in Bedrock response',
      );
    });

    it('throws when response text is not valid JSON object', async () => {
      const mockResponse = {
        content: [{ type: 'text', text: '"just a string"' }],
      };
      const mockSend = vi.fn().mockResolvedValue({
        body: new TextEncoder().encode(JSON.stringify(mockResponse)),
      });

      setDefaultBedrockClient({ send: mockSend } as never);

      await expect(invokeHaiku({ test: true })).rejects.toThrow(
        'Bedrock response text is not a valid JSON object',
      );
    });
  });

  describe('invokeSonnet', () => {
    beforeEach(() => {
      setDefaultBedrockClient(undefined as never);
    });

    it('sends structured input using Sonnet model ID', async () => {
      const mockResponse = {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ completenessScore: 0.87 }),
          },
        ],
      };

      const mockSend = vi.fn().mockResolvedValue({
        body: new TextEncoder().encode(JSON.stringify(mockResponse)),
      });

      setDefaultBedrockClient({ send: mockSend } as never);

      const result = await invokeSonnet({ columns: [] });
      expect(result).toEqual({ completenessScore: 0.87 });

      const sentCommand = mockSend.mock.calls[0][0];
      expect(sentCommand.input.modelId).toBe(CLAUDE_SONNET_MODEL_ID);
    });
  });
});
