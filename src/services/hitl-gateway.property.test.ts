import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { GateType, HITLAction, PipelineStateEnum } from '../types/index.js';
import type { PipelineState } from '../types/index.js';

// ---------------------------------------------------------------------------
// In-memory stores for mocks
// ---------------------------------------------------------------------------

const auditStore: Array<Record<string, unknown>> = [];
let resumedSteps: Array<{ ingestionId: string; stepNumber: number }> = [];

vi.mock('./audit-logger.js', () => ({
  logHumanIntervention: vi.fn(
    async (
      ingestionId: string,
      stepNumber: number,
      operatorId: string,
      decision: string,
      reason: string,
    ) => {
      auditStore.push({ ingestionId, stepNumber, operatorId, decision, reason });
    },
  ),
}));

vi.mock('../engine/orchestrator.js', () => ({
  resumeAfterGateResolution: vi.fn(
    async (ingestionId: string, stepNumber: number) => {
      resumedSteps.push({ ingestionId, stepNumber });
    },
  ),
}));

import {
  generateHITLTPayload,
  resolveHITLT,
  generateHITLRPayload,
  resolveHITLR,
} from './hitl-gateway.js';

// ---------------------------------------------------------------------------
// Shared arbitraries
// ---------------------------------------------------------------------------

const arbIngestionId = fc
  .hexaString({ minLength: 8, maxLength: 8 })
  .map((h) => `ing-${h}`);

const arbStepNumber = fc.integer({ min: 1, max: 7 });

const arbMicroStep = fc
  .tuple(fc.integer({ min: 1, max: 7 }), fc.integer({ min: 1, max: 8 }))
  .map(([s, m]) => `${s}.${m}`);

const arbConfidenceScore = fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true });

const arbSuggestedAction = fc.constantFrom(
  HITLAction.APPROVE,
  HITLAction.EDIT,
  HITLAction.REJECT,
);

const arbSummary = fc.string({ minLength: 1, maxLength: 50 });

const arbEvidenceItem = fc.record({
  type: fc.string({ minLength: 1, maxLength: 20 }),
  description: fc.string({ minLength: 1, maxLength: 50 }),
});

const arbEvidence = fc.array(arbEvidenceItem, { minLength: 1, maxLength: 5 });

const arbOperatorId = fc
  .hexaString({ minLength: 4, maxLength: 4 })
  .map((h) => `op-${h}`);

const arbReason = fc.string({ minLength: 1, maxLength: 50 });

const arbTriggerReason = fc.string({ minLength: 1, maxLength: 50 });

// ---------------------------------------------------------------------------
// Property 27: HITL-T payload contract
// ---------------------------------------------------------------------------

/**
 * **Property 27: HITL-T payload contract**
 *
 * *For any* Gate B trigger in any step, the generated HITL-T payload SHALL
 * contain a recommendation with a summary and suggested action, a confidence
 * score in [0.0, 1.0], a non-empty evidence array, and the available actions
 * [APPROVE, EDIT, REJECT].
 *
 * **Validates: Requirements 13.1, 13.2, 13.3, 13.4**
 */
