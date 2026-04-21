import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { EventType, GateType } from '../types/index.js';
import type { StepEvent, SelectivenessAssignedPayload, DefaultsAppliedPayload } from '../types/index.js';

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------

vi.mock('../services/dynamodb-client.js', () => ({
  CONFIG_DRAFTS_TABLE: 'ConfigDrafts',
  getItem: vi.fn(),
  putItem: vi.fn(),
}));

vi.mock('../services/audit-logger.js', () => ({
  logMicroStep: vi.fn(),
}));

vi.mock('../engine/orchestrator.js', () => ({
  registerStepExecutor: vi.fn(),
}));

vi.mock('../engine/gate-evaluator.js', () => ({
  registerStepGates: vi.fn(),
}));

import {
  step6Executor,
  mergeDefaults,
  activateInProduction,
} from './step6-defaults-applicator.js';
import { getItem, putItem } from '../services/dynamodb-client.js';
import { logMicroStep } from '../services/audit-logger.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSelectivenessAssignedEvent(
  overrides: Partial<SelectivenessAssignedPayload> & Record<string, unknown> = {},
): StepEvent<unknown> {
  const payload: SelectivenessAssignedPayload & Record<string, unknown> = {
    feedCounts: { feed1: 5 },
    balanceIndicators: [],
    inferredRoles: [{ feedId: 'feed1', role: 'PRIMARY', confidence: 0.9 }],
    confidenceScore: 0.85,
    ...overrides,
  };
  return {
    eventType: EventType.SelectivenessAssigned,
    ingestionId: 'test-ingestion-id',
    stepNumber: 5,
    timestamp: new Date().toISOString(),
    payload,
  };
}

function resetMocksForIteration(
  templateDefaults: Record<string, unknown>,
  valid = true,
): void {
  vi.mocked(getItem).mockReset();
  vi.mocked(putItem).mockReset();
  vi.mocked(logMicroStep).mockReset();
  vi.mocked(getItem).mockResolvedValue({
    templateId: 'default-template',
    version: '1.0',
    defaults: templateDefaults,
    valid,
  });
  vi.mocked(putItem).mockResolvedValue(undefined);
  vi.mocked(logMicroStep).mockResolvedValue(undefined);
}

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** Generates an arbitrary key-value map of configuration defaults. */
const arbDefaults = fc.dictionary(
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')), { minLength: 1, maxLength: 10 }),
  fc.oneof(
    fc.string({ maxLength: 20 }),
    fc.integer({ min: -1000, max: 1000 }),
    fc.double({ min: 0, max: 1, noNaN: true }),
    fc.boolean(),
  ),
);

/** Generates an arbitrary key-value map of prior step values. */
const arbPriorValues = fc.dictionary(
  fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')), { minLength: 1, maxLength: 10 }),
  fc.oneof(
    fc.string({ maxLength: 20 }),
    fc.integer({ min: -1000, max: 1000 }),
    fc.double({ min: 0, max: 1, noNaN: true }),
    fc.boolean(),
  ),
);

/** Generates an arbitrary ingestion ID. */
const arbIngestionId = fc.uuid();

// ---------------------------------------------------------------------------
// Property 16: Default application merges all template values
// ---------------------------------------------------------------------------

/**
 * **Property 16: Default application merges all template values**
 *
 * *For any* template defaults and prior values, the merged output SHALL
 * contain all template keys. Prior values take precedence over template
 * defaults for overlapping keys.
 *
 * **Validates: Requirements 6.3**
 */
