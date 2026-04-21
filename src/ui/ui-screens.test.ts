import { describe, it, expect } from 'vitest';
import { PipelineStateEnum, ExecutionMode, GateType, HITLAction, DraftStatus, ValidationPassResult } from '../types/enums.js';
import type { PipelineState } from '../types/pipeline.js';
import type { IngestionRegisteredPayload } from '../types/events.js';
import type { HITLTriagePayload } from '../types/hitl.js';
import type { PreMatchConfigDraft } from '../types/draft.js';

import {
  buildIngestionScreenViewModel,
  deriveStep1Status,
  buildFileMetadata,
  type FileUploadModel,
} from './ingestion-screen.js';

import {
  buildStepProgressViewModel,
  deriveStepStatusIcon,
  buildCTAButtons,
  STEP_NAMES,
} from './step-progress-view.js';

import {
  buildHITLReviewPanelViewModel,
  classifyConfidence,
  buildActionButtons,
} from './hitl-review-panel.js';

import {
  buildPreMatchReviewScreenViewModel,
} from './prematch-review-screen.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makePipelineState(
  overrides: Partial<PipelineState> = {},
): PipelineState {
  return {
    ingestionId: 'ing-001',
    currentState: PipelineStateEnum.STEP1_EXECUTING,
    currentStep: 1,
    gateStatus: {},
    stepOutputs: {},
    createdAt: '2025-01-15T10:00:00Z',
    updatedAt: '2025-01-15T10:01:00Z',
    version: 1,
    ...overrides,
  };
}

const sampleUpload: FileUploadModel = {
  fileName: 'transactions.csv',
  fileSize: 1024000,
  uploadProgress: 100,
};

const sampleIngestionPayload: IngestionRegisteredPayload = {
  checksum: 'abc123',
  metadata: {
    fileName: 'transactions.csv',
    fileSize: 1024000,
    timestamp: '2025-01-15T10:00:00Z',
    sourceIdentifier: 'sftp-feed-01',
  },
  processingStatus: 'REGISTERED',
  fileReference: 's3://bucket/transactions.csv',
};

function makeHITLTPayload(
  overrides: Partial<HITLTriagePayload> = {},
): HITLTriagePayload {
  return {
    ingestionId: 'ing-001',
    stepNumber: 2,
    gateType: GateType.GATE_B,
    microStep: '2.4',
    recommendation: {
      summary: 'Format detected as CSV with low confidence',
      suggestedAction: HITLAction.APPROVE,
      suggestedValue: { format: 'CSV' },
    },
    confidenceScore: 0.45,
    evidence: [
      { type: 'header_analysis', description: 'Comma-separated values detected in header' },
      { type: 'encoding', description: 'UTF-8 encoding confirmed' },
    ],
    availableActions: [HITLAction.APPROVE, HITLAction.EDIT, HITLAction.REJECT],
    createdAt: '2025-01-15T10:05:00Z',
    ...overrides,
  };
}

function makeDraft(): PreMatchConfigDraft {
  return {
    preMatchConfigDraftId: 'draft-001',
    ingestionId: 'ing-001',
    version: 1,
    status: DraftStatus.DRAFT_PRE_MATCH,
    createdAt: '2025-01-15T14:30:00Z',
    pipelineRunId: 'run-001',
    dataFormatUnderstanding: {
      detectedFormat: 'CSV',
      encoding: 'UTF-8',
      confidenceScore: 0.95,
      candidateFormats: [
        { format: 'CSV', score: 0.95 },
        { format: 'TSV', score: 0.03 },
      ],
    },
    schemaProfile: {
      columns: [
        { name: 'AccountID', inferredType: 'STRING', detectedFormat: null, nullable: false },
        { name: 'Amount', inferredType: 'DECIMAL', detectedFormat: '#,##0.00', nullable: false },
      ],
      completenessScore: 0.92,
      rowCount: 15420,
      profileVersion: 1,
    },
    accountDiscovery: {
      selectedAccountKey: 'AccountID',
      cardinalityScore: 0.98,
      candidateKeys: [{ column: 'AccountID', cardinalityScore: 0.98 }],
      mergeResolution: {
        mergesIdentified: false,
        mergeCount: 0,
        approvedBy: null,
        approvedAt: null,
      },
    },
    sidednessModel: {
      feeds: [
        { feedId: 'feed-bank', role: 'SOURCE', confidence: 0.91 },
        { feedId: 'feed-ledger', role: 'TARGET', confidence: 0.88 },
      ],
      feedCount: 2,
    },
    balanceHandling: {
      balanceIndicators: [{ column: 'Balance', indicatorType: 'RUNNING_BALANCE' }],
      balanceRowsDetected: true,
      balanceRowCount: 15420,
    },
    enabledValidations: {
      rules: [
        { ruleId: 'VAL-001', ruleName: 'Balance Continuity', enabled: true, policyReference: 'POL-001' },
        { ruleId: 'VAL-002', ruleName: 'Currency Check', enabled: false, reason: 'Not applicable' },
      ],
      validationPassResult: ValidationPassResult.PASS,
    },
    confidenceMetadata: {
      stepConfidenceScores: [
        { stepNumber: 1, confidenceScore: null, hitlTriggered: false, hitlType: null },
        { stepNumber: 2, stepName: 'Format Detection', confidenceScore: 0.95, hitlTriggered: false, hitlType: null },
        { stepNumber: 3, stepName: 'Schema Profiling', confidenceScore: 0.92, hitlTriggered: false, hitlType: null },
        { stepNumber: 4, confidenceScore: 0.98, hitlTriggered: false, hitlType: null },
        { stepNumber: 5, confidenceScore: 0.88, hitlTriggered: false, hitlType: null },
        { stepNumber: 6, confidenceScore: null, hitlTriggered: false, hitlType: null },
        { stepNumber: 7, confidenceScore: 0.90, hitlTriggered: false, hitlType: null },
      ],
      overallConfidence: 0.926,
    },
    auditMetadata: {
      totalMicroStepsExecuted: 28,
      gateTriggersCount: 0,
      humanInterventionsCount: 0,
      pipelineStartedAt: '2025-01-15T14:25:00Z',
      pipelineCompletedAt: '2025-01-15T14:30:00Z',
    },
  };
}

