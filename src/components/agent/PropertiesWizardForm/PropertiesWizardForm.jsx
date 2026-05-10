import React, { useState, useMemo } from 'react';
import { validatePropertiesForm } from '../../../engine/properties-validation.js';
import styles from './PropertiesWizardForm.module.css';

export function PropertiesWizardForm({ payload, onConfirm, onSkip }) {
  const { visibility, recommendation, upstreamContext } = payload;
  const suggested = recommendation.suggestedValue;

  const [formValues, setFormValues] = useState(() => ({ ...suggested }));

  const update = (key, value) => setFormValues(prev => ({ ...prev, [key]: value }));

  const validationResult = useMemo(
    () => validatePropertiesForm(formValues, visibility),
    [formValues, visibility],
  );

  const handleSubmit = () => {
    if (!validationResult.valid) return;
    onConfirm({ action: 'EDIT', editedValue: formValues });
  };

  return (
    <>
      <div className={styles.banner} role="alert">
        ⚠️ Step 7 — Configure reconciliation properties. Review agent suggestions and confirm.
      </div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Properties Configuration</h3>

        {/* Upstream context */}
        <div className={styles.context} data-testid="upstream-context">
          <div className={styles.contextLabel}>Upstream Context</div>
          <div>Format: {upstreamContext.detectedFormat}</div>
          {upstreamContext.inferredRoles.length > 0 && (
            <div>Roles: {upstreamContext.inferredRoles.map(r => `${r.feedId} (${r.role})`).join(', ')}</div>
          )}
          {upstreamContext.balanceIndicators.length > 0 && (
            <div>Balance indicators: {upstreamContext.balanceIndicators.map(b => `${b.column} [${b.indicatorType}]`).join(', ')}</div>
          )}
        </div>

        {/* Amount Tolerance — always visible */}
        <div className={styles.section} data-testid="field-amountTolerance">
          <span className={styles.sectionLabel}>Amount Tolerance</span>
          <div className={styles.fieldRow}>
            <span className={styles.fieldLabel}>Tolerance value</span>
            <input
              className={styles.input}
              type="number"
              step="any"
              value={formValues.amountTolerance}
              onChange={e => update('amountTolerance', Number(e.target.value))}
            />
          </div>
        </div>

        {/* Date Tolerance — always visible */}
        <div className={styles.section} data-testid="field-dateTolerance">
          <span className={styles.sectionLabel}>Date Tolerance (days)</span>
          <div className={styles.fieldRow}>
            <span className={styles.fieldLabel}>Tolerance value</span>
            <input
              className={styles.input}
              type="number"
              step="1"
              value={formValues.dateTolerance}
              onChange={e => update('dateTolerance', Number(e.target.value))}
            />
          </div>
        </div>

        {/* Record Editing — always visible */}
        <div className={styles.section} data-testid="field-recordEditing">
          <span className={styles.sectionLabel}>Record Editing</span>
          <Toggle
            label="Enable record editing"
            value={formValues.recordEditingEnabled}
            onChange={v => update('recordEditingEnabled', v)}
          />
        </div>

        {/* Regulatory Flags — always visible */}
        <div className={styles.section} data-testid="field-regulatoryFlags">
          <span className={styles.sectionLabel}>Regulatory Flags</span>
          {visibility.regulatoryFlags.promptFlags.map(flag => (
            <Toggle
              key={flag}
              label={flag}
              value={formValues.regulatoryFlags.some(f => f.code === flag && f.enabled)}
              onChange={v => {
                const existing = formValues.regulatoryFlags.filter(f => f.code !== flag);
                update('regulatoryFlags', [...existing, { code: flag, enabled: v, applicableRecTypes: [] }]);
              }}
            />
          ))}
        </div>

        {/* Golden Source — always visible */}
        <div className={styles.section} data-testid="field-goldenSource">
          <span className={styles.sectionLabel}>Golden Source</span>
          <div className={styles.fieldRow}>
            <span className={styles.fieldLabel}>Authoritative feed</span>
            <select
              className={styles.select}
              value={formValues.goldenSource}
              onChange={e => update('goldenSource', e.target.value)}
            >
              <option value="LEFT">LEFT</option>
              <option value="RIGHT">RIGHT</option>
            </select>
          </div>
        </div>

        {/* Write-offs Enable — always visible */}
        <div className={styles.section} data-testid="field-writeOffsEnable">
          <span className={styles.sectionLabel}>Write-offs</span>
          <Toggle
            label="Enable write-offs"
            value={formValues.writeOffsEnabled}
            onChange={v => update('writeOffsEnabled', v)}
          />
        </div>

        {/* Write-off Threshold — conditional on writeOffsEnabled */}
        {formValues.writeOffsEnabled && visibility.writeOffThreshold.visible && (
          <div className={styles.section} data-testid="field-writeOffThreshold">
            <span className={styles.sectionLabel}>Write-off Threshold</span>
            <div className={styles.fieldRow}>
              <span className={styles.fieldLabel}>Threshold amount</span>
              <input
                className={styles.input}
                type="number"
                step="any"
                value={formValues.writeOffThreshold ?? ''}
                onChange={e => update('writeOffThreshold', e.target.value === '' ? null : Number(e.target.value))}
              />
            </div>
          </div>
        )}

        {/* Quantity/Rate Tolerance — conditional */}
        {visibility.quantityRateTolerance.visible && (
          <div className={styles.section} data-testid="field-quantityRateTolerance">
            <span className={styles.sectionLabel}>
              {visibility.quantityRateTolerance.toleranceType === 'rate' ? 'Rate Tolerance' : 'Quantity Tolerance'}
            </span>
            <div className={styles.fieldRow}>
              <span className={styles.fieldLabel}>Tolerance value</span>
              <input
                className={styles.input}
                type="number"
                step="any"
                value={formValues.quantityRateTolerance ?? ''}
                onChange={e => update('quantityRateTolerance', e.target.value === '' ? null : Number(e.target.value))}
              />
            </div>
          </div>
        )}

        {/* PII Encryption — conditional (D29 only) */}
        {visibility.piiEncryption.visible && (
          <div className={styles.section} data-testid="field-piiEncryption">
            <span className={styles.sectionLabel}>PII Encryption</span>
            <Toggle
              label="Enable PII encryption"
              value={formValues.piiEncryption?.enabled ?? false}
              onChange={v => update('piiEncryption', v ? { enabled: true, encryptedFields: [], roleBasedDecryption: [] } : null)}
            />
          </div>
        )}

        {/* Intraday Proofing — conditional */}
        {visibility.intradayProofing.visible && (
          <div className={styles.section} data-testid="field-intradayProofing">
            <span className={styles.sectionLabel}>Intraday Proofing</span>
            <Toggle
              label={`Enable intraday proofing (${visibility.intradayProofing.detectedFormat})`}
              value={formValues.intradayProofingEnabled ?? false}
              onChange={v => update('intradayProofingEnabled', v)}
            />
          </div>
        )}

        {/* Cash Proof Formula — conditional, read-only */}
        {visibility.cashProofFormula.visible && (
          <div className={styles.section} data-testid="field-cashProofFormula">
            <span className={styles.sectionLabel}>Cash Proof Formula (auto-configured)</span>
            <div className={styles.readOnly}>
              {formValues.cashProofFormula?.formula ?? 'Not configured'}
            </div>
          </div>
        )}

        {/* Actions */}
        <div className={styles.actions}>
          <button
            className={styles.btnSubmit}
            disabled={!validationResult.valid}
            onClick={handleSubmit}
            data-testid="submit-btn"
          >
            Confirm Properties
          </button>
          <button className={styles.btnSkip} onClick={onSkip}>Skip</button>
        </div>
      </div>
    </>
  );
}

function Toggle({ label, value, onChange }) {
  return (
    <div className={styles.toggle}>
      <span className={styles.toggleLabel}>{label}</span>
      <button
        type="button"
        className={`${styles.toggleBtn} ${value ? styles.toggleBtnOn : styles.toggleBtnOff}`}
        onClick={() => onChange(!value)}
        aria-pressed={value}
      >
        <span className={styles.toggleKnob} style={{ left: value ? 20 : 2 }} />
      </button>
    </div>
  );
}
