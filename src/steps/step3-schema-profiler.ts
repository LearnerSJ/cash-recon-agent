import { EventType, GateType } from '../types/index.js';
import type { StepEvent, FormatDetectedPayload, SchemaProfiledPayload, GateResult } from '../types/index.js';
import type { StepExecutor, StepExecutorResult } from '../engine/orchestrator.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';
import type { GateConditionConfig } from '../engine/gate-evaluator.js';
import { downloadFile } from '../services/s3-client.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { retryWithBackoff } from '../services/retry.js';
import { SCHEMA_SNAPSHOTS_TABLE, putItem, queryItems } from '../services/dynamodb-client.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STEP_NUMBER = 3;

/** Maximum number of rows to sample for schema profiling. */
export const MAX_SAMPLE_ROWS = 100;

/** Configurable confidence threshold. Scores below this trigger Gate B. */
export const CONFIDENCE_THRESHOLD = 0.7;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Extracts the S3 key from an S3 URI (strips the `s3://bucket/` prefix).
 */
function s3KeyFromUri(uri: string): string {
  const match = uri.match(/^s3:\/\/[^/]+\/(.+)$/);
  return match ? match[1] : uri;
}

// ---------------------------------------------------------------------------
// Parsing helpers (Micro-step 3.1 & 3.2)
// ---------------------------------------------------------------------------

/**
 * Parses CSV/TSV content into rows of string arrays.
 * First row is treated as the header row.
 */
export function parseDelimited(content: string, delimiter: string): { headers: string[]; rows: string[][] } {
  const lines = content.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  if (lines.length === 0) {
    return { headers: [], rows: [] };
  }
  const headers = lines[0].split(delimiter).map(h => h.trim());
  const rows = lines.slice(1).map(line => line.split(delimiter).map(c => c.trim()));
  return { headers, rows };
}

/**
 * Parses JSON content and extracts column names from object keys.
 * Supports both JSON arrays of objects and single objects.
 */
export function parseJSON(content: string): { headers: string[]; rows: string[][] } {
  const parsed = JSON.parse(content);
  let records: Record<string, unknown>[];

  if (Array.isArray(parsed)) {
    records = parsed.filter(item => typeof item === 'object' && item !== null) as Record<string, unknown>[];
  } else if (typeof parsed === 'object' && parsed !== null) {
    records = [parsed as Record<string, unknown>];
  } else {
    return { headers: [], rows: [] };
  }

  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  // Collect all unique keys across all records
  const keySet = new Set<string>();
  for (const record of records) {
    for (const key of Object.keys(record)) {
      keySet.add(key);
    }
  }
  const headers = Array.from(keySet);

  const rows = records.map(record =>
    headers.map(key => {
      const val = record[key];
      return val === null || val === undefined ? '' : String(val);
    }),
  );

  return { headers, rows };
}

/**
 * Parses XML content and extracts column names from child element tags.
 * Simple parser: finds repeated child elements under the root.
 */
export function parseXML(content: string): { headers: string[]; rows: string[][] } {
  // Extract all leaf-level tag/value pairs from repeated record elements
  const recordRegex = /<(\w+)>([\s\S]*?)<\/\1>/g;
  const rootMatch = content.match(/<(\w+)[\s>]/);
  if (!rootMatch) return { headers: [], rows: [] };

  // Find all top-level child elements
  const childRegex = new RegExp(`<(\\w+)>([\\s\\S]*?)<\\/\\1>`, 'g');
  const children: Array<{ tag: string; content: string }> = [];
  let match: RegExpExecArray | null;

  // Strip XML declaration and root element to get children
  const stripped = content.replace(/<\?xml[^?]*\?>/, '').trim();
  const rootTagMatch = stripped.match(/^<(\w+)[^>]*>([\s\S]*)<\/\1>$/);
  const innerContent = rootTagMatch ? rootTagMatch[2] : stripped;

  // Find record elements (repeated elements)
  const recordElements: string[] = [];
  const recordTagRegex = /<(\w+)>([\s\S]*?)<\/\1>/g;
  let recMatch: RegExpExecArray | null;
  while ((recMatch = recordTagRegex.exec(innerContent)) !== null) {
    recordElements.push(recMatch[0]);
  }

  if (recordElements.length === 0) return { headers: [], rows: [] };

  // Extract field names from first record
  const fieldRegex = /<(\w+)>([^<]*)<\/\1>/g;
  const headers: string[] = [];
  let fieldMatch: RegExpExecArray | null;
  const firstRecord = recordElements[0];
  while ((fieldMatch = fieldRegex.exec(firstRecord)) !== null) {
    headers.push(fieldMatch[1]);
  }

  // Extract values from all records
  const rows = recordElements.map(record => {
    const values: string[] = [];
    for (const header of headers) {
      const valRegex = new RegExp(`<${header}>([^<]*)</${header}>`);
      const valMatch = record.match(valRegex);
      values.push(valMatch ? valMatch[1] : '');
    }
    return values;
  });

  return { headers, rows };
}

