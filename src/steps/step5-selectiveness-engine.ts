import { EventType, GateType } from '../types/index.js';
import type {
  StepEvent,
  AccountDiscoveredPayload,
  SelectivenessAssignedPayload,
  GateResult,
} from '../types/index.js';
import type { StepExecutor, StepExecutorResult } from '../engine/orchestrator.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';
import type { GateConditionConfig } from '../engine/gate-evaluator.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';
import { logMicroStep } from '../services/audit-logger.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STEP_NUMBER = 5;

/** Confidence threshold for Gate B evaluation. */
export const CONFIDENCE_THRESHOLD = 0.7;

// ---------------------------------------------------------------------------
// Override tracking
// ---------------------------------------------------------------------------

/**
 * Record of a manual override to a selectiveness assignment.
 */
export interface SelectivenessOverride {
  /** The field that was overridden (e.g. feedId + role). */
  field: string;
  /** Original value before override. */
  originalValue: unknown;
  /** New value after override. */
  newValue: unknown;
  /** Identity of the operator who made the override. */
  operatorId: string;
  /** ISO 8601 timestamp of the override. */
  timestamp: string;
}

/** In-memory override log (per-process; production would persist to DynamoDB). */
const overrideLog: SelectivenessOverride[] = [];

/**
 * Records a manual override to a selectiveness assignment.
 */
export function trackOverride(override: SelectivenessOverride): void {
  overrideLog.push(override);
}

/**
 * Returns all recorded overrides (useful for testing and audit).
 */
export function getOverrides(): ReadonlyArray<SelectivenessOverride> {
  return [...overrideLog];
}

/**
 * Clears the override log (useful for testing).
 */
