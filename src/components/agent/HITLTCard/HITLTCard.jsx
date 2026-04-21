import { ProgressBar } from '../ProgressBar/ProgressBar.jsx';
import styles from './HITLTCard.module.css';

export function HITLTCard({
  fieldName, recommendation, confidence, alternatives,
  rationale, sampleValues, persona,
  onAccept, onAdjust, onSkip,
}) {
  const isAmber = confidence < 85;

  if (persona === 'approver') {
    return (
      <>
        <div className={styles.pauseBanner} role="alert">
          ⚠️ One data field needs a label — your input is required before the agent can continue.
        </div>
        <div className={styles.approverCard}>
          <p className={styles.approverQuestion}>
            One data field needs a label. The agent suggests <strong>"{recommendation}"</strong>.
            Does this sound right for your account data?
          </p>
          <div className={styles.approverActions}>
            <button className={styles.btnAccept} onClick={onAccept}>Accept</button>
            <button className={styles.btnAdjust} onClick={onAdjust}>No, use a different label</button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className={styles.pauseBanner} role="alert">
        ⚠️ Agent paused — confidence below threshold for field <strong>{fieldName}</strong>. Your review is required.
      </div>
      <div className={styles.card}>
        <h3 className={styles.fieldName}>{fieldName}</h3>
        <p className={styles.recommendation}>
          Suggested label: <span className={styles.recValue}>"{recommendation}"</span>
        </p>

        <div className={styles.thresholdRow}>
          <span className={styles.thresholdLabel}>85% threshold</span>
          <div className={styles.thresholdMarker} />
          <ProgressBar current={confidence} total={100} label="confidence" amber={isAmber} />
        </div>

        <table className={styles.sampleTable}>
          <thead><tr><th>Sample Value</th></tr></thead>
          <tbody>
            {sampleValues.map(v => <tr key={v}><td>{v}</td></tr>)}
          </tbody>
        </table>

        <select className={styles.altSelect} defaultValue={recommendation}>
          {alternatives.map(a => <option key={a}>{a}</option>)}
        </select>

        <details className={styles.rationaleDetails}>
          <summary>View agent rationale</summary>
          <p className={styles.rationaleText}>{rationale}</p>
        </details>

        <div className={styles.actions}>
          <button className={styles.btnAccept} onClick={onAccept}>Accept</button>
          <button className={styles.btnAdjust} onClick={onAdjust}>Choose Different</button>
          <button className={styles.btnSkip} onClick={onSkip}>Skip</button>
        </div>
      </div>
    </>
  );
}
