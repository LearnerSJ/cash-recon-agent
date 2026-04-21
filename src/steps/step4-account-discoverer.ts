import { EventType, GateType } from '../types/index.js';
import type { StepEvent, SchemaProfiledPayload, AccountDiscoveredPayload, GateResult } from '../types/index.js';
import type { StepExecutor, StepExecutorResult } from '../engine/orchestrator.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';
import type { GateConditionConfig } from '../engine/gate-evaluator.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';
import { logMicroStep, logHumanIntervention } from '../services/audit-logger.js';
import { queryItems } from '../services/dynamodb-client.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STEP_NUMBER = 4;

/** Threshold for considering two cardinality scores "similar" (ambiguous). */
export const AMBIGUITY_THRESHOLD = 0.1;

/** DynamoDB table name for existing accounts (mock). */
export const EXISTING_ACCOUNTS_TABLE = 'ExistingAccounts';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Builds column statistics from the SchemaProfiled payload for LLM input.
 */
export function buildColumnStats(
  columns: SchemaProfiledPayload['columns'],
  rowCount: number,
): Record<string, unknown> {
  const stats: Record<string, unknown> = {};
  for (const col of columns) {
    const nonNullSamples = col.sampleValues.filter(v => v.trim() !== '');
    stats[col.name] = {
      inferredType: col.inferredType,
      detectedFormat: col.detectedFormat,
      nullable: col.nullable,
      sampleValues: col.sampleValues,
      nonNullCount: nonNullSamples.length,
      totalSamples: col.sampleValues.length,
    };
  }
  return { columnStats: stats, rowCount };
}

/**
 * Selects the primary account key from scored candidates.
 * Returns the candidate with the highest cardinality score.
 */
export function selectPrimaryKey(
  scoredKeys: Array<{ column: string; cardinalityScore: number }>,
): { column: string; cardinalityScore: number } {
  if (scoredKeys.length === 0) {
    return { column: '', cardinalityScore: 0 };
  }
  const sorted = [...scoredKeys].sort((a, b) => b.cardinalityScore - a.cardinalityScore);
  return sorted[0];
}

/**
 * Checks if multiple candidate keys have similar cardinality scores (ambiguous).
 * Returns true if the top two scores differ by less than AMBIGUITY_THRESHOLD.
 */
export function isAmbiguous(
  scoredKeys: Array<{ column: string; cardinalityScore: number }>,
  threshold: number = AMBIGUITY_THRESHOLD,
): boolean {
  if (scoredKeys.length < 2) return false;
  const sorted = [...scoredKeys].sort((a, b) => b.cardinalityScore - a.cardinalityScore);
  return Math.abs(sorted[0].cardinalityScore - sorted[1].cardinalityScore) < threshold;
}

/**
 * Identifies merge candidates by querying existing accounts table.
 * Returns a list of matching account identifiers.
 */
export async function findMergeCandidates(
  primaryKey: string,
  _sampleValues: string[],
): Promise<Array<{ existingAccountId: string; matchedValue: string }>> {
  try {
    const items = await queryItems(
      EXISTING_ACCOUNTS_TABLE,
      'accountKeyColumn = :keyCol',
      { ':keyCol': primaryKey },
    );
    return items.map(item => ({
      existingAccountId: (item['accountId'] as string) ?? '',
      matchedValue: (item['keyValue'] as string) ?? '',
    }));
  } catch {
    // If table doesn't exist or query fails, no merge candidates
    return [];
  }
}

// ---------------------------------------------------------------------------
// Step 4 Executor
// ---------------------------------------------------------------------------

