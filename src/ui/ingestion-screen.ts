import type { PipelineState } from '../types/pipeline.js';
import type { IngestionRegisteredPayload } from '../types/events.js';
import { PipelineStateEnum } from '../types/enums.js';

// ---------------------------------------------------------------------------
// View-model types
// ---------------------------------------------------------------------------

/** Upload progress model for the file upload component. */
export interface FileUploadModel {
  fileName: string;
  fileSize: number;
  uploadProgress: number; // 0–100
}

/** File metadata displayed after ingestion registration. */
export interface FileMetadataItem {
  fileName: string;
  fileSize: number;
  timestamp: string;
  sourceIdentifier: string;
}

/** Step 1 completion status. */
export type Step1Status = 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';

/** Complete view model for the Ingestion Screen. */
export interface IngestionScreenViewModel {
  fileUpload: FileUploadModel;
  fileMetadata: FileMetadataItem | null;
  ingestionId: string | null;
  step1Status: Step1Status;
  continueEnabled: boolean;
}

// ---------------------------------------------------------------------------
// Derivation functions
// ---------------------------------------------------------------------------

/**
 * Derive Step 1 status from the pipeline state.
 */
export function deriveStep1Status(state: PipelineState | null): Step1Status {
  if (!state) return 'IN_PROGRESS';

  const s = state.currentState;
  if (
    s === PipelineStateEnum.STEP1_COMPLETED ||
    s === PipelineStateEnum.STEP2_EXECUTING ||
    s === PipelineStateEnum.STEP2_COMPLETED ||
    s === PipelineStateEnum.STEP3_EXECUTING ||
    s === PipelineStateEnum.STEP3_COMPLETED ||
    s === PipelineStateEnum.STEP4_EXECUTING ||
    s === PipelineStateEnum.STEP4_COMPLETED ||
    s === PipelineStateEnum.STEP5_EXECUTING ||
    s === PipelineStateEnum.STEP5_COMPLETED ||
    s === PipelineStateEnum.STEP6_EXECUTING ||
    s === PipelineStateEnum.STEP6_COMPLETED ||
    s === PipelineStateEnum.STEP7_EXECUTING ||
    s === PipelineStateEnum.STEP7_COMPLETED ||
    s === PipelineStateEnum.DRAFT_PRODUCED
  ) {
    return 'COMPLETED';
  }

  if (
    s === PipelineStateEnum.STEP1_GATE_A_HITLR ||
    s === PipelineStateEnum.PIPELINE_REJECTED
  ) {
    return 'FAILED';
  }

  return 'IN_PROGRESS';
}

/**
 * Build the file metadata item from an IngestionRegistered event payload.
 */
export function buildFileMetadata(
  payload: IngestionRegisteredPayload,
): FileMetadataItem {
  return {
    fileName: payload.metadata.fileName,
    fileSize: payload.metadata.fileSize,
    timestamp: payload.metadata.timestamp,
    sourceIdentifier: payload.metadata.sourceIdentifier,
  };
}

/**
 * Build the complete Ingestion Screen view model.
 */
export function buildIngestionScreenViewModel(
  fileUpload: FileUploadModel,
  pipelineState: PipelineState | null,
  ingestionPayload: IngestionRegisteredPayload | null,
): IngestionScreenViewModel {
  const step1Status = deriveStep1Status(pipelineState);
  const ingestionId = pipelineState?.ingestionId ?? null;
  const fileMetadata = ingestionPayload
    ? buildFileMetadata(ingestionPayload)
    : null;
  const continueEnabled = step1Status === 'COMPLETED';

  return {
    fileUpload,
    fileMetadata,
    ingestionId,
    step1Status,
    continueEnabled,
  };
}
