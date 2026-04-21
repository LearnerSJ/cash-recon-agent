import { EventType, GateType } from '../types/index.js';
import type { StepEvent, IngestionRegisteredPayload, FormatDetectedPayload, GateResult } from '../types/index.js';
import type { StepExecutor, StepExecutorResult } from '../engine/orchestrator.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';
import type { GateConditionConfig } from '../engine/gate-evaluator.js';
import { downloadFile } from '../services/s3-client.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { retryWithBackoff } from '../services/retry.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STEP_NUMBER = 2;

/** Configurable confidence threshold. Scores below this trigger Sonnet / Gate B. */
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

/**
 * Detects file encoding from raw bytes.
 * Checks for BOM markers and falls back to UTF-8.
 */
export function detectEncoding(buffer: Buffer): string {
  // UTF-8 BOM
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return 'UTF-8';
  }
  // UTF-16 LE BOM
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return 'UTF-16LE';
  }
  // UTF-16 BE BOM
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return 'UTF-16BE';
  }

  // Heuristic: check for high-byte characters indicating ISO-8859-1
  let hasHighBytes = false;
  const sampleLength = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLength; i++) {
    if (buffer[i] > 0x7f) {
      hasHighBytes = true;
      break;
    }
  }

  return hasHighBytes ? 'ISO-8859-1' : 'UTF-8';
}

/**
 * Identifies structural patterns in file content to produce deterministic
 * candidate format indicators (CSV, TSV, JSON, XML, etc.).
 */
export function identifyStructuralPattern(content: string): {
  pattern: string;
  indicators: string[];
} {
  const trimmed = content.trim();

  // JSON detection
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
      return { pattern: 'JSON', indicators: ['valid-json-parse', 'json-start-char'] };
    } catch {
      // Might be partial JSON — still flag it
      return { pattern: 'JSON', indicators: ['json-start-char'] };
    }
  }

  // XML detection
  if (trimmed.startsWith('<?xml') || trimmed.startsWith('<')) {
    const hasClosingTag = /<\/\w+>/.test(trimmed);
    const indicators = ['xml-start-char'];
    if (trimmed.startsWith('<?xml')) indicators.push('xml-declaration');
    if (hasClosingTag) indicators.push('closing-tags');
    return { pattern: 'XML', indicators };
  }

  // TSV detection (tabs in first line)
  const firstLine = trimmed.split('\n')[0] ?? '';
  if (firstLine.includes('\t')) {
    return { pattern: 'TSV', indicators: ['tab-delimited', 'tabular-rows'] };
  }

  // CSV detection (commas in first line)
  if (firstLine.includes(',')) {
    return { pattern: 'CSV', indicators: ['comma-delimited', 'tabular-rows'] };
  }

  // SWIFT MT940 detection
  if (trimmed.startsWith(':20:') || trimmed.includes(':60F:') || trimmed.includes(':62F:')) {
    return { pattern: 'SWIFT-MT940', indicators: ['swift-tag-prefix', 'mt940-fields'] };
  }

  return { pattern: 'UNKNOWN', indicators: [] };
}

/**
 * Scores candidate formats based on structural pattern match and LLM candidates.
 * Returns candidates sorted by score descending.
 */
export function scoreCandidates(
  llmCandidates: Array<{ format: string; indicators: string[] }>,
  structuralPattern: { pattern: string; indicators: string[] },
): Array<{ format: string; score: number }> {
  const scored: Array<{ format: string; score: number }> = [];

  for (const candidate of llmCandidates) {
    let score = 0.5; // base score from LLM nomination

    // Boost if structural pattern matches
    if (candidate.format.toUpperCase() === structuralPattern.pattern.toUpperCase()) {
      score += 0.35;
    }

    // Boost for indicator overlap
    const overlap = candidate.indicators.filter((ind) =>
      structuralPattern.indicators.includes(ind),
    ).length;
    if (structuralPattern.indicators.length > 0) {
      score += 0.15 * (overlap / structuralPattern.indicators.length);
    }

    scored.push({ format: candidate.format, score: Math.min(score, 1.0) });
  }

  // If structural pattern wasn't in LLM candidates, add it
  const hasStructural = scored.some(
    (s) => s.format.toUpperCase() === structuralPattern.pattern.toUpperCase(),
  );
  if (!hasStructural && structuralPattern.pattern !== 'UNKNOWN') {
    scored.push({ format: structuralPattern.pattern, score: 0.6 });
  }

  // Sort descending by score
  scored.sort((a, b) => b.score - a.score);
  return scored;
}

/**
 * Selects the highest-scoring candidate format.
 */
