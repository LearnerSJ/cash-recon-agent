import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAgentOnboarding } from '../../context/AgentOnboardingContext.jsx';
import { api } from '../../api/client.js';
import styles from './AgentContractPage.module.css';

const CARDS = [
  {
    accent: '#2e7d32',
    label: 'The agent will do automatically',
    items: [
      'Detect file format and encoding',
      'Profile your data fields against the Air cash schema',
      'Classify balance vs. transaction records',
      'Apply the default cash configuration',
      'Normalise dates, currencies, and decimal formats',
    ],
  },
  {
    accent: '#1e88e5',
    label: 'The agent will pause and ask you to confirm',
    items: [
      'Field mappings where confidence is below 85%',
      'Account-to-feed pairings it cannot determine automatically',
      'Any setting it has not seen in a prior configuration',
    ],
  },
  {
    accent: '#b71c1c',
    label: 'You must always approve',
    items: [
      'Amount and date tolerance thresholds',
      'Write-off policy and limits',
      'Final activation — the agent cannot go live without you',
    ],
  },
];

function suggestConfigName(files) {
  const date = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  if (!files.length) return `Cash Recon Config ${date}`;
  const base = files[0].name
    .replace(/\.[^.]+$/, '')
    .replace(/[_\-]+/g, ' ')
    .trim();
  // If the filename is meaningful (not just generic like "file" or "data"), use it
  const generic = /^(file|data|upload|document|doc|test|sample)$/i.test(base);
  if (generic || base.length < 3) return `Cash Recon Config ${date}`;
  return base.replace(/\b\w/g, c => c.toUpperCase());
}

