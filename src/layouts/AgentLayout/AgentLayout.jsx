import styles from './AgentLayout.module.css';

export function AgentLayout({ sidebar, children, mainRef }) {
  return (
    <div className={styles.layout}>
      <aside className={styles.sidebar}>{sidebar}</aside>
      <main className={styles.main} ref={mainRef}>{children}</main>
    </div>
  );
}
