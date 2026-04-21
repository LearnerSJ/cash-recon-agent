import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { DashboardLayout } from '../../layouts/DashboardLayout/DashboardLayout.jsx';
import { DashboardCard } from '../../components/dashboard/DashboardCard/DashboardCard.jsx';
import { AgentToggle } from '../../components/agent/AgentToggle/AgentToggle.jsx';
import { api } from '../../api/client.js';
import styles from './Dashboard.module.css';

export function Dashboard() {
  const [agentEnabled, setAgentEnabled] = useState(false);
  const [showPopover, setShowPopover] = useState(false);
  const [stats, setStats] = useState({ recentReconciliations: 0, pendingExceptions: 0, configsInProgress: 0 });
  const navigate = useNavigate();

  useEffect(() => {
    const fetchStats = () => {
      api.getDashboardStats().then(s => setStats(s)).catch(() => {});
    };
    fetchStats();
    const t = setInterval(fetchStats, 5000);
    return () => clearInterval(t);
  }, []);

  return (
    <DashboardLayout>
      <h1 className={styles.heading}>My Dashboard</h1>

      <div className={styles.cardGrid}>
        <DashboardCard title="Recent Reconciliations" dimmed={agentEnabled}>
          <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--text-sm)' }}>
            {stats.recentReconciliations === 0
              ? 'None completed today'
              : `${stats.recentReconciliations} completed today`}
          </p>
        </DashboardCard>
        <DashboardCard title="Pending Exceptions" dimmed={agentEnabled}>
          <p style={{ color: stats.pendingExceptions > 0 ? '#b71c1c' : 'var(--color-text-muted)', fontSize: 'var(--text-sm)' }}>
            {stats.pendingExceptions === 0
              ? 'No items pending review'
              : `${stats.pendingExceptions} item${stats.pendingExceptions !== 1 ? 's' : ''} require review`}
          </p>
        </DashboardCard>
        <DashboardCard title="Configuration" dimmed={agentEnabled}>
          <p style={{ color: 'var(--color-text-muted)', fontSize: 'var(--text-sm)' }}>
            {stats.configsInProgress === 0
              ? 'No configs in progress'
              : `${stats.configsInProgress} config${stats.configsInProgress !== 1 ? 's' : ''} in progress`}
          </p>
        </DashboardCard>
      </div>

      <div className={styles.banner}>
        <div className={styles.bannerTop}>
          <div className={styles.bannerLeft}>
            <h2 className={styles.bannerTitle}>Agentic AI Onboarding</h2>
          </div>
          <div className={styles.bannerRight}>
            <span className={styles.toggleLabel}>Enable Agentic Mode</span>
            <AgentToggle enabled={agentEnabled} onChange={setAgentEnabled} />
            <div style={{ position: 'relative' }}>
              <button className={styles.whatBtn} onClick={() => setShowPopover(v => !v)}>
                What does this do?
              </button>
              {showPopover && (
                <div style={{
                  position: 'absolute', top: '110%', right: 0, width: 300,
                  background: '#fff', border: '1px solid #e0e0e0', borderRadius: 8,
                  padding: '16px', boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
                  zIndex: 200, color: '#424242', fontSize: 13, lineHeight: 1.6,
                }}>
                  <p style={{ margin: '0 0 8px', fontWeight: 600, color: '#0d2137' }}>Agentic Mode</p>
                  <p style={{ margin: '0 0 8px' }}>The AI agent will automatically work through your reconciliation files in 7 steps:</p>
                  <ol style={{ margin: '0 0 8px', paddingLeft: 18 }}>
                    <li>Ingest &amp; validate your files</li>
                    <li>Detect file format and encoding</li>
                    <li>Profile the data schema</li>
                    <li>Discover account keys</li>
                    <li>Assign feed roles</li>
                    <li>Apply default configuration</li>
                    <li>Configure validation rules</li>
                  </ol>
                  <p style={{ margin: 0, color: '#757575' }}>You approve at key decision points. The agent never goes live without your sign-off.</p>
                  <button onClick={() => setShowPopover(false)} style={{ marginTop: 10, background: 'none', border: 'none', color: '#1e88e5', cursor: 'pointer', fontSize: 12, padding: 0 }}>Close</button>
                </div>
              )}
            </div>
          </div>
        </div>

        {agentEnabled && (
          <div className={styles.bannerBottom}>
            <div className={styles.statusRow}>
              <span className={styles.greenDot} />
              Agent ready — upload your files to begin
            </div>
            <button
              className={styles.startBtn}
              onClick={() => navigate('/agent/onboarding/intent')}
            >
              Start Agentic Onboarding
            </button>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
