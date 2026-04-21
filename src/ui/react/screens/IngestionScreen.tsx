import { useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { createApiClient } from '../api-client.js';
import type { ApiError } from '../api-client.js';
import { useIngestion } from '../context/ingestion-context.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';

interface FileInfo {
  name: string;
  size: number;
}

interface DropZoneProps {
  label: string;
  sublabel: string;
  file: FileInfo | null;
  onFile: (f: FileInfo) => void;
}

function DropZone({ label, sublabel, file, onFile }: DropZoneProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) onFile({ name: f.name, size: f.size });
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) onFile({ name: f.name, size: f.size });
  };

  return (
    <div style={{ flex: 1 }}>
      <div style={{ fontWeight: 600, marginBottom: '0.4rem', color: '#212529' }}>{label}</div>
      <div style={{ fontSize: '0.8rem', color: '#6c757d', marginBottom: '0.5rem' }}>{sublabel}</div>
      <div
        role="button"
        tabIndex={0}
        aria-label={`Drop ${label} here or click to select`}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
        onDrop={handleDrop}
        onDragOver={(e) => e.preventDefault()}
        style={{
          border: `2px dashed ${file ? '#198754' : '#adb5bd'}`,
          borderRadius: 8,
          padding: '1.5rem 1rem',
          textAlign: 'center',
          cursor: 'pointer',
          background: file ? '#d1e7dd' : '#f8f9fa',
          minHeight: 120,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'all 0.2s',
        }}
      >
        {file ? (
          <>
            <div style={{ fontSize: '1.5rem', marginBottom: '0.4rem' }}>✅</div>
            <div style={{ fontWeight: 600, fontSize: '0.9rem', wordBreak: 'break-all' }}>{file.name}</div>
            <div style={{ fontSize: '0.8rem', color: '#6c757d', marginTop: '0.25rem' }}>
              {(file.size / 1024).toFixed(1)} KB
            </div>
          </>
        ) : (
          <>
            <div style={{ fontSize: '1.5rem', marginBottom: '0.4rem' }}>📂</div>
            <div style={{ fontSize: '0.875rem', color: '#6c757d' }}>Drop file here or click to browse</div>
          </>
        )}
        <input ref={inputRef} type="file" onChange={handleChange} style={{ display: 'none' }} />
      </div>
    </div>
  );
}

