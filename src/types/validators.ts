import { z } from 'zod';
import { EventType, ValidationPassResult } from './enums.js';

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const uuidSchema = z.string().regex(uuidRegex, 'Must be a valid UUID');

const iso8601Schema = z.string().refine(
  (val) => !isNaN(Date.parse(val)),
  { message: 'Must be a valid ISO 8601 timestamp' },
);

const confidenceScoreSchema = z.number().min(0).max(1);

// ---------------------------------------------------------------------------
// Per-step payload schemas
// ---------------------------------------------------------------------------

/** Step 1 → Step 2 */
export const IngestionRegisteredPayloadSchema = z.object({
  checksum: z.string().min(1),
  metadata: z.object({
    fileName: z.string().min(1),
    fileSize: z.number().int().positive(),
    timestamp: iso8601Schema,
    sourceIdentifier: z.string().min(1),
  }),
  processingStatus: z.enum(['REGISTERED', 'REJECTED']),
  fileReference: z.string().min(1),
});

/** Step 2 → Step 3 */
export const FormatDetectedPayloadSchema = z.object({
  detectedFormat: z.string().min(1),
  encoding: z.string().min(1),
  confidenceScore: confidenceScoreSchema,
  candidateScores: z.array(
    z.object({
      format: z.string().min(1),
      score: z.number(),
    }),
  ),
  fileReference: z.string().min(1),
});

/** Step 3 → Step 4 */
export const SchemaProfiledPayloadSchema = z.object({
  columns: z.array(
    z.object({
      name: z.string().min(1),
      inferredType: z.string().min(1),
      detectedFormat: z.string().nullable(),
      nullable: z.boolean(),
      sampleValues: z.array(z.string()),
    }),
  ),
  completenessScore: confidenceScoreSchema,
  rowCount: z.number().int().nonnegative(),
  profileVersion: z.number().int().positive(),
  profileTimestamp: iso8601Schema,
});

/** Step 4 → Step 5 */
export const AccountDiscoveredPayloadSchema = z.object({
  selectedAccountKey: z.string().min(1),
  cardinalityScore: confidenceScoreSchema,
  candidateKeys: z.array(
    z.object({
      column: z.string().min(1),
      cardinalityScore: z.number(),
    }),
  ),
  mergeResolution: z.object({
    mergesIdentified: z.boolean(),
    mergeCount: z.number().int().nonnegative(),
    approvedBy: z.string().nullable(),
    approvedAt: z.string().nullable(),
  }),
});

/** Step 5 → Step 6 */
export const SelectivenessAssignedPayloadSchema = z.object({
  feedCounts: z.record(z.string(), z.number()),
  balanceIndicators: z.array(
    z.object({
      column: z.string().min(1),
      indicatorType: z.string().min(1),
    }),
  ),
  inferredRoles: z.array(
    z.object({
      feedId: z.string().min(1),
      role: z.string().min(1),
      confidence: z.number(),
    }),
  ),
  confidenceScore: confidenceScoreSchema,
});

/** Step 6 → Step 7 */
export const DefaultsAppliedPayloadSchema = z.object({
  templateIdentifier: z.string().min(1),
  templateVersion: z.string().min(1),
  draftConfigurationId: uuidSchema,
  draftStatus: z.literal('DRAFT'),
  appliedDefaults: z.record(z.string(), z.unknown()),
});

/** Step 7 → Terminal */
export const ValidationConfiguredPayloadSchema = z.object({
  enabledRules: z.array(
    z.object({
      ruleId: z.string().min(1),
      ruleName: z.string().min(1),
      policyReference: z.string().min(1),
    }),
  ),
  disabledRules: z.array(
    z.object({
      ruleId: z.string().min(1),
      ruleName: z.string().min(1),
      reason: z.string().min(1),
    }),
  ),
  validationPassResult: z.nativeEnum(ValidationPassResult),
  preMatchConfigDraftId: uuidSchema,
});

// ---------------------------------------------------------------------------
// Payload schema lookup by step number
// ---------------------------------------------------------------------------

