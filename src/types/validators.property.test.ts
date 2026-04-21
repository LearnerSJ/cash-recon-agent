import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { EventType, ValidationPassResult } from './enums.js';
import {
  StepEventEnvelopeSchema,
  fullEventSchemaByStep,
  payloadSchemaByStep,
  validateStepEvent,
  safeValidateStepEvent,
} from './validators.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function arbUuid(): fc.Arbitrary<string> {
  return fc.uuid();
}

function arbIso8601(): fc.Arbitrary<string> {
  return fc.date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') }).map(
    (d) => d.toISOString(),
  );
}

function arbConfidence(): fc.Arbitrary<number> {
  return fc.double({ min: 0, max: 1, noNaN: true });
}

function arbNonEmptyString(): fc.Arbitrary<string> {
  return fc.string({ minLength: 1, maxLength: 50 }).filter((s) => s.trim().length > 0);
}

// ---------------------------------------------------------------------------
// Per-step event arbitraries
// ---------------------------------------------------------------------------

const eventTypeByStep: Record<number, EventType> = {
  1: EventType.IngestionRegistered,
  2: EventType.FormatDetected,
  3: EventType.SchemaProfiled,
  4: EventType.AccountDiscovered,
  5: EventType.SelectivenessAssigned,
  6: EventType.DefaultsApplied,
  7: EventType.ValidationConfigured,
};

function arbIngestionRegisteredPayload() {
  return fc.record({
    checksum: fc.hexaString({ minLength: 64, maxLength: 64 }),
    metadata: fc.record({
      fileName: arbNonEmptyString(),
      fileSize: fc.integer({ min: 1, max: 1_000_000 }),
      timestamp: arbIso8601(),
      sourceIdentifier: arbNonEmptyString(),
    }),
    processingStatus: fc.constantFrom('REGISTERED' as const, 'REJECTED' as const),
    fileReference: arbNonEmptyString(),
  });
}

function arbFormatDetectedPayload() {
  return fc.record({
    detectedFormat: fc.constantFrom('CSV', 'TSV', 'XLSX', 'XML', 'JSON', 'SWIFT-MT940'),
    encoding: fc.constantFrom('UTF-8', 'ISO-8859-1', 'UTF-16'),
    confidenceScore: arbConfidence(),
    candidateScores: fc.array(
      fc.record({
        format: fc.constantFrom('CSV', 'TSV', 'XLSX', 'XML', 'JSON'),
        score: fc.double({ min: 0, max: 1, noNaN: true }),
      }),
      { minLength: 1, maxLength: 5 },
    ),
    fileReference: arbNonEmptyString(),
  });
}

function arbSchemaProfiledPayload() {
  return fc.record({
    columns: fc.array(
      fc.record({
        name: arbNonEmptyString(),
        inferredType: fc.constantFrom('STRING', 'INTEGER', 'DECIMAL', 'DATE', 'DATETIME', 'CURRENCY', 'BOOLEAN', 'UNKNOWN'),
        detectedFormat: fc.option(arbNonEmptyString(), { nil: null }),
        nullable: fc.boolean(),
        sampleValues: fc.array(fc.string(), { minLength: 0, maxLength: 5 }),
      }),
      { minLength: 1, maxLength: 10 },
    ),
    completenessScore: arbConfidence(),
    rowCount: fc.integer({ min: 0, max: 100_000 }),
    profileVersion: fc.integer({ min: 1, max: 100 }),
    profileTimestamp: arbIso8601(),
  });
}

function arbAccountDiscoveredPayload() {
  return fc.record({
    selectedAccountKey: arbNonEmptyString(),
    cardinalityScore: arbConfidence(),
    candidateKeys: fc.array(
      fc.record({
        column: arbNonEmptyString(),
        cardinalityScore: fc.double({ min: 0, max: 1, noNaN: true }),
      }),
      { minLength: 1, maxLength: 5 },
    ),
    mergeResolution: fc.record({
      mergesIdentified: fc.boolean(),
      mergeCount: fc.integer({ min: 0, max: 100 }),
      approvedBy: fc.option(arbNonEmptyString(), { nil: null }),
      approvedAt: fc.option(arbIso8601(), { nil: null }),
    }),
  });
}

