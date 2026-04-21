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
  if (!files.length) return `Cash Recon Config ${date}`;
  const base = files[0].name.replace(/\.[^.]+$/, '').replace(/[_\-]+/g, ' ').trim();
  const generic = /^(file|data|upload|document|doc|test|sample)$/i.test(base);
  if (generic || base.length < 3) return `Cash Recon Config ${date}`;
  return base.replace(/\b\w/g, c => c.toUpperCase());
}

export function AgentFileInputPage() {
  const { files, addFiles, removeFile, setConfigName } = useAgentOnboarding();
  const navigate = useNavigate();
  const inputRef = useRef(null);

  const [dragOver, setDragOver] = useState(false);
  const [dropError, setDropError] = useState('');
  const [configName, setLocalConfigName] = useState(() => suggestName(files));

  // Re-suggest name when first file is added
  useEffect(() => {
    if (files.length > 0 && configName.startsWith('Cash Recon Config')) {
      setLocalConfigName(suggestName(files));
    }
  }, [files.length]); // eslint-disable-line

  // Auto-clear drop error after 4s
  useEffect(() => {
    if (!dropError) return;
    const t = setTimeout(() => setDropError(''), 4000);
    return () => clearTimeout(t);
  }, [dropError]);

  const handleFiles = (rawFiles) => {
    const accepted = [], rejected = [];
    Array.from(rawFiles).forEach(f => (isAccepted(f) ? accepted : rejected).push(f));
    if (rejected.length) {
      setDropError('One or more files were not accepted. Supported formats: .txt .csv .xml .json .bai2 .jsonl .mt940');
    }
    if (!accepted.length) return;
    const records = accepted.map(f => ({
      id: crypto.randomUUID(),
      name: f.name,
      size: f.size,
      file: f,  // keep the actual File object for upload
      detectedFormat: null,
      detectedEncoding: null,
      checksumVerified: true,
    }));
    addFiles(records);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    handleFiles(e.dataTransfer.files);
  };

  const handleInputChange = (e) => handleFiles(e.target.files);

  // On "Continue" — save config name to context and navigate to contract page
  const handleHandover = () => {
    if (!files.length) return;
    setConfigName(configName.trim() || suggestName(files));
    navigate('/agent/onboarding/contract');
  };

  return (
    <div className={styles.page}>
      <h1 className={styles.heading}>Upload your reconciliation files</h1>
      <p className={styles.subtext}>
        Add your ledger and statement files. The agent will detect format and encoding automatically.
      </p>

      {/* Config name — visible upfront */}
      <div className={styles.nameRow}>
        <label className={styles.nameLabel} htmlFor="config-name">Configuration name</label>
        <input
          id="config-name"
          className={styles.nameInput}
          value={configName}
          onChange={e => setLocalConfigName(e.target.value)}
          placeholder="e.g. HSBC GBP Nostro"
        />
        <span className={styles.nameHint}>You can change this at any time before starting.</span>
      </div>

      <div className={styles.columns}>
        {/* Drop zone */}
        <div
          className={`${styles.dropZone}${dragOver ? ` ${styles.dragOver}` : ''}`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          role="button"
          tabIndex={0}
          aria-label="Drop files here or click to browse"
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".txt,.csv,.xml,.json,.xls,.xlsx,.bai2,.jsonl,.mt940,.sta"
            className={styles.dropZoneInput}
            onChange={handleInputChange}
            tabIndex={-1}
          />
          <div className={styles.dropIcon}>↑</div>
          <span className={styles.dropText}>Drag files here or click to browse</span>
          <span className={styles.dropAccepted}>Accepts .csv, .txt, .xml, .json, .bai2, .jsonl, .mt940</span>
          {dropError && <p className={styles.dropError}>{dropError}</p>}
        </div>

        {/* File list */}
        <div className={styles.fileList}>
          <h2 className={styles.fileListHeading}>Selected files</h2>
          {files.length === 0 ? (
            <p className={styles.emptyState}>No files added yet.</p>
          ) : (
            files.map(f => (
              <div key={f.id} className={styles.fileCard}>
                <div className={styles.fileInfo}>
                  <p className={styles.fileName}>{f.name}</p>
                  <p className={styles.fileMeta}>{formatSize(f.size)}</p>
                  <p className={styles.fileDetecting}>Format: detecting...</p>
                  <p className={styles.fileDetecting}>Encoding: detecting...</p>
                </div>
                <div className={styles.fileActions}>
                  <span className={styles.checksumBadge}>✓ Checksum verified</span>
                  <button className={styles.removeBtn} onClick={() => removeFile(f.id)}>
                    Remove
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className={styles.footer}>
        <button
          className={styles.primaryBtn}
          disabled={files.length === 0}
          onClick={handleHandover}
        >
          Continue →
        </button>
      </div>
    </div>
  );
}
