import styles from './ProgressBar.module.css';

export function ProgressBar({ current, total, label, amber = false }) {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;
  return (
    <div className={styles.wrapper}>
      {label && <div className={styles.label}>{current} / {total} {label}</div>}
      <div
        className={styles.track}
        role="progressbar"
        aria-valuenow={current}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-label={label}
      >
        <div
          className={`${styles.fill}${amber ? ` ${styles.fillAmber}` : ''}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
