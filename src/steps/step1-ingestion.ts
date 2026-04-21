import { createHash } from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { EventType, GateType } from '../types/index.js';
import type { StepEvent, IngestionRegisteredPayload, GateResult } from '../types/index.js';
import type { StepExecutor, StepExecutorResult } from '../engine/orchestrator.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';
import type { GateConditionConfig } from '../engine/gate-evaluator.js';
import { CHECKSUM_INDEX_TABLE, getItem, putItem } from '../services/dynamodb-client.js';
import { downloadFile, generateS3Uri } from '../services/s3-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { retryWithBackoff } from '../services/retry.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STEP_NUMBER = 1;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Returns true if the buffer consists entirely of null (0x00) bytes.
 */
function isAllNullBytes(buffer: Buffer): boolean {
  for (let i = 0; i < buffer.length; i++) {
    if (buffer[i] !== 0) {
      return false;
    }
  }
  return true;
}

/**
 * Extracts the file name from an S3 key (last path segment).
 */
function extractFileName(s3Key: string): string {
  const segments = s3Key.split('/');
  return segments[segments.length - 1] || s3Key;
}

// ---------------------------------------------------------------------------
// Gate A condition for Step 1
// ---------------------------------------------------------------------------

/**
 * Gate A evaluator for Step 1.
 *
 * Checks micro-step results for:
 * - Empty file
 * - Corrupt file (all null bytes)
 * - Duplicate file (checksum match)
 *
 * Returns HALT when any condition is met, CONTINUE otherwise.
 */
function evaluateStep1GateA(microStepResults: Record<string, unknown>): GateResult {
  if (microStepResults['fileEmpty'] === true) {
    return {
      action: 'HALT',
      gate: GateType.GATE_A,
      reason: 'File is empty (zero bytes)',
    };
  }

  if (microStepResults['fileCorrupt'] === true) {
    return {
      action: 'HALT',
      gate: GateType.GATE_A,
      reason: 'File is corrupt (all null bytes)',
    };
  }

  if (microStepResults['isDuplicate'] === true) {
    return {
      action: 'HALT',
      gate: GateType.GATE_A,
      reason: 'Duplicate file detected',
    };
  }

  return {
    action: 'CONTINUE',
    gate: GateType.GATE_A,
    reason: 'File passed validation and deduplication',
  };
}

const step1GateA: GateConditionConfig = {
  gateType: GateType.GATE_A,
  evaluate: evaluateStep1GateA,
};

// ---------------------------------------------------------------------------
// Step 1 Executor
// ---------------------------------------------------------------------------

