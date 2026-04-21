import styles from './DashboardCard.module.css';

export function DashboardCard({ title, children, dimmed = false }) {
  return (
    <div className={styles.card} style={dimmed ? { opacity: 0.3 } : undefined}>
      {title && <h3 style={{ margin: '0 0 16px', fontSize: 'var(--text-base)', fontWeight: 'var(--font-weight-semibold)', color: 'var(--color-text-primary)' }}>{title}</h3>}
      {children}
    </div>
  );
}
