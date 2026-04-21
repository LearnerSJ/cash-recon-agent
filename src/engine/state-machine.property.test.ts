import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { PipelineStateEnum } from '../types/index.js';
import { isValidTransition, VALID_TRANSITIONS } from './state-machine.js';

/**
 * **Property 24: Sequential step execution enforcement**
 *
 * *For any* pipeline state, the state machine SHALL only allow transitioning
 * to the next step in sequence (1→2→3→4→5→6→7). Attempting to execute a step
 * out of order SHALL be rejected.
 *
 * **Validates: Requirements 8.1, 11.2, 11.3**
 */
describe('Property 24: Sequential step execution enforcement', () => {
  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /** Extract step number from a state enum value. Returns 0 for non-step states. */
  function stepOf(state: PipelineStateEnum): number {
    const m = state.match(/^STEP(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }

  /** All STEP{N}_COMPLETED states in order. */
  const completedStates = [
    PipelineStateEnum.STEP1_COMPLETED,
    PipelineStateEnum.STEP2_COMPLETED,
    PipelineStateEnum.STEP3_COMPLETED,
    PipelineStateEnum.STEP4_COMPLETED,
    PipelineStateEnum.STEP5_COMPLETED,
    PipelineStateEnum.STEP6_COMPLETED,
    PipelineStateEnum.STEP7_COMPLETED,
  ];

  /** All STEP{N}_EXECUTING states in order. */
  const executingStates = [
    PipelineStateEnum.STEP1_EXECUTING,
    PipelineStateEnum.STEP2_EXECUTING,
    PipelineStateEnum.STEP3_EXECUTING,
    PipelineStateEnum.STEP4_EXECUTING,
    PipelineStateEnum.STEP5_EXECUTING,
    PipelineStateEnum.STEP6_EXECUTING,
    PipelineStateEnum.STEP7_EXECUTING,
  ];

  /** All pipeline state enum values. */
  const allStates = Object.values(PipelineStateEnum) as PipelineStateEnum[];

  /** Arbitrary that picks any PipelineStateEnum value. */
  const arbState = fc.constantFrom(...allStates);

  // ---------------------------------------------------------------------------
  // Property: STEP{N}_COMPLETED can only advance to STEP{N+1}_EXECUTING
  // ---------------------------------------------------------------------------

  it('STEP{N}_COMPLETED (N < 7) only transitions to STEP{N+1}_EXECUTING', () => {
    /**
     * **Validates: Requirements 8.1, 11.2**
     *
     * For steps 1–6, the COMPLETED state must transition exclusively to the
     * next step's EXECUTING state, enforcing strict sequential order.
     */
    const stepsOneToSix = completedStates.slice(0, 6); // STEP1..STEP6_COMPLETED

    fc.assert(
      fc.property(
        fc.constantFrom(...stepsOneToSix),
        arbState,
        (completedState, targetState) => {
          const n = stepOf(completedState);
          const expectedNext = executingStates[n]; // STEP{N+1}_EXECUTING

          if (targetState === expectedNext) {
            // The only valid forward transition
            expect(isValidTransition(completedState, targetState)).toBe(true);
          } else {
            // Every other target must be rejected
            expect(isValidTransition(completedState, targetState)).toBe(false);
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: Out-of-order step execution is rejected
  // ---------------------------------------------------------------------------

  it('skipping steps is rejected (STEP{N}_COMPLETED cannot reach STEP{M}_EXECUTING where M ≠ N+1)', () => {
    /**
     * **Validates: Requirements 8.1, 11.2**
     *
     * For any completed step N and any executing step M where M ≠ N+1,
     * the transition must be invalid.
     */
    fc.assert(
      fc.property(
        fc.constantFrom(...completedStates),
        fc.constantFrom(...executingStates),
        (completedState, executingState) => {
          const n = stepOf(completedState);
          const m = stepOf(executingState);

          if (m === n + 1) {
            // Valid sequential transition
            expect(isValidTransition(completedState, executingState)).toBe(true);
          } else {
            // Out-of-order — must be rejected
            expect(isValidTransition(completedState, executingState)).toBe(false);
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: FILE_RECEIVED can only reach STEP1_EXECUTING
  // ---------------------------------------------------------------------------

  it('FILE_RECEIVED only transitions to STEP1_EXECUTING', () => {
    /**
     * **Validates: Requirements 8.1, 11.2**
     *
     * The initial state must only allow entering Step 1.
     */
    fc.assert(
      fc.property(arbState, (target) => {
        if (target === PipelineStateEnum.STEP1_EXECUTING) {
          expect(
            isValidTransition(PipelineStateEnum.FILE_RECEIVED, target),
          ).toBe(true);
        } else {
          expect(
            isValidTransition(PipelineStateEnum.FILE_RECEIVED, target),
          ).toBe(false);
        }
      }),
      { numRuns: 200 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: STEP7_COMPLETED can only reach DRAFT_PRODUCED
  // ---------------------------------------------------------------------------

  it('STEP7_COMPLETED only transitions to DRAFT_PRODUCED', () => {
    /**
     * **Validates: Requirements 8.1, 11.2**
     */
    fc.assert(
      fc.property(arbState, (target) => {
        if (target === PipelineStateEnum.DRAFT_PRODUCED) {
          expect(
            isValidTransition(PipelineStateEnum.STEP7_COMPLETED, target),
          ).toBe(true);
        } else {
          expect(
            isValidTransition(PipelineStateEnum.STEP7_COMPLETED, target),
          ).toBe(false);
        }
      }),
      { numRuns: 200 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: Terminal states have no outgoing transitions
  // ---------------------------------------------------------------------------

  it('terminal states (PIPELINE_REJECTED, DRAFT_PRODUCED) have no outgoing transitions', () => {
    /**
     * **Validates: Requirements 11.2, 11.3**
     */
    const terminalStates = [
      PipelineStateEnum.PIPELINE_REJECTED,
      PipelineStateEnum.DRAFT_PRODUCED,
    ];

    fc.assert(
      fc.property(
        fc.constantFrom(...terminalStates),
        arbState,
        (terminal, target) => {
          expect(isValidTransition(terminal, target)).toBe(false);
        },
      ),
      { numRuns: 200 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: Every allowed transition is explicitly defined
  // ---------------------------------------------------------------------------

  it('every transition in VALID_TRANSITIONS is the only allowed transition from that state', () => {
    /**
     * **Validates: Requirements 11.2, 11.3**
     *
     * For any state, the set of allowed targets in VALID_TRANSITIONS is
     * exhaustive — no transition outside that set is accepted.
     */
    fc.assert(
      fc.property(arbState, arbState, (from, to) => {
        const allowedSet = VALID_TRANSITIONS.get(from);
        const expectedValid = allowedSet !== undefined && allowedSet.has(to);
        expect(isValidTransition(from, to)).toBe(expectedValid);
      }),
      { numRuns: 1000 },
    );
  });
});
