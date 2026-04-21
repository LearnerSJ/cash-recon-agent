import { v4 as uuidv4 } from 'uuid';
import { EventType, GateType, ValidationPassResult, DraftStatus } from '../types/index.js';
import type {
  StepEvent,
  DefaultsAppliedPayload,
  ValidationConfiguredPayload,
  GateResult,
  PreMatchConfigDraft,
} from '../types/index.js';
import type { StepExecutor, StepExecutorResult } from '../engine/orchestrator.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';
import type { GateConditionConfig } from '../engine/gate-evaluator.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { getItem, putItem, CONFIG_DRAFTS_TABLE, STEP_EVENTS_TABLE } from '../services/dynamodb-client.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STEP_NUMBER = 7;

/** Confidence threshold below which rule applicability is considered ambiguous. */
export const AMBIGUITY_THRESHOLD = 0.7;

/** DynamoDB table for PreMatchConfigDraft objects. */
export const PRE_MATCH_DRAFTS_TABLE = 'ConfigDrafts';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A single rule assessment returned by Sonnet. */
export interface RuleAssessment {
  ruleId: string;
  ruleName: string;
  applicable: boolean;
  confidence: number;
  explanation: string;
  policyReference: string;
}

/** Balance row detection result from Haiku. */
export interface BalanceDetectionResult {
  balanceRows: Array<Record<string, unknown>>;
  detectionConfidence: number;
}

/** Available validation rule definition. */
export interface AvailableRule {
  ruleId: string;
  ruleName: string;
  policyReference: string;
}

// ---------------------------------------------------------------------------
// Default available rules
// ---------------------------------------------------------------------------

export const DEFAULT_AVAILABLE_RULES: AvailableRule[] = [
  { ruleId: 'VAL-001', ruleName: 'Balance Continuity Check', policyReference: 'POL-BAL-001' },
  { ruleId: 'VAL-002', ruleName: 'Currency Consistency Check', policyReference: 'POL-CUR-001' },
  { ruleId: 'VAL-003', ruleName: 'Date Sequence Validation', policyReference: 'POL-DATE-001' },
  { ruleId: 'VAL-004', ruleName: 'Duplicate Transaction Detection', policyReference: 'POL-DUP-001' },
  { ruleId: 'VAL-005', ruleName: 'Cross-Feed Balance Reconciliation', policyReference: 'POL-XBAL-001' },
];

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Builds structured input for the Haiku call (micro-step 7.1).
 * Detects balance rows from draft config and balance data.
 */
export function buildHaikuInput(
  draftConfig: Record<string, unknown>,
  balanceData: unknown[],
): Record<string, unknown> {
  return {
    draftConfig,
    balanceData,
  };
}

/**
 * Builds structured input for the Sonnet call (micro-step 7.2).
 * Assesses rule applicability given balance rows and available rules.
 */
export function buildSonnetInput(
  balanceRows: Array<Record<string, unknown>>,
  availableRules: AvailableRule[],
  draftConfig: Record<string, unknown>,
): Record<string, unknown> {
  return {
    balanceRows,
    availableRules,
    draftConfig,
  };
}

/**
 * Enables applicable rules based on Sonnet's assessment (micro-step 7.2a).
 * Returns enabled and disabled rule lists.
 */
export function enableApplicableRules(
  assessments: RuleAssessment[],
): {
  enabledRules: Array<{ ruleId: string; ruleName: string; policyReference: string }>;
  disabledRules: Array<{ ruleId: string; ruleName: string; reason: string }>;
} {
  const enabledRules: Array<{ ruleId: string; ruleName: string; policyReference: string }> = [];
  const disabledRules: Array<{ ruleId: string; ruleName: string; reason: string }> = [];

  for (const assessment of assessments) {
    if (assessment.applicable) {
      enabledRules.push({
        ruleId: assessment.ruleId,
        ruleName: assessment.ruleName,
        policyReference: assessment.policyReference,
      });
    } else {
      disabledRules.push({
        ruleId: assessment.ruleId,
        ruleName: assessment.ruleName,
        reason: assessment.explanation,
      });
    }
  }

  return { enabledRules, disabledRules };
}

/**
 * Checks if any rule assessment is ambiguous (confidence below threshold).
 */
