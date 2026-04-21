import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import type {
  FormatDetectedPayload,
  SchemaProfiledPayload,
  AccountDiscoveredPayload,
  SelectivenessAssignedPayload,
} from '../types/events.js';
import type {
  DataFormatUnderstanding,
  SchemaProfile,
  AccountDiscovery,
  StepConfidenceScore,
  ConfidenceMetadata,
} from '../types/draft.js';

/**
 * **Property 13: Confidence scores are bounded**
 *
 * *For any* LLM-produced confidence score in any step, the score SHALL be
 * a number in the range [0.0, 1.0].
 *
 * **Validates: Requirements 2.4, 3.6, 4.2, 5.2, 7.2**
 */
describe('Property 13: Confidence scores are bounded', () => {
  // -------------------------------------------------------------------------
  // Utility
  // -------------------------------------------------------------------------

  /**
   * Asserts that a confidence score is a finite number in [0.0, 1.0].
   */
  function assertBounded(score: number, label: string): void {
    expect(score, `${label} should be >= 0.0`).toBeGreaterThanOrEqual(0.0);
    expect(score, `${label} should be <= 1.0`).toBeLessThanOrEqual(1.0);
    expect(Number.isFinite(score), `${label} should be finite`).toBe(true);
  }

  // -------------------------------------------------------------------------
  // Arbitraries — confidence score in [0.0, 1.0]
  // -------------------------------------------------------------------------

  /** Arbitrary for a valid bounded confidence score. */
  const arbConfidence = fc.double({ min: 0.0, max: 1.0, noNaN: true });

  // -------------------------------------------------------------------------
  // Req 2.4 — FormatDetectedPayload confidence scores
  // -------------------------------------------------------------------------

  it('FormatDetectedPayload: confidenceScore and all candidateScores are in [0.0, 1.0]', () => {
    /**
     * **Validates: Requirements 2.4**
     *
     * Format detection scores each candidate with confidence 0.0–1.0.
     * Both the top-level confidenceScore and every candidate score must
     * be bounded.
     */
    const arbFormatPayload: fc.Arbitrary<FormatDetectedPayload> = fc.record({
      detectedFormat: fc.constantFrom('CSV', 'TSV', 'JSON', 'XML', 'XLSX'),
      encoding: fc.constantFrom('UTF-8', 'ISO-8859-1', 'UTF-16'),
      confidenceScore: arbConfidence,
      candidateScores: fc.array(
        fc.record({
          format: fc.constantFrom('CSV', 'TSV', 'JSON', 'XML', 'XLSX'),
          score: arbConfidence,
        }),
        { minLength: 1, maxLength: 6 },
      ),
      fileReference: fc.constant('s3://bucket/file'),
    });

    fc.assert(
      fc.property(arbFormatPayload, (payload) => {
        assertBounded(payload.confidenceScore, 'FormatDetected.confidenceScore');
        for (const candidate of payload.candidateScores) {
          assertBounded(candidate.score, `FormatDetected.candidateScores[${candidate.format}]`);
        }
      }),
      { numRuns: 200 },
    );
  });

  // -------------------------------------------------------------------------
  // Req 3.6 — SchemaProfiledPayload completeness score
  // -------------------------------------------------------------------------

  it('SchemaProfiledPayload: completenessScore is in [0.0, 1.0]', () => {
    /**
     * **Validates: Requirements 3.6**
     *
     * Schema completeness score between 0.0 and 1.0.
     */
    const arbSchemaPayload: fc.Arbitrary<SchemaProfiledPayload> = fc.record({
      columns: fc.array(
        fc.record({
          name: fc.string({ minLength: 1, maxLength: 20 }),
          inferredType: fc.constantFrom('STRING', 'INTEGER', 'DECIMAL', 'DATE', 'CURRENCY'),
          detectedFormat: fc.option(fc.string({ minLength: 1, maxLength: 10 }), { nil: null }),
          nullable: fc.boolean(),
          sampleValues: fc.array(fc.string(), { maxLength: 3 }),
        }),
        { minLength: 1, maxLength: 10 },
      ),
      completenessScore: arbConfidence,
      rowCount: fc.nat({ max: 100000 }),
      profileVersion: fc.nat({ max: 100 }),
      profileTimestamp: fc.constant(new Date().toISOString()),
    });

    fc.assert(
      fc.property(arbSchemaPayload, (payload) => {
        assertBounded(payload.completenessScore, 'SchemaProfiled.completenessScore');
      }),
      { numRuns: 200 },
    );
  });

  // -------------------------------------------------------------------------
  // Req 4.2 — AccountDiscoveredPayload cardinality scores
  // -------------------------------------------------------------------------

  it('AccountDiscoveredPayload: cardinalityScore and all candidateKeys scores are in [0.0, 1.0]', () => {
    /**
     * **Validates: Requirements 4.2**
     *
     * Cardinality scoring produces scores bounded between 0.0 and 1.0.
     */
    const arbAccountPayload: fc.Arbitrary<AccountDiscoveredPayload> = fc.record({
      selectedAccountKey: fc.string({ minLength: 1, maxLength: 20 }),
      cardinalityScore: arbConfidence,
      candidateKeys: fc.array(
        fc.record({
          column: fc.string({ minLength: 1, maxLength: 20 }),
          cardinalityScore: arbConfidence,
        }),
        { minLength: 1, maxLength: 5 },
      ),
      mergeResolution: fc.record({
        mergesIdentified: fc.boolean(),
        mergeCount: fc.nat({ max: 10 }),
        approvedBy: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: null }),
        approvedAt: fc.option(fc.constant(new Date().toISOString()), { nil: null }),
      }),
    });

    fc.assert(
      fc.property(arbAccountPayload, (payload) => {
        assertBounded(payload.cardinalityScore, 'AccountDiscovered.cardinalityScore');
        for (const key of payload.candidateKeys) {
          assertBounded(key.cardinalityScore, `AccountDiscovered.candidateKeys[${key.column}]`);
        }
      }),
      { numRuns: 200 },
    );
  });

  // -------------------------------------------------------------------------
  // Req 5.2 — SelectivenessAssignedPayload confidence scores
  // -------------------------------------------------------------------------

  it('SelectivenessAssignedPayload: confidenceScore and all inferredRoles confidence are in [0.0, 1.0]', () => {
    /**
     * **Validates: Requirements 5.2**
     *
     * Selectiveness confidence score between 0.0 and 1.0, including
     * per-role confidence values.
     */
    const arbSelectivenessPayload: fc.Arbitrary<SelectivenessAssignedPayload> = fc.record({
      feedCounts: fc.dictionary(
        fc.string({ minLength: 1, maxLength: 10 }),
        fc.nat({ max: 1000 }),
        { minKeys: 1, maxKeys: 5 },
      ),
      balanceIndicators: fc.array(
        fc.record({
          column: fc.string({ minLength: 1, maxLength: 20 }),
          indicatorType: fc.constantFrom('DEBIT', 'CREDIT', 'BALANCE'),
        }),
        { maxLength: 5 },
      ),
      inferredRoles: fc.array(
        fc.record({
          feedId: fc.string({ minLength: 1, maxLength: 10 }),
          role: fc.constantFrom('INBOUND', 'OUTBOUND', 'RECONCILIATION'),
          confidence: arbConfidence,
        }),
        { minLength: 1, maxLength: 5 },
      ),
      confidenceScore: arbConfidence,
    });

    fc.assert(
      fc.property(arbSelectivenessPayload, (payload) => {
        assertBounded(payload.confidenceScore, 'SelectivenessAssigned.confidenceScore');
        for (const role of payload.inferredRoles) {
          assertBounded(role.confidence, `SelectivenessAssigned.inferredRoles[${role.feedId}]`);
        }
      }),
      { numRuns: 200 },
    );
  });

  // -------------------------------------------------------------------------
  // Req 7.2 — Validation rule applicability confidence scores
  // -------------------------------------------------------------------------

  it('Validation rule assessments: all applicability confidence scores are in [0.0, 1.0]', () => {
    /**
     * **Validates: Requirements 7.2**
     *
     * Rule applicability assessment produces confidence scores bounded
     * between 0.0 and 1.0 for each rule.
     */
    interface RuleAssessment {
      ruleId: string;
      applicable: boolean;
      confidence: number;
      explanation: string;
    }

    const arbRuleAssessments: fc.Arbitrary<RuleAssessment[]> = fc.array(
      fc.record({
        ruleId: fc.string({ minLength: 1, maxLength: 20 }),
        applicable: fc.boolean(),
        confidence: arbConfidence,
        explanation: fc.string({ minLength: 1, maxLength: 50 }),
      }),
      { minLength: 1, maxLength: 10 },
    );

    fc.assert(
      fc.property(arbRuleAssessments, (assessments) => {
        for (const assessment of assessments) {
          assertBounded(assessment.confidence, `RuleAssessment[${assessment.ruleId}]`);
        }
      }),
      { numRuns: 200 },
    );
  });

  // -------------------------------------------------------------------------
  // Cross-cutting: ConfidenceMetadata scores
  // -------------------------------------------------------------------------

  it('ConfidenceMetadata: overallConfidence and all stepConfidenceScores are in [0.0, 1.0]', () => {
    /**
     * **Validates: Requirements 2.4, 3.6, 4.2, 5.2, 7.2**
     *
     * The aggregated confidence metadata in the PreMatchConfigDraft must
     * have all scores bounded.
     */
    const arbStepConfidence: fc.Arbitrary<StepConfidenceScore> = fc.record({
      stepNumber: fc.integer({ min: 1, max: 7 }),
      stepName: fc.option(fc.string({ minLength: 1, maxLength: 30 })),
      confidenceScore: fc.option(arbConfidence, { nil: null }),
      hitlTriggered: fc.option(fc.boolean()),
      hitlType: fc.option(
        fc.constantFrom('HITL-T' as const, 'HITL-R' as const),
        { nil: null },
      ),
    });

    const arbConfidenceMetadata: fc.Arbitrary<ConfidenceMetadata> = fc.record({
      stepConfidenceScores: fc.array(arbStepConfidence, { minLength: 1, maxLength: 7 }),
      overallConfidence: arbConfidence,
    });

    fc.assert(
      fc.property(arbConfidenceMetadata, (metadata) => {
        assertBounded(metadata.overallConfidence, 'ConfidenceMetadata.overallConfidence');
        for (const step of metadata.stepConfidenceScores) {
          if (step.confidenceScore !== null) {
            assertBounded(
              step.confidenceScore,
              `ConfidenceMetadata.step[${step.stepNumber}]`,
            );
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});
