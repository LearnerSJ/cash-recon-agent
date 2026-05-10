import { v4 as uuidv4 } from 'uuid';
import { AuditEntryType, GateType } from '../types/index.js';
import type { AuditLogEntry, PropertiesFormValues } from '../types/index.js';
import { AUDIT_LOG_TABLE, putItem, queryItems } from './dynamodb-client.js';

// ---------------------------------------------------------------------------
// Audit log writers
// ---------------------------------------------------------------------------

/**
 * Logs a micro-step execution to the audit log.
 */
export async function logMicroStep(
  ingestionId: string,
  stepNumber: number,
  microStep: string,
  outcome: string,
  details?: Record<string, unknown>,
): Promise<void> {
  const entry: AuditLogEntry = {
    auditId: uuidv4(),
    ingestionId,
    entryType: AuditEntryType.MICRO_STEP_EXECUTION,
    stepNumber,
    microStep,
    outcome,
    details: details as AuditLogEntry['details'],
    timestamp: new Date().toISOString(),
  };

  await putItem(AUDIT_LOG_TABLE, entry as unknown as Record<string, unknown>);
}

/**
 * Logs a gate evaluation to the audit log.
 */
export async function logGateEvaluation(
  ingestionId: string,
  stepNumber: number,
  gateType: GateType,
  result: string,
  scores?: { confidenceScore?: number },
): Promise<void> {
  const entry: AuditLogEntry = {
    auditId: uuidv4(),
    ingestionId,
    entryType: AuditEntryType.GATE_EVALUATION,
    stepNumber,
    outcome: result,
    details: {
      gateType,
      gateResult: result,
      confidenceScore: scores?.confidenceScore,
    },
    timestamp: new Date().toISOString(),
  };

  await putItem(AUDIT_LOG_TABLE, entry as unknown as Record<string, unknown>);
}

/**
 * Logs a human intervention to the audit log.
 */
export async function logHumanIntervention(
  ingestionId: string,
  stepNumber: number,
  operatorId: string,
  decision: string,
  reason: string,
): Promise<void> {
  const entry: AuditLogEntry = {
    auditId: uuidv4(),
    ingestionId,
    entryType: AuditEntryType.HUMAN_INTERVENTION,
    stepNumber,
    outcome: decision,
    details: {
      operatorId,
      decision,
      reason,
    },
    timestamp: new Date().toISOString(),
  };

  await putItem(AUDIT_LOG_TABLE, entry as unknown as Record<string, unknown>);
}

/**
 * Logs a state transition to the audit log.
 */
export async function logStateTransition(
  ingestionId: string,
  stepNumber: number,
  fromState: string,
  toState: string,
): Promise<void> {
  const entry: AuditLogEntry = {
    auditId: uuidv4(),
    ingestionId,
    entryType: AuditEntryType.STATE_TRANSITION,
    stepNumber,
    outcome: `${fromState} → ${toState}`,
    timestamp: new Date().toISOString(),
  };

  await putItem(AUDIT_LOG_TABLE, entry as unknown as Record<string, unknown>);
}

/**
 * Logs an error to the audit log.
 */
export async function logError(
  ingestionId: string,
  stepNumber: number,
  microStep: string,
  errorMessage: string,
): Promise<void> {
  const entry: AuditLogEntry = {
    auditId: uuidv4(),
    ingestionId,
    entryType: AuditEntryType.ERROR,
    stepNumber,
    microStep,
    outcome: 'ERROR',
    details: {
      errorMessage,
    },
    timestamp: new Date().toISOString(),
  };

  await putItem(AUDIT_LOG_TABLE, entry as unknown as Record<string, unknown>);
}

/**
 * Logs a property decision submission (wizard form) to the audit log.
 */
export async function logPropertyDecision(
  ingestionId: string,
  stepNumber: number,
  operatorId: string,
  formValues: PropertiesFormValues,
): Promise<void> {
  const entry: AuditLogEntry = {
    auditId: uuidv4(),
    ingestionId,
    entryType: AuditEntryType.HUMAN_INTERVENTION,
    stepNumber,
    microStep: '7.12',
    outcome: 'PROPERTY_DECISION_SUBMITTED',
    details: {
      operatorId,
      formValues,
      regulatoryFlags: formValues.regulatoryFlags,
      goldenSource: formValues.goldenSource,
      writeOffThreshold: formValues.writeOffThreshold,
    } as AuditLogEntry['details'],
    timestamp: new Date().toISOString(),
  };

  await putItem(AUDIT_LOG_TABLE, entry as unknown as Record<string, unknown>);
}

/**
 * Logs a settings summary confirmation to the audit log.
 */
export async function logSettingsConfirmation(
  ingestionId: string,
  stepNumber: number,
  operatorId: string,
): Promise<void> {
  const entry: AuditLogEntry = {
    auditId: uuidv4(),
    ingestionId,
    entryType: AuditEntryType.HUMAN_INTERVENTION,
    stepNumber,
    microStep: '7.13',
    outcome: 'SETTINGS_SUMMARY_CONFIRMED',
    details: {
      operatorId,
      decision: 'CONFIRMED',
    },
    timestamp: new Date().toISOString(),
  };

  await putItem(AUDIT_LOG_TABLE, entry as unknown as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// Audit trail retrieval
// ---------------------------------------------------------------------------

/**
 * Retrieves the full audit trail for a given Ingestion ID, sorted by timestamp.
 */
export async function getAuditTrail(
  ingestionId: string,
): Promise<AuditLogEntry[]> {
  const items = await queryItems(
    AUDIT_LOG_TABLE,
    'ingestionId = :ingestionId',
    { ':ingestionId': ingestionId },
  );

  const entries = items as unknown as AuditLogEntry[];

  // Sort by timestamp ascending
  return entries.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );
}
