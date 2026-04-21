import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { EventType, GateType } from '../types/index.js';
import type { IngestionRegisteredPayload } from '../types/index.js';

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

import { step1Executor } from './step1-ingestion.js';
import { downloadFile } from '../services/s3-client.js';
import { getItem, putItem } from '../services/dynamodb-client.js';
import type { StepEvent } from '../types/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeInputEvent(fileReference: string): StepEvent<unknown> {
  return {
    eventType: 'FILE_RECEIVED' as unknown as EventType,
    ingestionId: 'test-ingestion-id',
    stepNumber: 0,
    timestamp: new Date().toISOString(),
    payload: { fileReference },
  };
}

/** Reset all mocks to a clean state for each property iteration. */
function resetMocksForIteration(fileBuffer: Buffer): void {
  vi.mocked(downloadFile).mockReset();
  vi.mocked(getItem).mockReset();
  vi.mocked(putItem).mockReset();
  vi.mocked(downloadFile).mockResolvedValue(fileBuffer);
  vi.mocked(getItem).mockResolvedValue(undefined);
  vi.mocked(putItem).mockResolvedValue(undefined);
}

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/**
 * Generates a non-empty buffer that is NOT all null bytes.
 * This represents a valid, structurally intact file.
 */
const arbValidBuffer = fc
  .uint8Array({ minLength: 1, maxLength: 512 })
  .filter((arr) => arr.some((b) => b !== 0))
  .map((arr) => Buffer.from(arr));

/**
 * Generates an empty buffer (zero length).
 * This represents an empty file that should be rejected.
 */
const arbEmptyBuffer = fc.constant(Buffer.alloc(0));

/**
 * Generates a buffer of all null (0x00) bytes with length >= 1.
 * This represents a corrupt file that should be rejected.
 */
const arbCorruptBuffer = fc
  .integer({ min: 1, max: 512 })
  .map((len) => Buffer.alloc(len, 0));

// ---------------------------------------------------------------------------
// Property 1: File validation correctly classifies inputs
// ---------------------------------------------------------------------------

/**
 * **Property 1: File validation correctly classifies inputs**
 *
 * *For any* file buffer:
 *   - Non-empty, non-null-byte buffers → REGISTERED (valid)
 *   - Empty buffers → REJECTED with Gate A HALT (empty)
 *   - All-null-byte buffers → REJECTED with Gate A HALT (corrupt)
 *
 * **Validates: Requirements 1.2, 1.3**
 */
