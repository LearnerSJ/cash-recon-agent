import { v4 as uuidv4 } from 'uuid';
import { EventType, GateType } from '../types/index.js';
import type {
  StepEvent,
  SelectivenessAssignedPayload,
  DefaultsAppliedPayload,
  GateResult,
} from '../types/index.js';
import type { StepExecutor, StepExecutorResult } from '../engine/orchestrator.js';
import { registerStepExecutor } from '../engine/orchestrator.js';
import { registerStepGates } from '../engine/gate-evaluator.js';
import type { GateConditionConfig } from '../engine/gate-evaluator.js';
import { logMicroStep } from '../services/audit-logger.js';
import { getItem, putItem, CONFIG_DRAFTS_TABLE } from '../services/dynamodb-client.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STEP_NUMBER = 6;

/** DynamoDB table for configuration templates. */
export const CONFIG_TEMPLATES_TABLE = 'ConfigTemplates';

// ---------------------------------------------------------------------------
// Template types
// ---------------------------------------------------------------------------

/**
 * A configuration template stored in DynamoDB.
 */
export interface ConfigTemplate {
  /** Template identifier. */
  templateId: string;
  /** Template version string. */
  version: string;
  /** Default configuration values (key-value map). */
  defaults: Record<string, unknown>;
  /** Whether the template is valid/active. */
  valid: boolean;
}

// ---------------------------------------------------------------------------
// Production activation guard
// ---------------------------------------------------------------------------

/**
 * Attempts to activate a draft configuration in production.
 * This is ALWAYS blocked — drafts may never be activated in production.
 *
 * @returns An object indicating the activation was blocked.
 */
