import { v4 as uuidv4 } from 'uuid';
import { GateType, HITLAction, EventType, DraftStatus, ValidationPassResult } from '../types/index.js';
import type {
  CashProofFormula,
  GateResult,
  ReconciliationType,
  PropertyVisibility,
  PropertiesFormValues,
  PropertiesHITLTPayload,
  PropertiesConfig,
  StepEvent,
  ValidationRule,
  PreMatchConfigDraft,
} from '../types/index.js';
import type { StepExecutor, StepExecutorResult } from './orchestrator.js';
import { resolveCategory, getVisibleFields, inferWriteOffSuggestion } from './rec-type-visibility-matrix.js';
import { buildPropertySuggestions } from './properties-validation.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface BalanceIndicator {
  column: string;
  indicatorType: string;
}

export interface InferredRole {
  feedId: string;
  role: string;
}

// ---------------------------------------------------------------------------
// Cash Proof Formula
// ---------------------------------------------------------------------------

/**
 * Derives the cash proof formula from upstream balance indicators and inferred roles.
 * Only invoked for C_CASH category reconciliation types.
 * Formula: opening + credits - debits = closing
 */
export function computeCashProofFormula(
  balanceIndicators: BalanceIndicator[],
  inferredRoles: InferredRole[],
): CashProofFormula {
  const opening = balanceIndicators.find(b => b.indicatorType === 'opening')?.column ?? 'opening_balance';
  const closing = balanceIndicators.find(b => b.indicatorType === 'closing')?.column ?? 'closing_balance';
  const credits = balanceIndicators.find(b => b.indicatorType === 'credits')?.column ?? 'credits';
  const debits = balanceIndicators.find(b => b.indicatorType === 'debits')?.column ?? 'debits';

  return {
    openingBalance: opening,
    closingBalance: closing,
    formula: 'opening + credits - debits = closing',
    sourceFields: {
      opening,
      closing,
      credits,
      debits,
    },
  };
}

// ---------------------------------------------------------------------------
// Gate A helper: Unknown rec type → HALT
// ---------------------------------------------------------------------------

/**
 * Checks if a rec type code resolves to a known category.
 * Returns a HALT GateResult if the code is unrecognized, or null if valid.
 */
