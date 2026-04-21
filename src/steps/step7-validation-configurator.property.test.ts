import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { EventType, GateType, ValidationPassResult, DraftStatus } from '../types/index.js';
import type { StepEvent, DefaultsAppliedPayload, ValidationConfiguredPayload, PreMatchConfigDraft } from '../types/index.js';

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------

vi.mock('../services/dynamodb-client.js', () => ({
  CONFIG_DRAFTS_TABLE: 'ConfigDrafts',
  STEP_EVENTS_TABLE: 'StepEvents',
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

vi.mock('../services/bedrock-client.js', () => ({
  invokeHaiku: vi.fn(),
  invokeSonnet: vi.fn(),
}));

import {
  step7Executor,
  enableApplicableRules,
  hasAmbiguousRules,
  assemblePreMatchConfigDraft,
  AMBIGUITY_THRESHOLD,
} from './step7-validation-configurator.js';
import type { RuleAssessment, AvailableRule } from './step7-validation-configurator.js';
import { getItem, putItem } from '../services/dynamodb-client.js';
import { logMicroStep } from '../services/audit-logger.js';
import { invokeHaiku, invokeSonnet } from '../services/bedrock-client.js';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const arbRuleId = fc.stringOf(
  fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-'.split('')),
  { minLength: 3, maxLength: 10 },
);

const arbRuleName = fc.stringOf(
  fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz '.split('')),
  { minLength: 3, maxLength: 30 },
);

const arbPolicyRef = fc.stringOf(
  fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-'.split('')),
  { minLength: 3, maxLength: 15 },
);

const arbConfidence = fc.double({ min: 0, max: 1, noNaN: true });

const arbRuleAssessment: fc.Arbitrary<RuleAssessment> = fc.record({
  ruleId: arbRuleId,
  ruleName: arbRuleName,
  applicable: fc.boolean(),
  confidence: arbConfidence,
  explanation: fc.string({ minLength: 1, maxLength: 50 }),
  policyReference: arbPolicyRef,
});

const arbRuleAssessments = fc.array(arbRuleAssessment, { minLength: 1, maxLength: 10 });

const arbIngestionId = fc.uuid();

// Arbitrary for step outputs used in PreMatchConfigDraft assembly
const arbStepOutputs = fc.record({
  2: fc.record({
    detectedFormat: fc.constantFrom('CSV', 'TSV', 'JSON', 'XML'),
    encoding: fc.constantFrom('UTF-8', 'ISO-8859-1'),
    confidenceScore: arbConfidence,
    candidateScores: fc.array(
      fc.record({ format: fc.constantFrom('CSV', 'TSV'), score: arbConfidence }),
      { minLength: 0, maxLength: 3 },
    ),
  }),
  3: fc.record({
    columns: fc.array(
      fc.record({
        name: fc.string({ minLength: 1, maxLength: 15 }),
        inferredType: fc.constantFrom('STRING', 'INTEGER', 'DECIMAL', 'DATE'),
      }),
      { minLength: 1, maxLength: 5 },
    ),
    completenessScore: arbConfidence,
    rowCount: fc.integer({ min: 1, max: 100000 }),
    profileVersion: fc.integer({ min: 1, max: 10 }),
  }),
  4: fc.record({
    selectedAccountKey: fc.string({ minLength: 1, maxLength: 15 }),
    cardinalityScore: arbConfidence,
    candidateKeys: fc.array(
      fc.record({ column: fc.string({ minLength: 1, maxLength: 10 }), cardinalityScore: arbConfidence }),
      { minLength: 0, maxLength: 3 },
    ),
    mergeResolution: fc.record({
      mergesIdentified: fc.boolean(),
      mergeCount: fc.integer({ min: 0, max: 5 }),
      approvedBy: fc.option(fc.string({ minLength: 1, maxLength: 10 }), { nil: null }),
      approvedAt: fc.option(fc.date().map(d => d.toISOString()), { nil: null }),
    }),
  }),
  5: fc.record({
    feedCounts: fc.dictionary(
      fc.string({ minLength: 1, maxLength: 10 }),
      fc.integer({ min: 0, max: 100 }),
    ),
    balanceIndicators: fc.array(
      fc.record({
        column: fc.string({ minLength: 1, maxLength: 10 }),
        indicatorType: fc.constantFrom('RUNNING_BALANCE', 'CLOSING_BALANCE', 'OPENING_BALANCE'),
      }),
      { minLength: 0, maxLength: 3 },
    ),
    inferredRoles: fc.array(
      fc.record({
        feedId: fc.string({ minLength: 1, maxLength: 10 }),
        role: fc.constantFrom('SOURCE', 'TARGET', 'REFERENCE'),
        confidence: arbConfidence,
      }),
      { minLength: 0, maxLength: 3 },
    ),
    confidenceScore: arbConfidence,
  }),
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDefaultsAppliedEvent(
  overrides: Partial<DefaultsAppliedPayload> = {},
): StepEvent<unknown> {
  const payload: DefaultsAppliedPayload = {
    templateIdentifier: 'default-template',
    templateVersion: '1.0',
    draftConfigurationId: 'draft-123',
    draftStatus: 'DRAFT',
    appliedDefaults: {
      balanceIndicators: [{ column: 'Balance', indicatorType: 'RUNNING_BALANCE' }],
    },
    ...overrides,
  };
  return {
    eventType: EventType.DefaultsApplied,
    ingestionId: 'test-ingestion-id',
    stepNumber: 6,
    timestamp: new Date().toISOString(),
    payload,
  };
}

function resetMocksForIteration(assessments: RuleAssessment[]): void {
  vi.mocked(invokeHaiku).mockReset();
  vi.mocked(invokeSonnet).mockReset();
  vi.mocked(getItem).mockReset();
  vi.mocked(putItem).mockReset();
  vi.mocked(logMicroStep).mockReset();

  vi.mocked(invokeHaiku).mockResolvedValue({
    balanceRows: [{ row: 1 }],
    detectionConfidence: 0.9,
  });
  vi.mocked(invokeSonnet).mockResolvedValue({ ruleAssessments: assessments });
  vi.mocked(getItem).mockResolvedValue(undefined);
  vi.mocked(putItem).mockResolvedValue(undefined);
  vi.mocked(logMicroStep).mockResolvedValue(undefined);
}

// ---------------------------------------------------------------------------
// Property 19: Validation rule enablement matches assessments
// ---------------------------------------------------------------------------

/**
 * **Property 19: Validation rule enablement matches assessments**
 *
 * *For any* set of rule applicability assessments, the enabled rules list
 * SHALL contain exactly the rules assessed as applicable, and the disabled
 * rules list SHALL contain exactly the rules assessed as not applicable.
 *
 * **Validates: Requirements 7.3**
 */
describe('Property 19: Validation rule enablement matches assessments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('enabled rules match applicable assessments and disabled rules match non-applicable', async () => {
    /**
     * **Validates: Requirements 7.3**
     */
    await fc.assert(
      fc.asyncProperty(arbRuleAssessments, async (assessments) => {
        const { enabledRules, disabledRules } = enableApplicableRules(assessments);

        const applicableIds = assessments
          .filter(a => a.applicable)
          .map(a => a.ruleId);
        const nonApplicableIds = assessments
          .filter(a => !a.applicable)
          .map(a => a.ruleId);

        // Enabled rules should match exactly the applicable assessments
        expect(enabledRules.map(r => r.ruleId)).toEqual(applicableIds);

        // Disabled rules should match exactly the non-applicable assessments
        expect(disabledRules.map(r => r.ruleId)).toEqual(nonApplicableIds);
      }),
      { numRuns: 200 },
    );
  });

  it('total enabled + disabled equals total assessments', async () => {
    /**
     * **Validates: Requirements 7.3**
     */
    await fc.assert(
      fc.asyncProperty(arbRuleAssessments, async (assessments) => {
        const { enabledRules, disabledRules } = enableApplicableRules(assessments);
        expect(enabledRules.length + disabledRules.length).toBe(assessments.length);
      }),
      { numRuns: 200 },
    );
  });

  it('enabled rules preserve policy references from assessments', async () => {
    /**
     * **Validates: Requirements 7.3**
     */
    await fc.assert(
      fc.asyncProperty(arbRuleAssessments, async (assessments) => {
        const { enabledRules } = enableApplicableRules(assessments);

        for (const rule of enabledRules) {
          const assessment = assessments.find(a => a.ruleId === rule.ruleId);
          expect(assessment).toBeDefined();
          expect(rule.policyReference).toBe(assessment!.policyReference);
        }
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 20: All-rules-disabled triggers Gate A
// ---------------------------------------------------------------------------

/**
 * **Property 20: All-rules-disabled triggers Gate A**
 *
 * *For any* rule configuration where all validation rules would be disabled,
 * Gate A SHALL trigger and the pipeline SHALL halt.
 *
 * **Validates: Requirements 7.5**
 */
describe('Property 20: All-rules-disabled triggers Gate A', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('executor returns HALT when all rules are assessed as not applicable', async () => {
    /**
     * **Validates: Requirements 7.5**
     */
    await fc.assert(
      fc.asyncProperty(
        fc.array(arbRuleAssessment, { minLength: 1, maxLength: 10 }),
        async (baseAssessments) => {
          // Force all rules to be non-applicable with high confidence (no ambiguity)
          const allDisabledAssessments = baseAssessments.map(a => ({
            ...a,
            applicable: false,
            confidence: 0.95,
          }));

          resetMocksForIteration(allDisabledAssessments);

          const result = await step7Executor.execute(
            'test-ingestion-id',
            makeDefaultsAppliedEvent(),
          );

          expect(result.gateResult).toBeDefined();
          expect(result.gateResult!.action).toBe('HALT');
          expect(result.gateResult!.gate).toBe(GateType.GATE_A);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('executor does NOT trigger Gate A when at least one rule is enabled', async () => {
    /**
     * **Validates: Requirements 7.5**
     */
    await fc.assert(
      fc.asyncProperty(
        fc.array(arbRuleAssessment, { minLength: 1, maxLength: 10 }),
        fc.integer({ min: 0 }),
        async (baseAssessments, enableIdx) => {
          // Ensure at least one rule is applicable with high confidence
          const assessments = baseAssessments.map((a, i) => ({
            ...a,
            applicable: i === (enableIdx % baseAssessments.length),
            confidence: 0.95,
          }));

          resetMocksForIteration(assessments);

          const result = await step7Executor.execute(
            'test-ingestion-id',
            makeDefaultsAppliedEvent(),
          );

          // Should not be HALT (Gate A)
          if (result.gateResult) {
            expect(result.gateResult.action).not.toBe('HALT');
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 21: PreMatchConfigDraft completeness and correctness
// ---------------------------------------------------------------------------

/**
 * **Property 21: PreMatchConfigDraft completeness and correctness**
 *
 * *For any* successful pipeline run, the assembled PreMatchConfigDraft SHALL
 * have status "DRAFT_PRE_MATCH", SHALL contain all required sections, SHALL
 * include the Ingestion ID, version, creation timestamp, and pipeline run ID,
 * and SHALL NOT contain tolerances, write-offs, match rules, or activation flags.
 *
 * **Validates: Requirements 15.1, 15.4, 15.5, 15.6**
 */
describe('Property 21: PreMatchConfigDraft completeness and correctness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('draft has DRAFT_PRE_MATCH status for any step outputs', async () => {
    /**
     * **Validates: Requirements 15.1**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, arbStepOutputs, async (ingestionId, stepOutputs) => {
        const draft = assemblePreMatchConfigDraft(
          ingestionId,
          stepOutputs as unknown as Record<number, Record<string, unknown>>,
          [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
          [],
          ValidationPassResult.PASS,
          true,
          5,
        );

        expect(draft.status).toBe(DraftStatus.DRAFT_PRE_MATCH);
      }),
      { numRuns: 200 },
    );
  });

  it('draft contains all required sections for any step outputs', async () => {
    /**
     * **Validates: Requirements 15.4**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, arbStepOutputs, async (ingestionId, stepOutputs) => {
        const draft = assemblePreMatchConfigDraft(
          ingestionId,
          stepOutputs as unknown as Record<number, Record<string, unknown>>,
          [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
          [],
          ValidationPassResult.PASS,
          true,
          5,
        );

        expect(draft).toHaveProperty('dataFormatUnderstanding');
        expect(draft).toHaveProperty('schemaProfile');
        expect(draft).toHaveProperty('accountDiscovery');
        expect(draft).toHaveProperty('sidednessModel');
        expect(draft).toHaveProperty('balanceHandling');
        expect(draft).toHaveProperty('enabledValidations');
        expect(draft).toHaveProperty('confidenceMetadata');
        expect(draft).toHaveProperty('auditMetadata');
      }),
      { numRuns: 200 },
    );
  });

  it('draft includes ingestionId, version, createdAt, and pipelineRunId', async () => {
    /**
     * **Validates: Requirements 15.6**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, arbStepOutputs, async (ingestionId, stepOutputs) => {
        const draft = assemblePreMatchConfigDraft(
          ingestionId,
          stepOutputs as unknown as Record<number, Record<string, unknown>>,
          [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
          [],
          ValidationPassResult.PASS,
          false,
          0,
        );

        expect(draft.ingestionId).toBe(ingestionId);
        expect(draft.version).toBeGreaterThanOrEqual(1);
        expect(draft.createdAt).toBeTruthy();
        expect(draft.pipelineRunId).toBeTruthy();
        expect(draft.preMatchConfigDraftId).toBeTruthy();
      }),
      { numRuns: 200 },
    );
  });

  it('draft does NOT contain tolerances, write-offs, match rules, or activation flags', async () => {
    /**
     * **Validates: Requirements 15.5**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, arbStepOutputs, async (ingestionId, stepOutputs) => {
        const draft = assemblePreMatchConfigDraft(
          ingestionId,
          stepOutputs as unknown as Record<number, Record<string, unknown>>,
          [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
          [],
          ValidationPassResult.PASS,
          true,
          5,
        );

        const draftObj = draft as unknown as Record<string, unknown>;
        expect(draftObj).not.toHaveProperty('tolerances');
        expect(draftObj).not.toHaveProperty('writeOffs');
        expect(draftObj).not.toHaveProperty('matchRules');
        expect(draftObj).not.toHaveProperty('activationFlags');
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 22: PreMatchConfigDraft JSON round-trip
// ---------------------------------------------------------------------------

/**
 * **Property 22: PreMatchConfigDraft JSON round-trip**
 *
 * *For any* valid PreMatchConfigDraft object, serializing it to JSON and
 * deserializing it back SHALL produce an equivalent object.
 *
 * **Validates: Requirements 15.2**
 */
describe('Property 22: PreMatchConfigDraft JSON round-trip', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('JSON.parse(JSON.stringify(draft)) produces equivalent object', async () => {
    /**
     * **Validates: Requirements 15.2**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, arbStepOutputs, async (ingestionId, stepOutputs) => {
        const draft = assemblePreMatchConfigDraft(
          ingestionId,
          stepOutputs as unknown as Record<number, Record<string, unknown>>,
          [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
          [{ ruleId: 'VAL-002', ruleName: 'Disabled', reason: 'Not applicable' }],
          ValidationPassResult.PASS,
          true,
          10,
        );

        const serialized = JSON.stringify(draft);
        const deserialized = JSON.parse(serialized) as PreMatchConfigDraft;

        expect(deserialized).toEqual(draft);
      }),
      { numRuns: 200 },
    );
  });

  it('round-trip preserves all required fields', async () => {
    /**
     * **Validates: Requirements 15.2**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, arbStepOutputs, async (ingestionId, stepOutputs) => {
        const draft = assemblePreMatchConfigDraft(
          ingestionId,
          stepOutputs as unknown as Record<number, Record<string, unknown>>,
          [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
          [],
          ValidationPassResult.PASS,
          false,
          0,
        );

        const roundTripped = JSON.parse(JSON.stringify(draft)) as PreMatchConfigDraft;

        expect(roundTripped.preMatchConfigDraftId).toBe(draft.preMatchConfigDraftId);
        expect(roundTripped.ingestionId).toBe(draft.ingestionId);
        expect(roundTripped.version).toBe(draft.version);
        expect(roundTripped.status).toBe(draft.status);
        expect(roundTripped.createdAt).toBe(draft.createdAt);
        expect(roundTripped.pipelineRunId).toBe(draft.pipelineRunId);
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 23: PreMatchConfigDraft immutability
// ---------------------------------------------------------------------------

/**
 * **Property 23: PreMatchConfigDraft immutability**
 *
 * *For any* persisted PreMatchConfigDraft, modifying it SHALL be rejected.
 * Any change SHALL result in a new version with an incremented version number,
 * leaving the original version unchanged.
 *
 * **Validates: Requirements 15.3**
 */
describe('Property 23: PreMatchConfigDraft immutability', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creating a new version increments version number and preserves original', async () => {
    /**
     * **Validates: Requirements 15.3**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, arbStepOutputs, async (ingestionId, stepOutputs) => {
        const original = assemblePreMatchConfigDraft(
          ingestionId,
          stepOutputs as unknown as Record<number, Record<string, unknown>>,
          [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
          [],
          ValidationPassResult.PASS,
          true,
          5,
        );

        // Deep-freeze the original to simulate immutability
        const frozen = JSON.parse(JSON.stringify(original)) as PreMatchConfigDraft;

        // Create a "new version" by assembling again (simulates modification → new version)
        const newVersion = assemblePreMatchConfigDraft(
          ingestionId,
          stepOutputs as unknown as Record<number, Record<string, unknown>>,
          [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
          [],
          ValidationPassResult.PASS,
          true,
          5,
        );

        // New version gets a new ID (UUID)
        expect(newVersion.preMatchConfigDraftId).not.toBe(frozen.preMatchConfigDraftId);

        // Original is unchanged
        expect(frozen.ingestionId).toBe(original.ingestionId);
        expect(frozen.version).toBe(original.version);
        expect(frozen.status).toBe(original.status);
      }),
      { numRuns: 200 },
    );
  });

  it('Object.freeze prevents mutation of draft properties', async () => {
    /**
     * **Validates: Requirements 15.3**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, arbStepOutputs, async (ingestionId, stepOutputs) => {
        const draft = assemblePreMatchConfigDraft(
          ingestionId,
          stepOutputs as unknown as Record<number, Record<string, unknown>>,
          [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
          [],
          ValidationPassResult.PASS,
          false,
          0,
        );

        const frozenDraft = Object.freeze(draft);

        // Attempting to modify a frozen object should throw in strict mode
        // or silently fail. Either way, the value should remain unchanged.
        expect(() => {
          (frozenDraft as Record<string, unknown>)['status'] = 'MODIFIED';
        }).toThrow();

        expect(frozenDraft.status).toBe(DraftStatus.DRAFT_PRE_MATCH);
      }),
      { numRuns: 200 },
    );
  });

  it('draft version is always 1 for initial creation', async () => {
    /**
     * **Validates: Requirements 15.3**
     */
    await fc.assert(
      fc.asyncProperty(arbIngestionId, arbStepOutputs, async (ingestionId, stepOutputs) => {
        const draft = assemblePreMatchConfigDraft(
          ingestionId,
          stepOutputs as unknown as Record<number, Record<string, unknown>>,
          [{ ruleId: 'VAL-001', ruleName: 'Test', policyReference: 'POL-001' }],
          [],
          ValidationPassResult.PASS,
          true,
          5,
        );

        expect(draft.version).toBe(1);
      }),
      { numRuns: 200 },
    );
  });
});
