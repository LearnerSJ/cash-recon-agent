import { useEffect, useRef, useState } from 'react';
import { TierBadge } from '../TierBadge/TierBadge.jsx';
import styles from './HITLRModal.module.css';

export function HITLRModal({ stepName, complianceNote, agentSuggestions, onApprove, onDefer, persona }) {
  const [confirmed, setConfirmed] = useState(false);
  const [sigName, setSigName] = useState('');
  const [sigRole, setSigRole] = useState('');
  const [dateTol, setDateTol] = useState(1);
  const firstRef = useRef(null);

  const canApprove = confirmed && sigName.trim() && sigRole.trim();
  const isApprover = persona === 'approver';
  const disabled = false; // All users can fill in the form — read-only banner is informational only

  // Focus first element on mount
  useEffect(() => { firstRef.current?.focus(); }, []);

  // Tab trap
  const handleKeyDown = (e) => {
    if (e.key !== 'Tab') return;
    const focusable = Array.from(
      e.currentTarget.querySelectorAll('button, input, select, [tabindex]:not([tabindex="-1"])')
    ).filter(el => !el.disabled);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return (
    <div className={styles.overlay}>
      <div className={styles.modal} onKeyDown={handleKeyDown} role="dialog" aria-modal="true" aria-labelledby="hitlr-title">
        {!isApprover && (
          <div className={styles.readOnlyBanner}>
            View only — policy approval must be submitted by an authorised Business Approver.
          </div>
        )}

        <div className={styles.header}>
          <h2 id="hitlr-title" className={styles.title}>Policy Approval Required</h2>
          <TierBadge tier="HITL-R" />
        </div>

        <div className={styles.complianceBox}>{complianceNote}</div>

        {/* Amount tolerance */}
        <div className={styles.section}>
          <label className={styles.sectionLabel}>Amount Tolerance</label>
          <div className={styles.inputRow}>
            <select className={styles.currencySelect} disabled={disabled} ref={firstRef}>
              <option>GBP</option><option>USD</option><option>EUR</option>
            </select>
            <input className={styles.input} type="number" step="0.01" defaultValue={agentSuggestions?.amountTolerance?.replace('£','') ?? '0.50'} disabled={disabled} />
            {agentSuggestions?.amountTolerance && (
              <span className={styles.suggestionChip}>Agent: {agentSuggestions.amountTolerance}</span>
            )}
          </div>
        </div>

        {/* Date tolerance */}
        <div className={styles.section}>
          <label className={styles.sectionLabel}>Date Tolerance</label>
          <div className={styles.segmented}>
            {[0, 1, 2, 3, 'Custom'].map(v => (
              <button
                key={v}
                className={`${styles.segBtn}${dateTol === v ? ` ${styles.active}` : ''}`}
                onClick={() => !disabled && setDateTol(v)}
                disabled={disabled}
              >
                {v === 'Custom' ? 'Custom' : `${v}d`}
              </button>
            ))}
          </div>
        </div>

        {/* Write-off threshold */}
        <div className={styles.section}>
          <label className={styles.sectionLabel}>Write-off Threshold</label>
          <div className={styles.inputRow}>
            <input className={styles.input} type="number" placeholder="Auto threshold" defaultValue={agentSuggestions?.writeOffThreshold ?? 10} disabled={disabled} />
            <input className={styles.input} type="number" placeholder="Manual threshold" disabled={disabled} />
          </div>
        </div>

        {/* Signatory */}
        <div className={styles.section}>
          <label className={styles.sectionLabel}>Authorised Signatory</label>
          <div className={styles.signatoryRow}>
            <input className={styles.input} placeholder="Full name" value={sigName} onChange={e => setSigName(e.target.value)} disabled={disabled} />
            <input className={styles.input} placeholder="Role / Title" value={sigRole} onChange={e => setSigRole(e.target.value)} disabled={disabled} />
          </div>
        </div>

        {/* Confirmation checkbox */}
        <label className={styles.checkRow}>
          <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={disabled} />
          I confirm I am authorised to set risk tolerances for this reconciliation configuration.
        </label>

        <button className={styles.approveBtn} disabled={!canApprove || disabled} onClick={onApprove}>
          Approve Policy Settings
        </button>
        <button className={styles.deferBtn} onClick={onDefer}>
          Defer — assign to another approver
        </button>
      </div>
    </div>
  );
}