function arbSelectivenessAssignedPayload() {
  return fc.record({
    feedCounts: fc.dictionary(
      arbNonEmptyString(),
      fc.integer({ min: 0, max: 10_000 }),
      { minKeys: 1, maxKeys: 5 },
    ),
    balanceIndicators: fc.array(
      fc.record({
        column: arbNonEmptyString(),
        indicatorType: fc.constantFrom('RUNNING_BALANCE', 'OPENING_BALANCE', 'CLOSING_BALANCE'),
      }),
      { minLength: 0, maxLength: 5 },
    ),
    inferredRoles: fc.array(
      fc.record({
        feedId: arbNonEmptyString(),
        role: fc.constantFrom('SOURCE', 'TARGET', 'REFERENCE'),
        confidence: fc.double({ min: 0, max: 1, noNaN: true }),
      }),
      { minLength: 1, maxLength: 5 },
    ),
    confidenceScore: arbConfidence(),
  });
}

function arbDefaultsAppliedPayload() {
  return fc.record({
    templateIdentifier: arbNonEmptyString(),
    templateVersion: arbNonEmptyString(),
    draftConfigurationId: arbUuid(),
    draftStatus: fc.constant('DRAFT' as const),
    appliedDefaults: fc.dictionary(arbNonEmptyString(), fc.jsonValue(), { minKeys: 0, maxKeys: 5 }),
  });
}

function arbValidationConfiguredPayload() {
  return fc.record({
    enabledRules: fc.array(
      fc.record({
        ruleId: arbNonEmptyString(),
        ruleName: arbNonEmptyString(),
        policyReference: arbNonEmptyString(),
      }),
      { minLength: 0, maxLength: 5 },
    ),
    disabledRules: fc.array(
      fc.record({
        ruleId: arbNonEmptyString(),
        ruleName: arbNonEmptyString(),
        reason: arbNonEmptyString(),
      }),
      { minLength: 0, maxLength: 5 },
    ),
    validationPassResult: fc.constantFrom(ValidationPassResult.PASS, ValidationPassResult.FAIL),
    preMatchConfigDraftId: arbUuid(),
  });
}

const payloadArbByStep: Record<number, () => fc.Arbitrary<unknown>> = {
  1: arbIngestionRegisteredPayload,
  2: arbFormatDetectedPayload,
  3: arbSchemaProfiledPayload,
  4: arbAccountDiscoveredPayload,
  5: arbSelectivenessAssignedPayload,
  6: arbDefaultsAppliedPayload,
  7: arbValidationConfiguredPayload,
};

/** Build a full valid event for a given step. */
function arbValidEvent(step: number): fc.Arbitrary<Record<string, unknown>> {
  return fc.record({
    eventType: fc.constant(eventTypeByStep[step]),
    ingestionId: arbUuid(),
    stepNumber: fc.constant(step),
    timestamp: arbIso8601(),
    payload: payloadArbByStep[step](),
  });
}

// ---------------------------------------------------------------------------
// Property 6: Step output events contain all required fields
// ---------------------------------------------------------------------------

/**
 * **Property 6: Step output events contain all required fields**
 *
 * *For any* successfully completed step, the emitted output event SHALL
 * conform to the event schema for that step — containing the correct
 * eventType, the Ingestion ID, the step number, a valid timestamp, and
 * all required payload fields.
 *
 * **Validates: Requirements 1.10, 2.7, 3.8, 4.7, 5.4, 6.5, 7.7, 8.2**
 */
