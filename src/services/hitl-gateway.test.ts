import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GateType, HITLAction } from '../types/index.js';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('./audit-logger.js', () => ({
  logHumanIntervention: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../engine/orchestrator.js', () => ({
  resumeAfterGateResolution: vi.fn().mockResolvedValue(undefined),
}));

import {
  generateHITLTPayload,
  resolveHITLT,
  generateHITLRPayload,
  resolveHITLR,
} from './hitl-gateway.js';
import { logHumanIntervention } from './audit-logger.js';
import { resumeAfterGateResolution } from '../engine/orchestrator.js';

describe('HITL Gateway', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // -------------------------------------------------------------------------
  // HITL-T payload generation (Req 13.1–13.4)
  // -------------------------------------------------------------------------

  describe('generateHITLTPayload', () => {
    it('produces a payload with gateType GATE_B', () => {
      const payload = generateHITLTPayload(
        'ing-1', 2, '2.4',
        { summary: 'Low confidence format', suggestedAction: HITLAction.APPROVE },
        0.45,
        [{ type: 'score', description: 'Confidence below threshold' }],
      );

      expect(payload.gateType).toBe(GateType.GATE_B);
    });

    it('includes recommendation with summary and suggestedAction', () => {
      const payload = generateHITLTPayload(
        'ing-1', 3, '3.5',
        { summary: 'Schema incomplete', suggestedAction: HITLAction.EDIT, suggestedValue: { field: 'x' } },
        0.6,
        [{ type: 'completeness', description: 'Missing mandatory fields' }],
      );

      expect(payload.recommendation.summary).toBe('Schema incomplete');
      expect(payload.recommendation.suggestedAction).toBe(HITLAction.EDIT);
      expect(payload.recommendation.suggestedValue).toEqual({ field: 'x' });
    });

    it('includes confidence score', () => {
      const payload = generateHITLTPayload(
        'ing-1', 2, '2.4',
        { summary: 'test', suggestedAction: HITLAction.APPROVE },
        0.72,
        [{ type: 'score', description: 'test' }],
      );

      expect(payload.confidenceScore).toBe(0.72);
    });

    it('includes non-empty evidence array', () => {
      const evidence = [
        { type: 'score', description: 'Low score', data: { score: 0.3 } },
        { type: 'pattern', description: 'Ambiguous pattern' },
      ];
      const payload = generateHITLTPayload(
        'ing-1', 2, '2.4',
        { summary: 'test', suggestedAction: HITLAction.APPROVE },
        0.3,
        evidence,
      );

      expect(payload.evidence).toHaveLength(2);
      expect(payload.evidence[0].type).toBe('score');
      expect(payload.evidence[1].type).toBe('pattern');
    });

    it('includes availableActions [APPROVE, EDIT, REJECT]', () => {
      const payload = generateHITLTPayload(
        'ing-1', 2, '2.4',
        { summary: 'test', suggestedAction: HITLAction.APPROVE },
        0.5,
        [{ type: 'test', description: 'test' }],
      );

      expect(payload.availableActions).toEqual([
        HITLAction.APPROVE,
        HITLAction.EDIT,
        HITLAction.REJECT,
      ]);
    });

    it('includes createdAt timestamp', () => {
      const payload = generateHITLTPayload(
        'ing-1', 2, '2.4',
        { summary: 'test', suggestedAction: HITLAction.APPROVE },
        0.5,
        [{ type: 'test', description: 'test' }],
      );

      expect(payload.createdAt).toBeDefined();
      expect(new Date(payload.createdAt).toISOString()).toBe(payload.createdAt);
    });
  });

  // -------------------------------------------------------------------------
  // HITL-T resolution (Req 13.5)
  // -------------------------------------------------------------------------

  describe('resolveHITLT', () => {
    it('logs the decision and resumes the pipeline', async () => {
      const resolution = await resolveHITLT(
        'ing-1', 2, HITLAction.APPROVE, 'op-1', undefined, 'Looks good',
      );

      expect(logHumanIntervention).toHaveBeenCalledWith(
        'ing-1', 2, 'op-1', 'APPROVE', 'Looks good',
      );
      expect(resumeAfterGateResolution).toHaveBeenCalledWith('ing-1', 2);
      expect(resolution.action).toBe(HITLAction.APPROVE);
      expect(resolution.operatorId).toBe('op-1');
      expect(resolution.reason).toBe('Looks good');
    });

    it('includes editedValue when action is EDIT', async () => {
      const resolution = await resolveHITLT(
        'ing-2', 3, HITLAction.EDIT, 'op-2', { format: 'CSV' }, 'Corrected format',
      );

      expect(resolution.editedValue).toEqual({ format: 'CSV' });
      expect(resolution.action).toBe(HITLAction.EDIT);
    });

    it('handles REJECT action', async () => {
      const resolution = await resolveHITLT(
        'ing-3', 4, HITLAction.REJECT, 'op-3', undefined, 'Data is wrong',
      );

      expect(resolution.action).toBe(HITLAction.REJECT);
      expect(logHumanIntervention).toHaveBeenCalledWith(
        'ing-3', 4, 'op-3', 'REJECT', 'Data is wrong',
      );
    });

    it('provides default reason when none given', async () => {
      await resolveHITLT('ing-4', 5, HITLAction.APPROVE, 'op-4');

      expect(logHumanIntervention).toHaveBeenCalledWith(
        'ing-4', 5, 'op-4', 'APPROVE', 'HITL-T resolved with action: APPROVE',
      );
    });
  });

  // -------------------------------------------------------------------------
  // HITL-R payload generation (Req 14.1–14.2)
  // -------------------------------------------------------------------------

  describe('generateHITLRPayload', () => {
    it('produces a payload with gateType GATE_A', () => {
      const payload = generateHITLRPayload(
        'ing-1', 1, '1.2',
        { triggerReason: 'File is empty' },
      );

      expect(payload.gateType).toBe(GateType.GATE_A);
    });

    it('includes context with triggerReason', () => {
      const payload = generateHITLRPayload(
        'ing-1', 1, '1.4',
        { triggerReason: 'Duplicate file detected', affectedData: { checksum: 'abc' } },
      );

      expect(payload.context.triggerReason).toBe('Duplicate file detected');
      expect(payload.context.affectedData).toEqual({ checksum: 'abc' });
    });

    it('does NOT contain a recommendation field', () => {
      const payload = generateHITLRPayload(
        'ing-1', 1, '1.2',
        { triggerReason: 'File is corrupt' },
      );

      // HITLReviewPayload has no recommendation property
      expect((payload as Record<string, unknown>)['recommendation']).toBeUndefined();
    });

    it('includes createdAt timestamp', () => {
      const payload = generateHITLRPayload(
        'ing-1', 1, '1.2',
        { triggerReason: 'test' },
      );

      expect(payload.createdAt).toBeDefined();
      expect(new Date(payload.createdAt).toISOString()).toBe(payload.createdAt);
    });
  });

  // -------------------------------------------------------------------------
  // HITL-R resolution (Req 14.3–14.4)
  // -------------------------------------------------------------------------

  describe('resolveHITLR', () => {
    it('logs the action and reason, then resumes the pipeline', async () => {
      const resolution = await resolveHITLR(
        'ing-1', 1, 'RETRY', 'File was re-uploaded correctly', 'op-1',
      );

      expect(logHumanIntervention).toHaveBeenCalledWith(
        'ing-1', 1, 'op-1', 'RETRY', 'File was re-uploaded correctly',
      );
      expect(resumeAfterGateResolution).toHaveBeenCalledWith('ing-1', 1);
      expect(resolution.action).toBe('RETRY');
      expect(resolution.reason).toBe('File was re-uploaded correctly');
      expect(resolution.operatorId).toBe('op-1');
    });

    it('records resolvedAt timestamp', async () => {
      const resolution = await resolveHITLR(
        'ing-2', 4, 'APPROVE_MERGE', 'Merge is valid', 'op-2',
      );

      expect(resolution.resolvedAt).toBeDefined();
      expect(new Date(resolution.resolvedAt).toISOString()).toBe(resolution.resolvedAt);
    });
  });
});