export const step4Executor: StepExecutor = {
  stepNumber: STEP_NUMBER,

  async execute(
    ingestionId: string,
    inputEvent: StepEvent<unknown>,
  ): Promise<StepExecutorResult> {
    const inputPayload = inputEvent.payload as SchemaProfiledPayload;
    const columns = inputPayload.columns ?? [];
    const rowCount = inputPayload.rowCount ?? 0;

    // -----------------------------------------------------------------------
    // Micro-step 4.1: Invoke Haiku to detect candidate account keys
    // -----------------------------------------------------------------------
    const columnStats = buildColumnStats(columns, rowCount);
    const haikuInput = {
      schemaColumns: columns.map(c => ({
        name: c.name,
        inferredType: c.inferredType,
        detectedFormat: c.detectedFormat,
        nullable: c.nullable,
        sampleValues: c.sampleValues,
      })),
      columnStats,
    };

    let candidateKeys: Array<{ column: string; keyIndicators: string[] }> = [];
    try {
      const haikuResponse = await invokeHaiku(haikuInput) as {
        candidateKeys?: Array<{ column: string; keyIndicators: string[] }>;
      };
      candidateKeys = haikuResponse.candidateKeys ?? [];
    } catch {
      // Fallback: treat all non-nullable string columns as candidates
      candidateKeys = columns
        .filter(c => !c.nullable && (c.inferredType === 'STRING' || c.inferredType === 'INTEGER'))
        .map(c => ({ column: c.name, keyIndicators: ['non-nullable', c.inferredType.toLowerCase()] }));
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '4.1', 'Candidate account keys detected via Haiku', {
      candidateCount: candidateKeys.length,
      candidates: candidateKeys.map(c => c.column),
    });

    // -----------------------------------------------------------------------
    // Micro-step 4.2: Invoke Sonnet to score cardinality
    // -----------------------------------------------------------------------
    const sonnetInput = {
      candidateKeys,
      columnStats,
      rowCount,
    };

    let scoredKeys: Array<{ column: string; cardinalityScore: number; explanation?: string }> = [];
    try {
      const sonnetResponse = await invokeSonnet(sonnetInput) as {
        scoredKeys?: Array<{ column: string; cardinalityScore: number; explanation?: string }>;
      };
      scoredKeys = (sonnetResponse.scoredKeys ?? []).map(sk => ({
        column: sk.column,
        cardinalityScore: Math.max(0, Math.min(1, sk.cardinalityScore)),
        explanation: sk.explanation,
      }));
    } catch {
      // Fallback: assign equal scores to all candidates
      scoredKeys = candidateKeys.map(ck => ({
        column: ck.column,
        cardinalityScore: 0.5,
      }));
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '4.2', 'Cardinality scored via Sonnet', {
      scoredKeys: scoredKeys.map(sk => ({ column: sk.column, score: sk.cardinalityScore })),
    });

    // -----------------------------------------------------------------------
    // Gate B: Check for ambiguous keys (similar cardinality scores)
    // -----------------------------------------------------------------------
    if (isAmbiguous(scoredKeys)) {
      const primary = selectPrimaryKey(scoredKeys);

      const outputPayload: AccountDiscoveredPayload = {
        selectedAccountKey: primary.column,
        cardinalityScore: primary.cardinalityScore,
        candidateKeys: scoredKeys.map(sk => ({
          column: sk.column,
          cardinalityScore: sk.cardinalityScore,
        })),
        mergeResolution: {
          mergesIdentified: false,
          mergeCount: 0,
          approvedBy: null,
          approvedAt: null,
        },
      };

      return {
        outputEvent: {
          eventType: EventType.AccountDiscovered,
          ingestionId,
          stepNumber: STEP_NUMBER,
          timestamp: new Date().toISOString(),
          payload: outputPayload,
        } as StepEvent<unknown>,
        gateResult: {
          action: 'PAUSE',
          gate: GateType.GATE_B,
          reason: `Multiple candidate keys have similar cardinality scores (ambiguous). Top candidates: ${scoredKeys.slice(0, 2).map(sk => `${sk.column}=${sk.cardinalityScore.toFixed(2)}`).join(', ')}`,
          recommendation: `Best candidate: ${primary.column} with cardinality score ${primary.cardinalityScore.toFixed(2)}`,
          confidence: primary.cardinalityScore,
          evidence: scoredKeys.map(sk => ({
            type: 'candidate_key_score',
            description: `Column ${sk.column}: cardinality ${sk.cardinalityScore.toFixed(2)}`,
            data: sk,
          })),
        },
      };
    }

    // -----------------------------------------------------------------------
    // Micro-step 4.3: Designate primary key (highest cardinality)
    // -----------------------------------------------------------------------
    const primary = selectPrimaryKey(scoredKeys);

    await logMicroStep(ingestionId, STEP_NUMBER, '4.3', 'Primary key designated', {
      selectedKey: primary.column,
      cardinalityScore: primary.cardinalityScore,
    });

    // -----------------------------------------------------------------------
    // Micro-step 4.4: Identify merge candidates against existing accounts
    // -----------------------------------------------------------------------
    const primaryColumn = columns.find(c => c.name === primary.column);
    const sampleValues = primaryColumn?.sampleValues ?? [];
    const mergeCandidates = await findMergeCandidates(primary.column, sampleValues);

    await logMicroStep(ingestionId, STEP_NUMBER, '4.4', 'Merge candidates identified', {
      mergeCount: mergeCandidates.length,
      mergeCandidates: mergeCandidates.map(mc => mc.existingAccountId),
    });

    // -----------------------------------------------------------------------
    // Gate A: Trigger HITL-R if merge candidates found
    // -----------------------------------------------------------------------
    if (mergeCandidates.length > 0) {
      const outputPayload: AccountDiscoveredPayload = {
        selectedAccountKey: primary.column,
        cardinalityScore: primary.cardinalityScore,
        candidateKeys: scoredKeys.map(sk => ({
          column: sk.column,
          cardinalityScore: sk.cardinalityScore,
        })),
        mergeResolution: {
          mergesIdentified: true,
          mergeCount: mergeCandidates.length,
          approvedBy: null,
          approvedAt: null,
        },
      };

      return {
        outputEvent: {
          eventType: EventType.AccountDiscovered,
          ingestionId,
          stepNumber: STEP_NUMBER,
          timestamp: new Date().toISOString(),
          payload: outputPayload,
        } as StepEvent<unknown>,
        gateResult: {
          action: 'HALT',
          gate: GateType.GATE_A,
          reason: `${mergeCandidates.length} merge candidate(s) identified. Human approval required before proceeding.`,
        },
      };
    }

    // -----------------------------------------------------------------------
    // Emit AccountDiscovered event (happy path — no merges, no ambiguity)
    // -----------------------------------------------------------------------
    const outputPayload: AccountDiscoveredPayload = {
      selectedAccountKey: primary.column,
      cardinalityScore: primary.cardinalityScore,
      candidateKeys: scoredKeys.map(sk => ({
        column: sk.column,
        cardinalityScore: sk.cardinalityScore,
      })),
      mergeResolution: {
        mergesIdentified: false,
        mergeCount: 0,
        approvedBy: null,
        approvedAt: null,
      },
    };

    const outputEvent: StepEvent<AccountDiscoveredPayload> = {
      eventType: EventType.AccountDiscovered,
      ingestionId,
      stepNumber: STEP_NUMBER,
      timestamp: new Date().toISOString(),
      payload: outputPayload,
    };

    await logMicroStep(ingestionId, STEP_NUMBER, '4.4', 'AccountDiscovered event emitted', {
      eventType: outputEvent.eventType,
      selectedAccountKey: primary.column,
      cardinalityScore: primary.cardinalityScore,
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
 * Registers the Step 4 executor and gate conditions with the orchestrator
 * and gate evaluator.
 */
export function registerStep4(): void {
  registerStepExecutor(step4Executor);
  registerStepGates({
    stepNumber: STEP_NUMBER,
    gateA: {
      gateType: GateType.GATE_A,
      evaluate: (microStepResults: Record<string, unknown>): GateResult => {
        const mergeCount = microStepResults['mergeCount'] as number | undefined;
        if (mergeCount !== undefined && mergeCount > 0) {
          return {
            action: 'HALT',
            gate: GateType.GATE_A,
            reason: `${mergeCount} merge candidate(s) identified. Human approval required.`,
          };
        }
        return { action: 'CONTINUE', gate: GateType.GATE_A, reason: 'No merge candidates' };
      },
    },
    gateB: {
      gateType: GateType.GATE_B,
      evaluate: (microStepResults: Record<string, unknown>): GateResult => {
        const ambiguous = microStepResults['ambiguous'] as boolean | undefined;
        const topScore = microStepResults['topCardinalityScore'] as number | undefined;
        if (ambiguous === true) {
          return {
            action: 'PAUSE',
            gate: GateType.GATE_B,
            reason: 'Multiple candidate keys have similar cardinality scores',
            confidence: topScore,
          };
        }
        return { action: 'CONTINUE', gate: GateType.GATE_B, reason: 'Clear primary key identified' };
      },
    },
  });
}
