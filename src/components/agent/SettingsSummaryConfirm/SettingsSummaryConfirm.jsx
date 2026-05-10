import React from 'react';
import styles from './SettingsSummaryConfirm.module.css';

export function SettingsSummaryConfirm({ formValues, recType, enabledRules, onConfirm, onBack }) {
  return (
    <div className={styles.panel}>
      <h3 className={styles.title}>Settings Summary</h3>

      {/* Rec Type */}
      <div className={styles.section}>
        <span className={styles.sectionLabel}>Reconciliation Type</span>
        <div className={styles.row}>
          <span className={styles.label}>Name</span>
          <span className={styles.value}>{recType.name}</span>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>Code</span>
          <span className={styles.value}>{recType.code}</span>
        </div>
      </div>

      {/* Tolerances */}
      <div className={styles.section}>
        <span className={styles.sectionLabel}>Tolerances</span>
        <div className={styles.row}>
          <span className={styles.label}>Amount</span>
          <span className={styles.value}>{formValues.amountTolerance}</span>
        </div>
        <div className={styles.row}>
          <span className={styles.label}>Date (days)</span>
          <span className={styles.value}>{formValues.dateTolerance}</span>
        </div>
        {formValues.quantityRateTolerance != null && (
          <div className={styles.row}>
            <span className={styles.label}>Quantity/Rate</span>
            <span className={styles.value}>{formValues.quantityRateTolerance}</span>
          </div>
        )}
      </div>

      {/* Write-offs */}
      <div className={styles.section}>
        <span className={styles.sectionLabel}>Write-offs</span>
        <div className={styles.row}>
          <span className={styles.label}>Enabled</span>
          <span className={styles.value}>{formValues.writeOffsEnabled ? 'Yes' : 'No'}</span>
        </div>
        {formValues.writeOffsEnabled && formValues.writeOffThreshold != null && (
          <div className={styles.row}>
            <span className={styles.label}>Threshold</span>
            <span className={styles.value}>{formValues.writeOffThreshold}</span>
          </div>
        )}
      </div>

      {/* Record Editing */}
      <div className={styles.section}>
        <span className={styles.sectionLabel}>Record Editing</span>
        <div className={styles.row}>
          <span className={styles.label}>Enabled</span>
          <span className={styles.value}>{formValues.recordEditingEnabled ? 'Yes' : 'No'}</span>
        </div>
      </div>

      {/* Golden Source */}
      <div className={styles.section}>
        <span className={styles.sectionLabel}>Golden Source</span>
        <div className={styles.row}>
          <span className={styles.label}>Authoritative feed</span>
          <span className={styles.value}>{formValues.goldenSource}</span>
        </div>
      </div>

      {/* Regulatory Flags */}
      {formValues.regulatoryFlags.length > 0 && (
        <div className={styles.section}>
          <span className={styles.sectionLabel}>Regulatory Flags</span>
          <ul className={styles.ruleList}>
            {formValues.regulatoryFlags
              .filter(f => f.enabled)
              .map(f => <li key={f.code}>{f.code}</li>)}
          </ul>
        </div>
      )}

      {/* PII Encryption */}
      {formValues.piiEncryption && (
        <div className={styles.section}>
          <span className={styles.sectionLabel}>PII Encryption</span>
          <div className={styles.row}>
            <span className={styles.label}>Enabled</span>
            <span className={styles.value}>{formValues.piiEncryption.enabled ? 'Yes' : 'No'}</span>
          </div>
        </div>
      )}

      {/* Intraday Proofing */}
      {formValues.intradayProofingEnabled != null && (
        <div className={styles.section}>
          <span className={styles.sectionLabel}>Intraday Proofing</span>
          <div className={styles.row}>
            <span className={styles.label}>Enabled</span>
            <span className={styles.value}>{formValues.intradayProofingEnabled ? 'Yes' : 'No'}</span>
          </div>
        </div>
      )}

      {/* Cash Proof Formula */}
      {formValues.cashProofFormula && (
        <div className={styles.section}>
          <span className={styles.sectionLabel}>Cash Proof Formula</span>
          <div className={styles.row}>
            <span className={styles.label}>Formula</span>
            <span className={styles.value}>{formValues.cashProofFormula.formula}</span>
          </div>
        </div>
      )}

      {/* Enabled Rules */}
      {enabledRules.length > 0 && (
        <div className={styles.section}>
          <span className={styles.sectionLabel}>Enabled Validation Rules</span>
          <ul className={styles.ruleList}>
            {enabledRules.map(rule => <li key={rule}>{rule}</li>)}
          </ul>
        </div>
      )}

      {/* Actions */}
      <div className={styles.actions}>
        <button
          className={styles.btnConfirm}
          onClick={onConfirm}
          data-testid="confirm-btn"
        >
          Confirm Settings
        </button>
        <button className={styles.btnBack} onClick={onBack}>Back</button>
      </div>
    </div>
  );
}