export function checkRecTypeOrHalt(code: string): GateResult | null {
  const category = resolveCategory(code);
  if (category === null) {
    return {
      action: 'HALT',
      gate: GateType.GATE_A,
      reason: `Unknown reconciliation type code: "${code}". Cannot proceed without a valid rec type.`,
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Gate B helper: Generate HITL-T payload
// ---------------------------------------------------------------------------

/**
 * Generates a PropertiesHITLTPayload for the wizard-form HITL-T interaction.
 */
export function generatePropertiesHITLTPayload(
  ingestionId: string,
  recType: ReconciliationType,
  visibility: PropertyVisibility,
  suggestions: PropertiesFormValues,
  upstreamContext: {
    detectedFormat: string;
    inferredRoles: Array<{ feedId: string; role: string }>;
    balanceIndicators: Array<{ column: string; indicatorType: string }>;
  },
): PropertiesHITLTPayload {
  return {
    ingestionId,
    stepNumber: 7,
    gateType: GateType.GATE_B,
    microStep: '7.5',
    recommendation: {
      summary: `Property configuration for ${recType.name} (${recType.code})`,
      suggestedAction: HITLAction.APPROVE,
      suggestedValue: suggestions,
    },
    confidenceScore: 1.0,
    evidence: [],
    availableActions: [HITLAction.APPROVE, HITLAction.EDIT, HITLAction.REJECT],
    createdAt: new Date().toISOString(),
    visibility,
    recType,
    upstreamContext,
  };
}

// ---------------------------------------------------------------------------
// Draft Assembly (7.14)
// ---------------------------------------------------------------------------

/**
 * Assembles a PreMatchConfigDraft from validated property form values and rules.
 * Preconditions: properties passed validation, enabledRules.length > 0.
 */
export function assemblePreMatchConfigDraft(
  ingestionId: string,
  properties: PropertiesFormValues,
  enabledRules: ValidationRule[],
  disabledRules: ValidationRule[],
): PreMatchConfigDraft {
  const now = new Date().toISOString();

  const propertiesConfig: PropertiesConfig = {
    writeOffs: { enabled: properties.writeOffsEnabled, threshold: properties.writeOffThreshold },
    tolerances: {
      amount: properties.amountTolerance,
      date: properties.dateTolerance,
      quantityRate: properties.quantityRateTolerance,
    },
    recordEditing: { enabled: properties.recordEditingEnabled, editableFields: properties.editableFields },
    regulatoryFlags: properties.regulatoryFlags,
    goldenSource: properties.goldenSource,
    piiEncryption: properties.piiEncryption,
    intradayProofing: properties.intradayProofingEnabled !== null
      ? { enabled: properties.intradayProofingEnabled, detectedFormat: null }
      : null,
    cashProofFormula: properties.cashProofFormula,
  };

  const allRules: ValidationRule[] = [
    ...enabledRules.map(r => ({ ...r, enabled: true })),
    ...disabledRules.map(r => ({ ...r, enabled: false })),
  ];

  return {
    preMatchConfigDraftId: uuidv4(),
    ingestionId,
    version: 1,
    status: DraftStatus.DRAFT_PRE_MATCH,
    createdAt: now,
    pipelineRunId: uuidv4(),
    dataFormatUnderstanding: {
      detectedFormat: 'CSV',
      encoding: 'UTF-8',
      confidenceScore: 1.0,
    },
    schemaProfile: {
      columns: [],
      completenessScore: 1.0,
      profileVersion: 1,
    },
    accountDiscovery: {
      selectedAccountKey: 'account_id',
      cardinalityScore: 1.0,
    },
    sidednessModel: {
      feeds: [],
    },
    balanceHandling: {
      balanceIndicators: [],
      balanceRowsDetected: false,
    },
    enabledValidations: {
      rules: allRules,
      validationPassResult: ValidationPassResult.PASS,
    },
    confidenceMetadata: {
      stepConfidenceScores: [],
      overallConfidence: 1.0,
    },
    auditMetadata: {
      totalMicroStepsExecuted: 14,
      gateTriggersCount: 2,
      humanInterventionsCount: 2,
      pipelineStartedAt: now,
      pipelineCompletedAt: now,
    },
    propertiesConfig,
  };
}

// ---------------------------------------------------------------------------
// PropertiesConfigurator — Step 7 Executor
// ---------------------------------------------------------------------------

export class PropertiesConfigurator implements StepExecutor {
  stepNumber = 7;

  async execute(
    ingestionId: string,
    inputEvent: StepEvent<unknown>,
  ): Promise<StepExecutorResult> {
    // Extract upstream context from the input event payload or pipeline state
    const payload = inputEvent.payload as Record<string, unknown> | undefined;

    // Resolve rec type code from upstream
    const recTypeCode = (payload?.recTypeCode as string) ?? '';

    // Gate A: unknown rec type
    const haltResult = checkRecTypeOrHalt(recTypeCode);
    if (haltResult) {
      return {
        outputEvent: {
          eventType: EventType.ValidationConfigured,
          ingestionId,
          stepNumber: 7,
          timestamp: new Date().toISOString(),
          payload: {},
        },
        gateResult: haltResult,
      };
    }

    const category = resolveCategory(recTypeCode)!;
    const recType: ReconciliationType = {
      code: recTypeCode,
      category,
      name: `Rec Type — ${recTypeCode}`,
    };

    // Determine upstream context
    const detectedFormat = (payload?.detectedFormat as string) ?? 'CSV';
    const balanceIndicators = (payload?.balanceIndicators as BalanceIndicator[]) ?? [];
    const inferredRoles = (payload?.inferredRoles as InferredRole[]) ?? [];

    // Get visibility matrix
    const visibility = getVisibleFields(recType, { detectedFormat });

    // 7.4: Auto-configure cash proof formula (C_CASH only)
    const cashProofFormula = visibility.cashProofFormula.visible
      ? computeCashProofFormula(balanceIndicators, inferredRoles)
      : null;

    // 7.5: Infer write-off suggestion
    const writeOffSuggestion = inferWriteOffSuggestion(recType);

    // Build suggestions
    const suggestions = buildPropertySuggestions(recType, visibility, cashProofFormula, writeOffSuggestion);

    // Check re-execution path (HITL-T resolution)
    const gateResolution = payload?.gateResolution as Record<string, unknown> | undefined;

    if (gateResolution?.wizardFormValues && gateResolution?.settingsSummaryConfirmed) {
      // After settings summary confirmation → assemble draft and CONTINUE
      return {
        outputEvent: {
          eventType: EventType.ValidationConfigured,
          ingestionId,
          stepNumber: 7,
          timestamp: new Date().toISOString(),
          payload: {
            propertiesConfigured: true,
            formValues: gateResolution.wizardFormValues,
          },
        },
      };
    }

    if (gateResolution?.wizardFormValues && !gateResolution?.settingsSummaryConfirmed) {
      // After wizard form submission → PAUSE for settings summary confirmation
      return {
        outputEvent: {
          eventType: EventType.ValidationConfigured,
          ingestionId,
          stepNumber: 7,
          timestamp: new Date().toISOString(),
          payload: {},
        },
        gateResult: {
          action: 'PAUSE',
          gate: GateType.GATE_B,
          reason: 'Settings summary requires operator confirmation',
          recommendation: 'Review and confirm all property settings before draft assembly',
        },
      };
    }

    // First execution → PAUSE with wizard form payload
    const upstreamContext = { detectedFormat, inferredRoles, balanceIndicators };
    const hitlPayload = generatePropertiesHITLTPayload(
      ingestionId, recType, visibility, suggestions, upstreamContext,
    );

    return {
      outputEvent: {
        eventType: EventType.ValidationConfigured,
        ingestionId,
        stepNumber: 7,
        timestamp: new Date().toISOString(),
        payload: {},
      },
      gateResult: {
        action: 'PAUSE',
        gate: GateType.GATE_B,
        reason: `Properties wizard form for ${recType.code}`,
        recommendation: hitlPayload.recommendation.summary,
      },
    };
  }
}
