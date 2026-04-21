import { useEffect, useRef } from 'react';
import styles from './AgentActivityFeed.module.css';

const DOT_CLASS = {
  complete: styles.dotComplete,
  running:  styles.dotRunning,
  warning:  styles.dotWarning,
  error:    styles.dotError,
};

export function AgentActivityFeed({ entries }) {
  const feedRef = useRef(null);
  const bottomRef = useRef(null);
  const userScrolledUp = useRef(false);

  // Track if user has scrolled up inside the feed
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    const onScroll = () => {
      userScrolledUp.current = el.scrollHeight - el.scrollTop - el.clientHeight > 40;
    };
    el.addEventListener('scroll', onScroll);
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  // Only auto-scroll the feed div itself, not the page, and only if user hasn't scrolled up
  useEffect(() => {
    if (!userScrolledUp.current && feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [entries]);

  return (
    <div ref={feedRef} className={styles.feed} aria-live="polite" aria-label="Agent activity log">
      {entries.map((e, i) => (
        <div key={e.id} className={styles.entry} style={{ animationDelay: `${i * 50}ms` }}>
          <span className={styles.ts}>{e.timestamp}</span>
          <span className={`${styles.dot} ${DOT_CLASS[e.status] ?? styles.dotComplete}`} />
          <span className={styles.msg}>{e.message}</span>
        </div>
      ))}
      <div ref={bottomRef} />
    </div>
  );
}
