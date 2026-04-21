import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { PipelineStateEnum, ExecutionMode } from '../types/enums.js';
import type { PipelineState } from '../types/pipeline.js';
import {
  buildStepProgressViewModel,
  deriveStepStatusIcon,
  deriveExecutionMode,
  extractStepNumber,
} from './step-progress-view.js';

/**
 * **Property 31: Step Progress View reflects pipeline state**
 *
 * *For any* pipeline state, the Step Progress View SHALL highlight the correct
 * current step and display the correct execution mode badge (AUTO, HITL-T, or
 * HITL-R) for each step.
 *
 * **Validates: Requirements 17.2, 17.3**
 */
describe('Property 31: Step Progress View reflects pipeline state', () => {
  // ---------------------------------------------------------------------------
  // Helpers / Arbitraries
  // ---------------------------------------------------------------------------

  /** All non-terminal, non-initial states that have a step number. */
  const executingStates = [
    PipelineStateEnum.STEP1_EXECUTING,
    PipelineStateEnum.STEP2_EXECUTING,
    PipelineStateEnum.STEP3_EXECUTING,
    PipelineStateEnum.STEP4_EXECUTING,
    PipelineStateEnum.STEP5_EXECUTING,
    PipelineStateEnum.STEP6_EXECUTING,
    PipelineStateEnum.STEP7_EXECUTING,
  ];

  const completedStates = [
    PipelineStateEnum.STEP1_COMPLETED,
    PipelineStateEnum.STEP2_COMPLETED,
    PipelineStateEnum.STEP3_COMPLETED,
    PipelineStateEnum.STEP4_COMPLETED,
    PipelineStateEnum.STEP5_COMPLETED,
    PipelineStateEnum.STEP6_COMPLETED,
    PipelineStateEnum.STEP7_COMPLETED,
  ];

  const gateAStates = [
    PipelineStateEnum.STEP1_GATE_A_HITLR,
    PipelineStateEnum.STEP2_GATE_A_HITLR,
    PipelineStateEnum.STEP3_GATE_A_HITLR,
    PipelineStateEnum.STEP4_GATE_A_HITLR,
    PipelineStateEnum.STEP5_GATE_A_HITLR,
    PipelineStateEnum.STEP6_GATE_A_HITLR,
    PipelineStateEnum.STEP7_GATE_A_HITLR,
  ];

  const gateBStates = [
    PipelineStateEnum.STEP1_GATE_B_HITLT,
    PipelineStateEnum.STEP2_GATE_B_HITLT,
    PipelineStateEnum.STEP3_GATE_B_HITLT,
    PipelineStateEnum.STEP4_GATE_B_HITLT,
    PipelineStateEnum.STEP5_GATE_B_HITLT,
    PipelineStateEnum.STEP6_GATE_B_HITLT,
    PipelineStateEnum.STEP7_GATE_B_HITLT,
  ];

  /** All step-related states. */
  const allStepStates = [
    ...executingStates,
    ...completedStates,
    ...gateAStates,
    ...gateBStates,
  ];

  /** Build a PipelineState from a state enum. */
  function makePipelineState(state: PipelineStateEnum): PipelineState {
    const stepNum = extractStepNumber(state);
    return {
      ingestionId: 'test-id',
      currentState: state,
      currentStep: stepNum || 1,
      gateStatus: {},
      stepOutputs: {},
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T00:00:00Z',
      version: 1,
    };
  }

  const arbStepState = fc.constantFrom(...allStepStates);

  // ---------------------------------------------------------------------------
  // Property: Current step is always highlighted
  // ---------------------------------------------------------------------------

  it('the current step is always marked as isCurrent in the view model', () => {
    /**
     * **Validates: Requirements 17.2**
     */
    fc.assert(
      fc.property(arbStepState, (state) => {
        const ps = makePipelineState(state);
        const vm = buildStepProgressViewModel(ps);

        const currentNodes = vm.steps.filter((s) => s.isCurrent);
        expect(currentNodes.length).toBe(1);
        expect(currentNodes[0].stepNumber).toBe(ps.currentStep);
      }),
      { numRuns: 200 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: Executing steps show ⏳ icon
  // ---------------------------------------------------------------------------

  it('executing steps display the ⏳ (in progress) icon', () => {
    /**
     * **Validates: Requirements 17.2**
     */
    fc.assert(
      fc.property(fc.constantFrom(...executingStates), (state) => {
        const ps = makePipelineState(state);
        const stepNum = extractStepNumber(state);
        const icon = deriveStepStatusIcon(stepNum, ps);
        expect(icon).toBe('⏳');
      }),
      { numRuns: 100 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: Completed steps show ✅ icon
  // ---------------------------------------------------------------------------

  it('completed steps display the ✅ icon', () => {
    /**
     * **Validates: Requirements 17.2**
     */
    fc.assert(
      fc.property(fc.constantFrom(...completedStates), (state) => {
        const ps = makePipelineState(state);
        const stepNum = extractStepNumber(state);
        const icon = deriveStepStatusIcon(stepNum, ps);
        expect(icon).toBe('✅');
      }),
      { numRuns: 100 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: Gate A states show ⛔ icon
  // ---------------------------------------------------------------------------

  it('Gate A (HITL-R) states display the ⛔ icon', () => {
    /**
     * **Validates: Requirements 17.2, 17.3**
     */
    fc.assert(
      fc.property(fc.constantFrom(...gateAStates), (state) => {
        const ps = makePipelineState(state);
        const stepNum = extractStepNumber(state);
        const icon = deriveStepStatusIcon(stepNum, ps);
        expect(icon).toBe('⛔');
      }),
      { numRuns: 100 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: Gate B states show ⚠️ icon
  // ---------------------------------------------------------------------------

  it('Gate B (HITL-T) states display the ⚠️ icon', () => {
    /**
     * **Validates: Requirements 17.2, 17.3**
     */
    fc.assert(
      fc.property(fc.constantFrom(...gateBStates), (state) => {
        const ps = makePipelineState(state);
        const stepNum = extractStepNumber(state);
        const icon = deriveStepStatusIcon(stepNum, ps);
        expect(icon).toBe('⚠️');
      }),
      { numRuns: 100 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: Execution mode matches gate state
  // ---------------------------------------------------------------------------

  it('execution mode is HITL_R for Gate A states, HITL_T for Gate B states, AUTO otherwise', () => {
    /**
     * **Validates: Requirements 17.3**
     */
    fc.assert(
      fc.property(arbStepState, (state) => {
        const ps = makePipelineState(state);
        const stepNum = extractStepNumber(state);
        const mode = deriveExecutionMode(stepNum, ps);

        if (state.includes('GATE_A_HITLR')) {
          expect(mode).toBe(ExecutionMode.HITL_R);
        } else if (state.includes('GATE_B_HITLT')) {
          expect(mode).toBe(ExecutionMode.HITL_T);
        } else {
          expect(mode).toBe(ExecutionMode.AUTO);
        }
      }),
      { numRuns: 200 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: View model always has exactly 7 steps
  // ---------------------------------------------------------------------------

  it('the view model always contains exactly 7 step nodes', () => {
    /**
     * **Validates: Requirements 17.2**
     */
    fc.assert(
      fc.property(arbStepState, (state) => {
        const ps = makePipelineState(state);
        const vm = buildStepProgressViewModel(ps);
        expect(vm.steps.length).toBe(7);
        expect(vm.steps.map((s) => s.stepNumber)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      }),
      { numRuns: 200 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: Steps before current are completed
  // ---------------------------------------------------------------------------

  it('steps before the current step show ✅ (completed) icon', () => {
    /**
     * **Validates: Requirements 17.2**
     */
    fc.assert(
      fc.property(arbStepState, (state) => {
        const ps = makePipelineState(state);
        const stepNum = extractStepNumber(state);
        const vm = buildStepProgressViewModel(ps);

        for (const step of vm.steps) {
          if (step.stepNumber < stepNum) {
            expect(step.statusIcon).toBe('✅');
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: Steps after current are pending
  // ---------------------------------------------------------------------------

  it('steps after the current step show ⬜ (pending) icon', () => {
    /**
     * **Validates: Requirements 17.2**
     */
    fc.assert(
      fc.property(arbStepState, (state) => {
        const ps = makePipelineState(state);
        const stepNum = extractStepNumber(state);
        const vm = buildStepProgressViewModel(ps);

        for (const step of vm.steps) {
          if (step.stepNumber > stepNum) {
            expect(step.statusIcon).toBe('⬜');
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property: DRAFT_PRODUCED shows all steps completed
  // ---------------------------------------------------------------------------

  it('DRAFT_PRODUCED state shows all 7 steps as ✅', () => {
    const ps = makePipelineState(PipelineStateEnum.DRAFT_PRODUCED);
    ps.currentStep = 7;
    const vm = buildStepProgressViewModel(ps);

    for (const step of vm.steps) {
      expect(step.statusIcon).toBe('✅');
    }
  });
});