export const step1Executor: StepExecutor = {
  stepNumber: STEP_NUMBER,

  async execute(
    ingestionId: string,
    inputEvent: StepEvent<unknown>,
  ): Promise<StepExecutorResult> {
    const payload = inputEvent.payload as Record<string, unknown> | undefined;

    // -----------------------------------------------------------------------
    // Micro-step 1.1: Receive file event — extract file reference
    // -----------------------------------------------------------------------
    const fileReference = (payload?.fileReference as string | undefined) ?? '';
    await logMicroStep(ingestionId, STEP_NUMBER, '1.1', 'File event received', {
      fileReference,
    });

    // -----------------------------------------------------------------------
    // Micro-step 1.2: Validate file — download and check integrity
    // -----------------------------------------------------------------------
    const fileBuffer = await retryWithBackoff(() => downloadFile(fileReference));

    const fileEmpty = fileBuffer.length === 0;
    const fileCorrupt = !fileEmpty && isAllNullBytes(fileBuffer);

    const sourceIdentifier =
      (payload?.sourceIdentifier as string | undefined) ?? 'unknown';

    if (fileEmpty) {
      await logMicroStep(ingestionId, STEP_NUMBER, '1.2', 'File is empty', {
        fileSize: 0,
      });
      return {
        outputEvent: buildRejectedEvent(ingestionId, fileReference, '', 0, sourceIdentifier),
        gateResult: {
          action: 'HALT',
          gate: GateType.GATE_A,
          reason: 'File is empty (zero bytes)',
        },
      };
    }

    if (fileCorrupt) {
      await logMicroStep(ingestionId, STEP_NUMBER, '1.2', 'File is corrupt (all null bytes)', {
        fileSize: fileBuffer.length,
      });
      return {
        outputEvent: buildRejectedEvent(ingestionId, fileReference, '', fileBuffer.length, sourceIdentifier),
        gateResult: {
          action: 'HALT',
          gate: GateType.GATE_A,
          reason: 'File is corrupt (all null bytes)',
        },
      };
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '1.2', 'File validated successfully', {
      fileSize: fileBuffer.length,
    });

    // -----------------------------------------------------------------------
    // Micro-step 1.3: Compute SHA-256 checksum
    // -----------------------------------------------------------------------
    const checksum = createHash('sha256').update(fileBuffer).digest('hex');
    await logMicroStep(ingestionId, STEP_NUMBER, '1.3', 'Checksum computed', {
      checksum,
    });

    // -----------------------------------------------------------------------
    // Micro-step 1.4: Deduplicate — check checksum against ChecksumIndex
    // -----------------------------------------------------------------------
    const existingEntry = await retryWithBackoff(() =>
      getItem(CHECKSUM_INDEX_TABLE, { checksum }),
    );

    if (existingEntry) {
      await logMicroStep(ingestionId, STEP_NUMBER, '1.4', 'Duplicate file detected', {
        existingIngestionId: existingEntry['ingestionId'],
      });
      return {
        outputEvent: buildRejectedEvent(ingestionId, fileReference, checksum, fileBuffer.length, sourceIdentifier),
        gateResult: {
          action: 'HALT',
          gate: GateType.GATE_A,
          reason: 'Duplicate file detected',
        },
      };
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '1.4', 'No duplicate found');

    // -----------------------------------------------------------------------
    // Micro-step 1.5: Assign Ingestion ID (UUID v4)
    // -----------------------------------------------------------------------
    const assignedIngestionId = ingestionId || uuidv4();
    await logMicroStep(assignedIngestionId, STEP_NUMBER, '1.5', 'Ingestion ID assigned', {
      ingestionId: assignedIngestionId,
    });

    // -----------------------------------------------------------------------
    // Micro-step 1.6: Extract metadata
    // -----------------------------------------------------------------------
    const fileName = extractFileName(fileReference);
    const fileSize = fileBuffer.length;
    const timestamp = new Date().toISOString();

    const metadata = {
      fileName,
      fileSize,
      timestamp,
      sourceIdentifier,
    };

    await logMicroStep(assignedIngestionId, STEP_NUMBER, '1.6', 'Metadata extracted', metadata);

    // -----------------------------------------------------------------------
    // Micro-step 1.7: Write audit log
    // -----------------------------------------------------------------------
    await logMicroStep(assignedIngestionId, STEP_NUMBER, '1.7', 'Audit log written', {
      checksum,
      metadata,
      processingStatus: 'REGISTERED',
    });

    // -----------------------------------------------------------------------
    // Store checksum in ChecksumIndex for future deduplication
    // -----------------------------------------------------------------------
    await retryWithBackoff(() =>
      putItem(CHECKSUM_INDEX_TABLE, {
        checksum,
        ingestionId: assignedIngestionId,
        registeredAt: timestamp,
      }),
    );

    // -----------------------------------------------------------------------
    // Micro-step 1.8: Emit IngestionRegistered event
    // -----------------------------------------------------------------------
    const outputPayload: IngestionRegisteredPayload = {
      checksum,
      metadata,
      processingStatus: 'REGISTERED',
      fileReference: generateS3Uri(fileReference),
    };

    const outputEvent: StepEvent<IngestionRegisteredPayload> = {
      eventType: EventType.IngestionRegistered,
      ingestionId: assignedIngestionId,
      stepNumber: STEP_NUMBER,
      timestamp: new Date().toISOString(),
      payload: outputPayload,
    };

    await logMicroStep(assignedIngestionId, STEP_NUMBER, '1.8', 'IngestionRegistered event emitted', {
      eventType: outputEvent.eventType,
    });

    return {
      outputEvent: outputEvent as StepEvent<unknown>,
    };
  },
};

// ---------------------------------------------------------------------------
// Helper: build a rejected event (used for HALT scenarios)
// ---------------------------------------------------------------------------

function buildRejectedEvent(
  ingestionId: string,
  fileReference: string,
  checksum: string,
  fileSize: number,
  sourceIdentifier: string = 'unknown',
): StepEvent<unknown> {
  const payload: IngestionRegisteredPayload = {
    checksum,
    metadata: {
      fileName: extractFileName(fileReference),
      fileSize,
      timestamp: new Date().toISOString(),
      sourceIdentifier,
    },
    processingStatus: 'REJECTED',
    fileReference: generateS3Uri(fileReference),
  };

  return {
    eventType: EventType.IngestionRegistered,
    ingestionId,
    stepNumber: STEP_NUMBER,
    timestamp: new Date().toISOString(),
    payload,
  };
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/**
 * Registers the Step 1 executor and gate conditions with the orchestrator
 * and gate evaluator.
 */
export function registerStep1(): void {
  registerStepExecutor(step1Executor);
  registerStepGates({
    stepNumber: STEP_NUMBER,
    gateA: step1GateA,
    // No Gate B for Step 1
  });
}