export function selectHighestScoring(
  candidates: Array<{ format: string; score: number }>,
): { format: string; score: number } {
  if (candidates.length === 0) {
    return { format: 'UNKNOWN', score: 0 };
  }
  return candidates[0];
}

// ---------------------------------------------------------------------------
// Gate B condition for Step 2
// ---------------------------------------------------------------------------

/**
 * Gate B evaluator for Step 2.
 *
 * Checks if the highest confidence score is below the threshold
 * after all classification attempts (including optional Sonnet refinement).
 *
 * Returns PAUSE when confidence is too low, CONTINUE otherwise.
 */
function evaluateStep2GateB(microStepResults: Record<string, unknown>): GateResult {
  const highestScore = microStepResults['highestScore'] as number | undefined;
  const threshold = (microStepResults['confidenceThreshold'] as number | undefined) ?? CONFIDENCE_THRESHOLD;
  const sonnetInvoked = microStepResults['sonnetInvoked'] as boolean | undefined;

  if (highestScore !== undefined && highestScore < threshold) {
    // Only trigger Gate B if Sonnet was already invoked (or not applicable)
    if (sonnetInvoked === true) {
      const candidateScores = microStepResults['candidateScores'] as Array<{ format: string; score: number }> | undefined;
      const selectedFormat = microStepResults['selectedFormat'] as string | undefined;

      return {
        action: 'PAUSE',
        gate: GateType.GATE_B,
        reason: `Format detection confidence (${highestScore.toFixed(2)}) remains below threshold (${threshold}) after Sonnet evaluation`,
        recommendation: `Best candidate format: ${selectedFormat ?? 'UNKNOWN'} with score ${highestScore?.toFixed(2)}`,
        confidence: highestScore,
        evidence: candidateScores?.map((c) => ({
          type: 'candidate_score',
          description: `Format ${c.format}: ${c.score.toFixed(2)}`,
          data: c,
        })),
      };
    }
  }

  return {
    action: 'CONTINUE',
    gate: GateType.GATE_B,
    reason: 'Format detection confidence is above threshold',
  };
}

const step2GateB: GateConditionConfig = {
  gateType: GateType.GATE_B,
  evaluate: evaluateStep2GateB,
};

// ---------------------------------------------------------------------------
// Step 2 Executor
// ---------------------------------------------------------------------------