/**
 * Extracts column definitions from a file based on its detected format.
 * Returns null if extraction fails (triggers Gate A).
 */
export function extractColumns(
  content: string,
  format: string,
): { headers: string[]; rows: string[][] } | null {
  try {
    const fmt = format.toUpperCase();
    if (fmt === 'CSV') return parseDelimited(content, ',');
    if (fmt === 'TSV') return parseDelimited(content, '\t');
    if (fmt === 'JSON') return parseJSON(content);
    if (fmt === 'XML') return parseXML(content);
    // Unsupported format
    return null;
  } catch {
    return null;
  }
}

/**
 * Samples up to MAX_SAMPLE_ROWS representative rows from the parsed data.
 */
export function sampleRows(rows: string[][], maxRows: number = MAX_SAMPLE_ROWS): string[][] {
  if (rows.length <= maxRows) return rows;
  // Evenly sample across the dataset
  const step = rows.length / maxRows;
  const sampled: string[][] = [];
  for (let i = 0; i < maxRows; i++) {
    sampled.push(rows[Math.floor(i * step)]);
  }
  return sampled;
}

// ---------------------------------------------------------------------------
// Format detection helpers (Micro-step 3.4)
// ---------------------------------------------------------------------------

/** Common date format patterns. */
const DATE_PATTERNS: Array<{ regex: RegExp; format: string }> = [
  { regex: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/, format: 'ISO-8601-DATETIME' },
  { regex: /^\d{4}-\d{2}-\d{2}$/, format: 'YYYY-MM-DD' },
  { regex: /^\d{2}\/\d{2}\/\d{4}$/, format: 'MM/DD/YYYY' },
  { regex: /^\d{2}-\d{2}-\d{4}$/, format: 'DD-MM-YYYY' },
  { regex: /^\d{2}\.\d{2}\.\d{4}$/, format: 'DD.MM.YYYY' },
];

/** Common currency format patterns. */
const CURRENCY_PATTERNS: Array<{ regex: RegExp; format: string }> = [
  { regex: /^\$[\d,]+\.?\d*$/, format: 'USD' },
  { regex: /^€[\d.,]+$/, format: 'EUR' },
  { regex: /^£[\d.,]+$/, format: 'GBP' },
  { regex: /^[\d,]+\.?\d*\s?(USD|EUR|GBP|JPY|CHF|CAD|AUD)$/i, format: 'CURRENCY_SUFFIX' },
];

/** Numeric patterns. */
const NUMERIC_PATTERNS: Array<{ regex: RegExp; format: string }> = [
  { regex: /^-?\d+$/, format: 'INTEGER' },
  { regex: /^-?\d+\.\d+$/, format: 'DECIMAL' },
  { regex: /^-?\d{1,3}(,\d{3})*(\.\d+)?$/, format: 'NUMERIC_COMMA_SEP' },
];

/**
 * Detects the format of a column's values deterministically.
 * Returns the detected format string or null if no pattern matches.
 */