// ===========================================================================
// Ingestion Screen Tests
// ===========================================================================

describe('Ingestion Screen', () => {
  it('renders file metadata and Ingestion ID after Step 1 completes', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP1_COMPLETED,
      currentStep: 1,
    });

    const vm = buildIngestionScreenViewModel(sampleUpload, state, sampleIngestionPayload);

    expect(vm.fileMetadata).not.toBeNull();
    expect(vm.fileMetadata!.fileName).toBe('transactions.csv');
    expect(vm.fileMetadata!.fileSize).toBe(1024000);
    expect(vm.fileMetadata!.sourceIdentifier).toBe('sftp-feed-01');
    expect(vm.ingestionId).toBe('ing-001');
    expect(vm.step1Status).toBe('COMPLETED');
    expect(vm.continueEnabled).toBe(true);
  });

  it('shows IN_PROGRESS when Step 1 is executing', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP1_EXECUTING,
    });

    const vm = buildIngestionScreenViewModel(sampleUpload, state, null);

    expect(vm.step1Status).toBe('IN_PROGRESS');
    expect(vm.continueEnabled).toBe(false);
    expect(vm.fileMetadata).toBeNull();
    expect(vm.ingestionId).toBe('ing-001');
  });

  it('shows FAILED when Gate A trips on Step 1', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP1_GATE_A_HITLR,
    });

    const vm = buildIngestionScreenViewModel(sampleUpload, state, null);

    expect(vm.step1Status).toBe('FAILED');
    expect(vm.continueEnabled).toBe(false);
  });

  it('shows FAILED when pipeline is rejected', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.PIPELINE_REJECTED,
    });

    expect(deriveStep1Status(state)).toBe('FAILED');
  });

  it('shows COMPLETED when pipeline is past Step 1', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP3_EXECUTING,
      currentStep: 3,
    });

    expect(deriveStep1Status(state)).toBe('COMPLETED');
  });

  it('returns IN_PROGRESS when state is null', () => {
    expect(deriveStep1Status(null)).toBe('IN_PROGRESS');
  });

  it('buildFileMetadata extracts all fields', () => {
    const meta = buildFileMetadata(sampleIngestionPayload);
    expect(meta.fileName).toBe('transactions.csv');
    expect(meta.fileSize).toBe(1024000);
    expect(meta.timestamp).toBe('2025-01-15T10:00:00Z');
    expect(meta.sourceIdentifier).toBe('sftp-feed-01');
  });
});

// ===========================================================================
// Step Progress View Tests
// ===========================================================================