export async function activateInProduction(
  ingestionId: string,
  draftConfigurationId: string,
): Promise<{ blocked: true; reason: string }> {
  await logMicroStep(
    ingestionId,
    STEP_NUMBER,
    '6.GUARD',
    'Production activation blocked',
    {
      draftConfigurationId,
      action: 'ACTIVATE_PRODUCTION',
      blocked: true,
      reason: 'Draft configurations may not be activated in production. Explicit promotion required.',
    },
  );

  return {
    blocked: true,
    reason: 'Draft configurations may not be activated in production. Explicit promotion required.',
  };
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Loads a configuration template from DynamoDB by identifier and version.
 * Returns undefined if not found.
 */
export async function loadTemplate(
  templateId: string,
  version: string,
): Promise<ConfigTemplate | undefined> {
  const item = await getItem(CONFIG_TEMPLATES_TABLE, {
    templateId,
    version,
  });

  if (!item) {
    return undefined;
  }

  return item as unknown as ConfigTemplate;
}

/**
 * Merges template defaults with prior step outputs.
 * Prior values take precedence over template defaults.
 */
export function mergeDefaults(
  templateDefaults: Record<string, unknown>,
  priorValues: Record<string, unknown>,
): Record<string, unknown> {
  return { ...templateDefaults, ...priorValues };
}

// ---------------------------------------------------------------------------
// Step 6 Executor
// ---------------------------------------------------------------------------

export const step6Executor: StepExecutor = {
  stepNumber: STEP_NUMBER,

  async execute(
    ingestionId: string,
    inputEvent: StepEvent<unknown>,
  ): Promise<StepExecutorResult> {
    const inputPayload = inputEvent.payload as SelectivenessAssignedPayload;

    // Derive template identifier and version from input
    // In a real system these would come from configuration or the event;
    // here we use sensible defaults derived from the pipeline context.
    const templateId = (inputPayload as Record<string, unknown>)['templateId'] as string
      ?? 'default-template';
    const templateVersion = (inputPayload as Record<string, unknown>)['templateVersion'] as string
      ?? '1.0';

    // -----------------------------------------------------------------------
    // Micro-step 6.1: Load configuration template by identifier and version
    // -----------------------------------------------------------------------
    const template = await loadTemplate(templateId, templateVersion);

    await logMicroStep(ingestionId, STEP_NUMBER, '6.1', template
      ? 'Template loaded successfully'
      : 'Template not found', {
      templateId,
      templateVersion,
      found: !!template,
    });

    // Gate A: Template not found or invalid → HITL-R
    if (!template || !template.valid) {
      const reason = !template
        ? `Template not found: ${templateId} v${templateVersion}`
        : `Template is invalid: ${templateId} v${templateVersion}`;

      const rejectionEvent: StepEvent<DefaultsAppliedPayload> = {
        eventType: EventType.DefaultsApplied,
        ingestionId,
        stepNumber: STEP_NUMBER,
        timestamp: new Date().toISOString(),
        payload: {
          templateIdentifier: templateId,
          templateVersion,
          draftConfigurationId: '',
          draftStatus: 'DRAFT',
          appliedDefaults: {},
        },
      };

      return {
        outputEvent: rejectionEvent as StepEvent<unknown>,
        gateResult: {
          action: 'HALT',
          gate: GateType.GATE_A,
          reason,
        },
      };
    }

    // -----------------------------------------------------------------------
    // Micro-step 6.2: Apply default values, merging with prior step outputs
    // (prior values take precedence)
    // -----------------------------------------------------------------------
    const priorValues: Record<string, unknown> = {
      feedCounts: inputPayload.feedCounts,
      balanceIndicators: inputPayload.balanceIndicators,
      inferredRoles: inputPayload.inferredRoles,
      confidenceScore: inputPayload.confidenceScore,
    };

    const mergedConfig = mergeDefaults(template.defaults, priorValues);

    await logMicroStep(ingestionId, STEP_NUMBER, '6.2', 'Defaults applied and merged with prior values', {
      templateDefaultCount: Object.keys(template.defaults).length,
      priorValueCount: Object.keys(priorValues).length,
      mergedKeyCount: Object.keys(mergedConfig).length,
    });

    // -----------------------------------------------------------------------
    // Micro-step 6.3: Create draft configuration record with status "DRAFT"
    // -----------------------------------------------------------------------
    const draftConfigurationId = uuidv4();

    const draftRecord = {
      draftConfigurationId,
      ingestionId,
      templateId,
      templateVersion,
      status: 'DRAFT',
      configuration: mergedConfig,
      createdAt: new Date().toISOString(),
      version: 1,
    };

    await putItem(CONFIG_DRAFTS_TABLE, draftRecord);

    await logMicroStep(ingestionId, STEP_NUMBER, '6.3', 'Draft configuration created with DRAFT status', {
      draftConfigurationId,
      status: 'DRAFT',
    });

    // -----------------------------------------------------------------------
    // Emit DefaultsApplied event
    // -----------------------------------------------------------------------
    const outputPayload: DefaultsAppliedPayload = {
      templateIdentifier: templateId,
      templateVersion,
      draftConfigurationId,
      draftStatus: 'DRAFT',
      appliedDefaults: mergedConfig,
    };

    const outputEvent: StepEvent<DefaultsAppliedPayload> = {
      eventType: EventType.DefaultsApplied,
      ingestionId,
      stepNumber: STEP_NUMBER,
      timestamp: new Date().toISOString(),
      payload: outputPayload,
    };

    await logMicroStep(ingestionId, STEP_NUMBER, '6.4', 'DefaultsApplied event emitted', {
      eventType: outputEvent.eventType,
      draftConfigurationId,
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
 * Registers the Step 6 executor and gate conditions with the orchestrator
 * and gate evaluator.
 */
export function registerStep6(): void {
  registerStepExecutor(step6Executor);
  registerStepGates({
    stepNumber: STEP_NUMBER,
    gateA: {
      gateType: GateType.GATE_A,
      evaluate: (microStepResults: Record<string, unknown>): GateResult => {
        const templateFound = microStepResults['templateFound'] as boolean | undefined;
        const templateValid = microStepResults['templateValid'] as boolean | undefined;

        if (templateFound === false) {
          return {
            action: 'HALT',
            gate: GateType.GATE_A,
            reason: 'Configuration template not found',
          };
        }
        if (templateValid === false) {
          return {
            action: 'HALT',
            gate: GateType.GATE_A,
            reason: 'Configuration template is invalid',
          };
        }
        return { action: 'CONTINUE', gate: GateType.GATE_A, reason: 'Template loaded successfully' };
      },
    } as GateConditionConfig,
    // Gate B: Not applicable for Step 6
  });
}