export function clearOverrides(): void {
  overrideLog.length = 0;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Builds the structured input for the Haiku call (micro-steps 5.1–5.2).
 * Combines feed counting and balance indicator detection into one call.
 */
export function buildHaikuInput(
  payload: AccountDiscoveredPayload,
): Record<string, unknown> {
  return {
    accountData: {
      selectedAccountKey: payload.selectedAccountKey,
      cardinalityScore: payload.cardinalityScore,
      candidateKeys: payload.candidateKeys,
    },
    feedDefinitions: payload.candidateKeys.map(ck => ({
      feedId: ck.column,
      column: ck.column,
      cardinalityScore: ck.cardinalityScore,
    })),
  };
}

/**
 * Builds the structured input for the Sonnet call (micro-steps 5.3–5.4).
 * Combines role inference and confidence scoring into one call.
 */
export function buildSonnetInput(
  feedCounts: Record<string, number>,
  balanceIndicators: Array<{ column: string; indicatorType: string }>,
  feedCharacteristics: Array<{ feedId: string; column: string; cardinalityScore: number }>,
): Record<string, unknown> {
  return {
    feedCounts,
    balanceIndicators,
    feedCharacteristics,
  };
}

// ---------------------------------------------------------------------------
// Step 5 Executor
// ---------------------------------------------------------------------------

export const step5Executor: StepExecutor = {
  stepNumber: STEP_NUMBER,

  async execute(
    ingestionId: string,
    inputEvent: StepEvent<unknown>,
  ): Promise<StepExecutorResult> {
    const inputPayload = inputEvent.payload as AccountDiscoveredPayload;

    // -----------------------------------------------------------------------
    // Micro-step 5.1–5.2: Invoke Haiku to count feeds and detect balance
    // indicators (combined call)
    // -----------------------------------------------------------------------
    const haikuInput = buildHaikuInput(inputPayload);

    let feedCounts: Record<string, number> = {};
    let balanceIndicators: Array<{ column: string; indicatorType: string }> = [];

    try {
      const haikuResponse = await invokeHaiku(haikuInput) as {
        feedCounts?: Record<string, number>;
        balanceIndicators?: Array<{ column: string; indicatorType: string }>;
      };
      feedCounts = haikuResponse.feedCounts ?? {};
      balanceIndicators = haikuResponse.balanceIndicators ?? [];
    } catch {
      // Fallback: derive feed counts from candidate keys
      for (const ck of inputPayload.candidateKeys) {
        feedCounts[ck.column] = 1;
      }
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '5.1-5.2', 'Feed counts and balance indicators detected via Haiku', {
      feedCounts,
      balanceIndicatorCount: balanceIndicators.length,
    });

    // -----------------------------------------------------------------------
    // Micro-step 5.3–5.4: Invoke Sonnet to infer roles and compute
    // confidence score (combined call)
    // -----------------------------------------------------------------------
    const feedCharacteristics = inputPayload.candidateKeys.map(ck => ({
      feedId: ck.column,
      column: ck.column,
      cardinalityScore: ck.cardinalityScore,
    }));

    const sonnetInput = buildSonnetInput(feedCounts, balanceIndicators, feedCharacteristics);

    let inferredRoles: Array<{ feedId: string; role: string; confidence: number }> = [];
    let confidenceScore = 0;

    try {
      const sonnetResponse = await invokeSonnet(sonnetInput) as {
        inferredRoles?: Array<{ feedId: string; role: string; confidence: number }>;
        confidenceScore?: number;
      };
      inferredRoles = sonnetResponse.inferredRoles ?? [];
      confidenceScore = Math.max(0, Math.min(1, sonnetResponse.confidenceScore ?? 0));
    } catch {
      // Fallback: assign default roles with low confidence
      inferredRoles = Object.keys(feedCounts).map(feedId => ({
        feedId,
        role: 'UNKNOWN',
        confidence: 0,
      }));
      confidenceScore = 0;
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '5.3-5.4', 'Roles inferred and confidence scored via Sonnet', {
      inferredRoleCount: inferredRoles.length,
      confidenceScore,
    });

    // -----------------------------------------------------------------------
    // Build output payload
    // -----------------------------------------------------------------------
    const outputPayload: SelectivenessAssignedPayload = {
      feedCounts,
      balanceIndicators,
      inferredRoles,
      confidenceScore,
    };

    // -----------------------------------------------------------------------
    // Gate B: Trigger HITL-T if confidence < CONFIDENCE_THRESHOLD
    // -----------------------------------------------------------------------
    if (confidenceScore < CONFIDENCE_THRESHOLD) {
      return {
        outputEvent: {
          eventType: EventType.SelectivenessAssigned,
          ingestionId,
          stepNumber: STEP_NUMBER,
          timestamp: new Date().toISOString(),
          payload: outputPayload,
        } as StepEvent<unknown>,
        gateResult: {
          action: 'PAUSE',
          gate: GateType.GATE_B,
          reason: `Selectiveness confidence score ${confidenceScore.toFixed(2)} is below threshold ${CONFIDENCE_THRESHOLD}`,
          recommendation: `Review inferred roles and feed assignments. Confidence: ${confidenceScore.toFixed(2)}`,
          confidence: confidenceScore,
          evidence: inferredRoles.map(role => ({
            type: 'inferred_role',
            description: `Feed ${role.feedId}: role=${role.role}, confidence=${role.confidence.toFixed(2)}`,
            data: role,
          })),
        },
      };
    }

    // -----------------------------------------------------------------------
    // Happy path — emit SelectivenessAssigned event
    // -----------------------------------------------------------------------
    const outputEvent: StepEvent<SelectivenessAssignedPayload> = {
      eventType: EventType.SelectivenessAssigned,
      ingestionId,
      stepNumber: STEP_NUMBER,
      timestamp: new Date().toISOString(),
      payload: outputPayload,
    };

    await logMicroStep(ingestionId, STEP_NUMBER, '5.4', 'SelectivenessAssigned event emitted', {
      eventType: outputEvent.eventType,
      confidenceScore,
      feedCount: Object.keys(feedCounts).length,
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
 * Registers the Step 5 executor and gate conditions with the orchestrator
 * and gate evaluator.
 */
export function registerStep5(): void {
  registerStepExecutor(step5Executor);
  registerStepGates({
    stepNumber: STEP_NUMBER,
    // Gate A: Not applicable for Step 5
    gateB: {
      gateType: GateType.GATE_B,
      evaluate: (microStepResults: Record<string, unknown>): GateResult => {
        const confidence = microStepResults['confidenceScore'] as number | undefined;
        if (confidence !== undefined && confidence < CONFIDENCE_THRESHOLD) {
          return {
            action: 'PAUSE',
            gate: GateType.GATE_B,
            reason: `Selectiveness confidence ${confidence.toFixed(2)} below threshold ${CONFIDENCE_THRESHOLD}`,
            confidence,
          };
        }
        return { action: 'CONTINUE', gate: GateType.GATE_B, reason: 'Confidence above threshold' };
      },
    },
  });
}