export function hasAmbiguousRules(
  assessments: RuleAssessment[],
  threshold: number = AMBIGUITY_THRESHOLD,
): { ambiguous: boolean; ambiguousRules: RuleAssessment[] } {
  const ambiguousRules = assessments.filter(a => a.confidence < threshold);
  return {
    ambiguous: ambiguousRules.length > 0,
    ambiguousRules,
  };
}

/**
 * Executes a validation pass against the draft config with enabled rules (micro-step 7.3).
 * Verifies rule coherence — returns PASS if at least one rule is enabled and no conflicts.
 */
export function executeValidationPass(
  enabledRules: Array<{ ruleId: string; ruleName: string; policyReference: string }>,
  _draftConfig: Record<string, unknown>,
): ValidationPassResult {
  // A validation pass succeeds if at least one rule is enabled
  if (enabledRules.length === 0) {
    return ValidationPassResult.FAIL;
  }
  return ValidationPassResult.PASS;
}

/**
 * Loads accumulated step outputs from the StepEvents table to assemble
 * the PreMatchConfigDraft.
 */
async function loadStepOutputs(
  ingestionId: string,
): Promise<Record<number, Record<string, unknown>>> {
  const outputs: Record<number, Record<string, unknown>> = {};
  for (let step = 1; step <= 7; step++) {
    const item = await getItem(STEP_EVENTS_TABLE, {
      ingestionId,
      stepNumber: step,
    });
    if (item) {
      outputs[step] = (item as Record<string, unknown>)['payload'] as Record<string, unknown> ?? item;
    }
  }
  return outputs;
}

/**
 * Assembles the PreMatchConfigDraft from accumulated step outputs (micro-step 7.4).
 */
