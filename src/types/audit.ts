import { AuditEntryType, GateType } from './enums.js';

/**
 * A single entry in the structured audit log.
 * Partition key: ingestionId, Sort key: auditId.
 */
export interface AuditLogEntry {
  /** Unique audit entry identifier (UUID). */
  auditId: string;
  /** Ingestion ID this entry belongs to (UUID). */
  ingestionId: string;
  /** Type of audit entry. */
  entryType: AuditEntryType;
  /** Step number (1–7). */
  stepNumber: number;
  /** Micro-step identifier (e.g. "1.2", "3.5"). */
  microStep?: string | null;
  /** Result of the operation. */
  outcome: string;
  /** Context-specific details. */
  details?: {
    gateType?: GateType;
    gateResult?: string;
    confidenceScore?: number;
    operatorId?: string;
    decision?: string;
    reason?: string;
    originalValue?: unknown;
    newValue?: unknown;
    policyReference?: string;
    errorMessage?: string;
  };
  /** ISO 8601 timestamp. */
  timestamp: string;
}