describe('Property 27: HITL-T payload contract', () => {
  it('every HITL-T payload contains recommendation, confidence, evidence, and available actions', () => {
    fc.assert(
      fc.property(
        arbIngestionId,
        arbStepNumber,
        arbMicroStep,
        arbSummary,
        arbSuggestedAction,
        arbConfidenceScore,
        arbEvidence,
        (ingestionId, stepNumber, microStep, summary, suggestedAction, confidenceScore, evidence) => {
          const payload = generateHITLTPayload(
            ingestionId,
            stepNumber,
            microStep,
            { summary, suggestedAction },
            confidenceScore,
            evidence,
          );

          // Req 13.1: recommendation with summary and suggested action
          expect(payload.recommendation).toBeDefined();
          expect(typeof payload.recommendation.summary).toBe('string');
          expect(payload.recommendation.summary).toBe(summary);
          expect(payload.recommendation.suggestedAction).toBe(suggestedAction);

          // Req 13.2: confidence score in [0.0, 1.0]
          expect(payload.confidenceScore).toBeGreaterThanOrEqual(0.0);
          expect(payload.confidenceScore).toBeLessThanOrEqual(1.0);

          // Req 13.3: non-empty evidence array
          expect(Array.isArray(payload.evidence)).toBe(true);
          expect(payload.evidence.length).toBeGreaterThan(0);
          for (const item of payload.evidence) {
            expect(typeof item.type).toBe('string');
            expect(typeof item.description).toBe('string');
          }

          // Req 13.4: available actions are [APPROVE, EDIT, REJECT]
          expect(payload.availableActions).toEqual([
            HITLAction.APPROVE,
            HITLAction.EDIT,
            HITLAction.REJECT,
          ]);

          // Gate type is always GATE_B
          expect(payload.gateType).toBe(GateType.GATE_B);

          // Structural fields
          expect(payload.ingestionId).toBe(ingestionId);
          expect(payload.stepNumber).toBe(stepNumber);
          expect(payload.microStep).toBe(microStep);
          expect(payload.createdAt).toBeDefined();
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 28: HITL-R payload contract
// ---------------------------------------------------------------------------

/**
 * **Property 28: HITL-R payload contract**
 *
 * *For any* Gate A trigger in any step, the generated HITL-R payload SHALL
 * contain context data (trigger reason and affected data) and SHALL NOT
 * contain a recommendation or suggested action.
 *
 * **Validates: Requirements 14.1, 14.2**
 */
describe('Property 28: HITL-R payload contract', () => {
  it('every HITL-R payload contains context but no recommendation', () => {
    fc.assert(
      fc.property(
        arbIngestionId,
        arbStepNumber,
        arbMicroStep,
        arbTriggerReason,
        (ingestionId, stepNumber, microStep, triggerReason) => {
          const payload = generateHITLRPayload(
            ingestionId,
            stepNumber,
            microStep,
            { triggerReason, affectedData: { key: 'value' } },
          );

          // Req 14.1: NO recommendation
          expect((payload as Record<string, unknown>)['recommendation']).toBeUndefined();
          expect((payload as Record<string, unknown>)['suggestedAction']).toBeUndefined();
          expect((payload as Record<string, unknown>)['confidenceScore']).toBeUndefined();
          expect((payload as Record<string, unknown>)['availableActions']).toBeUndefined();

          // Req 14.2: context with trigger reason
          expect(payload.context).toBeDefined();
          expect(typeof payload.context.triggerReason).toBe('string');
          expect(payload.context.triggerReason).toBe(triggerReason);

          // Gate type is always GATE_A
          expect(payload.gateType).toBe(GateType.GATE_A);

          // Structural fields
          expect(payload.ingestionId).toBe(ingestionId);
          expect(payload.stepNumber).toBe(stepNumber);
          expect(payload.microStep).toBe(microStep);
          expect(payload.createdAt).toBeDefined();
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 29: Pipeline resumes from halted step after gate resolution
// ---------------------------------------------------------------------------

/**
 * **Property 29: Pipeline resumes from halted step after gate resolution**
 *
 * *For any* pipeline halted or paused at step N due to a gate trigger,
 * after human resolution, the pipeline SHALL resume execution from step N
 * without re-executing any prior steps (1 through N-1).
 *
 * **Validates: Requirements 11.5, 14.4**
 */
describe('Property 29: Pipeline resumes from halted step after gate resolution', () => {
  beforeEach(() => {
    auditStore.length = 0;
    resumedSteps = [];
    vi.clearAllMocks();
  });

  it('HITL-T resolution resumes pipeline from the exact halted step', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbIngestionId,
        arbStepNumber,
        arbSuggestedAction,
        arbOperatorId,
        arbReason,
        async (ingestionId, stepNumber, action, operatorId, reason) => {
          resumedSteps = [];

          await resolveHITLT(ingestionId, stepNumber, action, operatorId, undefined, reason);

          // Pipeline resumed exactly once, at the correct step
          expect(resumedSteps).toHaveLength(1);
          expect(resumedSteps[0].ingestionId).toBe(ingestionId);
          expect(resumedSteps[0].stepNumber).toBe(stepNumber);

          // Decision was logged
          const logged = auditStore.filter(
            (e) => e.ingestionId === ingestionId && e.stepNumber === stepNumber,
          );
          expect(logged.length).toBeGreaterThanOrEqual(1);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('HITL-R resolution resumes pipeline from the exact halted step', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbIngestionId,
        arbStepNumber,
        fc.string({ minLength: 1, maxLength: 20 }),
        arbReason,
        arbOperatorId,
        async (ingestionId, stepNumber, action, reason, operatorId) => {
          resumedSteps = [];

          await resolveHITLR(ingestionId, stepNumber, action, reason, operatorId);

          // Pipeline resumed exactly once, at the correct step
          expect(resumedSteps).toHaveLength(1);
          expect(resumedSteps[0].ingestionId).toBe(ingestionId);
          expect(resumedSteps[0].stepNumber).toBe(stepNumber);

          // Decision was logged with the mandatory reason
          const logged = auditStore.filter(
            (e) => e.ingestionId === ingestionId && e.stepNumber === stepNumber,
          );
          expect(logged.length).toBeGreaterThanOrEqual(1);
          const entry = logged[logged.length - 1];
          expect(entry.reason).toBe(reason);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('resolution never triggers re-execution of prior steps', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbIngestionId,
        arbStepNumber,
        arbOperatorId,
        arbReason,
        async (ingestionId, stepNumber, operatorId, reason) => {
          resumedSteps = [];

          await resolveHITLR(ingestionId, stepNumber, 'RETRY', reason, operatorId);

          // Only the halted step is resumed — no prior steps
          for (const resumed of resumedSteps) {
            expect(resumed.stepNumber).toBe(stepNumber);
            expect(resumed.stepNumber).not.toBeLessThan(stepNumber);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