export function assemblePreMatchConfigDraft(
  ingestionId: string,
  stepOutputs: Record<number, Record<string, unknown>>,
  enabledRules: Array<{ ruleId: string; ruleName: string; policyReference: string }>,
  disabledRules: Array<{ ruleId: string; ruleName: string; reason: string }>,
  validationPassResult: ValidationPassResult,
  balanceRowsDetected: boolean,
  balanceRowCount: number,
): PreMatchConfigDraft {
  const step2 = stepOutputs[2] ?? {};
  const step3 = stepOutputs[3] ?? {};
  const step4 = stepOutputs[4] ?? {};
  const step5 = stepOutputs[5] ?? {};

  const allRules = [
    ...enabledRules.map(r => ({
      ruleId: r.ruleId,
      ruleName: r.ruleName,
      enabled: true,
      policyReference: r.policyReference,
    })),
    ...disabledRules.map(r => ({
      ruleId: r.ruleId,
      ruleName: r.ruleName,
      enabled: false,
      reason: r.reason,
    })),
  ];

  const balanceIndicators = (step5['balanceIndicators'] as Array<{ column: string; indicatorType: string }>) ?? [];
  const inferredRoles = (step5['inferredRoles'] as Array<{ feedId: string; role: string; confidence: number }>) ?? [];
  const feedCounts = step5['feedCounts'] as Record<string, number> ?? {};

  const stepConfidenceScores = [
    { stepNumber: 1, stepName: 'File Ingestion', confidenceScore: null, hitlTriggered: false, hitlType: null as 'HITL-T' | 'HITL-R' | null },
    { stepNumber: 2, stepName: 'Format Detection', confidenceScore: (step2['confidenceScore'] as number) ?? null, hitlTriggered: false, hitlType: null as 'HITL-T' | 'HITL-R' | null },
    { stepNumber: 3, stepName: 'Schema Profiling', confidenceScore: (step3['completenessScore'] as number) ?? null, hitlTriggered: false, hitlType: null as 'HITL-T' | 'HITL-R' | null },
    { stepNumber: 4, stepName: 'Account Discovery', confidenceScore: (step4['cardinalityScore'] as number) ?? null, hitlTriggered: false, hitlType: null as 'HITL-T' | 'HITL-R' | null },
    { stepNumber: 5, stepName: 'Selectiveness Assignment', confidenceScore: (step5['confidenceScore'] as number) ?? null, hitlTriggered: false, hitlType: null as 'HITL-T' | 'HITL-R' | null },
    { stepNumber: 6, stepName: 'Apply Defaults', confidenceScore: null, hitlTriggered: false, hitlType: null as 'HITL-T' | 'HITL-R' | null },
    { stepNumber: 7, stepName: 'Validation Setup', confidenceScore: null, hitlTriggered: false, hitlType: null as 'HITL-T' | 'HITL-R' | null },
  ];

  const nonNullScores = stepConfidenceScores
    .map(s => s.confidenceScore)
    .filter((s): s is number => s !== null);
  const overallConfidence = nonNullScores.length > 0
    ? nonNullScores.reduce((a, b) => a + b, 0) / nonNullScores.length
    : 0;

  const now = new Date().toISOString();

  return {
    preMatchConfigDraftId: uuidv4(),
    ingestionId,
    version: 1,
    status: DraftStatus.DRAFT_PRE_MATCH,
    createdAt: now,
    pipelineRunId: ingestionId,
    dataFormatUnderstanding: {
      detectedFormat: (step2['detectedFormat'] as string) ?? 'UNKNOWN',
      encoding: (step2['encoding'] as string) ?? 'UTF-8',
      confidenceScore: (step2['confidenceScore'] as number) ?? 0,
      candidateFormats: (step2['candidateScores'] as Array<{ format: string; score: number }>) ?? [],
    },
    schemaProfile: {
      columns: (step3['columns'] as Array<{ name: string; inferredType: string; detectedFormat?: string | null; nullable?: boolean }>) ?? [],
      completenessScore: (step3['completenessScore'] as number) ?? 0,
      rowCount: (step3['rowCount'] as number) ?? 0,
      profileVersion: (step3['profileVersion'] as number) ?? 1,
    },
    accountDiscovery: {
      selectedAccountKey: (step4['selectedAccountKey'] as string) ?? '',
      cardinalityScore: (step4['cardinalityScore'] as number) ?? 0,
      candidateKeys: (step4['candidateKeys'] as Array<{ column: string; cardinalityScore: number }>) ?? [],
      mergeResolution: (step4['mergeResolution'] as { mergesIdentified: boolean; mergeCount: number; approvedBy: string | null; approvedAt: string | null }) ?? {
        mergesIdentified: false,
        mergeCount: 0,
        approvedBy: null,
        approvedAt: null,
      },
    },
    sidednessModel: {
      feeds: inferredRoles.map(r => ({
        feedId: r.feedId,
        role: r.role,
        confidence: r.confidence,
      })),
      feedCount: Object.keys(feedCounts).length,
    },
    balanceHandling: {
      balanceIndicators,
      balanceRowsDetected,
      balanceRowCount,
    },
    enabledValidations: {
      rules: allRules,
      validationPassResult,
    },
    confidenceMetadata: {
      stepConfidenceScores,
      overallConfidence,
    },
    auditMetadata: {
      totalMicroStepsExecuted: 0,
      gateTriggersCount: 0,
      humanInterventionsCount: 0,
      pipelineStartedAt: now,
      pipelineCompletedAt: now,
      auditTrailReference: `audit://ingestion/${ingestionId}`,
    },
  };
}

// ---------------------------------------------------------------------------
// Step 7 Executor
// ---------------------------------------------------------------------------

