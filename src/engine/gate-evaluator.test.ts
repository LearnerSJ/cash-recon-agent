import { describe, it, expect, beforeEach } from 'vitest';
import { GateType } from '../types/index.js';
import type { GateResult } from '../types/index.js';
import {
  evaluateGates,
  registerStepGates,
  clearGateRegistry,
  getStepGateConfig,
} from './gate-evaluator.js';

describe('Gate Evaluator', () => {
  beforeEach(() => {
    clearGateRegistry();
  });

  it('returns CONTINUE when no gates are registered for a step', () => {
    const result = evaluateGates(1, {});
    expect(result.action).toBe('CONTINUE');
    expect(result.reason).toBe('All gates passed');
  });

  it('returns HALT when Gate A trips', () => {
    registerStepGates({
      stepNumber: 1,
      gateA: {
        gateType: GateType.GATE_A,
        evaluate: (): GateResult => ({
          action: 'HALT',
          gate: GateType.GATE_A,
          reason: 'File is empty',
        }),
      },
    });

    const result = evaluateGates(1, {});
    expect(result.action).toBe('HALT');
    expect(result.gate).toBe(GateType.GATE_A);
    expect(result.reason).toBe('File is empty');
  });

  it('returns PAUSE when Gate B trips and Gate A passes', () => {
    registerStepGates({
      stepNumber: 2,
      gateA: {
        gateType: GateType.GATE_A,
        evaluate: (): GateResult => ({
          action: 'CONTINUE',
          gate: GateType.GATE_A,
          reason: 'OK',
        }),
      },
      gateB: {
        gateType: GateType.GATE_B,
        evaluate: (): GateResult => ({
          action: 'PAUSE',
          gate: GateType.GATE_B,
          reason: 'Low confidence',
          confidence: 0.3,
        }),
      },
    });

    const result = evaluateGates(2, {});
    expect(result.action).toBe('PAUSE');
    expect(result.gate).toBe(GateType.GATE_B);
  });

  it('Gate A takes priority over Gate B (HALT before PAUSE)', () => {
    registerStepGates({
      stepNumber: 3,
      gateA: {
        gateType: GateType.GATE_A,
        evaluate: (): GateResult => ({
          action: 'HALT',
          gate: GateType.GATE_A,
          reason: 'Schema unreadable',
        }),
      },
      gateB: {
        gateType: GateType.GATE_B,
        evaluate: (): GateResult => ({
          action: 'PAUSE',
          gate: GateType.GATE_B,
          reason: 'Low completeness',
        }),
      },
    });

    const result = evaluateGates(3, {});
    expect(result.action).toBe('HALT');
    expect(result.gate).toBe(GateType.GATE_A);
  });

  it('returns CONTINUE when both gates pass', () => {
    registerStepGates({
      stepNumber: 4,
      gateA: {
        gateType: GateType.GATE_A,
        evaluate: (): GateResult => ({
          action: 'CONTINUE',
          gate: GateType.GATE_A,
          reason: 'No merge candidates',
        }),
      },
      gateB: {
        gateType: GateType.GATE_B,
        evaluate: (): GateResult => ({
          action: 'CONTINUE',
          gate: GateType.GATE_B,
          reason: 'High confidence',
        }),
      },
    });

    const result = evaluateGates(4, {});
    expect(result.action).toBe('CONTINUE');
  });

  it('passes microStepResults to gate evaluators', () => {
    const results = { confidence: 0.9, valid: true };
    let receivedResults: Record<string, unknown> | undefined;

    registerStepGates({
      stepNumber: 5,
      gateB: {
        gateType: GateType.GATE_B,
        evaluate: (r): GateResult => {
          receivedResults = r;
          return { action: 'CONTINUE', gate: GateType.GATE_B, reason: 'OK' };
        },
      },
    });

    evaluateGates(5, results);
    expect(receivedResults).toEqual(results);
  });

  it('registerStepGates overwrites previous config for same step', () => {
    registerStepGates({
      stepNumber: 1,
      gateA: {
        gateType: GateType.GATE_A,
        evaluate: (): GateResult => ({
          action: 'HALT',
          gate: GateType.GATE_A,
          reason: 'first',
        }),
      },
    });

    registerStepGates({
      stepNumber: 1,
      gateA: {
        gateType: GateType.GATE_A,
        evaluate: (): GateResult => ({
          action: 'CONTINUE',
          gate: GateType.GATE_A,
          reason: 'second',
        }),
      },
    });

    const result = evaluateGates(1, {});
    expect(result.action).toBe('CONTINUE');
  });

  it('getStepGateConfig returns registered config', () => {
    const config = {
      stepNumber: 6,
      gateA: {
        gateType: GateType.GATE_A as const,
        evaluate: (): GateResult => ({
          action: 'CONTINUE' as const,
          gate: GateType.GATE_A,
          reason: 'OK',
        }),
      },
    };

    registerStepGates(config);
    expect(getStepGateConfig(6)).toBeDefined();
    expect(getStepGateConfig(6)?.stepNumber).toBe(6);
  });

  it('getStepGateConfig returns undefined for unregistered step', () => {
    expect(getStepGateConfig(99)).toBeUndefined();
  });
});
