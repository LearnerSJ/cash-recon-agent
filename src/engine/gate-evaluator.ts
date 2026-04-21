import { GateType } from '../types/index.js';
import type { GateResult } from '../types/index.js';

// ---------------------------------------------------------------------------
// Gate configuration interfaces
// ---------------------------------------------------------------------------

/**
 * Configuration for a single gate condition.
 */
export interface GateConditionConfig {
  /** The gate type (A or B). */
  gateType: GateType;
  /** Evaluates micro-step results and returns a GateResult. */
  evaluate: (microStepResults: Record<string, unknown>) => GateResult;
}

/**
 * Gate configuration for a specific pipeline step.
 */
export interface StepGateConfig {
  /** The step number this configuration applies to (1–7). */
  stepNumber: number;
  /** Gate A (HITL-R) — hard stop condition. */
  gateA?: GateConditionConfig;
  /** Gate B (HITL-T) — confidence threshold condition. */
  gateB?: GateConditionConfig;
}

// ---------------------------------------------------------------------------
// Gate configuration registry
// ---------------------------------------------------------------------------

const gateRegistry = new Map<number, StepGateConfig>();

/**
 * Registers gate conditions for a pipeline step.
 * Overwrites any previously registered config for the same step number.
 */
export function registerStepGates(config: StepGateConfig): void {
  gateRegistry.set(config.stepNumber, config);
}

/**
 * Returns the gate configuration for the given step number, or undefined.
 */
export function getStepGateConfig(
  stepNumber: number,
): StepGateConfig | undefined {
  return gateRegistry.get(stepNumber);
}

/**
 * Clears all registered gate configurations (useful for testing).
 */
export function clearGateRegistry(): void {
  gateRegistry.clear();
}

// ---------------------------------------------------------------------------
// Gate evaluation
// ---------------------------------------------------------------------------

/**
 * Evaluates gates for a given step using the registered gate configuration.
 *
 * Evaluation order:
 *   1. Gate A (HITL-R) is checked first — returns HALT if tripped.
 *   2. Gate B (HITL-T) is checked second — returns PAUSE if tripped.
 *   3. If neither gate trips, returns CONTINUE.
 */
export function evaluateGates(
  stepNumber: number,
  microStepResults: Record<string, unknown>,
): GateResult {
  const config = gateRegistry.get(stepNumber);

  // Gate A: Hard-stop conditions (checked first)
  if (config?.gateA) {
    const gateAResult = config.gateA.evaluate(microStepResults);
    if (gateAResult.action === 'HALT') {
      return gateAResult;
    }
  }

  // Gate B: Confidence threshold (checked second)
  if (config?.gateB) {
    const gateBResult = config.gateB.evaluate(microStepResults);
    if (gateBResult.action === 'PAUSE') {
      return gateBResult;
    }
  }

  // All gates passed
  return {
    action: 'CONTINUE',
    gate: GateType.GATE_A,
    reason: 'All gates passed',
  };
}