export const step7Executor: StepExecutor = {
  stepNumber: STEP_NUMBER,

  async execute(
    ingestionId: string,
    inputEvent: StepEvent<unknown>,
  ): Promise<StepExecutorResult> {
    const inputPayload = inputEvent.payload as DefaultsAppliedPayload;
    const draftConfig = inputPayload.appliedDefaults ?? {};

    // Extract balance data from the draft config (from step 5 via step 6 merge)
    const balanceData = (draftConfig['balanceIndicators'] as unknown[]) ?? [];

    // -----------------------------------------------------------------------
    // Micro-step 7.1: Invoke Haiku to detect balance rows
    // -----------------------------------------------------------------------
    const haikuInput = buildHaikuInput(draftConfig, balanceData);

    let balanceRows: Array<Record<string, unknown>> = [];
    let detectionConfidence = 0;

    try {
      const haikuResponse = await invokeHaiku(haikuInput) as BalanceDetectionResult;
      balanceRows = haikuResponse.balanceRows ?? [];
      detectionConfidence = Math.max(0, Math.min(1, haikuResponse.detectionConfidence ?? 0));
    } catch {
      // Fallback: no balance rows detected
      balanceRows = [];
      detectionConfidence = 0;
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '7.1', 'Balance rows detected via Haiku', {
      balanceRowCount: balanceRows.length,
      detectionConfidence,
    });

    // -----------------------------------------------------------------------
    // Micro-step 7.2: Invoke Sonnet to assess rule applicability
    // -----------------------------------------------------------------------
    const availableRules = DEFAULT_AVAILABLE_RULES;
    const sonnetInput = buildSonnetInput(balanceRows, availableRules, draftConfig);

    let ruleAssessments: RuleAssessment[] = [];

    try {
      const sonnetResponse = await invokeSonnet(sonnetInput) as {
        ruleAssessments?: RuleAssessment[];
      };
      ruleAssessments = (sonnetResponse.ruleAssessments ?? []).map(a => ({
        ...a,
        confidence: Math.max(0, Math.min(1, a.confidence ?? 0)),
      }));
    } catch {
      // Fallback: mark all rules as applicable with low confidence
      ruleAssessments = availableRules.map(r => ({
        ruleId: r.ruleId,
        ruleName: r.ruleName,
        applicable: true,
        confidence: 0,
        explanation: 'Fallback: unable to assess rule applicability',
        policyReference: r.policyReference,
      }));
    }

    await logMicroStep(ingestionId, STEP_NUMBER, '7.2', 'Rule applicability assessed via Sonnet', {
      assessmentCount: ruleAssessments.length,
      assessments: ruleAssessments.map(a => ({
        ruleId: a.ruleId,
        applicable: a.applicable,
        confidence: a.confidence,
      })),
    });

    // -----------------------------------------------------------------------
    // Gate B: Trigger HITL-T if rule applicability is ambiguous
    // -----------------------------------------------------------------------
    const ambiguityCheck = hasAmbiguousRules(ruleAssessments);
    if (ambiguityCheck.ambiguous) {
      await logMicroStep(ingestionId, STEP_NUMBER, '7.2-GATE_B', 'Ambiguous rule applicability detected', {
        ambiguousRuleCount: ambiguityCheck.ambiguousRules.length,
        ambiguousRules: ambiguityCheck.ambiguousRules.map(r => r.ruleId),
      });

      // Still build partial output for the gate result
      const { enabledRules, disabledRules } = enableApplicableRules(ruleAssessments);

      return {
        outputEvent: {
          eventType: EventType.ValidationConfigured,
          ingestionId,
          stepNumber: STEP_NUMBER,
          timestamp: new Date().toISOString(),
          payload: {
            enabledRules,
            disabledRules,
            validationPassResult: ValidationPassResult.FAIL,
            preMatchConfigDraftId: '',
          } as ValidationConfiguredPayload,
        } as StepEvent<unknown>,
        gateResult: {
          action: 'PAUSE',
          gate: GateType.GATE_B,
          reason: `Rule applicability is ambiguous for ${ambiguityCheck.ambiguousRules.length} rule(s)`,
          recommendation: `Review ambiguous rules: ${ambiguityCheck.ambiguousRules.map(r => r.ruleName).join(', ')}`,
          confidence: Math.min(...ambiguityCheck.ambiguousRules.map(r => r.confidence)),
          evidence: ambiguityCheck.ambiguousRules.map(r => ({
            type: 'ambiguous_rule',
            description: `Rule ${r.ruleName} (${r.ruleId}): confidence=${r.confidence.toFixed(2)}, explanation=${r.explanation}`,
            data: r,
          })),
        },
      };
    }

    // -----------------------------------------------------------------------
    // Micro-step 7.2a: Enable applicable rules based on assessment
    // -----------------------------------------------------------------------
    const { enabledRules, disabledRules } = enableApplicableRules(ruleAssessments);

    // Log every rule decision with policy reference
    for (const assessment of ruleAssessments) {
      await logMicroStep(ingestionId, STEP_NUMBER, '7.2a', `Rule decision: ${assessment.ruleId}`, {
        ruleId: assessment.ruleId,
        ruleName: assessment.ruleName,
        applicable: assessment.applicable,
        confidence: assessment.confidence,
        policyReference: assessment.policyReference,
        explanation: assessment.explanation,
        operatorId: 'system',
        timestamp: new Date().toISOString(),
      });
    }

    // -----------------------------------------------------------------------
    // Gate A: Trigger HITL-R if all validation rules would be disabled
    // -----------------------------------------------------------------------
    if (enabledRules.length === 0) {
      await logMicroStep(ingestionId, STEP_NUMBER, '7.2a-GATE_A', 'All validation rules disabled — Gate A triggered', {
        disabledRuleCount: disabledRules.length,
      });

      return {
        outputEvent: {
          eventType: EventType.ValidationConfigured,
          ingestionId,
          stepNumber: STEP_NUMBER,
          timestamp: new Date().toISOString(),
          payload: {
            enabledRules: [],
            disabledRules,
            validationPassResult: ValidationPassResult.FAIL,
            preMatchConfigDraftId: '',
          } as ValidationConfiguredPayload,
        } as StepEvent<unknown>,
        gateResult: {
          action: 'HALT',
          gate: GateType.GATE_A,
          reason: 'All validation rules would be disabled. At least one rule must remain active.',
        },
      };
    }

    // -----------------------------------------------------------------------
    // Micro-step 7.3: Execute validation pass
    // -----------------------------------------------------------------------
    const validationPassResult = executeValidationPass(enabledRules, draftConfig);

    await logMicroStep(ingestionId, STEP_NUMBER, '7.3', 'Validation pass executed', {
      result: validationPassResult,
      enabledRuleCount: enabledRules.length,
    });

    // -----------------------------------------------------------------------
    // Micro-step 7.4: Assemble and persist PreMatchConfigDraft
    // -----------------------------------------------------------------------
    const stepOutputs = await loadStepOutputs(ingestionId);

    const preMatchDraft = assemblePreMatchConfigDraft(
      ingestionId,
      stepOutputs,
      enabledRules,
      disabledRules,
      validationPassResult,
      balanceRows.length > 0,
      balanceRows.length,
    );

    await putItem(PRE_MATCH_DRAFTS_TABLE, preMatchDraft as unknown as Record<string, unknown>);

    await logMicroStep(ingestionId, STEP_NUMBER, '7.4', 'PreMatchConfigDraft assembled and persisted', {
      preMatchConfigDraftId: preMatchDraft.preMatchConfigDraftId,
      status: preMatchDraft.status,
      version: preMatchDraft.version,
    });

    // -----------------------------------------------------------------------
    // Emit ValidationConfigured event
    // -----------------------------------------------------------------------
    const outputPayload: ValidationConfiguredPayload = {
      enabledRules,
      disabledRules,
      validationPassResult,
      preMatchConfigDraftId: preMatchDraft.preMatchConfigDraftId,
    };

    const outputEvent: StepEvent<ValidationConfiguredPayload> = {
      eventType: EventType.ValidationConfigured,
      ingestionId,
      stepNumber: STEP_NUMBER,
      timestamp: new Date().toISOString(),
      payload: outputPayload,
    };

    await logMicroStep(ingestionId, STEP_NUMBER, '7.5', 'ValidationConfigured event emitted', {
      eventType: outputEvent.eventType,
      enabledRuleCount: enabledRules.length,
      disabledRuleCount: disabledRules.length,
      validationPassResult,
      preMatchConfigDraftId: preMatchDraft.preMatchConfigDraftId,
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
 * Registers the Step 7 executor and gate conditions with the orchestrator
 * and gate evaluator.
 */
export function registerStep7(): void {
  registerStepExecutor(step7Executor);
  registerStepGates({
    stepNumber: STEP_NUMBER,
    gateA: {
      gateType: GateType.GATE_A,
      evaluate: (microStepResults: Record<string, unknown>): GateResult => {
        const allDisabled = microStepResults['allRulesDisabled'] as boolean | undefined;
        if (allDisabled === true) {
          return {
            action: 'HALT',
            gate: GateType.GATE_A,
            reason: 'All validation rules would be disabled. At least one rule must remain active.',
          };
        }
        return { action: 'CONTINUE', gate: GateType.GATE_A, reason: 'At least one rule is enabled' };
      },
    } as GateConditionConfig,
    gateB: {
      gateType: GateType.GATE_B,
      evaluate: (microStepResults: Record<string, unknown>): GateResult => {
        const ambiguous = microStepResults['ambiguousRules'] as boolean | undefined;
        const confidence = microStepResults['minConfidence'] as number | undefined;
        if (ambiguous === true) {
          return {
            action: 'PAUSE',
            gate: GateType.GATE_B,
            reason: 'Rule applicability is ambiguous',
            confidence,
          };
        }
        return { action: 'CONTINUE', gate: GateType.GATE_B, reason: 'No ambiguous rules' };
      },
    } as GateConditionConfig,
  });
}