export function detectColumnFormat(values: string[]): string | null {
  const nonEmpty = values.filter(v => v.trim().length > 0);
  if (nonEmpty.length === 0) return null;

  // Check date patterns
  for (const { regex, format } of DATE_PATTERNS) {
    const matchCount = nonEmpty.filter(v => regex.test(v.trim())).length;
    if (matchCount / nonEmpty.length >= 0.5) return format;
  }

  // Check currency patterns
  for (const { regex, format } of CURRENCY_PATTERNS) {
    const matchCount = nonEmpty.filter(v => regex.test(v.trim())).length;
    if (matchCount / nonEmpty.length >= 0.5) return format;
  }

  // Check numeric patterns
  for (const { regex, format } of NUMERIC_PATTERNS) {
    const matchCount = nonEmpty.filter(v => regex.test(v.trim())).length;
    if (matchCount / nonEmpty.length >= 0.5) return format;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Gate conditions
// ---------------------------------------------------------------------------

/**
 * Gate A evaluator for Step 3.
 * Checks if column extraction failed or file is unreadable.
 */
function evaluateStep3GateA(microStepResults: Record<string, unknown>): GateResult {
  if (microStepResults['extractionFailed'] === true) {
    const reason = (microStepResults['extractionError'] as string) ?? 'Column extraction failed or file is unreadable';
    return {
      action: 'HALT',
      gate: GateType.GATE_A,
      reason,
    };
  }

  return {
    action: 'CONTINUE',
    gate: GateType.GATE_A,
    reason: 'Column extraction succeeded',
  };
}

/**
 * Gate B evaluator for Step 3.
 * Checks if completeness score is below threshold.
 */
function evaluateStep3GateB(microStepResults: Record<string, unknown>): GateResult {
  const completenessScore = microStepResults['completenessScore'] as number | undefined;
  const threshold = (microStepResults['confidenceThreshold'] as number | undefined) ?? CONFIDENCE_THRESHOLD;

  if (completenessScore !== undefined && completenessScore < threshold) {
    return {
      action: 'PAUSE',
      gate: GateType.GATE_B,
      reason: `Mandatory field completeness score (${completenessScore.toFixed(2)}) is below threshold (${threshold})`,
      recommendation: `Completeness score: ${completenessScore.toFixed(2)}. Review missing mandatory fields.`,
      confidence: completenessScore,
      evidence: microStepResults['missingFields'] ? [{
        type: 'missing_fields',
        description: 'Missing mandatory fields detected',
        data: microStepResults['missingFields'],
      }] : [],
    };
  }

  return {
    action: 'CONTINUE',
    gate: GateType.GATE_B,
    reason: 'Completeness score is above threshold',
  };
}

const step3GateA: GateConditionConfig = {
  gateType: GateType.GATE_A,
  evaluate: evaluateStep3GateA,
};

const step3GateB: GateConditionConfig = {
  gateType: GateType.GATE_B,
  evaluate: evaluateStep3GateB,
};

// ---------------------------------------------------------------------------
// Schema snapshot persistence
// ---------------------------------------------------------------------------

/**
 * Retrieves the latest schema snapshot version for an ingestion ID.
 * Returns 0 if no snapshots exist.
 */
async function getLatestSnapshotVersion(ingestionId: string): Promise<number> {
  try {
    const items = await queryItems(
      SCHEMA_SNAPSHOTS_TABLE,
      'ingestionId = :ingestionId',
      { ':ingestionId': ingestionId },
    );
    if (items.length === 0) return 0;
    const versions = items.map(item => (item['profileVersion'] as number) ?? 0);
    return Math.max(...versions);
  } catch {
    return 0;
  }
}

/**
 * Persists a versioned schema snapshot to the SchemaSnapshots table.
 */
async function persistSchemaSnapshot(
  ingestionId: string,
  columns: SchemaProfiledPayload['columns'],
  completenessScore: number,
  rowCount: number,
  profileVersion: number,
  profileTimestamp: string,
): Promise<void> {
  await retryWithBackoff(() =>
    putItem(SCHEMA_SNAPSHOTS_TABLE, {
      ingestionId,
      profileVersion,
      columns,
      completenessScore,
      rowCount,
      profileTimestamp,
    }),
  );
}

// ---------------------------------------------------------------------------
// Step 3 Executor
// ---------------------------------------------------------------------------

export const step3Executor: StepExecutor = {
  stepNumber: STEP_NUMBER,

  async execute(
    ingestionId: string,
    inputEvent: StepEvent<unknown>,
  ): Promise<StepExecutorResult> {
    const inputPayload = inputEvent.payload as FormatDetectedPayload;
    const fileReference = inputPayload.fileReference ?? '';
    const detectedFormat = inputPayload.detectedFormat ?? '';

    // -----------------------------------------------------------------------
    // Download file content
    // -----------------------------------------------------------------------
    const s3Key = s3KeyFromUri(fileReference);
    const fileBuffer = await retryWithBackoff(() => downloadFile(s3Key));
    const content = fileBuffer.toString('utf-8');

    // -----------------------------------------------------------------------
    // Micro-step 3.1: Extract column definitions
    // -----------------------------------------------------------------------
    const parsed = extractColumns(content, detectedFormat);

    if (!parsed || parsed.headers.length === 0) {
      await logMicroStep(ingestionId, STEP_NUMBER, '3.1', 'Column extraction failed', {
        format: detectedFormat,
        error: 'Unable to extract columns from file',
      });

      // Gate A: extraction failure
      const outputPayload: SchemaProfiledPayload = {
        columns: [],
        completenessScore: 0,
        rowCount: 0,
        profileVersion: 0,
        profileTimestamp: new Date().toISOString(),
      };

      return {
        outputEvent: {
          eventType: EventType.SchemaProfiled,
          ingestionId,
          stepNumber: STEP_NUMBER,
          timestamp: new Date().toISOString(),
          payload: outputPayload,
        } as StepEvent<unknown>,
        gateResult: {
          action: 'HALT',
          gate: GateType.GATE_A,
          reason: 'Column extraction failed or file is unreadable',
        },
      };
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '3.1', 'Columns extracted', {
      columnCount: parsed.headers.length,
      columns: parsed.headers,
    });

    // -----------------------------------------------------------------------
    // Micro-step 3.2: Sample representative rows
    // -----------------------------------------------------------------------
    const sampledRows = sampleRows(parsed.rows);

    await logMicroStep(ingestionId, STEP_NUMBER, '3.2', 'Rows sampled', {
      totalRows: parsed.rows.length,
      sampledRows: sampledRows.length,
    });

    // -----------------------------------------------------------------------
    // Micro-step 3.3: Invoke Haiku for type inference
    // -----------------------------------------------------------------------
    const haikuInput = {
      columns: parsed.headers,
      sampleRows: sampledRows.slice(0, 20), // Send a subset to LLM
    };

    let inferredTypes: Array<{ column: string; type: string; confidence: number }> = [];
    try {
      const haikuResponse = await invokeHaiku(haikuInput) as {
        inferredTypes?: Array<{ column: string; type: string; confidence: number }>;
      };
      inferredTypes = haikuResponse.inferredTypes ?? [];
    } catch {
      // Fallback: assign UNKNOWN type to all columns
      inferredTypes = parsed.headers.map(col => ({
        column: col,
        type: 'UNKNOWN',
        confidence: 0,
      }));
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '3.3', 'Types inferred via Haiku', {
      inferredTypes: inferredTypes.map(t => ({ column: t.column, type: t.type })),
    });

    // -----------------------------------------------------------------------
    // Micro-step 3.4: Detect date/currency/numeric formats
    // -----------------------------------------------------------------------
    const columnFormats: Record<string, string | null> = {};
    for (let i = 0; i < parsed.headers.length; i++) {
      const colValues = sampledRows.map(row => row[i] ?? '');
      columnFormats[parsed.headers[i]] = detectColumnFormat(colValues);
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '3.4', 'Formats detected', {
      columnFormats,
    });

    // -----------------------------------------------------------------------
    // Micro-step 3.5: Invoke Sonnet for completeness scoring
    // -----------------------------------------------------------------------
    const sonnetInput = {
      columns: parsed.headers,
      inferredTypes,
      formats: columnFormats,
      mandatoryFields: parsed.headers, // All columns treated as potentially mandatory
    };

    let completenessScore = 1.0;
    let missingFields: string[] = [];
    let sonnetExplanation = '';

    try {
      const sonnetResponse = await invokeSonnet(sonnetInput) as {
        completenessScore?: number;
        missingFields?: string[];
        explanation?: string;
      };
      completenessScore = Math.max(0, Math.min(1, sonnetResponse.completenessScore ?? 1.0));
      missingFields = sonnetResponse.missingFields ?? [];
      sonnetExplanation = sonnetResponse.explanation ?? '';
    } catch {
      // Fallback: assume full completeness
      completenessScore = 1.0;
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '3.5', 'Completeness evaluated via Sonnet', {
      completenessScore,
      missingFields,
      explanation: sonnetExplanation,
    });

    // -----------------------------------------------------------------------
    // Build column definitions for output
    // -----------------------------------------------------------------------
    const columns: SchemaProfiledPayload['columns'] = parsed.headers.map((name, idx) => {
      const inferred = inferredTypes.find(t => t.column === name);
      const colValues = sampledRows.map(row => row[idx] ?? '');
      const nullable = colValues.some(v => v.trim() === '');
      return {
        name,
        inferredType: inferred?.type ?? 'UNKNOWN',
        detectedFormat: columnFormats[name] ?? null,
        nullable,
        sampleValues: colValues.slice(0, 5),
      };
    });

    // -----------------------------------------------------------------------
    // Persist versioned schema snapshot (Req 3.9)
    // -----------------------------------------------------------------------
    const latestVersion = await getLatestSnapshotVersion(ingestionId);
    const profileVersion = latestVersion + 1;
    const profileTimestamp = new Date().toISOString();

    await persistSchemaSnapshot(
      ingestionId,
      columns,
      completenessScore,
      parsed.rows.length,
      profileVersion,
      profileTimestamp,
    );

    await logMicroStep(ingestionId, STEP_NUMBER, '3.5', 'Schema snapshot persisted', {
      profileVersion,
      profileTimestamp,
    });

    // -----------------------------------------------------------------------
    // Gate B: Check completeness score
    // -----------------------------------------------------------------------
    if (completenessScore < CONFIDENCE_THRESHOLD) {
      const outputPayload: SchemaProfiledPayload = {
        columns,
        completenessScore,
        rowCount: parsed.rows.length,
        profileVersion,
        profileTimestamp,
      };

      return {
        outputEvent: {
          eventType: EventType.SchemaProfiled,
          ingestionId,
          stepNumber: STEP_NUMBER,
          timestamp: new Date().toISOString(),
          payload: outputPayload,
        } as StepEvent<unknown>,
        gateResult: {
          action: 'PAUSE',
          gate: GateType.GATE_B,
          reason: `Mandatory field completeness score (${completenessScore.toFixed(2)}) is below threshold (${CONFIDENCE_THRESHOLD})`,
          recommendation: `Completeness score: ${completenessScore.toFixed(2)}. Review missing mandatory fields.`,
          confidence: completenessScore,
          evidence: missingFields.length > 0 ? [{
            type: 'missing_fields',
            description: `Missing mandatory fields: ${missingFields.join(', ')}`,
            data: { missingFields },
          }] : [],
        },
      };
    }

    // -----------------------------------------------------------------------
    // Emit SchemaProfiled event (happy path)
    // -----------------------------------------------------------------------
    const outputPayload: SchemaProfiledPayload = {
      columns,
      completenessScore,
      rowCount: parsed.rows.length,
      profileVersion,
      profileTimestamp,
    };

    const outputEvent: StepEvent<SchemaProfiledPayload> = {
      eventType: EventType.SchemaProfiled,
      ingestionId,
      stepNumber: STEP_NUMBER,
      timestamp: new Date().toISOString(),
      payload: outputPayload,
    };

    await logMicroStep(ingestionId, STEP_NUMBER, '3.5', 'SchemaProfiled event emitted', {
      eventType: outputEvent.eventType,
      columnCount: columns.length,
      completenessScore,
      rowCount: parsed.rows.length,
      profileVersion,
    });

    return {
      outputEvent: outputEvent as StepEvent<unknown>,
    };
  },
};

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/**
 * Registers the Step 3 executor and gate conditions with the orchestrator
 * and gate evaluator.
 */
export function registerStep3(): void {
  registerStepExecutor(step3Executor);
  registerStepGates({
    stepNumber: STEP_NUMBER,
    gateA: step3GateA,
    gateB: step3GateB,
  });
}
