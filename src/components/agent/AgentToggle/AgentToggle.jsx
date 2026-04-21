import styles from './AgentToggle.module.css';

export function AgentToggle({ enabled, onChange, disabled = false }) {
  return (
    <button
      role="switch"
      aria-checked={enabled}
      aria-label="Enable Agentic Mode"
      disabled={disabled}
      className={`${styles.track}${enabled ? ` ${styles.on}` : ''}`}
      onClick={() => onChange(!enabled)}
      onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onChange(!enabled); } }}
    >
      <span className={styles.thumb} />
    </button>
  );
}