describe('Property 1: File validation correctly classifies inputs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // -------------------------------------------------------------------------
  // Property: Valid (non-empty, non-null) buffers → REGISTERED
  // -------------------------------------------------------------------------

  it('non-empty, non-null-byte buffers are classified as valid (REGISTERED)', async () => {
    /**
     * **Validates: Requirements 1.2**
     *
     * When a file is non-empty and contains at least one non-null byte,
     * the Ingestion Service classifies it as valid and emits REGISTERED.
     */
    await fc.assert(
      fc.asyncProperty(arbValidBuffer, async (buffer) => {
        resetMocksForIteration(buffer);

        const result = await step1Executor.execute(
          'test-ingestion-id',
          makeInputEvent('uploads/file.csv'),
        );

        const payload = result.outputEvent.payload as IngestionRegisteredPayload;
        expect(payload.processingStatus).toBe('REGISTERED');
        expect(result.gateResult).toBeUndefined();
        expect(result.outputEvent.eventType).toBe(EventType.IngestionRegistered);
      }),
      { numRuns: 100 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: Empty buffers → REJECTED with Gate A HALT
  // -------------------------------------------------------------------------

  it('empty buffers are classified as empty and rejected (Gate A HALT)', async () => {
    /**
     * **Validates: Requirements 1.2, 1.3**
     *
     * When a file is empty (zero bytes), the Ingestion Service rejects it,
     * triggers Gate A HALT, and halts processing.
     */
    await fc.assert(
      fc.asyncProperty(arbEmptyBuffer, async (buffer) => {
        resetMocksForIteration(buffer);

        const result = await step1Executor.execute(
          'test-ingestion-id',
          makeInputEvent('uploads/empty.csv'),
        );

        const payload = result.outputEvent.payload as IngestionRegisteredPayload;
        expect(payload.processingStatus).toBe('REJECTED');
        expect(result.gateResult).toBeDefined();
        expect(result.gateResult!.action).toBe('HALT');
        expect(result.gateResult!.gate).toBe(GateType.GATE_A);
        expect(result.gateResult!.reason).toContain('empty');
      }),
      { numRuns: 10 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: All-null-byte buffers → REJECTED with Gate A HALT (corrupt)
  // -------------------------------------------------------------------------

  it('all-null-byte buffers are classified as corrupt and rejected (Gate A HALT)', async () => {
    /**
     * **Validates: Requirements 1.2, 1.3**
     *
     * When a file consists entirely of null bytes, the Ingestion Service
     * classifies it as corrupt, triggers Gate A HALT, and halts processing.
     */
    await fc.assert(
      fc.asyncProperty(arbCorruptBuffer, async (buffer) => {
        resetMocksForIteration(buffer);

        const result = await step1Executor.execute(
          'test-ingestion-id',
          makeInputEvent('uploads/corrupt.dat'),
        );

        const payload = result.outputEvent.payload as IngestionRegisteredPayload;
        expect(payload.processingStatus).toBe('REJECTED');
        expect(result.gateResult).toBeDefined();
        expect(result.gateResult!.action).toBe('HALT');
        expect(result.gateResult!.gate).toBe(GateType.GATE_A);
        expect(result.gateResult!.reason).toContain('corrupt');
      }),
      { numRuns: 100 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: Classification is exhaustive — every buffer falls into one category
  // -------------------------------------------------------------------------

  it('every arbitrary buffer is classified into exactly one category', async () => {
    /**
     * **Validates: Requirements 1.2, 1.3**
     *
     * For any arbitrary byte buffer, the Ingestion Service always produces
     * a classification: either REGISTERED (valid) or REJECTED (empty/corrupt).
     */
    const arbAnyBuffer = fc.oneof(arbValidBuffer, arbEmptyBuffer, arbCorruptBuffer);

    await fc.assert(
      fc.asyncProperty(arbAnyBuffer, async (buffer) => {
        resetMocksForIteration(buffer);

        const result = await step1Executor.execute(
          'test-ingestion-id',
          makeInputEvent('uploads/any-file.bin'),
        );

        const payload = result.outputEvent.payload as IngestionRegisteredPayload;
        const isEmpty = buffer.length === 0;
        const isCorrupt = buffer.length > 0 && buffer.every((b) => b === 0);

        if (isEmpty || isCorrupt) {
          expect(payload.processingStatus).toBe('REJECTED');
          expect(result.gateResult).toBeDefined();
          expect(result.gateResult!.action).toBe('HALT');
          expect(result.gateResult!.gate).toBe(GateType.GATE_A);
        } else {
          expect(payload.processingStatus).toBe('REGISTERED');
          expect(result.gateResult).toBeUndefined();
        }
      }),
      { numRuns: 200 },
    );
  });
});


// ---------------------------------------------------------------------------
// Property 2: Checksum-based deduplication is correct
// ---------------------------------------------------------------------------

/**
 * **Property 2: Checksum-based deduplication is correct**
 *
 * *For any* file and any checksum index, the deduplication function SHALL
 * flag the file as a duplicate if and only if the file's computed checksum
 * already exists in the checksum index. Same content always produces the
 * same checksum.
 *
 * **Validates: Requirements 1.4, 1.5, 1.6**
 */
describe('Property 2: Checksum-based deduplication is correct', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('when checksum exists in index, file is REJECTED as duplicate', async () => {
    /**
     * **Validates: Requirements 1.5, 1.6**
     */
    await fc.assert(
      fc.asyncProperty(arbValidBuffer, async (buffer) => {
        resetMocksForIteration(buffer);
        // Simulate checksum already in index
        vi.mocked(getItem).mockResolvedValue({
          checksum: 'existing-checksum',
          ingestionId: 'previous-ingestion-id',
        });

        const result = await step1Executor.execute(
          'test-ingestion-id',
          makeInputEvent('uploads/file.csv'),
        );

        const payload = result.outputEvent.payload as IngestionRegisteredPayload;
        expect(payload.processingStatus).toBe('REJECTED');
        expect(result.gateResult).toBeDefined();
        expect(result.gateResult!.action).toBe('HALT');
        expect(result.gateResult!.gate).toBe(GateType.GATE_A);
        expect(result.gateResult!.reason).toContain('Duplicate');
        // Should NOT store checksum for duplicates
        expect(putItem).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });

  it('when checksum is new, file is REGISTERED', async () => {
    /**
     * **Validates: Requirements 1.4, 1.5**
     */
    await fc.assert(
      fc.asyncProperty(arbValidBuffer, async (buffer) => {
        resetMocksForIteration(buffer);
        // getItem returns undefined → no duplicate
        vi.mocked(getItem).mockResolvedValue(undefined);

        const result = await step1Executor.execute(
          'test-ingestion-id',
          makeInputEvent('uploads/file.csv'),
        );

        const payload = result.outputEvent.payload as IngestionRegisteredPayload;
        expect(payload.processingStatus).toBe('REGISTERED');
        expect(result.gateResult).toBeUndefined();
        // Should store checksum for new files
        expect(putItem).toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });

  it('same content always produces the same checksum', async () => {
    /**
     * **Validates: Requirements 1.4**
     *
     * Deterministic: identical buffers yield identical checksums across runs.
     */
    await fc.assert(
      fc.asyncProperty(arbValidBuffer, async (buffer) => {
        // Run 1
        resetMocksForIteration(buffer);
        const result1 = await step1Executor.execute(
          'id-run1',
          makeInputEvent('uploads/file.csv'),
        );
        const checksum1 = (result1.outputEvent.payload as IngestionRegisteredPayload).checksum;

        // Run 2 with identical buffer
        resetMocksForIteration(Buffer.from(buffer));
        const result2 = await step1Executor.execute(
          'id-run2',
          makeInputEvent('uploads/file.csv'),
        );
        const checksum2 = (result2.outputEvent.payload as IngestionRegisteredPayload).checksum;

        expect(checksum1).toBe(checksum2);
        expect(checksum1).toHaveLength(64); // SHA-256 hex
      }),
      { numRuns: 100 },
    );
  });
});


// ---------------------------------------------------------------------------
// Property 3: Ingestion ID uniqueness
// ---------------------------------------------------------------------------

/**
 * **Property 3: Ingestion ID uniqueness**
 *
 * *For any* set of N successfully ingested files, all N assigned Ingestion IDs
 * SHALL be distinct.
 *
 * **Validates: Requirements 1.7**
 */
describe('Property 3: Ingestion ID uniqueness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('multiple ingestion runs produce unique Ingestion IDs in output events', async () => {
    /**
     * **Validates: Requirements 1.7**
     */
    await fc.assert(
      fc.asyncProperty(
        fc.array(arbValidBuffer, { minLength: 2, maxLength: 10 }),
        async (buffers) => {
          const ingestionIds: string[] = [];

          for (const buffer of buffers) {
            resetMocksForIteration(buffer);
            const uniqueId = `ingestion-${crypto.randomUUID()}`;

            const result = await step1Executor.execute(
              uniqueId,
              makeInputEvent('uploads/file.csv'),
            );

            const payload = result.outputEvent.payload as IngestionRegisteredPayload;
            // Only collect IDs from successfully registered files
            if (payload.processingStatus === 'REGISTERED') {
              ingestionIds.push(result.outputEvent.ingestionId);
            }
          }

          // All collected IDs must be distinct
          const uniqueSet = new Set(ingestionIds);
          expect(uniqueSet.size).toBe(ingestionIds.length);
        },
      ),
      { numRuns: 50 },
    );
  });
});


// ---------------------------------------------------------------------------
// Property 4: Ingestion idempotence
// ---------------------------------------------------------------------------

/**
 * **Property 4: Ingestion idempotence**
 *
 * *For any* file, processing it through the Ingestion Service twice (same
 * checksum) SHALL produce no new records, no duplicate events, and no side
 * effects. The second attempt should be rejected as duplicate.
 *
 * **Validates: Requirements 1.11**
 */
describe('Property 4: Ingestion idempotence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reprocessing the same file (same checksum) produces no new records or events', async () => {
    /**
     * **Validates: Requirements 1.11**
     */
    await fc.assert(
      fc.asyncProperty(arbValidBuffer, async (buffer) => {
        // --- First ingestion: file is new ---
        resetMocksForIteration(buffer);
        vi.mocked(getItem).mockResolvedValue(undefined); // no duplicate

        const result1 = await step1Executor.execute(
          'id-first',
          makeInputEvent('uploads/file.csv'),
        );

        const payload1 = result1.outputEvent.payload as IngestionRegisteredPayload;
        expect(payload1.processingStatus).toBe('REGISTERED');
        expect(putItem).toHaveBeenCalled(); // checksum stored

        // --- Second ingestion: same file, checksum now exists ---
        resetMocksForIteration(buffer);
        vi.mocked(getItem).mockResolvedValue({
          checksum: payload1.checksum,
          ingestionId: 'id-first',
        });

        const result2 = await step1Executor.execute(
          'id-second',
          makeInputEvent('uploads/file.csv'),
        );

        const payload2 = result2.outputEvent.payload as IngestionRegisteredPayload;
        expect(payload2.processingStatus).toBe('REJECTED');
        expect(result2.gateResult).toBeDefined();
        expect(result2.gateResult!.action).toBe('HALT');
        // No new checksum record should be written
        expect(putItem).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });
});


// ---------------------------------------------------------------------------
// Property 5: Metadata extraction completeness
// ---------------------------------------------------------------------------

/**
 * **Property 5: Metadata extraction completeness**
 *
 * *For any* valid file, the extracted metadata SHALL contain a non-empty
 * fileName, a positive fileSize, a valid timestamp, and a non-empty
 * sourceIdentifier. All fields must be non-empty/non-null.
 *
 * **Validates: Requirements 1.8**
 */
describe('Property 5: Metadata extraction completeness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('output event metadata contains all required non-empty fields for any valid file', async () => {
    /**
     * **Validates: Requirements 1.8**
     */
    const arbFileName = fc
      .stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-_.'.split('')), {
        minLength: 1,
        maxLength: 50,
      })
      .map((name) => `${name}.csv`);

    const arbSourceId = fc.stringOf(
      fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-_'.split('')),
      { minLength: 1, maxLength: 30 },
    );

    await fc.assert(
      fc.asyncProperty(
        arbValidBuffer,
        arbFileName,
        arbSourceId,
        async (buffer, fileName, sourceId) => {
          resetMocksForIteration(buffer);

          const inputEvent: StepEvent<unknown> = {
            eventType: 'FILE_RECEIVED' as unknown as EventType,
            ingestionId: 'test-ingestion-id',
            stepNumber: 0,
            timestamp: new Date().toISOString(),
            payload: {
              fileReference: `uploads/${fileName}`,
              sourceIdentifier: sourceId,
            },
          };

          const result = await step1Executor.execute('test-ingestion-id', inputEvent);
          const payload = result.outputEvent.payload as IngestionRegisteredPayload;

          // Only check metadata for successfully registered files
          expect(payload.processingStatus).toBe('REGISTERED');

          // fileName must be non-empty
          expect(payload.metadata.fileName).toBeTruthy();
          expect(payload.metadata.fileName.length).toBeGreaterThan(0);

          // fileSize must be positive
          expect(payload.metadata.fileSize).toBeGreaterThan(0);

          // timestamp must be a valid ISO 8601 string
          expect(payload.metadata.timestamp).toBeTruthy();
          const parsedDate = new Date(payload.metadata.timestamp);
          expect(parsedDate.getTime()).not.toBeNaN();

          // sourceIdentifier must be non-empty
          expect(payload.metadata.sourceIdentifier).toBeTruthy();
          expect(payload.metadata.sourceIdentifier.length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 100 },
    );
  });
});