export const step2Executor: StepExecutor = {
  stepNumber: STEP_NUMBER,

  async execute(
    ingestionId: string,
    inputEvent: StepEvent<unknown>,
  ): Promise<StepExecutorResult> {
    const inputPayload = inputEvent.payload as IngestionRegisteredPayload;
    const fileReference = inputPayload.fileReference ?? '';

    // -----------------------------------------------------------------------
    // Micro-step 2.2: Detect file encoding
    // -----------------------------------------------------------------------
    const s3Key = s3KeyFromUri(fileReference);
    const fileBuffer = await retryWithBackoff(() => downloadFile(s3Key));
    const encoding = detectEncoding(fileBuffer);

    await logMicroStep(ingestionId, STEP_NUMBER, '2.2', 'Encoding detected', {
      encoding,
      fileSize: fileBuffer.length,
    });

    // -----------------------------------------------------------------------
    // Micro-step 2.3: Identify structural pattern
    // -----------------------------------------------------------------------
    const sampleSize = Math.min(fileBuffer.length, 8192);
    const contentSample = fileBuffer.subarray(0, sampleSize).toString('utf-8');
    const structuralPattern = identifyStructuralPattern(contentSample);

    await logMicroStep(ingestionId, STEP_NUMBER, '2.3', 'Structural pattern identified', {
      pattern: structuralPattern.pattern,
      indicators: structuralPattern.indicators,
    });

    // -----------------------------------------------------------------------
    // Micro-step 2.1: Invoke Claude Haiku for format classification
    // -----------------------------------------------------------------------
    const fileHeaders = contentSample.split('\n').slice(0, 5).join('\n');
    const sampleBytes = contentSample.substring(0, 512);

    const haikuInput = {
      fileHeaders: fileHeaders.split('\n'),
      encoding,
      sampleBytes,
    };

    let llmCandidates: Array<{ format: string; indicators: string[] }> = [];
    try {
      const haikuResponse = await invokeHaiku(haikuInput) as {
        candidates?: Array<{ format: string; indicators: string[] }>;
      };
      llmCandidates = haikuResponse.candidates ?? [];
    } catch {
      // If Haiku fails, fall back to structural pattern only
      llmCandidates = [{ format: structuralPattern.pattern, indicators: structuralPattern.indicators }];
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '2.1', 'Haiku classification complete', {
      candidateCount: llmCandidates.length,
      candidates: llmCandidates.map((c) => c.format),
    });

    // -----------------------------------------------------------------------
    // Micro-step 2.4: Score each candidate format
    // -----------------------------------------------------------------------
    let candidateScores = scoreCandidates(llmCandidates, structuralPattern);

    await logMicroStep(ingestionId, STEP_NUMBER, '2.4', 'Candidates scored', {
      candidateScores,
    });

    // -----------------------------------------------------------------------
    // Micro-step 2.4a: Conditionally invoke Sonnet if highest < threshold
    // -----------------------------------------------------------------------
    let sonnetInvoked = false;
    let highestCandidate = selectHighestScoring(candidateScores);

    if (highestCandidate.score < CONFIDENCE_THRESHOLD) {
      sonnetInvoked = true;

      const sonnetInput = {
        candidates: llmCandidates,
        scores: candidateScores,
        structuralPattern: structuralPattern.pattern,
      };

      try {
        const sonnetResponse = await invokeSonnet(sonnetInput) as {
          refinedScores?: Array<{ format: string; score: number }>;
          explanation?: string;
        };

        if (sonnetResponse.refinedScores && sonnetResponse.refinedScores.length > 0) {
          candidateScores = sonnetResponse.refinedScores
            .map((rs) => ({
              format: rs.format,
              score: Math.max(0, Math.min(1, rs.score)),
            }))
            .sort((a, b) => b.score - a.score);
        }
      } catch {
        // Sonnet failure — keep original scores
      }

      highestCandidate = selectHighestScoring(candidateScores);

      await logMicroStep(ingestionId, STEP_NUMBER, '2.4a', 'Sonnet refinement complete', {
        sonnetInvoked: true,
        refinedScores: candidateScores,
        highestScore: highestCandidate.score,
      });
    }

    // -----------------------------------------------------------------------
    // Micro-step 2.5: Select highest-scoring candidate format
    // -----------------------------------------------------------------------
    const selectedFormat = highestCandidate.format;
    const confidenceScore = highestCandidate.score;

    await logMicroStep(ingestionId, STEP_NUMBER, '2.5', 'Format selected', {
      selectedFormat,
      confidenceScore,
      allCandidateScores: candidateScores,
      sonnetInvoked,
    });

    // -----------------------------------------------------------------------
    // Gate B evaluation: check if confidence is still below threshold
    // -----------------------------------------------------------------------
    if (confidenceScore < CONFIDENCE_THRESHOLD && sonnetInvoked) {
      // Build the output event even for PAUSE (for context)
      const outputPayload: FormatDetectedPayload = {
        detectedFormat: selectedFormat,
        encoding,
        confidenceScore,
        candidateScores,
        fileReference,
      };

      const outputEvent: StepEvent<FormatDetectedPayload> = {
        eventType: EventType.FormatDetected,
        ingestionId,
        stepNumber: STEP_NUMBER,
        timestamp: new Date().toISOString(),
        payload: outputPayload,
      };

      return {
        outputEvent: outputEvent as StepEvent<unknown>,
        gateResult: {
          action: 'PAUSE',
          gate: GateType.GATE_B,
          reason: `Format detection confidence (${confidenceScore.toFixed(2)}) remains below threshold (${CONFIDENCE_THRESHOLD}) after Sonnet evaluation`,
          recommendation: `Best candidate format: ${selectedFormat} with score ${confidenceScore.toFixed(2)}`,
          confidence: confidenceScore,
          evidence: candidateScores.map((c) => ({
            type: 'candidate_score',
            description: `Format ${c.format}: ${c.score.toFixed(2)}`,
            data: c,
          })),
        },
      };
    }

    // -----------------------------------------------------------------------
    // Emit FormatDetected event (happy path)
    // -----------------------------------------------------------------------
    const outputPayload: FormatDetectedPayload = {
      detectedFormat: selectedFormat,
      encoding,
      confidenceScore,
      candidateScores,
      fileReference,
    };

    const outputEvent: StepEvent<FormatDetectedPayload> = {
      eventType: EventType.FormatDetected,
      ingestionId,
      stepNumber: STEP_NUMBER,
      timestamp: new Date().toISOString(),
      payload: outputPayload,
    };

    await logMicroStep(ingestionId, STEP_NUMBER, '2.5', 'FormatDetected event emitted', {
      eventType: outputEvent.eventType,
      selectedFormat,
      confidenceScore,
      candidateScores,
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
 * Registers the Step 2 executor and gate conditions with the orchestrator
 * and gate evaluator.
 */
export function registerStep2(): void {
  registerStepExecutor(step2Executor);
  registerStepGates({
    stepNumber: STEP_NUMBER,
    // No Gate A for Step 2
    gateB: step2GateB,
  });
}