describe('Property 16: Default application merges all template values', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('all template keys appear in merged output', async () => {
    /**
     * **Validates: Requirements 6.3**
     *
     * For any arbitrary template defaults and prior values, every key from
     * the template defaults must appear in the merged result.
     */
    await fc.assert(
      fc.asyncProperty(arbDefaults, arbPriorValues, async (templateDefaults, priorValues) => {
        const merged = mergeDefaults(templateDefaults, priorValues);

        // Every template key must be present in the merged output
        for (const key of Object.keys(templateDefaults)) {
          expect(merged).toHaveProperty(key);
        }

        // Every prior value key must also be present
        for (const key of Object.keys(priorValues)) {
          expect(merged).toHaveProperty(key);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('prior values take precedence over template defaults for overlapping keys', async () => {
    /**
     * **Validates: Requirements 6.3**
     *
     * When a key exists in both template defaults and prior values,
     * the prior value must win.
     */
    await fc.assert(
      fc.asyncProperty(arbDefaults, arbPriorValues, async (templateDefaults, priorValues) => {
        const merged = mergeDefaults(templateDefaults, priorValues);

        // For overlapping keys, prior value must take precedence
        for (const key of Object.keys(priorValues)) {
          expect(merged[key]).toEqual(priorValues[key]);
        }

        // For template-only keys, template value must be present
        for (const key of Object.keys(templateDefaults)) {
          if (!(key in priorValues)) {
            expect(merged[key]).toEqual(templateDefaults[key]);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it('merged output via executor contains all template defaults', async () => {
    /**
     * **Validates: Requirements 6.3**
     *
     * End-to-end: executing step 6 with arbitrary template defaults
     * produces an appliedDefaults map containing all template keys.
     */
    await fc.assert(
      fc.asyncProperty(arbDefaults, async (templateDefaults) => {
        resetMocksForIteration(templateDefaults);

        const result = await step6Executor.execute(
          'test-ingestion-id',
          makeSelectivenessAssignedEvent(),
        );

        const payload = result.outputEvent.payload as DefaultsAppliedPayload;

        // All template keys must appear in appliedDefaults
        for (const key of Object.keys(templateDefaults)) {
          expect(payload.appliedDefaults).toHaveProperty(key);
        }
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 17: Draft configurations always have DRAFT status
// ---------------------------------------------------------------------------

/**
 * **Property 17: Draft configurations always have DRAFT status**
 *
 * *For any* input, the created draft configuration always has status "DRAFT".
 *
 * **Validates: Requirements 6.4, 6.6**
 */
describe('Property 17: Draft configurations always have DRAFT status', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('output event always has draftStatus DRAFT for any valid template', async () => {
    /**
     * **Validates: Requirements 6.4, 6.6**
     *
     * For any arbitrary template defaults, the DefaultsApplied event
     * always has draftStatus === "DRAFT".
     */
    await fc.assert(
      fc.asyncProperty(arbDefaults, async (templateDefaults) => {
        resetMocksForIteration(templateDefaults);

        const result = await step6Executor.execute(
          'test-ingestion-id',
          makeSelectivenessAssignedEvent(),
        );

        const payload = result.outputEvent.payload as DefaultsAppliedPayload;
        expect(payload.draftStatus).toBe('DRAFT');
      }),
      { numRuns: 200 },
    );
  });

  it('persisted draft record always has status DRAFT', async () => {
    /**
     * **Validates: Requirements 6.4, 6.6**
     *
     * For any arbitrary template defaults, the draft record persisted
     * to DynamoDB always has status === "DRAFT".
     */
    await fc.assert(
      fc.asyncProperty(arbDefaults, async (templateDefaults) => {
        resetMocksForIteration(templateDefaults);

        await step6Executor.execute(
          'test-ingestion-id',
          makeSelectivenessAssignedEvent(),
        );

        // Verify the putItem call for ConfigDrafts has status DRAFT
        const putCalls = vi.mocked(putItem).mock.calls;
        const draftCall = putCalls.find(c => c[0] === 'ConfigDrafts');
        expect(draftCall).toBeDefined();
        expect(draftCall![1]).toHaveProperty('status', 'DRAFT');
      }),
      { numRuns: 200 },
    );
  });

  it('draft status is DRAFT regardless of ingestion ID', async () => {
    /**
     * **Validates: Requirements 6.4, 6.6**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, async (ingestionId) => {
        resetMocksForIteration({ defaultKey: 'defaultValue' });

        const result = await step6Executor.execute(
          ingestionId,
          makeSelectivenessAssignedEvent(),
        );

        const payload = result.outputEvent.payload as DefaultsAppliedPayload;
        expect(payload.draftStatus).toBe('DRAFT');
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 18: Production activation is blocked
// ---------------------------------------------------------------------------

/**
 * **Property 18: Production activation is blocked**
 *
 * *For any* attempt to activate a draft in production, the activation
 * is blocked and logged.
 *
 * **Validates: Requirements 6.6, 6.7**
 */
describe('Property 18: Production activation is blocked', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(logMicroStep).mockResolvedValue(undefined);
  });

  it('activation is always blocked for any ingestion ID and draft ID', async () => {
    /**
     * **Validates: Requirements 6.6, 6.7**
     *
     * For any arbitrary ingestion ID and draft configuration ID,
     * activateInProduction always returns blocked: true.
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, fc.uuid(), async (ingestionId, draftId) => {
        vi.mocked(logMicroStep).mockReset();
        vi.mocked(logMicroStep).mockResolvedValue(undefined);

        const result = await activateInProduction(ingestionId, draftId);

        expect(result.blocked).toBe(true);
        expect(result.reason).toBeTruthy();
        expect(result.reason.length).toBeGreaterThan(0);
      }),
      { numRuns: 200 },
    );
  });

  it('blocked activation is always logged to audit', async () => {
    /**
     * **Validates: Requirements 6.7**
     *
     * For any activation attempt, the blocked attempt is recorded
     * in the audit log.
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, fc.uuid(), async (ingestionId, draftId) => {
        vi.mocked(logMicroStep).mockReset();
        vi.mocked(logMicroStep).mockResolvedValue(undefined);

        await activateInProduction(ingestionId, draftId);

        expect(logMicroStep).toHaveBeenCalledWith(
          ingestionId,
          6,
          '6.GUARD',
          'Production activation blocked',
          expect.objectContaining({
            draftConfigurationId: draftId,
            action: 'ACTIVATE_PRODUCTION',
            blocked: true,
          }),
        );
      }),
      { numRuns: 200 },
    );
  });

  it('blocked result reason always mentions production', async () => {
    /**
     * **Validates: Requirements 6.6, 6.7**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, fc.uuid(), async (ingestionId, draftId) => {
        vi.mocked(logMicroStep).mockReset();
        vi.mocked(logMicroStep).mockResolvedValue(undefined);

        const result = await activateInProduction(ingestionId, draftId);

        expect(result.reason.toLowerCase()).toContain('production');
      }),
      { numRuns: 100 },
    );
  });
});
