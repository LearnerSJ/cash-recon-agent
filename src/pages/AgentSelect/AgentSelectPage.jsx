import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAgentOnboarding } from '../../context/AgentOnboardingContext.jsx';
import styles from './AgentSelectPage.module.css';

const DOMAIN_OPTIONS = [
  {
    value: 'cash',
    label: 'Cash',
    description: 'Balance and transaction reconciliation across bank statements, ledgers, and treasury feeds.',
    icon: '💰',
  },
  {
    value: 'data',
    label: 'Data',
    description: 'Cross-system data reconciliation for consistency checks between sources.',
    icon: '📊',
  },
  {
    value: 'security',
    label: 'Security',
    description: 'Securities position and trade reconciliation across custodians and internal books.',
    icon: '🔐',
  },
  {
    value: 'payment',
    label: 'Payment',
    description: 'Payment instruction and settlement reconciliation across payment networks.',
    icon: '💳',
  },
];

const MOCK_CONFIGS = [
  { id: 'cfg-001', name: 'Daily Cash Balancing', domain: 'cash', updatedAt: '2026-04-21', status: 'active' },
  { id: 'cfg-002', name: 'SWIFT MT940 Ingest', domain: 'cash', updatedAt: '2026-04-18', status: 'draft' },
  { id: 'cfg-003', name: 'Custody Position Check', domain: 'security', updatedAt: '2026-04-15', status: 'active' },
  { id: 'cfg-004', name: 'ACH Settlement Recon', domain: 'payment', updatedAt: '2026-04-10', status: 'draft' },
  { id: 'cfg-005', name: 'GL vs Sub-ledger', domain: 'data', updatedAt: '2026-04-08', status: 'active' },
];

const STATUS_COLORS = { active: '#4caf50', draft: '#ff9800' };

function DomainPicker({ selected, onSelect }) {
  return (
    <div className={styles.domainGrid}>
      {DOMAIN_OPTIONS.map(opt => (
        <button
          key={opt.value}
          className={`${styles.domainCard}${selected === opt.value ? ` ${styles.domainSelected}` : ''}`}
          onClick={() => onSelect(opt.value)}
          type="button"
        >
          <span className={styles.domainIcon}>{opt.icon}</span>
          <p className={styles.domainLabel}>{opt.label}</p>
          <p className={styles.domainDesc}>{opt.description}</p>
        </button>
      ))}
    </div>
  );
}

function ConfigList({ viewMode }) {
  return viewMode === 'card' ? (
    <div className={styles.configGrid}>
      {MOCK_CONFIGS.map(cfg => (
        <div key={cfg.id} className={styles.configCard}>
          <div className={styles.configHeader}>
            <span className={styles.configName}>{cfg.name}</span>
            <span className={styles.statusBadge} style={{ background: STATUS_COLORS[cfg.status] }}>
              {cfg.status}
            </span>
          </div>
          <p className={styles.configMeta}>Domain: {cfg.domain} · Updated: {cfg.updatedAt}</p>
        </div>
      ))}
    </div>
  ) : (
    <table className={styles.configTable}>
      <thead>
        <tr>
          <th>Name</th>
          <th>Domain</th>
          <th>Updated</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {MOCK_CONFIGS.map(cfg => (
          <tr key={cfg.id}>
            <td>{cfg.name}</td>
            <td>{cfg.domain}</td>
            <td>{cfg.updatedAt}</td>
            <td>
              <span className={styles.statusBadge} style={{ background: STATUS_COLORS[cfg.status] }}>
                {cfg.status}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function AgentSelectPage() {
  const { intent, setReconDomain } = useAgentOnboarding();
  const navigate = useNavigate();
  const [selectedDomain, setSelectedDomain] = useState(null);
  const [viewMode, setViewMode] = useState('card');
  const isNew = intent === 'new_cash_recon';

  const handleContinue = () => {
    if (isNew && selectedDomain) {
      setReconDomain(selectedDomain);
      navigate('/agent/onboarding/files');
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <div className={styles.headerRow}>
          <button className={styles.backBtn} onClick={() => navigate('/agent/onboarding/intent')} type="button">
            ← Back
          </button>
        </div>

        {isNew ? (
          <>
            <h1 className={styles.heading}>Choose reconciliation type</h1>
            <p className={styles.subtext}>Select the domain for your new reconciliation.</p>
            <DomainPicker selected={selectedDomain} onSelect={setSelectedDomain} />
            <div className={styles.footer}>
              <button className={styles.primaryBtn} disabled={!selectedDomain} onClick={handleContinue}>
                Continue →
              </button>
            </div>
          </>
        ) : (
          <>
            <h1 className={styles.heading}>Your configurations</h1>
            <p className={styles.subtext}>Select a configuration to amend.</p>
            <div className={styles.viewToggle}>
              <button
                className={`${styles.toggleBtn}${viewMode === 'card' ? ` ${styles.toggleActive}` : ''}`}
                onClick={() => setViewMode('card')}
                type="button"
                aria-label="Card view"
              >▦</button>
              <button
                className={`${styles.toggleBtn}${viewMode === 'list' ? ` ${styles.toggleActive}` : ''}`}
                onClick={() => setViewMode('list')}
                type="button"
                aria-label="List view"
              >☰</button>
            </div>
            <ConfigList viewMode={viewMode} />
          </>
        )}
      </div>
    </div>
  );
}
