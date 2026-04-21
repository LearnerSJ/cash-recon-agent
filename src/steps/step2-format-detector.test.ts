import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventType, GateType } from '../types/index.js';
import type { StepEvent, IngestionRegisteredPayload, FormatDetectedPayload } from '../types/index.js';

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------

vi.mock('../services/s3-client.js', () => ({
  downloadFile: vi.fn(),
  generateS3Uri: vi.fn((key: string) => `s3://cash-onboarding-ingestion/${key}`),
}));

vi.mock('../services/bedrock-client.js', () => ({
  invokeHaiku: vi.fn(),
  invokeSonnet: vi.fn(),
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

import {
  step2Executor,
  registerStep2,
  detectEncoding,
  identifyStructuralPattern,
  scoreCandidates,
  selectHighestScoring,
  CONFIDENCE_THRESHOLD,
} from './step2-format-detector.js';
import { downloadFile } from '../services/s3-client.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeIngestionEvent(
  fileReference = 's3://cash-onboarding-ingestion/uploads/data.csv',
): StepEvent<unknown> {
  const payload: IngestionRegisteredPayload = {
    checksum: 'abc123',
    metadata: {
      fileName: 'data.csv',
      fileSize: 100,
      timestamp: new Date().toISOString(),
      sourceIdentifier: 'test',
    },
    processingStatus: 'REGISTERED',
    fileReference,
  };
  return {
    eventType: EventType.IngestionRegistered,
    ingestionId: 'test-ingestion-id',
    stepNumber: 1,
    timestamp: new Date().toISOString(),
    payload,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Step 2: Format Detector', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('step2Executor.stepNumber', () => {
    it('should be step 2', () => {
      expect(step2Executor.stepNumber).toBe(2);
    });
  });

  describe('CONFIDENCE_THRESHOLD', () => {
    it('should default to 0.7', () => {
      expect(CONFIDENCE_THRESHOLD).toBe(0.7);
    });
  });

  describe('detectEncoding', () => {
    it('should detect UTF-8 BOM', () => {
      const buf = Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0x65, 0x6c, 0x6c, 0x6f]);
      expect(detectEncoding(buf)).toBe('UTF-8');
    });

    it('should detect UTF-16LE BOM', () => {
      const buf = Buffer.from([0xff, 0xfe, 0x68, 0x00]);
      expect(detectEncoding(buf)).toBe('UTF-16LE');
    });

    it('should detect UTF-16BE BOM', () => {
      const buf = Buffer.from([0xfe, 0xff, 0x00, 0x68]);
      expect(detectEncoding(buf)).toBe('UTF-16BE');
    });

    it('should default to UTF-8 for ASCII content', () => {
      const buf = Buffer.from('hello,world\n1,2,3');
      expect(detectEncoding(buf)).toBe('UTF-8');
    });

    it('should detect ISO-8859-1 for high-byte content', () => {
      const buf = Buffer.from([0x48, 0x65, 0x6c, 0x6c, 0xf6]); // "Hellö"
      expect(detectEncoding(buf)).toBe('ISO-8859-1');
    });
  });

  describe('identifyStructuralPattern', () => {
    it('should detect CSV', () => {
      const result = identifyStructuralPattern('name,age,city\nAlice,30,NYC');
      expect(result.pattern).toBe('CSV');
      expect(result.indicators).toContain('comma-delimited');
    });

    it('should detect TSV', () => {
      const result = identifyStructuralPattern('name\tage\tcity\nAlice\t30\tNYC');
      expect(result.pattern).toBe('TSV');
      expect(result.indicators).toContain('tab-delimited');
    });

    it('should detect JSON object', () => {
      const result = identifyStructuralPattern('{"key": "value"}');
      expect(result.pattern).toBe('JSON');
      expect(result.indicators).toContain('valid-json-parse');
    });

    it('should detect JSON array', () => {
      const result = identifyStructuralPattern('[{"a":1}]');
      expect(result.pattern).toBe('JSON');
    });

    it('should detect XML', () => {
      const result = identifyStructuralPattern('<?xml version="1.0"?><root></root>');
      expect(result.pattern).toBe('XML');
      expect(result.indicators).toContain('xml-declaration');
    });

    it('should detect SWIFT-MT940', () => {
      const result = identifyStructuralPattern(':20:STMT123\n:60F:C210101EUR1000,00');
      expect(result.pattern).toBe('SWIFT-MT940');
    });

    it('should return UNKNOWN for unrecognized content', () => {
      const result = identifyStructuralPattern('random binary data without structure');
      expect(result.pattern).toBe('UNKNOWN');
    });
  });

  describe('scoreCandidates', () => {
    it('should boost score when LLM candidate matches structural pattern', () => {
      const candidates = [
        { format: 'CSV', indicators: ['comma-delimited'] },
        { format: 'TSV', indicators: ['tab-delimited'] },
      ];
      const pattern = { pattern: 'CSV', indicators: ['comma-delimited', 'tabular-rows'] };

      const scored = scoreCandidates(candidates, pattern);
      const csvScore = scored.find((s) => s.format === 'CSV')!;
      const tsvScore = scored.find((s) => s.format === 'TSV')!;

      expect(csvScore.score).toBeGreaterThan(tsvScore.score);
    });

    it('should add structural pattern if not in LLM candidates', () => {
      const candidates = [{ format: 'XLSX', indicators: [] }];
      const pattern = { pattern: 'CSV', indicators: ['comma-delimited'] };

      const scored = scoreCandidates(candidates, pattern);
      expect(scored.some((s) => s.format === 'CSV')).toBe(true);
    });

    it('should return sorted by score descending', () => {
      const candidates = [
        { format: 'A', indicators: [] },
        { format: 'B', indicators: ['comma-delimited'] },
      ];
      const pattern = { pattern: 'B', indicators: ['comma-delimited'] };

      const scored = scoreCandidates(candidates, pattern);
      expect(scored[0].format).toBe('B');
      expect(scored[0].score).toBeGreaterThanOrEqual(scored[1].score);
    });
  });

  describe('selectHighestScoring', () => {
    it('should return the first (highest) candidate', () => {
      const result = selectHighestScoring([
        { format: 'CSV', score: 0.9 },
        { format: 'TSV', score: 0.5 },
      ]);
      expect(result.format).toBe('CSV');
      expect(result.score).toBe(0.9);
    });

    it('should return UNKNOWN with score 0 for empty list', () => {
      const result = selectHighestScoring([]);
      expect(result.format).toBe('UNKNOWN');
      expect(result.score).toBe(0);
    });
  });

  describe('happy path — high confidence, Sonnet NOT invoked', () => {
    it('should return FormatDetected event without invoking Sonnet', async () => {
      const csvContent = 'name,age,city\nAlice,30,NYC\nBob,25,LA';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(csvContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidates: [
          { format: 'CSV', indicators: ['comma-delimited', 'tabular-rows'] },
        ],
      });

      const result = await step2Executor.execute(
        'test-ingestion-id',
        makeIngestionEvent(),
      );

      // Should not have a gate result (CONTINUE path)
      expect(result.gateResult).toBeUndefined();

      // Sonnet should NOT be invoked
      expect(invokeSonnet).not.toHaveBeenCalled();

      // Verify output event
      const event = result.outputEvent;
      expect(event.eventType).toBe(EventType.FormatDetected);
      expect(event.ingestionId).toBe('test-ingestion-id');
      expect(event.stepNumber).toBe(2);

      const payload = event.payload as FormatDetectedPayload;
      expect(payload.detectedFormat).toBe('CSV');
      expect(payload.encoding).toBe('UTF-8');
      expect(payload.confidenceScore).toBeGreaterThanOrEqual(CONFIDENCE_THRESHOLD);
      expect(payload.candidateScores.length).toBeGreaterThan(0);
      expect(payload.fileReference).toBeDefined();
    });
  });

  describe('Sonnet invoked when confidence < threshold', () => {
    it('should invoke Sonnet when Haiku confidence is below threshold', async () => {
      const content = 'ambiguous content here';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(content));
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidates: [
          { format: 'XLSX', indicators: [] },
          { format: 'CSV', indicators: [] },
        ],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        refinedScores: [
          { format: 'CSV', score: 0.85 },
          { format: 'XLSX', score: 0.3 },
        ],
        explanation: 'CSV is more likely based on structure',
      });

      const result = await step2Executor.execute(
        'test-ingestion-id',
        makeIngestionEvent(),
      );

      // Sonnet should be invoked
      expect(invokeSonnet).toHaveBeenCalled();

      // After Sonnet refinement, confidence should be above threshold
      expect(result.gateResult).toBeUndefined();

      const payload = result.outputEvent.payload as FormatDetectedPayload;
      expect(payload.detectedFormat).toBe('CSV');
      expect(payload.confidenceScore).toBe(0.85);
    });

    it('should NOT invoke Sonnet when Haiku confidence is at or above threshold', async () => {
      const csvContent = 'name,age\nAlice,30';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(csvContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidates: [
          { format: 'CSV', indicators: ['comma-delimited', 'tabular-rows'] },
        ],
      });

      await step2Executor.execute('test-ingestion-id', makeIngestionEvent());

      expect(invokeSonnet).not.toHaveBeenCalled();
    });
  });

  describe('Gate B — low confidence after Sonnet', () => {
    it('should return PAUSE gate result when confidence stays below threshold after Sonnet', async () => {
      // Content is CSV-like but LLM returns non-matching candidates → low scores
      const content = 'name,age\nAlice,30';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(content));
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidates: [
          { format: 'XLSX', indicators: [] },
          { format: 'SWIFT-MT940', indicators: [] },
        ],
      });
      // Sonnet also returns low scores
      vi.mocked(invokeSonnet).mockResolvedValue({
        refinedScores: [
          { format: 'XLSX', score: 0.3 },
          { format: 'SWIFT-MT940', score: 0.2 },
          { format: 'CSV', score: 0.4 },
        ],
      });

      const result = await step2Executor.execute(
        'test-ingestion-id',
        makeIngestionEvent(),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('PAUSE');
      expect(result.gateResult!.gate).toBe(GateType.GATE_B);
      expect(result.gateResult!.confidence).toBeLessThan(CONFIDENCE_THRESHOLD);
      expect(result.gateResult!.recommendation).toBeDefined();
      expect(result.gateResult!.evidence).toBeDefined();
    });
  });

  describe('correct model selection', () => {
    it('should use Haiku for initial classification', async () => {
      const csvContent = 'a,b\n1,2';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(csvContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidates: [{ format: 'CSV', indicators: ['comma-delimited', 'tabular-rows'] }],
      });

      await step2Executor.execute('test-id', makeIngestionEvent());

      expect(invokeHaiku).toHaveBeenCalledWith(
        expect.objectContaining({
          fileHeaders: expect.any(Array),
          encoding: expect.any(String),
          sampleBytes: expect.any(String),
        }),
      );
    });

    it('should use Sonnet for confidence refinement only', async () => {
      // CSV content but LLM returns non-matching candidates → low scores → Sonnet invoked
      const content = 'name,age\nAlice,30';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(content));
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidates: [{ format: 'XLSX', indicators: [] }],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        refinedScores: [{ format: 'CSV', score: 0.8 }],
      });

      await step2Executor.execute('test-id', makeIngestionEvent());

      expect(invokeSonnet).toHaveBeenCalledWith(
        expect.objectContaining({
          candidates: expect.any(Array),
          scores: expect.any(Array),
          structuralPattern: expect.any(String),
        }),
      );
    });
  });

  describe('audit logging', () => {
    it('should log all micro-steps including candidate scores', async () => {
      const csvContent = 'name,age\nAlice,30';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(csvContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidates: [{ format: 'CSV', indicators: ['comma-delimited', 'tabular-rows'] }],
      });

      await step2Executor.execute('test-id', makeIngestionEvent());

      const calls = vi.mocked(logMicroStep).mock.calls;
      const microSteps = calls.map((c) => c[2]);
      expect(microSteps).toContain('2.1');
      expect(microSteps).toContain('2.2');
      expect(microSteps).toContain('2.3');
      expect(microSteps).toContain('2.4');
      expect(microSteps).toContain('2.5');
    });

    it('should log 2.4a when Sonnet is invoked', async () => {
      // CSV content but LLM returns non-matching candidates → low scores → Sonnet invoked
      const content = 'name,age\nAlice,30';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(content));
      vi.mocked(invokeHaiku).mockResolvedValue({
        candidates: [{ format: 'XLSX', indicators: [] }],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        refinedScores: [{ format: 'CSV', score: 0.8 }],
      });

      await step2Executor.execute('test-id', makeIngestionEvent());

      const calls = vi.mocked(logMicroStep).mock.calls;
      const microSteps = calls.map((c) => c[2]);
      expect(microSteps).toContain('2.4a');
    });
  });

  describe('registerStep2', () => {
    it('should register executor and gate conditions', () => {
      registerStep2();

      expect(registerStepExecutor).toHaveBeenCalledWith(
        expect.objectContaining({ stepNumber: 2 }),
      );
      expect(registerStepGates).toHaveBeenCalledWith(
        expect.objectContaining({
          stepNumber: 2,
          gateB: expect.objectContaining({
            gateType: GateType.GATE_B,
            evaluate: expect.any(Function),
          }),
        }),
      );
    });

    it('should not register Gate A (not applicable for Step 2)', () => {
      registerStep2();

      const gateConfig = vi.mocked(registerStepGates).mock.calls[0][0];
      expect(gateConfig.gateA).toBeUndefined();
    });
  });
});
