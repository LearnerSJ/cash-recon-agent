import styles from './DashboardLayout.module.css';

export function DashboardLayout({ children }) {
  return <div className={styles.layout}>{children}</div>;
}