describe('Step Progress View', () => {
  it('renders 7 steps with correct status icons for executing state', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP3_EXECUTING,
      currentStep: 3,
    });

    const vm = buildStepProgressViewModel(state);

    expect(vm.steps.length).toBe(7);
    expect(vm.steps[0].statusIcon).toBe('✅'); // Step 1 completed
    expect(vm.steps[1].statusIcon).toBe('✅'); // Step 2 completed
    expect(vm.steps[2].statusIcon).toBe('⏳'); // Step 3 executing
    expect(vm.steps[3].statusIcon).toBe('⬜'); // Step 4 pending
    expect(vm.steps[4].statusIcon).toBe('⬜'); // Step 5 pending
    expect(vm.steps[5].statusIcon).toBe('⬜'); // Step 6 pending
    expect(vm.steps[6].statusIcon).toBe('⬜'); // Step 7 pending
  });

  it('shows ⛔ for Gate A halted step', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP4_GATE_A_HITLR,
      currentStep: 4,
    });

    const vm = buildStepProgressViewModel(state);

    expect(vm.steps[3].statusIcon).toBe('⛔');
    expect(vm.steps[3].executionMode).toBe(ExecutionMode.HITL_R);
  });

  it('shows ⚠️ for Gate B paused step', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP2_GATE_B_HITLT,
      currentStep: 2,
    });

    const vm = buildStepProgressViewModel(state);

    expect(vm.steps[1].statusIcon).toBe('⚠️');
    expect(vm.steps[1].executionMode).toBe(ExecutionMode.HITL_T);
  });

  it('highlights the current step', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP5_EXECUTING,
      currentStep: 5,
    });

    const vm = buildStepProgressViewModel(state);

    const currentSteps = vm.steps.filter((s) => s.isCurrent);
    expect(currentSteps.length).toBe(1);
    expect(currentSteps[0].stepNumber).toBe(5);
  });

  it('all steps show ✅ when DRAFT_PRODUCED', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.DRAFT_PRODUCED,
      currentStep: 7,
    });

    const vm = buildStepProgressViewModel(state);

    for (const step of vm.steps) {
      expect(step.statusIcon).toBe('✅');
    }
  });

  it('step names are populated', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP1_EXECUTING,
      currentStep: 1,
    });

    const vm = buildStepProgressViewModel(state);

    expect(vm.steps[0].stepName).toBe('File Ingestion');
    expect(vm.steps[6].stepName).toBe('Validation Setup');
  });

  it('CTA: Continue in AUTO mode after step completion', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP3_COMPLETED,
      currentStep: 3,
    });

    const buttons = buildCTAButtons(state);
    expect(buttons.some((b) => b.type === 'continue' && b.enabled)).toBe(true);
  });

  it('CTA: Review Required on gate trigger', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.STEP4_GATE_A_HITLR,
      currentStep: 4,
    });

    const buttons = buildCTAButtons(state);
    expect(buttons.some((b) => b.type === 'review_required' && b.enabled)).toBe(true);
  });

  it('CTA: disabled Step 8 button after Step 7 completion', () => {
    const state = makePipelineState({
      currentState: PipelineStateEnum.DRAFT_PRODUCED,
      currentStep: 7,
    });

    const buttons = buildCTAButtons(state);
    const outOfScope = buttons.find((b) => b.type === 'out_of_scope');
    expect(outOfScope).toBeDefined();
    expect(outOfScope!.enabled).toBe(false);
    expect(outOfScope!.label).toContain('Out of Scope');
  });
});

// ===========================================================================
// HITL-T Review Panel Tests
// ===========================================================================

describe('HITL-T Review Panel', () => {
  it('renders recommendation, confidence, evidence, and action buttons', () => {
    const payload = makeHITLTPayload();
    const vm = buildHITLReviewPanelViewModel(payload);

    expect(vm.recommendationSummary).toBe('Format detected as CSV with low confidence');
    expect(vm.suggestedAction).toBe(HITLAction.APPROVE);
    expect(vm.confidenceScore).toBe(0.45);
    expect(vm.evidenceItems.length).toBe(2);
    expect(vm.evidenceItems[0].type).toBe('header_analysis');
    expect(vm.actionButtons.length).toBe(3);
  });

  it('action buttons have correct variants', () => {
    const payload = makeHITLTPayload();
    const vm = buildHITLReviewPanelViewModel(payload);

    const approve = vm.actionButtons.find((b) => b.action === HITLAction.APPROVE);
    const edit = vm.actionButtons.find((b) => b.action === HITLAction.EDIT);
    const reject = vm.actionButtons.find((b) => b.action === HITLAction.REJECT);

    expect(approve?.variant).toBe('approve');
    expect(edit?.variant).toBe('edit');
    expect(reject?.variant).toBe('reject');
  });

  it('classifies confidence levels correctly', () => {
    expect(classifyConfidence(0.9, 0.7)).toBe('high');
    expect(classifyConfidence(0.7, 0.7)).toBe('high');
    expect(classifyConfidence(0.5, 0.7)).toBe('medium');
    expect(classifyConfidence(0.2, 0.7)).toBe('low');
    expect(classifyConfidence(0.0, 0.7)).toBe('low');
  });

  it('evidence items start collapsed', () => {
    const payload = makeHITLTPayload();
    const vm = buildHITLReviewPanelViewModel(payload);

    for (const item of vm.evidenceItems) {
      expect(item.expanded).toBe(false);
    }
  });

  it('includes suggested value from payload', () => {
    const payload = makeHITLTPayload();
    const vm = buildHITLReviewPanelViewModel(payload);

    expect(vm.suggestedValue).toEqual({ format: 'CSV' });
  });

  it('handles missing suggested value', () => {
    const payload = makeHITLTPayload({
      recommendation: {
        summary: 'Test',
        suggestedAction: HITLAction.APPROVE,
      },
    });
    const vm = buildHITLReviewPanelViewModel(payload);

    expect(vm.suggestedValue).toBeNull();
  });

  it('buildActionButtons returns only available actions', () => {
    const buttons = buildActionButtons([HITLAction.APPROVE, HITLAction.REJECT]);
    expect(buttons.length).toBe(2);
    expect(buttons.map((b) => b.action)).toEqual([HITLAction.APPROVE, HITLAction.REJECT]);
  });
});

