import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventType, GateType } from '../types/index.js';
import type { StepEvent, FormatDetectedPayload, SchemaProfiledPayload } from '../types/index.js';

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

vi.mock('../services/dynamodb-client.js', () => ({
  SCHEMA_SNAPSHOTS_TABLE: 'SchemaSnapshots',
  putItem: vi.fn(),
  queryItems: vi.fn().mockResolvedValue([]),
}));

vi.mock('../engine/orchestrator.js', () => ({
  registerStepExecutor: vi.fn(),
}));

vi.mock('../engine/gate-evaluator.js', () => ({
  registerStepGates: vi.fn(),
}));

import {
  step3Executor,
  registerStep3,
  extractColumns,
  sampleRows,
  detectColumnFormat,
  parseDelimited,
  parseJSON,
  parseXML,
  CONFIDENCE_THRESHOLD,
  MAX_SAMPLE_ROWS,
} from './step3-schema-profiler.js';
import { downloadFile } from '../services/s3-client.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { putItem, queryItems } from '../services/dynamodb-client.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFormatDetectedEvent(
  format = 'CSV',
  fileReference = 's3://cash-onboarding-ingestion/uploads/data.csv',
): StepEvent<unknown> {
  const payload: FormatDetectedPayload = {
    detectedFormat: format,
    encoding: 'UTF-8',
    confidenceScore: 0.9,
    candidateScores: [{ format, score: 0.9 }],
    fileReference,
  };
  return {
    eventType: EventType.FormatDetected,
    ingestionId: 'test-ingestion-id',
    stepNumber: 2,
    timestamp: new Date().toISOString(),
    payload,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Step 3: Schema Profiler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(queryItems).mockResolvedValue([]);
  });

  describe('step3Executor.stepNumber', () => {
    it('should be step 3', () => {
      expect(step3Executor.stepNumber).toBe(3);
    });
  });

  describe('CONFIDENCE_THRESHOLD', () => {
    it('should default to 0.7', () => {
      expect(CONFIDENCE_THRESHOLD).toBe(0.7);
    });
  });

  // -------------------------------------------------------------------------
  // Parsing helpers
  // -------------------------------------------------------------------------

  describe('parseDelimited', () => {
    it('should parse CSV content', () => {
      const result = parseDelimited('name,age,city\nAlice,30,NYC\nBob,25,LA', ',');
      expect(result.headers).toEqual(['name', 'age', 'city']);
      expect(result.rows).toHaveLength(2);
      expect(result.rows[0]).toEqual(['Alice', '30', 'NYC']);
    });

    it('should parse TSV content', () => {
      const result = parseDelimited('name\tage\nAlice\t30', '\t');
      expect(result.headers).toEqual(['name', 'age']);
      expect(result.rows).toHaveLength(1);
    });

    it('should return empty for empty content', () => {
      const result = parseDelimited('', ',');
      expect(result.headers).toEqual([]);
      expect(result.rows).toEqual([]);
    });
  });

  describe('parseJSON', () => {
    it('should parse JSON array of objects', () => {
      const result = parseJSON('[{"name":"Alice","age":30},{"name":"Bob","age":25}]');
      expect(result.headers).toContain('name');
      expect(result.headers).toContain('age');
      expect(result.rows).toHaveLength(2);
    });

    it('should parse single JSON object', () => {
      const result = parseJSON('{"name":"Alice","age":30}');
      expect(result.headers).toContain('name');
      expect(result.rows).toHaveLength(1);
    });

    it('should return empty for non-object JSON', () => {
      const result = parseJSON('"just a string"');
      expect(result.headers).toEqual([]);
    });
  });

  describe('parseXML', () => {
    it('should parse XML with repeated elements', () => {
      const xml = '<root><row><name>Alice</name><age>30</age></row><row><name>Bob</name><age>25</age></row></root>';
      const result = parseXML(xml);
      expect(result.headers.length).toBeGreaterThan(0);
      expect(result.rows.length).toBeGreaterThan(0);
    });
  });

  describe('extractColumns', () => {
    it('should extract columns from CSV', () => {
      const result = extractColumns('a,b,c\n1,2,3', 'CSV');
      expect(result).not.toBeNull();
      expect(result!.headers).toEqual(['a', 'b', 'c']);
    });

    it('should extract columns from TSV', () => {
      const result = extractColumns('a\tb\n1\t2', 'TSV');
      expect(result).not.toBeNull();
      expect(result!.headers).toEqual(['a', 'b']);
    });

    it('should extract columns from JSON', () => {
      const result = extractColumns('[{"x":1,"y":2}]', 'JSON');
      expect(result).not.toBeNull();
      expect(result!.headers).toContain('x');
    });

    it('should return null for unsupported format', () => {
      const result = extractColumns('data', 'SWIFT-MT940');
      expect(result).toBeNull();
    });

    it('should return null for invalid content', () => {
      const result = extractColumns('not valid json', 'JSON');
      expect(result).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // Sampling
  // -------------------------------------------------------------------------

  describe('sampleRows', () => {
    it('should return all rows when count <= MAX_SAMPLE_ROWS', () => {
      const rows = Array.from({ length: 50 }, (_, i) => [String(i)]);
      expect(sampleRows(rows)).toHaveLength(50);
    });

    it('should sample down to MAX_SAMPLE_ROWS when count exceeds limit', () => {
      const rows = Array.from({ length: 500 }, (_, i) => [String(i)]);
      const sampled = sampleRows(rows);
      expect(sampled).toHaveLength(MAX_SAMPLE_ROWS);
    });

    it('should handle empty rows', () => {
      expect(sampleRows([])).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // Format detection
  // -------------------------------------------------------------------------

  describe('detectColumnFormat', () => {
    it('should detect ISO date format', () => {
      const values = ['2024-01-15', '2024-02-20', '2024-03-10'];
      expect(detectColumnFormat(values)).toBe('YYYY-MM-DD');
    });

    it('should detect MM/DD/YYYY date format', () => {
      const values = ['01/15/2024', '02/20/2024', '03/10/2024'];
      expect(detectColumnFormat(values)).toBe('MM/DD/YYYY');
    });

    it('should detect USD currency format', () => {
      const values = ['$1,000.00', '$500.50', '$250'];
      expect(detectColumnFormat(values)).toBe('USD');
    });

    it('should detect integer format', () => {
      const values = ['100', '200', '300'];
      expect(detectColumnFormat(values)).toBe('INTEGER');
    });

    it('should detect decimal format', () => {
      const values = ['1.5', '2.75', '3.14'];
      expect(detectColumnFormat(values)).toBe('DECIMAL');
    });

    it('should return null for string values', () => {
      const values = ['Alice', 'Bob', 'Charlie'];
      expect(detectColumnFormat(values)).toBeNull();
    });

    it('should return null for empty values', () => {
      expect(detectColumnFormat([])).toBeNull();
      expect(detectColumnFormat(['', '  '])).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // Executor integration tests
  // -------------------------------------------------------------------------

  describe('happy path — CSV with high completeness', () => {
    it('should return SchemaProfiled event without gate result', async () => {
      const csvContent = 'name,age,balance\nAlice,30,$1000\nBob,25,$500';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(csvContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        inferredTypes: [
          { column: 'name', type: 'STRING', confidence: 0.95 },
          { column: 'age', type: 'INTEGER', confidence: 0.9 },
          { column: 'balance', type: 'CURRENCY', confidence: 0.85 },
        ],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        completenessScore: 0.95,
        missingFields: [],
        explanation: 'All mandatory fields present',
      });

      const result = await step3Executor.execute(
        'test-ingestion-id',
        makeFormatDetectedEvent(),
      );

      // Should not have a gate result (CONTINUE path)
      expect(result.gateResult).toBeUndefined();

      // Verify output event
      const event = result.outputEvent;
      expect(event.eventType).toBe(EventType.SchemaProfiled);
      expect(event.ingestionId).toBe('test-ingestion-id');
      expect(event.stepNumber).toBe(3);

      const payload = event.payload as SchemaProfiledPayload;
      expect(payload.columns).toHaveLength(3);
      expect(payload.completenessScore).toBe(0.95);
      expect(payload.rowCount).toBe(2);
      expect(payload.profileVersion).toBe(1);
      expect(payload.profileTimestamp).toBeDefined();
    });

    it('should invoke both Haiku and Sonnet', async () => {
      const csvContent = 'a,b\n1,2';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(csvContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        inferredTypes: [
          { column: 'a', type: 'INTEGER', confidence: 0.9 },
          { column: 'b', type: 'INTEGER', confidence: 0.9 },
        ],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        completenessScore: 0.85,
        missingFields: [],
      });

      await step3Executor.execute('test-id', makeFormatDetectedEvent());

      expect(invokeHaiku).toHaveBeenCalledWith(
        expect.objectContaining({
          columns: expect.any(Array),
          sampleRows: expect.any(Array),
        }),
      );
      expect(invokeSonnet).toHaveBeenCalledWith(
        expect.objectContaining({
          columns: expect.any(Array),
          inferredTypes: expect.any(Array),
          formats: expect.any(Object),
          mandatoryFields: expect.any(Array),
        }),
      );
    });
  });

  describe('Gate A — unreadable schema', () => {
    it('should return HALT gate result when column extraction fails', async () => {
      // Binary/garbage content that can't be parsed as CSV
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(''));

      const result = await step3Executor.execute(
        'test-ingestion-id',
        makeFormatDetectedEvent('CSV'),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('HALT');
      expect(result.gateResult!.gate).toBe(GateType.GATE_A);
      expect(result.gateResult!.reason).toContain('extraction failed');
    });

    it('should return HALT for unsupported format', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from('some data'));

      const result = await step3Executor.execute(
        'test-ingestion-id',
        makeFormatDetectedEvent('SWIFT-MT940'),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('HALT');
      expect(result.gateResult!.gate).toBe(GateType.GATE_A);
    });

    it('should log extraction failure in audit', async () => {
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(''));

      await step3Executor.execute('test-id', makeFormatDetectedEvent('CSV'));

      expect(logMicroStep).toHaveBeenCalledWith(
        'test-id', 3, '3.1', 'Column extraction failed', expect.any(Object),
      );
    });
  });

  describe('Gate B — low completeness score', () => {
    it('should return PAUSE gate result when completeness < threshold', async () => {
      const csvContent = 'name,age\nAlice,30\nBob,25';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(csvContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        inferredTypes: [
          { column: 'name', type: 'STRING', confidence: 0.9 },
          { column: 'age', type: 'INTEGER', confidence: 0.9 },
        ],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        completenessScore: 0.4,
        missingFields: ['account_id', 'balance'],
        explanation: 'Missing critical fields',
      });

      const result = await step3Executor.execute(
        'test-ingestion-id',
        makeFormatDetectedEvent(),
      );

      expect(result.gateResult).toBeDefined();
      expect(result.gateResult!.action).toBe('PAUSE');
      expect(result.gateResult!.gate).toBe(GateType.GATE_B);
      expect(result.gateResult!.confidence).toBe(0.4);
      expect(result.gateResult!.recommendation).toBeDefined();
      expect(result.gateResult!.evidence).toBeDefined();
    });
  });

  describe('versioned snapshot persistence', () => {
    it('should persist schema snapshot with version 1 for first run', async () => {
      const csvContent = 'a,b\n1,2';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(csvContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        inferredTypes: [
          { column: 'a', type: 'INTEGER', confidence: 0.9 },
          { column: 'b', type: 'INTEGER', confidence: 0.9 },
        ],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        completenessScore: 0.9,
        missingFields: [],
      });

      const result = await step3Executor.execute('test-id', makeFormatDetectedEvent());

      expect(putItem).toHaveBeenCalledWith('SchemaSnapshots', expect.objectContaining({
        ingestionId: 'test-id',
        profileVersion: 1,
        columns: expect.any(Array),
        completenessScore: 0.9,
      }));

      const payload = result.outputEvent.payload as SchemaProfiledPayload;
      expect(payload.profileVersion).toBe(1);
    });

    it('should increment version for subsequent runs', async () => {
      vi.mocked(queryItems).mockResolvedValue([
        { ingestionId: 'test-id', profileVersion: 2 },
        { ingestionId: 'test-id', profileVersion: 1 },
      ]);

      const csvContent = 'a,b\n1,2';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(csvContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        inferredTypes: [
          { column: 'a', type: 'INTEGER', confidence: 0.9 },
          { column: 'b', type: 'INTEGER', confidence: 0.9 },
        ],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        completenessScore: 0.9,
        missingFields: [],
      });

      const result = await step3Executor.execute('test-id', makeFormatDetectedEvent());

      const payload = result.outputEvent.payload as SchemaProfiledPayload;
      expect(payload.profileVersion).toBe(3);

      expect(putItem).toHaveBeenCalledWith('SchemaSnapshots', expect.objectContaining({
        profileVersion: 3,
      }));
    });
  });

  describe('JSON format parsing', () => {
    it('should extract columns from JSON array', async () => {
      const jsonContent = '[{"name":"Alice","age":30},{"name":"Bob","age":25}]';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(jsonContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        inferredTypes: [
          { column: 'name', type: 'STRING', confidence: 0.9 },
          { column: 'age', type: 'INTEGER', confidence: 0.9 },
        ],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        completenessScore: 0.85,
        missingFields: [],
      });

      const result = await step3Executor.execute(
        'test-id',
        makeFormatDetectedEvent('JSON'),
      );

      expect(result.gateResult).toBeUndefined();
      const payload = result.outputEvent.payload as SchemaProfiledPayload;
      expect(payload.columns.length).toBe(2);
      expect(payload.columns.map(c => c.name)).toContain('name');
      expect(payload.columns.map(c => c.name)).toContain('age');
    });
  });

  describe('audit logging', () => {
    it('should log all micro-steps for happy path', async () => {
      const csvContent = 'a,b\n1,2';
      vi.mocked(downloadFile).mockResolvedValue(Buffer.from(csvContent));
      vi.mocked(invokeHaiku).mockResolvedValue({
        inferredTypes: [
          { column: 'a', type: 'INTEGER', confidence: 0.9 },
          { column: 'b', type: 'INTEGER', confidence: 0.9 },
        ],
      });
      vi.mocked(invokeSonnet).mockResolvedValue({
        completenessScore: 0.9,
        missingFields: [],
      });

      await step3Executor.execute('test-id', makeFormatDetectedEvent());

      const calls = vi.mocked(logMicroStep).mock.calls;
      const microSteps = calls.map(c => c[2]);
      expect(microSteps).toContain('3.1');
      expect(microSteps).toContain('3.2');
      expect(microSteps).toContain('3.3');
      expect(microSteps).toContain('3.4');
      expect(microSteps).toContain('3.5');
    });
  });

  describe('registerStep3', () => {
    it('should register executor and both gate conditions', () => {
      registerStep3();

      expect(registerStepExecutor).toHaveBeenCalledWith(
        expect.objectContaining({ stepNumber: 3 }),
      );
      expect(registerStepGates).toHaveBeenCalledWith(
        expect.objectContaining({
          stepNumber: 3,
          gateA: expect.objectContaining({
            gateType: GateType.GATE_A,
            evaluate: expect.any(Function),
          }),
          gateB: expect.objectContaining({
            gateType: GateType.GATE_B,
            evaluate: expect.any(Function),
          }),
        }),
      );
    });
  });
});
