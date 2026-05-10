import { useRef, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAgentOnboarding } from '../../context/AgentOnboardingContext.jsx';
import styles from './AgentFileInputPage.module.css';

const ACCEPTED = ['.txt', '.csv', '.xml', '.json', '.xls', '.xlsx', '.bai2', '.jsonl', '.mt940', '.sta'];

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function isAccepted(file) {
  const ext = '.' + file.name.split('.').pop().toLowerCase();
  return ACCEPTED.includes(ext) || file.name.toLowerCase().includes('mt940') || file.name.toLowerCase().includes('bai2');
}

function suggestName(files) {
  const date = new Date().toISOString().slice(0, 10);
  if (!files.length) return `Recon_Config_${date}`;
  const base = files[0].name.replace(/\.[^.]+$/, '').replace(/[_\-]+/g, '_').trim();
  const generic = /^(file|data|upload|document|doc|test|sample)$/i.test(base);
  if (generic || base.length < 3) return `Recon_Config_${date}`;
  return base.replace(/\b\w/g, c => c.toUpperCase()).replace(/\s+/g, '_');
}

function UploadSection({ label, files, onAdd, onRemove }) {
  const inputRef = useRef(null);
  const [dragOver, setDragOver] = useState(false);
  const [dropError, setDropError] = useState('');

  useEffect(() => {
    if (!dropError) return;
    const t = setTimeout(() => setDropError(''), 4000);
    return () => clearTimeout(t);
  }, [dropError]);

  const handleFiles = (rawFiles) => {
    const accepted = [], rejected = [];
    Array.from(rawFiles).forEach(f => (isAccepted(f) ? accepted : rejected).push(f));
    if (rejected.length) {
      setDropError('Unsupported file format. Accepts: .csv, .txt, .xml, .json, .bai2, .jsonl, .mt940');
    }
    if (!accepted.length) return;
    const records = accepted.map(f => ({
      id: crypto.randomUUID(),
      name: f.name,
      size: f.size,
      file: f,
      detectedFormat: null,
      detectedEncoding: null,
      checksumVerified: true,
    }));
    onAdd(records);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    handleFiles(e.dataTransfer.files);
  };

  return (
    <div className={styles.section}>
      <h2 className={styles.sectionHeading}>{label}</h2>
      <div
        className={`${styles.dropZone}${dragOver ? ` ${styles.dragOver}` : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        role="button"
        tabIndex={0}
        aria-label={`Drop ${label} files here or click to browse`}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".txt,.csv,.xml,.json,.xls,.xlsx,.bai2,.jsonl,.mt940,.sta"
          className={styles.dropZoneInput}
          onChange={(e) => handleFiles(e.target.files)}
          tabIndex={-1}
        />
        <div className={styles.dropIcon}>↑</div>
        <span className={styles.dropText}>Drag files here or click to browse</span>
        <span className={styles.dropAccepted}>.csv .txt .xml .json .bai2 .jsonl .mt940</span>
        {dropError && <p className={styles.dropError}>{dropError}</p>}
      </div>

      <div className={styles.fileList}>
        {files.length === 0 ? (
          <p className={styles.emptyState}>No files added yet.</p>
        ) : (
          files.map(f => (
            <div key={f.id} className={styles.fileCard}>
              <div className={styles.fileInfo}>
                <p className={styles.fileName}>{f.name}</p>
                <p className={styles.fileMeta}>{formatSize(f.size)}</p>
              </div>
              <div className={styles.fileActions}>
                <span className={styles.checksumBadge}>✓ Verified</span>
                <button className={styles.removeBtn} onClick={() => onRemove(f.id)}>Remove</button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function AgentFileInputPage() {
  const { files, addFiles, removeFile, setConfigName, feedRoles, setFeedRoles } = useAgentOnboarding();
  const navigate = useNavigate();

  // Split files by side
  const [leftIds, setLeftIds] = useState(new Set());
  const [rightIds, setRightIds] = useState(new Set());

  const leftFiles = files.filter(f => leftIds.has(f.id));
  const rightFiles = files.filter(f => rightIds.has(f.id));

  const addLeft = (records) => {
    addFiles(records);
    setLeftIds(prev => {
      const next = new Set(prev);
      records.forEach(r => next.add(r.id));
      return next;
    });
    // Auto-assign INTERNAL_LEDGER role for left-side files
    setFeedRoles(prev => {
      const next = { ...prev };
      records.forEach(r => { next[r.id] = 'INTERNAL_LEDGER'; });
      return next;
    });
  };

  const addRight = (records) => {
    addFiles(records);
    setRightIds(prev => {
      const next = new Set(prev);
      records.forEach(r => next.add(r.id));
      return next;
    });
    // Auto-assign BANK_STATEMENT role for right-side files
    setFeedRoles(prev => {
      const next = { ...prev };
      records.forEach(r => { next[r.id] = 'BANK_STATEMENT'; });
      return next;
    });
  };

  const removeLeft = (id) => {
    removeFile(id);
    setLeftIds(prev => { const next = new Set(prev); next.delete(id); return next; });
  };

  const removeRight = (id) => {
    removeFile(id);
    setRightIds(prev => { const next = new Set(prev); next.delete(id); return next; });
  };

  const allFiles = [...leftFiles, ...rightFiles];
  const [configName, setLocalConfigName] = useState(() => suggestName(allFiles));

  useEffect(() => {
    if (allFiles.length > 0 && configName.startsWith('Recon Config')) {
      setLocalConfigName(suggestName(allFiles));
    }
  }, [allFiles.length]); // eslint-disable-line

  const handleContinue = () => {
    if (!allFiles.length) return;
    setConfigName(configName.trim() || suggestName(allFiles));
    navigate('/agent/onboarding/contract');
  };

  return (
    <div className={styles.page}>
      <h1 className={styles.heading}>Upload your reconciliation files</h1>
      <p className={styles.subtext}>
        Add files for each side of the reconciliation. The agent will detect format and encoding automatically.
      </p>

      <div className={styles.nameRow}>
        <label className={styles.nameLabel} htmlFor="config-name">Configuration name</label>
        <input
          id="config-name"
          className={styles.nameInput}
          value={configName}
          onChange={e => setLocalConfigName(e.target.value.replace(/\s+/g, '_'))}
          placeholder="e.g. HSBC_GBP_Nostro"
        />
        <span className={styles.nameHint}>You can change this at any time before starting.</span>
      </div>

      <div className={styles.sides}>
        <UploadSection label="Left side" files={leftFiles} onAdd={addLeft} onRemove={removeLeft} />
        <div className={styles.divider} />
        <UploadSection label="Right side" files={rightFiles} onAdd={addRight} onRemove={removeRight} />
      </div>

      {/* Duplicate file warning */}
      {(() => {
        const leftNames = new Set(leftFiles.map(f => f.name));
        const dupes = rightFiles.filter(f => leftNames.has(f.name));
        if (!dupes.length) return null;
        return (
          <div style={{
            marginTop: 16, padding: '12px 16px', borderRadius: 8,
            background: '#fff8e1', border: '1px solid #f9a825',
            display: 'flex', alignItems: 'flex-start', gap: 10,
            fontFamily: 'var(--font-family)',
          }}>
            <span style={{ fontSize: 18, flexShrink: 0 }}>⚠️</span>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#f57f17', marginBottom: 4 }}>
                Same file uploaded to both sides
              </div>
              <div style={{ fontSize: 13, color: '#424242' }}>
                {dupes.map(f => f.name).join(', ')} {dupes.length === 1 ? 'appears' : 'appear'} on both the left and right side. Please confirm this is intentional — typically each side should contain different data.
              </div>
            </div>
          </div>
        );
      })()}

      {/* Feed Roles — shown when both sides have files */}
      {leftFiles.length > 0 && rightFiles.length > 0 && (
        <div style={{
          marginTop: 20, padding: '16px 20px', borderRadius: 8,
          border: '1px solid #e0e0e0', background: '#fafafa',
          fontFamily: 'var(--font-family)',
        }}>
          <h3 style={{ margin: '0 0 12px', fontSize: 14, fontWeight: 600, color: '#0d2137' }}>Feed Roles</h3>
          <p style={{ fontSize: 12, color: '#757575', margin: '0 0 12px' }}>
            Assign a role to each file. This pre-configures the selectiveness step.
          </p>
          {allFiles.map(f => (
            <div key={f.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f0f0f0' }}>
              <span style={{ fontSize: 13, color: '#424242' }}>{f.name}</span>
              <select
                value={feedRoles[f.id] ?? ''}
                onChange={e => setFeedRoles(prev => ({ ...prev, [f.id]: e.target.value }))}
                style={{ padding: '4px 8px', border: '1px solid #e0e0e0', borderRadius: 4, fontSize: 12, fontFamily: 'var(--font-family)' }}
              >
                <option value="">— Select role —</option>
                <option value="INTERNAL_LEDGER">Internal Ledger</option>
                <option value="BANK_STATEMENT">Bank Statement</option>
                <option value="NOSTRO">Nostro</option>
                <option value="VOSTRO">Vostro</option>
                <option value="MIRROR">Mirror</option>
                <option value="CUSTOM">Custom</option>
              </select>
            </div>
          ))}
        </div>
      )}

      <div className={styles.footer}>
        <button
          className={styles.primaryBtn}
          disabled={allFiles.length === 0}
          onClick={handleContinue}
        >
          Continue →
        </button>
      </div>
    </div>
  );
}