describe('Property 6: Step output events contain all required fields', () => {
  // -----------------------------------------------------------------------
  // Sub-property: Valid events pass validation for every step
  // -----------------------------------------------------------------------

  for (let step = 1; step <= 7; step++) {
    it(`valid Step ${step} events pass full schema validation`, async () => {
      /**
       * **Validates: Requirements 1.10, 2.7, 3.8, 4.7, 5.4, 6.5, 7.7, 8.2**
       *
       * Generate arbitrary valid events for step ${step} and verify they
       * pass the full event schema (envelope + typed payload).
       */
      await fc.assert(
        fc.asyncProperty(arbValidEvent(step), async (event) => {
          // Envelope validation
          const envelopeResult = StepEventEnvelopeSchema.safeParse(event);
          expect(envelopeResult.success).toBe(true);

          // Full event validation (envelope + typed payload)
          const fullSchema = fullEventSchemaByStep[step];
          const fullResult = fullSchema.safeParse(event);
          expect(fullResult.success).toBe(true);

          // Payload-only validation
          const payloadSchema = payloadSchemaByStep[step];
          const payloadResult = payloadSchema.safeParse(event.payload);
          expect(payloadResult.success).toBe(true);

          // validateStepEvent should not throw
          expect(() => validateStepEvent(event, step)).not.toThrow();

          // safeValidateStepEvent should return success
          const safeResult = safeValidateStepEvent(event, step);
          expect(safeResult.success).toBe(true);
        }),
        { numRuns: 100 },
      );
    });
  }

  // -----------------------------------------------------------------------
  // Sub-property: Valid events have correct envelope fields
  // -----------------------------------------------------------------------

  it('valid events always have correct eventType, ingestionId (UUID), stepNumber (1-7), and ISO 8601 timestamp', async () => {
    /**
     * **Validates: Requirements 8.2**
     */
    const arbStep = fc.integer({ min: 1, max: 7 });

    await fc.assert(
      fc.asyncProperty(arbStep, async (step) => {
        const event = await fc.sample(arbValidEvent(step), 1)[0];

        expect(event.eventType).toBe(eventTypeByStep[step]);
        expect(typeof event.ingestionId).toBe('string');
        expect(event.stepNumber).toBe(step);
        expect(typeof event.timestamp).toBe('string');
        expect(new Date(event.timestamp as string).getTime()).not.toBeNaN();
      }),
      { numRuns: 50 },
    );
  });

  // -----------------------------------------------------------------------
  // Sub-property: Invalid events fail validation
  // -----------------------------------------------------------------------

  it('events with missing envelope fields fail validation', async () => {
    /**
     * **Validates: Requirements 8.2**
     *
     * Generate events with missing required envelope fields and verify
     * they fail validation.
     */
    const arbStep = fc.integer({ min: 1, max: 7 });
    const arbFieldToRemove = fc.constantFrom(
      'eventType',
      'ingestionId',
      'stepNumber',
      'timestamp',
      'payload',
    );

    await fc.assert(
      fc.asyncProperty(arbStep, arbFieldToRemove, async (step, field) => {
        const validEvent = fc.sample(arbValidEvent(step), 1)[0];
        const invalidEvent = { ...validEvent };
        delete (invalidEvent as Record<string, unknown>)[field];

        const result = safeValidateStepEvent(invalidEvent, step);
        expect(result.success).toBe(false);
      }),
      { numRuns: 50 },
    );
  });

  it('events with wrong eventType for the step fail validation', async () => {
    /**
     * **Validates: Requirements 8.2**
     */
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 7 }),
        async (step) => {
          const validEvent = fc.sample(arbValidEvent(step), 1)[0];
          // Pick a different event type
          const wrongStep = step === 7 ? 1 : step + 1;
          const wrongEvent = {
            ...validEvent,
            eventType: eventTypeByStep[wrongStep],
          };

          const result = safeValidateStepEvent(wrongEvent, step);
          expect(result.success).toBe(false);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('events with invalid ingestionId (not UUID) fail validation', async () => {
    /**
     * **Validates: Requirements 8.2**
     */
    const arbBadId = fc.constantFrom('not-a-uuid', '12345', '', 'abc');

    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 7 }),
        arbBadId,
        async (step, badId) => {
          const validEvent = fc.sample(arbValidEvent(step), 1)[0];
          const invalidEvent = { ...validEvent, ingestionId: badId };

          const result = safeValidateStepEvent(invalidEvent, step);
          expect(result.success).toBe(false);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('events with wrong stepNumber fail validation', async () => {
    /**
     * **Validates: Requirements 8.2**
     */
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 7 }),
        async (step) => {
          const validEvent = fc.sample(arbValidEvent(step), 1)[0];
          const wrongStep = step === 7 ? 1 : step + 1;
          const invalidEvent = { ...validEvent, stepNumber: wrongStep };

          const result = safeValidateStepEvent(invalidEvent, step);
          expect(result.success).toBe(false);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('events with empty payload object fail typed payload validation', async () => {
    /**
     * **Validates: Requirements 1.10, 2.7, 3.8, 4.7, 5.4, 6.5, 7.7**
     */
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 7 }),
        async (step) => {
          const validEvent = fc.sample(arbValidEvent(step), 1)[0];
          const invalidEvent = { ...validEvent, payload: {} };

          const result = safeValidateStepEvent(invalidEvent, step);
          expect(result.success).toBe(false);
        },
      ),
      { numRuns: 50 },
    );
  });
});