export function AgentContractPage() {
  const { files, setConfigName: saveConfigName, setIngestionId, sides, setSides, recordType, setRecordType, reconciliationType, setReconciliationType } = useAgentOnboarding();
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [configName, setConfigName] = useState(() => suggestConfigName(files));

  useEffect(() => { setConfigName(suggestConfigName(files)); }, [files]);

  const n = files.length;
  const plural = n !== 1 ? 's' : '';

  const handleStart = async () => {
    setSubmitting(true);
    setError('');
    try {
      // Send all files in a single request — agent classifies and assigns roles
      const primaryFile = files[0];
      const secondaryFile = files[1];

      const result = await api.ingestFile({
        file: primaryFile?.file,
        fileName: primaryFile?.name ?? '',
        fileSize: primaryFile?.size ?? 0,
        sourceIdentifier: 'auto', // let the server classify
        // Pass second file if present
        ...(secondaryFile ? {
          ledgerFile: primaryFile?.file,
          bankFile: secondaryFile?.file,
        } : {}),
      });

      saveConfigName(configName);
      setIngestionId(result.ingestionId);
      navigate(`/agent/onboarding/${result.ingestionId}`);
    } catch (err) {
      setError(err.message ?? 'Failed to start pipeline. Is the backend running?');
      setSubmitting(false);
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.inner}>
        <h1 className={styles.heading}>Here is what happens next</h1>
        <p className={styles.subtext}>
          The agent will work through your files step by step. Review what it will do automatically,
          and where it will pause for your input.
        </p>

        <div className={styles.nameBox}>
          <div className={styles.nameLabel}>Configuration name</div>
          <div className={styles.nameEditRow}>
            <input
              className={styles.nameInput}
              value={configName}
              onChange={e => setConfigName(e.target.value)}
              placeholder="e.g. HSBC GBP Nostro"
            />
          </div>
          <div className={styles.nameHint}>Auto-suggested from your file. Edit before starting.</div>
        </div>

        {/* Configuration details — mirrors SmartStream Air "Let's start" */}
        <div style={{ background: '#f5f7fa', border: '1px solid #e0e0e0', borderRadius: 8, padding: '20px 24px', marginBottom: 20 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: '#0d2137', marginBottom: 16 }}>Configuration details</div>

          <div style={{ display: 'flex', gap: 16, marginBottom: 16 }}>
            <div style={{ flex: 2 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: '#424242', display: 'block', marginBottom: 4 }}>
                Name <span style={{ color: '#b71c1c' }}>*</span>
              </label>
              <input
                className={styles.nameInput}
                value={configName}
                onChange={e => setConfigName(e.target.value)}
                placeholder="e.g. HSBC GBP Nostro"
                style={{ width: '100%' }}
              />
            </div>
            <div style={{ flex: 1 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: '#424242', display: 'block', marginBottom: 4 }}>
                Sides <span style={{ color: '#b71c1c' }}>*</span>
              </label>
              <select
                value={sides}
                onChange={e => setSides(Number(e.target.value))}
                style={{ width: '100%', padding: '8px 10px', border: '1px solid #e0e0e0', borderRadius: 6, fontSize: 14, fontFamily: 'var(--font-family)' }}
              >
                <option value={1}>1</option>
                <option value={2}>2</option>
              </select>
            </div>
          </div>

          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#424242', marginBottom: 8 }}>Does your data contain more than one type of record?</div>
            <div style={{ display: 'flex', gap: 12 }}>
              {[
                { value: 'single', label: 'Single record type', desc: 'One record type across sides' },
                { value: 'multiple', label: 'Multiple record types', desc: 'Multiple record types across sides' },
              ].map(opt => (
                <label key={opt.value} onClick={() => setRecordType(opt.value)} style={{
                  flex: 1, padding: '12px 16px', border: `1px solid ${recordType === opt.value ? '#1e88e5' : '#e0e0e0'}`,
                  borderRadius: 8, cursor: 'pointer', background: recordType === opt.value ? '#f0f7ff' : '#fff',
                  display: 'flex', alignItems: 'flex-start', gap: 10,
                }}>
                  <input type="radio" name="recordType" value={opt.value} checked={recordType === opt.value} onChange={() => setRecordType(opt.value)} style={{ marginTop: 2 }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#0d2137' }}>{opt.label}</div>
                    <div style={{ fontSize: 12, color: '#757575' }}>{opt.desc}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#424242', marginBottom: 8 }}>Do you want to group your data into multiple reconciliations?</div>
            <div style={{ display: 'flex', gap: 12 }}>
              {[
                { value: 'single', label: 'Single reconciliation', desc: 'Process data within a single reconciliation' },
                { value: 'multiple', label: 'Multiple reconciliations', desc: 'Split data into multiple reconciliations and process them individually' },
              ].map(opt => (
                <label key={opt.value} onClick={() => setReconciliationType(opt.value)} style={{
                  flex: 1, padding: '12px 16px', border: `1px solid ${reconciliationType === opt.value ? '#1e88e5' : '#e0e0e0'}`,
                  borderRadius: 8, cursor: 'pointer', background: reconciliationType === opt.value ? '#f0f7ff' : '#fff',
                  display: 'flex', alignItems: 'flex-start', gap: 10,
                }}>
                  <input type="radio" name="reconciliationType" value={opt.value} checked={reconciliationType === opt.value} onChange={() => setReconciliationType(opt.value)} style={{ marginTop: 2 }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#0d2137' }}>{opt.label}</div>
                    <div style={{ fontSize: 12, color: '#757575' }}>{opt.desc}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className={styles.fileSummary}>
          Ready to process: <strong>{n} file{plural}</strong> · Intent: Create a new cash reconciliation
        </div>

        <div className={styles.cards}>
          {CARDS.map(card => (
            <div key={card.label} className={styles.card} style={{ borderLeft: `4px solid ${card.accent}` }}>
              <div className={styles.cardHeader}>
                <span className={styles.dot} style={{ background: card.accent }} />
                <span className={styles.cardLabel}>{card.label}</span>
              </div>
              <ul className={styles.list}>
                {card.items.map(item => <li key={item}>{item}</li>)}
              </ul>
            </div>
          ))}
        </div>

        {error && <p style={{ color: '#b71c1c', fontSize: 13, marginBottom: 8 }}>{error}</p>}

        <button
          className={styles.startBtn}
          onClick={handleStart}
          disabled={submitting || files.length === 0 || !configName.trim()}
        >
          {submitting ? 'Starting…' : 'Start onboarding'}
        </button>
      </div>
    </div>
  );
}