// ===========================================================================
// PreMatch Review Screen Tests
// ===========================================================================

describe('PreMatch Review Screen', () => {
  it('renders all sections from the draft', () => {
    const draft = makeDraft();
    const vm = buildPreMatchReviewScreenViewModel(draft);

    // Status badge
    expect(vm.status).toBe(DraftStatus.DRAFT_PRE_MATCH);
    expect(vm.draftId).toBe('draft-001');
    expect(vm.ingestionId).toBe('ing-001');
    expect(vm.version).toBe(1);

    // Schema summary
    expect(vm.schemaSummary.columns.length).toBe(2);
    expect(vm.schemaSummary.columns[0].name).toBe('AccountID');
    expect(vm.schemaSummary.completenessScore).toBe(0.92);

    // Accounts & sidedness
    expect(vm.accountsSidedness.selectedAccountKey).toBe('AccountID');
    expect(vm.accountsSidedness.cardinalityScore).toBe(0.98);
    expect(vm.accountsSidedness.feeds.length).toBe(2);

    // Balance handling
    expect(vm.balanceHandling.balanceRowsDetected).toBe(true);
    expect(vm.balanceHandling.balanceIndicators.length).toBe(1);

    // Enabled validations
    expect(vm.enabledValidations.rules.length).toBe(2);
    expect(vm.enabledValidations.validationPassResult).toBe(ValidationPassResult.PASS);

    // Confidence summary
    expect(vm.confidenceSummary.stepScores.length).toBe(7);
    expect(vm.confidenceSummary.overallConfidence).toBe(0.926);

    // Proceed button always disabled
    expect(vm.proceedButtonEnabled).toBe(false);
  });

  it('schema columns include all fields', () => {
    const draft = makeDraft();
    const vm = buildPreMatchReviewScreenViewModel(draft);

    const col = vm.schemaSummary.columns[1];
    expect(col.name).toBe('Amount');
    expect(col.inferredType).toBe('DECIMAL');
    expect(col.detectedFormat).toBe('#,##0.00');
    expect(col.nullable).toBe(false);
  });

  it('validation rules show enabled/disabled status and reason', () => {
    const draft = makeDraft();
    const vm = buildPreMatchReviewScreenViewModel(draft);

    const enabled = vm.enabledValidations.rules.find((r) => r.ruleId === 'VAL-001');
    const disabled = vm.enabledValidations.rules.find((r) => r.ruleId === 'VAL-002');

    expect(enabled?.enabled).toBe(true);
    expect(enabled?.policyReference).toBe('POL-001');
    expect(disabled?.enabled).toBe(false);
    expect(disabled?.reason).toBe('Not applicable');
  });

  it('confidence summary uses step names from draft or defaults', () => {
    const draft = makeDraft();
    const vm = buildPreMatchReviewScreenViewModel(draft);

    // Step 2 has explicit stepName in draft
    expect(vm.confidenceSummary.stepScores[1].stepName).toBe('Format Detection');
    // Step 1 has no stepName, should use default
    expect(vm.confidenceSummary.stepScores[0].stepName).toBe('File Ingestion');
    // Step 4 has no stepName, should use default
    expect(vm.confidenceSummary.stepScores[3].stepName).toBe('Account Discovery');
  });

  it('merge resolution is displayed', () => {
    const draft = makeDraft();
    const vm = buildPreMatchReviewScreenViewModel(draft);

    expect(vm.accountsSidedness.mergeResolution.mergesIdentified).toBe(false);
    expect(vm.accountsSidedness.mergeResolution.mergeCount).toBe(0);
  });

  it('proceed button is always disabled (out of scope)', () => {
    const draft = makeDraft();
    const vm = buildPreMatchReviewScreenViewModel(draft);
    expect(vm.proceedButtonEnabled).toBe(false);
  });
});
