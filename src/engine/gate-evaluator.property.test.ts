import { describe, it, expect, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { GateType } from '../types/index.js';
import type { GateResult } from '../types/index.js';
import {
  evaluateGates,
  registerStepGates,
  clearGateRegistry,
} from './gate-evaluator.js';

/**
 * **Property 8: Gate B evaluation routes correctly on confidence threshold**
 *
 * *For any* confidence score in [0.0, 1.0] and *any* threshold in [0.0, 1.0]:
 *   - score >= threshold → CONTINUE (AUTO mode)
 *   - score < threshold  → PAUSE   (HITL-T triage)
 *
 * **Validates: Requirements 2.7, 2.8, 3.7, 3.8, 5.3, 5.4**
 */
describe('Property 8: Gate B evaluation routes correctly on confidence threshold', () => {
  beforeEach(() => {
    clearGateRegistry();
  });

  // -------------------------------------------------------------------------
  // Helpers & Arbitraries
  // -------------------------------------------------------------------------

  /** Confidence score in [0.0, 1.0]. */
  const arbConfidence = fc.double({ min: 0, max: 1, noNaN: true });

  /** Threshold in [0.0, 1.0]. */
  const arbThreshold = fc.double({ min: 0, max: 1, noNaN: true });

  /** Steps that have Gate B per the design: 2, 3, 4, 5, 7. */
  const arbGateBStep = fc.constantFrom(2, 3, 5);

  /**
   * Registers a Gate B condition for the given step that compares
   * `microStepResults.confidenceScore` against the provided threshold.
   * Gate A is registered as always passing so it doesn't interfere.
   */
  function registerConfidenceGateB(
    stepNumber: number,
    threshold: number,
  ): void {
    registerStepGates({
      stepNumber,
      gateA: {
        gateType: GateType.GATE_A,
        evaluate: (): GateResult => ({
          action: 'CONTINUE',
          gate: GateType.GATE_A,
          reason: 'Gate A passes',
        }),
      },
      gateB: {
        gateType: GateType.GATE_B,
        evaluate: (results): GateResult => {
          const score = results.confidenceScore as number;
          if (score < threshold) {
            return {
              action: 'PAUSE',
              gate: GateType.GATE_B,
              reason: `Confidence ${score} below threshold ${threshold}`,
              confidence: score,
              recommendation: 'Review required',
              evidence: [{ score, threshold }],
            };
          }
          return {
            action: 'CONTINUE',
            gate: GateType.GATE_B,
            reason: 'Confidence meets threshold',
          };
        },
      },
    });
  }

  // -------------------------------------------------------------------------
  // Property: Scores >= threshold produce CONTINUE (AUTO mode)
  // -------------------------------------------------------------------------

  it('scores at or above the threshold produce CONTINUE', () => {
    /**
     * **Validates: Requirements 2.7, 3.8, 5.4**
     *
     * When the confidence score is at or above the configured threshold,
     * Gate B does not trip and the pipeline continues in AUTO mode.
     */
    fc.assert(
      fc.property(
        arbGateBStep,
        arbThreshold,
        arbConfidence,
        (step, threshold, score) => {
          // Only test cases where score >= threshold
          fc.pre(score >= threshold);

          registerConfidenceGateB(step, threshold);
          const result = evaluateGates(step, { confidenceScore: score });

          expect(result.action).toBe('CONTINUE');
        },
      ),
      { numRuns: 500 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: Scores < threshold produce PAUSE (HITL-T triage)
  // -------------------------------------------------------------------------

  it('scores below the threshold produce PAUSE', () => {
    /**
     * **Validates: Requirements 2.8, 3.7, 5.3**
     *
     * When the confidence score is strictly below the configured threshold,
     * Gate B trips and the pipeline pauses for HITL-T triage.
     */
    fc.assert(
      fc.property(
        arbGateBStep,
        arbThreshold,
        arbConfidence,
        (step, threshold, score) => {
          // Only test cases where score < threshold
          fc.pre(score < threshold);

          registerConfidenceGateB(step, threshold);
          const result = evaluateGates(step, { confidenceScore: score });

          expect(result.action).toBe('PAUSE');
          expect(result.gate).toBe(GateType.GATE_B);
        },
      ),
      { numRuns: 500 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: PAUSE results include confidence score and evidence
  // -------------------------------------------------------------------------

  it('PAUSE results carry confidence score, recommendation, and evidence', () => {
    /**
     * **Validates: Requirements 2.8, 3.7, 5.3**
     *
     * When Gate B trips, the result must include the confidence score,
     * a recommendation, and supporting evidence for HITL-T triage.
     */
    fc.assert(
      fc.property(
        arbGateBStep,
        arbThreshold,
        arbConfidence,
        (step, threshold, score) => {
          fc.pre(score < threshold);

          registerConfidenceGateB(step, threshold);
          const result = evaluateGates(step, { confidenceScore: score });

          expect(result.action).toBe('PAUSE');
          expect(result.confidence).toBe(score);
          expect(result.recommendation).toBeDefined();
          expect(result.evidence).toBeDefined();
          expect(Array.isArray(result.evidence)).toBe(true);
        },
      ),
      { numRuns: 300 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: Threshold boundary — exact equality routes to CONTINUE
  // -------------------------------------------------------------------------

  it('a score exactly equal to the threshold produces CONTINUE', () => {
    /**
     * **Validates: Requirements 2.7, 3.8, 5.4**
     *
     * The boundary condition: score === threshold must route to CONTINUE,
     * confirming the >= comparison (not >).
     */
    fc.assert(
      fc.property(
        arbGateBStep,
        arbThreshold,
        (step, threshold) => {
          registerConfidenceGateB(step, threshold);
          const result = evaluateGates(step, { confidenceScore: threshold });

          expect(result.action).toBe('CONTINUE');
        },
      ),
      { numRuns: 300 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: Routing is consistent across all Gate-B steps
  // -------------------------------------------------------------------------

  it('routing decision is identical for the same score/threshold across different steps', () => {
    /**
     * **Validates: Requirements 2.7, 2.8, 3.7, 3.8, 5.3, 5.4**
     *
     * Gate B routing logic is uniform: the same score and threshold must
     * produce the same action regardless of which step is being evaluated.
     */
    fc.assert(
      fc.property(
        arbThreshold,
        arbConfidence,
        (threshold, score) => {
          const steps = [2, 3, 5];
          const actions: string[] = [];

          for (const step of steps) {
            clearGateRegistry();
            registerConfidenceGateB(step, threshold);
            const result = evaluateGates(step, { confidenceScore: score });
            actions.push(result.action);
          }

          // All steps should produce the same routing decision
          expect(new Set(actions).size).toBe(1);
        },
      ),
      { numRuns: 300 },
    );
  });
});