export function IngestionScreen(): JSX.Element {
  const navigate = useNavigate();
  const { setIngestionId } = useIngestion();

  const [ledgerFile, setLedgerFile] = useState<FileInfo | null>(null);
  const [bankFile, setBankFile] = useState<FileInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = !!(ledgerFile && bankFile) && !loading;

  const handleSubmit = useCallback(async () => {
    if (!ledgerFile || !bankFile) return;

    setLoading(true);
    setError(null);

    try {
      const client = createApiClient({ baseUrl: '' });
      // Ingest ledger file first — its ingestion ID drives the pipeline
      const result = await client.ingestFile({
        fileName: ledgerFile.name,
        fileSize: ledgerFile.size,
        sourceIdentifier: 'ledger',
      });

      // Ingest bank file under the same pipeline run
      await client.ingestFile({
        fileName: bankFile.name,
        fileSize: bankFile.size,
        sourceIdentifier: 'bank',
      });

      setIngestionId(result.ingestionId);
      navigate(`/progress/${result.ingestionId}`);
    } catch (err: unknown) {
      const apiErr = err as ApiError;
      setError(apiErr.message ?? 'An unexpected error occurred');
      setLoading(false);
    }
  }, [ledgerFile, bankFile, navigate, setIngestionId]);

  return (
    <section aria-label="File Ingestion" style={{ maxWidth: 800 }}>
      <h2 style={{ marginBottom: '0.25rem' }}>Upload Files</h2>
      <p style={{ color: '#6c757d', marginBottom: '1.5rem', fontSize: '0.9rem' }}>
        Upload both the Ledger file and the Bank file to start the onboarding pipeline.
      </p>

      {/* Side-by-side drop zones */}
      <div style={{ display: 'flex', gap: '1.5rem', marginBottom: '1.5rem' }}>
        <DropZone
          label="Ledger File"
          sublabel="Internal ledger / GL transactions"
          file={ledgerFile}
          onFile={setLedgerFile}
        />
        <DropZone
          label="Bank File"
          sublabel="Bank statement (transactions + balances)"
          file={bankFile}
          onFile={setBankFile}
        />
      </div>

      {/* File summary table once both are selected */}
      {(ledgerFile || bankFile) && (
        <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '1.5rem', fontSize: '0.875rem' }}>
          <thead>
            <tr style={{ background: '#f8f9fa' }}>
              <th style={{ padding: '0.5rem 0.75rem', textAlign: 'left', borderBottom: '1px solid #dee2e6' }}>Type</th>
              <th style={{ padding: '0.5rem 0.75rem', textAlign: 'left', borderBottom: '1px solid #dee2e6' }}>File Name</th>
              <th style={{ padding: '0.5rem 0.75rem', textAlign: 'right', borderBottom: '1px solid #dee2e6' }}>Size</th>
              <th style={{ padding: '0.5rem 0.75rem', textAlign: 'center', borderBottom: '1px solid #dee2e6' }}>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ padding: '0.5rem 0.75rem', borderBottom: '1px solid #dee2e6', fontWeight: 600 }}>Ledger</td>
              <td style={{ padding: '0.5rem 0.75rem', borderBottom: '1px solid #dee2e6' }}>{ledgerFile?.name ?? '—'}</td>
              <td style={{ padding: '0.5rem 0.75rem', borderBottom: '1px solid #dee2e6', textAlign: 'right' }}>
                {ledgerFile ? `${(ledgerFile.size / 1024).toFixed(1)} KB` : '—'}
              </td>
              <td style={{ padding: '0.5rem 0.75rem', borderBottom: '1px solid #dee2e6', textAlign: 'center' }}>
                {ledgerFile ? '✅' : '⬜'}
              </td>
            </tr>
            <tr>
              <td style={{ padding: '0.5rem 0.75rem', fontWeight: 600 }}>Bank</td>
              <td style={{ padding: '0.5rem 0.75rem' }}>{bankFile?.name ?? '—'}</td>
              <td style={{ padding: '0.5rem 0.75rem', textAlign: 'right' }}>
                {bankFile ? `${(bankFile.size / 1024).toFixed(1)} KB` : '—'}
              </td>
              <td style={{ padding: '0.5rem 0.75rem', textAlign: 'center' }}>
                {bankFile ? '✅' : '⬜'}
              </td>
            </tr>
          </tbody>
        </table>
      )}

      {error && (
        <div role="alert" style={{ color: '#dc3545', marginBottom: '1rem', padding: '0.75rem', background: '#f8d7da', borderRadius: 4 }}>
          {error}
        </div>
      )}

      <button
        type="button"
        onClick={handleSubmit}
        disabled={!canSubmit}
        style={{
          padding: '0.65rem 2.5rem',
          fontSize: '1rem',
          fontWeight: 600,
          background: canSubmit ? '#0d6efd' : '#adb5bd',
          color: '#fff',
          border: 'none',
          borderRadius: 4,
          cursor: canSubmit ? 'pointer' : 'not-allowed',
          transition: 'background 0.2s',
        }}
      >
        {loading ? 'Starting Pipeline…' : 'Start Pipeline'}
      </button>

      {!canSubmit && !loading && (
        <p style={{ fontSize: '0.8rem', color: '#6c757d', marginTop: '0.5rem' }}>
          Upload both files to enable the pipeline.
        </p>
      )}

      {loading && <LoadingSpinner />}
    </section>
  );
}
