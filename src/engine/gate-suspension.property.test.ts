import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { PipelineStateEnum, GateType } from '../types/index.js';
import { isValidTransition, VALID_TRANSITIONS } from './state-machine.js';

/**
 * **Property 26: Gate trigger suspends downstream steps**
 *
 * *For any* gate trigger (Gate A or Gate B) at step N, no step after N SHALL
 * execute until the gate condition is resolved.
 *
 * **Validates: Requirements 8.4, 9.1, 9.2**
 */
describe('Property 26: Gate trigger suspends downstream steps', () => {
  // -------------------------------------------------------------------------
  // Helpers & Arbitraries
  // -------------------------------------------------------------------------

  /** Step numbers 1–7. */
  const arbStepNumber = fc.integer({ min: 1, max: 7 });

  /** Gate type: GATE_A or GATE_B. */
  const arbGateType = fc.constantFrom(GateType.GATE_A, GateType.GATE_B);

  /** All pipeline state enum values. */
  const allStates = Object.values(PipelineStateEnum) as PipelineStateEnum[];

  /** Arbitrary that picks any PipelineStateEnum value. */
  const arbState = fc.constantFrom(...allStates);

  /** Build the gate state enum for a given step and gate type. */
  function gateState(step: number, gate: GateType): PipelineStateEnum {
    return gate === GateType.GATE_A
      ? (`STEP${step}_GATE_A_HITLR` as PipelineStateEnum)
      : (`STEP${step}_GATE_B_HITLT` as PipelineStateEnum);
  }

  /** Build the EXECUTING state for a step. */
  function executingState(step: number): PipelineStateEnum {
    return `STEP${step}_EXECUTING` as PipelineStateEnum;
  }

  /** All GATE_A and GATE_B states that exist in the state machine. */
  const allGateStates = allStates.filter(
    (s) => s.includes('GATE_A_HITLR') || s.includes('GATE_B_HITLT'),
  );

  /** Extract step number from a state. */
  function stepOf(state: PipelineStateEnum): number {
    const m = state.match(/^STEP(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }

  // -------------------------------------------------------------------------
  // Property: Gate states cannot transition to any downstream step
  // -------------------------------------------------------------------------

  it('a gate state at step N cannot transition to any STEP{M}_EXECUTING where M > N', () => {
    /**
     * **Validates: Requirements 8.4, 9.1, 9.2**
     *
     * When the pipeline is halted/paused at a gate for step N, no downstream
     * step (M > N) can begin executing. The state machine must reject all
     * such transitions.
     */
    fc.assert(
      fc.property(
        fc.constantFrom(...allGateStates),
        arbStepNumber,
        (gateStateName, targetStep) => {
          const gateStep = stepOf(gateStateName);
          const targetExec = executingState(targetStep);

          if (targetStep > gateStep) {
            // Downstream step — must be blocked
            expect(isValidTransition(gateStateName, targetExec)).toBe(false);
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: Gate states only allow resolution transitions
  // -------------------------------------------------------------------------

  it('gate states only allow transitioning back to EXECUTING or PIPELINE_REJECTED', () => {
    /**
     * **Validates: Requirements 8.4, 9.1, 9.2**
     *
     * For any gate state, the only valid outgoing transitions are:
     *   - Back to STEP{N}_EXECUTING (gate resolved, retry the step)
     *   - PIPELINE_REJECTED (human rejects — Gate A only)
     * No other state is reachable, ensuring all downstream steps are suspended.
     */
    fc.assert(
      fc.property(
        fc.constantFrom(...allGateStates),
        arbState,
        (gateStateName, target) => {
          const n = stepOf(gateStateName);
          const allowed = VALID_TRANSITIONS.get(gateStateName);
          const isAllowed = allowed !== undefined && allowed.has(target);

          if (isAllowed) {
            // Must be either back to EXECUTING for the same step, or REJECTED
            const isBackToExecuting = target === executingState(n);
            const isRejected = target === PipelineStateEnum.PIPELINE_REJECTED;
            expect(isBackToExecuting || isRejected).toBe(true);
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: Gate A (HALT) suspends downstream — HITL-R required
  // -------------------------------------------------------------------------

  it('Gate A (HALT) at any step blocks all downstream step transitions', () => {
    /**
     * **Validates: Requirements 8.4, 9.1**
     *
     * When Gate A triggers at step N, the pipeline halts and requires HITL-R
     * resolution. No step M > N can execute.
     */
    const stepsWithGateA = [1, 3, 4, 6, 7]; // per design

    fc.assert(
      fc.property(
        fc.constantFrom(...stepsWithGateA),
        fc.integer({ min: 1, max: 7 }),
        (gateStep, downstreamStep) => {
          if (downstreamStep <= gateStep) return; // only test downstream

          const halted = gateState(gateStep, GateType.GATE_A);
          const downstreamExec = executingState(downstreamStep);

          // Direct transition to downstream step must be impossible
          expect(isValidTransition(halted, downstreamExec)).toBe(false);

          // Also cannot reach downstream COMPLETED states
          const downstreamCompleted =
            `STEP${downstreamStep}_COMPLETED` as PipelineStateEnum;
          expect(isValidTransition(halted, downstreamCompleted)).toBe(false);
        },
      ),
      { numRuns: 300 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: Gate B (PAUSE) suspends downstream — HITL-T required
  // -------------------------------------------------------------------------

  it('Gate B (PAUSE) at any step blocks all downstream step transitions', () => {
    /**
     * **Validates: Requirements 8.4, 9.2**
     *
     * When Gate B triggers at step N, the pipeline pauses and requires HITL-T
     * triage. No step M > N can execute.
     */
    const stepsWithGateB = [2, 3, 4, 5, 7]; // per design

    fc.assert(
      fc.property(
        fc.constantFrom(...stepsWithGateB),
        fc.integer({ min: 1, max: 7 }),
        (gateStep, downstreamStep) => {
          if (downstreamStep <= gateStep) return; // only test downstream

          const paused = gateState(gateStep, GateType.GATE_B);
          const downstreamExec = executingState(downstreamStep);

          // Direct transition to downstream step must be impossible
          expect(isValidTransition(paused, downstreamExec)).toBe(false);

          // Also cannot reach downstream COMPLETED states
          const downstreamCompleted =
            `STEP${downstreamStep}_COMPLETED` as PipelineStateEnum;
          expect(isValidTransition(paused, downstreamCompleted)).toBe(false);
        },
      ),
      { numRuns: 300 },
    );
  });

  // -------------------------------------------------------------------------
  // Property: Gate resolution is the only path to resume
  // -------------------------------------------------------------------------

  it('the only path from a gate state to a downstream step passes through EXECUTING for the same step', () => {
    /**
     * **Validates: Requirements 8.4, 9.1, 9.2**
     *
     * For any gate state at step N, the only valid transition that can
     * eventually lead to downstream execution is back to STEP{N}_EXECUTING.
     * This ensures the gate condition must be resolved first.
     */
    fc.assert(
      fc.property(
        fc.constantFrom(...allGateStates),
        (gateStateName) => {
          const n = stepOf(gateStateName);
          const allowed = VALID_TRANSITIONS.get(gateStateName);

          if (!allowed || allowed.size === 0) return;

          // Every allowed target must be either STEP{N}_EXECUTING or PIPELINE_REJECTED
          for (const target of allowed) {
            const isResolution = target === executingState(n);
            const isRejection = target === PipelineStateEnum.PIPELINE_REJECTED;
            expect(
              isResolution || isRejection,
              `Gate state ${gateStateName} should not transition to ${target}`,
            ).toBe(true);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