export const payloadSchemaByStep: Record<number, z.ZodTypeAny> = {
  1: IngestionRegisteredPayloadSchema,
  2: FormatDetectedPayloadSchema,
  3: SchemaProfiledPayloadSchema,
  4: AccountDiscoveredPayloadSchema,
  5: SelectivenessAssignedPayloadSchema,
  6: DefaultsAppliedPayloadSchema,
  7: ValidationConfiguredPayloadSchema,
};

// ---------------------------------------------------------------------------
// Event envelope schema
// ---------------------------------------------------------------------------

export const StepEventEnvelopeSchema = z.object({
  eventType: z.nativeEnum(EventType),
  ingestionId: uuidSchema,
  stepNumber: z.number().int().min(1).max(7),
  timestamp: iso8601Schema,
  payload: z.object({}).passthrough(),
});

// ---------------------------------------------------------------------------
// Full event schemas (envelope + typed payload) per step
// ---------------------------------------------------------------------------

function makeFullEventSchema<T extends z.ZodTypeAny>(
  eventType: EventType,
  stepNumber: number,
  payloadSchema: T,
) {
  return z.object({
    eventType: z.literal(eventType),
    ingestionId: uuidSchema,
    stepNumber: z.literal(stepNumber),
    timestamp: iso8601Schema,
    payload: payloadSchema,
  });
}

export const IngestionRegisteredEventSchema = makeFullEventSchema(
  EventType.IngestionRegistered,
  1,
  IngestionRegisteredPayloadSchema,
);

export const FormatDetectedEventSchema = makeFullEventSchema(
  EventType.FormatDetected,
  2,
  FormatDetectedPayloadSchema,
);

export const SchemaProfiledEventSchema = makeFullEventSchema(
  EventType.SchemaProfiled,
  3,
  SchemaProfiledPayloadSchema,
);

export const AccountDiscoveredEventSchema = makeFullEventSchema(
  EventType.AccountDiscovered,
  4,
  AccountDiscoveredPayloadSchema,
);

export const SelectivenessAssignedEventSchema = makeFullEventSchema(
  EventType.SelectivenessAssigned,
  5,
  SelectivenessAssignedPayloadSchema,
);

export const DefaultsAppliedEventSchema = makeFullEventSchema(
  EventType.DefaultsApplied,
  6,
  DefaultsAppliedPayloadSchema,
);

export const ValidationConfiguredEventSchema = makeFullEventSchema(
  EventType.ValidationConfigured,
  7,
  ValidationConfiguredPayloadSchema,
);

/** Full event schema lookup by step number. */
export const fullEventSchemaByStep: Record<number, z.ZodTypeAny> = {
  1: IngestionRegisteredEventSchema,
  2: FormatDetectedEventSchema,
  3: SchemaProfiledEventSchema,
  4: AccountDiscoveredEventSchema,
  5: SelectivenessAssignedEventSchema,
  6: DefaultsAppliedEventSchema,
  7: ValidationConfiguredEventSchema,
};

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

/**
 * Validates a step event at emission time (full envelope + typed payload).
 * Throws a ZodError if validation fails.
 */
export function validateStepEvent(event: unknown, stepNumber: number): void {
  const schema = fullEventSchemaByStep[stepNumber];
  if (!schema) {
    throw new Error(`No event schema registered for step ${stepNumber}`);
  }
  schema.parse(event);
}

/**
 * Validates a step event at consumption time (next step input).
 * Same validation as emission — ensures the event is well-formed.
 */
export function validateStepEventInput(event: unknown, stepNumber: number): void {
  // The consuming step receives the output of the previous step
  const previousStep = stepNumber - 1;
  if (previousStep < 1) {
    // Step 1 has no predecessor event to validate
    return;
  }
  validateStepEvent(event, previousStep);
}

/**
 * Safe validation that returns a result instead of throwing.
 */
export function safeValidateStepEvent(
  event: unknown,
  stepNumber: number,
): { success: true } | { success: false; error: z.ZodError } {
  const schema = fullEventSchemaByStep[stepNumber];
  if (!schema) {
    return {
      success: false,
      error: new z.ZodError([
        {
          code: 'custom',
          path: ['stepNumber'],
          message: `No event schema registered for step ${stepNumber}`,
        },
      ]),
    };
  }
  const result = schema.safeParse(event);
  if (result.success) {
    return { success: true };
  }
  return { success: false, error: result.error };
}
