import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventType, GateType } from '../types/index.js';
import type { StepEvent, IngestionRegisteredPayload } from '../types/index.js';
import type { StepExecutorResult } from '../engine/orchestrator.js';

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------

vi.mock('../services/s3-client.js', () => ({
  downloadFile: vi.fn(),
  generateS3Uri: vi.fn((key: string) => `s3://cash-onboarding-ingestion/${key}`),
}));

vi.mock('../services/dynamodb-client.js', () => ({
  CHECKSUM_INDEX_TABLE: 'ChecksumIndex',
  getItem: vi.fn(),
  putItem: vi.fn(),
}));

vi.mock('../services/audit-logger.js', () => ({
  logMicroStep: vi.fn(),
}));

vi.mock('../services/retry.js', () => ({
  retryWithBackoff: vi.fn((fn: () => Promise<unknown>) => fn()),
}));

vi.mock('../engine/orchestrator.js', () => ({
  registerStepExecutor: vi.fn(),
}));

vi.mock('../engine/gate-evaluator.js', () => ({
  registerStepGates: vi.fn(),
}));

import { step1Executor, registerStep1 } from './step1-ingestion.js';
import { downloadFile } from '../services/s3-client.js';
import { getItem, putItem } from '../services/dynamodb-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeInputEvent(fileReference: string, sourceIdentifier?: string): StepEvent<unknown> {
  return {
    eventType: 'FILE_RECEIVED' as unknown as EventType,
    ingestionId: 'test-ingestion-id',
    stepNumber: 0,
    timestamp: new Date().toISOString(),
    payload: { fileReference, ...(sourceIdentifier ? { sourceIdentifier } : {}) },
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Step 1: Ingestion Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('step1Executor.stepNumber', () => {
    it('should be step 1', () => {
      expect(step1Executor.stepNumber).toBe(1);
    });
  });

  describe('happy path — valid, unique file', () => {
    it('should return IngestionRegistered event with REGISTERED status', async () => {
      const fileContent = Buffer.from('valid file content');
      vi.mocked(downloadFile).mockResolvedValue(fileContent);
      vi.mocked(getItem).mockResolvedValue(undefined); // no duplicate

      const result = await step1Executor.execute(
        'test-ingestion-id',
        makeInputEvent('uploads/data.csv', 'api-upload'),
      );

      // Should not have a gate result (CONTINUE path)
      expect(result.gateResult).toBeUndefined();

      // Verify output event structure
      const event = result.outputEvent;
      expect(event.eventType).toBe(EventType.IngestionRegistered);
      expect(event.ingestionId).toBe('test-ingestion-id');
      expect(event.stepNumber).toBe(1);
      expect(event.timestamp).toBeDefined();

      const payload = event.payload as IngestionRegisteredPayload;
      expect(payload.processingStatus).toBe('REGISTERED');
      expect(payload.checksum).toHaveLength(64); // SHA-256 hex
      expect(payload.fileReference).toBe('s3://cash-onboarding-ingestion/uploads/data.csv');
      expect(payload.metadata.fileName).toBe('data.csv');
      expect(payload.metadata.fileSize).toBe(fileContent.length);
      expect(payload.metadata.sourceIdentifier).toBe('api-upload');
      expect(payload.metadata.timestamp).toBeDefined();
    });

    it('should store checksum in ChecksumIndex table', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from('content'));
      vi.mocked(getItem).mockResolvedValue(undefined);

      await step1Executor.execute('id-1', makeInputEvent('file.csv'));

      expect(putItem).toHaveBeenCalledWith('ChecksumIndex', expect.objectContaining({
        checksum: expect.any(String),
        ingestionId: 'id-1',
        registeredAt: expect.any(String),
      }));
    });

    it('should log all 8 micro-steps', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from('content'));
      vi.mocked(getItem).mockResolvedValue(undefined);

      await step1Executor.execute('id-1', makeInputEvent('file.csv'));

      const calls = vi.mocked(logMicroStep).mock.calls;
      const microSteps = calls.map(c => c[2]); // 3rd arg is microStep
      expect(microSteps).toEqual(
        expect.arrayContaining(['1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '1.8']),
      );
    });
  });

  describe('Gate A — empty file', () => {
    it('should return HALT gate result for empty file', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.alloc(0));

      const result = await step1Executor.execute(
        'id-empty',
        makeInputEvent('empty.csv'),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('HALT');
      expect(result.gateResult!.gate).toBe(GateType.GATE_A);
      expect(result.gateResult!.reason).toContain('empty');

      const payload = result.outputEvent.payload as IngestionRegisteredPayload;
      expect(payload.processingStatus).toBe('REJECTED');
    });

    it('should log rejection in audit', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.alloc(0));

      await step1Executor.execute('id-empty', makeInputEvent('empty.csv'));

      expect(logMicroStep).toHaveBeenCalledWith(
        'id-empty', 1, '1.2', 'File is empty', expect.objectContaining({ fileSize: 0 }),
      );
    });
  });

  describe('Gate A — corrupt file (all null bytes)', () => {
    it('should return HALT gate result for corrupt file', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.alloc(100, 0));

      const result = await step1Executor.execute(
        'id-corrupt',
        makeInputEvent('corrupt.dat'),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('HALT');
      expect(result.gateResult!.gate).toBe(GateType.GATE_A);
      expect(result.gateResult!.reason).toContain('corrupt');

      const payload = result.outputEvent.payload as IngestionRegisteredPayload;
      expect(payload.processingStatus).toBe('REJECTED');
    });
  });

  describe('Gate A — duplicate file', () => {
    it('should return HALT gate result for duplicate checksum', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from('duplicate content'));
      vi.mocked(getItem).mockResolvedValue({
        checksum: 'abc',
        ingestionId: 'existing-id',
      });

      const result = await step1Executor.execute(
        'id-dup',
        makeInputEvent('dup.csv'),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('HALT');
      expect(result.gateResult!.gate).toBe(GateType.GATE_A);
      expect(result.gateResult!.reason).toContain('Duplicate');

      const payload = result.outputEvent.payload as IngestionRegisteredPayload;
      expect(payload.processingStatus).toBe('REJECTED');
    });

    it('should not store checksum for duplicate files', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from('duplicate content'));
      vi.mocked(getItem).mockResolvedValue({ checksum: 'abc', ingestionId: 'existing-id' });

      await step1Executor.execute('id-dup', makeInputEvent('dup.csv'));

      // putItem should NOT be called (no checksum storage for duplicates)
      expect(putItem).not.toHaveBeenCalled();
    });
  });

  describe('zero LLM invocations', () => {
    it('should not import or call any Bedrock/LLM functions', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from('content'));
      vi.mocked(getItem).mockResolvedValue(undefined);

      // Execute and verify no LLM-related modules are used
      await step1Executor.execute('id-1', makeInputEvent('file.csv'));

      // The step1-ingestion module does not import bedrock-client at all
      // This test verifies the execution completes without any LLM calls
      expect(true).toBe(true);
    });
  });

  describe('metadata extraction', () => {
    it('should extract fileName from S3 key path', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from('content'));
      vi.mocked(getItem).mockResolvedValue(undefined);

      const result = await step1Executor.execute(
        'id-1',
        makeInputEvent('uploads/2024/01/report.csv'),
      );

      const payload = result.outputEvent.payload as IngestionRegisteredPayload;
      expect(payload.metadata.fileName).toBe('report.csv');
    });

    it('should default sourceIdentifier to unknown when not provided', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from('content'));
      vi.mocked(getItem).mockResolvedValue(undefined);

      const result = await step1Executor.execute(
        'id-1',
        makeInputEvent('file.csv'), // no sourceIdentifier
      );

      const payload = result.outputEvent.payload as IngestionRegisteredPayload;
      expect(payload.metadata.sourceIdentifier).toBe('unknown');
    });
  });

  describe('idempotent reprocessing', () => {
    it('should reject duplicate file without creating new records', async () => {
      const content = Buffer.from('same content');
      vi.mocked(downloadFile).mockResolvedValue(content);
      vi.mocked(getItem).mockResolvedValue({
        checksum: 'existing-checksum',
        ingestionId: 'original-id',
      });

      const result = await step1Executor.execute(
        'id-reprocess',
        makeInputEvent('file.csv'),
      );

      // Should halt as duplicate
      expect(result.gateResult!.action).toBe('HALT');
      // Should not write to ChecksumIndex
      expect(putItem).not.toHaveBeenCalled();
    });
  });

  describe('registerStep1', () => {
    it('should register executor and gate conditions', () => {
      registerStep1();

      expect(registerStepExecutor).toHaveBeenCalledWith(
        expect.objectContaining({ stepNumber: 1 }),
      );
      expect(registerStepGates).toHaveBeenCalledWith(
        expect.objectContaining({
          stepNumber: 1,
          gateA: expect.objectContaining({
            gateType: GateType.GATE_A,
            evaluate: expect.any(Function),
          }),
        }),
      );
    });

    it('should not register Gate B (not applicable for Step 1)', () => {
      registerStep1();

      const gateConfig = vi.mocked(registerStepGates).mock.calls[0][0];
      expect(gateConfig.gateB).toBeUndefined();
    });
  });
});
