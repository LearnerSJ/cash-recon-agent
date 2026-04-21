import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuditEntryType, GateType } from '../types/index.js';
import {
  logMicroStep,
  logGateEvaluation,
  logHumanIntervention,
  logStateTransition,
  logError,
  getAuditTrail,
} from './audit-logger.js';

// Mock DynamoDB client
vi.mock('./dynamodb-client.js', () => ({
  AUDIT_LOG_TABLE: 'AuditLog',
  putItem: vi.fn().mockResolvedValue(undefined),
  queryItems: vi.fn().mockResolvedValue([]),
}));

// Mock uuid
vi.mock('uuid', () => ({
  v4: vi.fn().mockReturnValue('test-audit-id'),
}));

import { putItem, queryItems } from './dynamodb-client.js';

describe('Audit Logger', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('logMicroStep', () => {
    it('creates an audit entry with MICRO_STEP_EXECUTION type', async () => {
      await logMicroStep('ing-1', 1, '1.2', 'SUCCESS', {
        errorMessage: undefined,
      });

      expect(putItem).toHaveBeenCalledOnce();
      const entry = (putItem as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(entry.auditId).toBe('test-audit-id');
      expect(entry.ingestionId).toBe('ing-1');
      expect(entry.entryType).toBe(AuditEntryType.MICRO_STEP_EXECUTION);
      expect(entry.stepNumber).toBe(1);
      expect(entry.microStep).toBe('1.2');
      expect(entry.outcome).toBe('SUCCESS');
      expect(entry.timestamp).toBeDefined();
    });
  });

  describe('logGateEvaluation', () => {
    it('creates an audit entry with GATE_EVALUATION type and scores', async () => {
      await logGateEvaluation('ing-2', 2, GateType.GATE_B, 'PAUSE', {
        confidenceScore: 0.45,
      });

      expect(putItem).toHaveBeenCalledOnce();
      const entry = (putItem as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(entry.entryType).toBe(AuditEntryType.GATE_EVALUATION);
      expect(entry.details.gateType).toBe(GateType.GATE_B);
      expect(entry.details.gateResult).toBe('PAUSE');
      expect(entry.details.confidenceScore).toBe(0.45);
    });
  });

  describe('logHumanIntervention', () => {
    it('creates an audit entry with HUMAN_INTERVENTION type', async () => {
      await logHumanIntervention(
        'ing-3',
        3,
        'operator-1',
        'APPROVE',
        'Looks correct',
      );

      expect(putItem).toHaveBeenCalledOnce();
      const entry = (putItem as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(entry.entryType).toBe(AuditEntryType.HUMAN_INTERVENTION);
      expect(entry.details.operatorId).toBe('operator-1');
      expect(entry.details.decision).toBe('APPROVE');
      expect(entry.details.reason).toBe('Looks correct');
    });
  });

  describe('logStateTransition', () => {
    it('creates an audit entry with STATE_TRANSITION type', async () => {
      await logStateTransition(
        'ing-4',
        1,
        'STEP1_EXECUTING',
        'STEP1_COMPLETED',
      );

      expect(putItem).toHaveBeenCalledOnce();
      const entry = (putItem as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(entry.entryType).toBe(AuditEntryType.STATE_TRANSITION);
      expect(entry.outcome).toBe('STEP1_EXECUTING → STEP1_COMPLETED');
    });
  });

  describe('logError', () => {
    it('creates an audit entry with ERROR type', async () => {
      await logError('ing-5', 2, '2.1', 'Timeout calling Bedrock');

      expect(putItem).toHaveBeenCalledOnce();
      const entry = (putItem as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(entry.entryType).toBe(AuditEntryType.ERROR);
      expect(entry.microStep).toBe('2.1');
      expect(entry.details.errorMessage).toBe('Timeout calling Bedrock');
    });
  });

  describe('getAuditTrail', () => {
    it('queries by ingestionId and returns sorted entries', async () => {
      const mockEntries = [
        { ingestionId: 'ing-6', timestamp: '2024-01-01T00:00:02Z' },
        { ingestionId: 'ing-6', timestamp: '2024-01-01T00:00:01Z' },
        { ingestionId: 'ing-6', timestamp: '2024-01-01T00:00:03Z' },
      ];

      (queryItems as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
        mockEntries,
      );

      const trail = await getAuditTrail('ing-6');

      expect(queryItems).toHaveBeenCalledWith(
        'AuditLog',
        'ingestionId = :ingestionId',
        { ':ingestionId': 'ing-6' },
      );

      // Verify sorted by timestamp ascending
      expect(trail[0].timestamp).toBe('2024-01-01T00:00:01Z');
      expect(trail[1].timestamp).toBe('2024-01-01T00:00:02Z');
      expect(trail[2].timestamp).toBe('2024-01-01T00:00:03Z');
    });

    it('returns empty array when no entries exist', async () => {
      (queryItems as ReturnType<typeof vi.fn>).mockResolvedValueOnce([]);
      const trail = await getAuditTrail('nonexistent');
      expect(trail).toEqual([]);
    });
  });
});
