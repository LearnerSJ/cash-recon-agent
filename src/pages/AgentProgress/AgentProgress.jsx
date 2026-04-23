import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { AgentLayout } from '../../layouts/AgentLayout/AgentLayout.jsx';
import { StepSidebar } from '../../components/agent/StepSidebar/StepSidebar.jsx';
import { AgentActivityFeed } from '../../components/agent/AgentActivityFeed/AgentActivityFeed.jsx';
import { FieldEvidenceTable } from '../../components/agent/FieldEvidenceTable/FieldEvidenceTable.jsx';
import { HITLReviewPanel } from '../../components/agent/HITLReviewPanel/HITLReviewPanel.jsx';
import { HITLRModal } from '../../components/agent/HITLRModal/HITLRModal.jsx';
import { usePersona } from '../../context/AgentPersonaContext.jsx';
import { useAgentOnboarding } from '../../context/AgentOnboardingContext.jsx';
import { api } from '../../api/client.js';
import styles from './AgentProgress.module.css';

const STEP_DEFS = [
  { number: 1,  name: 'File Ingestion'               },
  { number: 2,  name: 'Format Detection'              },
  { number: 3,  name: 'Schema Profiling'              },
  { number: 33, name: 'Data Transformation Rules'     },
  { number: 4,  name: 'Account Discovery'             },
  { number: 5,  name: 'Selectiveness Assignment'      },
  { number: 6,  name: 'Apply Defaults'                },
  { number: 7,  name: 'Validation Setup'              },
  { number: 8,  name: 'Field Mapping'                 },
  { number: 9,  name: 'Tolerances & Write-offs'       },
  { number: 10, name: 'Apply Validations'             },
  { number: 11, name: 'Test & Activate'               },
];

const TERMINAL_STATES = new Set(['CONFIGURATION_ACTIVATED', 'DRAFT_PRODUCED', 'PIPELINE_REJECTED']);

function deriveStepStatus(n, state, currentStep) {
  if (state === 'DRAFT_PRODUCED') return 'complete';
  // Step 3b uses state prefix STEP3B
  const stateKey = n === 33 ? '3B' : String(n);
  if (state === `STEP${stateKey}_EXECUTING` ||
      state === `STEP${stateKey}_GATE_A_HITLR` ||
      state === `STEP${stateKey}_GATE_B_HITLT`) return 'active';
  if (state === `STEP${stateKey}_COMPLETED`) return 'complete';
  // For numeric ordering: 33 sits between 3 and 4
  const ORDER = [1, 2, 3, 33, 4, 5, 6, 7, 8, 9, 10, 11];
  const nIdx = ORDER.indexOf(n);
  const curIdx = ORDER.indexOf(currentStep);
  if (nIdx < curIdx) return 'complete';
  return 'pending';
}

function calcConfidence(outputs) {
  const scores = [];
  const p = n => outputs[n]?.output?.payload;
  const s2 = p(2); const s3 = p(3); const s4 = p(4); const s5 = p(5); const s7 = p(7); const s8 = p(8);
  if (s2?.confidenceScore   != null && s2.confidenceScore > 0) scores.push(s2.confidenceScore);
  if (s3?.completenessScore != null && s3.completenessScore > 0) scores.push(s3.completenessScore);
  if (s4?.cardinalityScore  != null && s4.cardinalityScore > 0) scores.push(s4.cardinalityScore);
  if (s5?.confidenceScore   != null && s5.confidenceScore > 0) scores.push(s5.confidenceScore);
  if (s7?.validationPassResult === 'PASS') scores.push(1.0);
  else if (s7?.validationPassResult === 'FAIL') scores.push(0.5);
  if (s8?.mappingConfidence != null && s8.mappingConfidence > 0) scores.push(s8.mappingConfidence);
  if (!scores.length) return null; // null = no data yet — shows '—'
  return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length * 100);
}

function auditToActivity(entries) {
  return entries.map(e => ({
    id: e.auditId,
    timestamp: new Date(e.timestamp).toLocaleTimeString('en-GB', { hour12: false }),
    status: e.outcome === 'STARTED' ? 'running' : e.outcome.includes('TRIGGERED') ? 'warning' : 'complete',
    message: (() => {
      if (e.entryType === 'MICRO_STEP_EXECUTION') {
        if (e.outcome === 'PIPELINE_STARTED') return `Pipeline started — ${e.details?.fileName ?? ''}`;
        if (e.outcome === 'DRAFT_PRODUCED') return 'PreMatchConfigDraft produced ✓';
        const step = e.details?.stepName ?? `Step ${e.stepNumber}`;
        return `${step} — ${e.outcome === 'STARTED' ? 'started' : 'completed'}`;
      }
      if (e.entryType === 'GATE_EVALUATION') {
        if (e.outcome === 'GATE_A_TRIGGERED') return `⛔ Merge approval required at Step ${e.stepNumber}`;
        if (e.outcome === 'GATE_B_TRIGGERED') return `⚠️ Low confidence at Step ${e.stepNumber} — ${Math.round((e.details?.confidenceScore ?? 0) * 100)}%`;
      }
      if (e.entryType === 'HUMAN_INTERVENTION') return `✓ Resolved Step ${e.stepNumber} — ${e.details?.action ?? 'approved'}`;
      return e.outcome;
    })(),
  }));
}

// ---------------------------------------------------------------------------
// Step output card — builds up as pipeline progresses
// ---------------------------------------------------------------------------

/** Renders a two-column file row for steps 1–3 */
function FileRow({ label, color, items }) {
  const filtered = items.filter(Boolean);
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 8 }}>
      <span style={{
        fontSize: 10, fontWeight: 700, color, background: color + '18',
        padding: '2px 8px', borderRadius: 10, whiteSpace: 'nowrap', flexShrink: 0, marginTop: 2,
        border: `1px solid ${color}33`,
      }}>
        {label}
      </span>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0 }}>
        {filtered.map((item, i) => (
          <span key={i} style={{ fontSize: 13, color: '#0d2137' }}>
            {i > 0 && <span style={{ color: '#bdbdbd', margin: '0 6px' }}>·</span>}
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}

function StepOutputCard({ stepNum, stepName, output, isActive, microSteps, hitlCard, classificationConfirmCard }) {
  const [expanded, setExpanded] = useState(false);
  const [schemaTab, setSchemaTab] = useState('ledger'); // 'ledger' | 'bank'
  const payload = output?.payload;

  // For steps 1–3, build a structured two-file summary instead of a text string
  const dualFileSummary = (() => {
    if (!payload) return null;
    if (stepNum === 1) {
      return (
        <div style={{ marginTop: 4 }}>
          <FileRow label="LEDGER" color="#2e7d32" items={[
            payload.metadata?.fileName,
            payload.metadata?.fileSize ? Math.round(payload.metadata.fileSize / 1024).toLocaleString() + ' KB' : null,
            payload.classification ? `${payload.classification} · ${Math.round((payload.classificationConfidence ?? 0) * 100)}% confidence` : null,
          ]} />
          {payload.bankFile ? (
            <FileRow label="BANK" color="#1565c0" items={[
              payload.bankFile.fileName,
              payload.bankFile.fileSize ? Math.round(payload.bankFile.fileSize / 1024).toLocaleString() + ' KB' : null,
              payload.bankFile.detectedFormat !== 'UNKNOWN' ? payload.bankFile.detectedFormat : null,
              payload.bankFile.classification ? `${payload.bankFile.classification} · ${Math.round((payload.bankFile.classificationConfidence ?? 0) * 100)}% confidence` : null,
            ]} />
          ) : (
            <div style={{ marginTop: 6, fontSize: 12, color: '#9e9e9e', fontStyle: 'italic' }}>No bank file uploaded</div>
          )}
        </div>
      );
    }
    if (stepNum === 2) {
      return (
        <div style={{ marginTop: 4 }}>
          <FileRow label="LEDGER" color="#2e7d32" items={[
            payload.detectedFormat,
            payload.encoding,
            `${Math.round((payload.confidenceScore ?? 0) * 100)}% confidence`,
          ]} />
          {payload.bankFile ? (
            <FileRow label="BANK" color="#1565c0" items={[
              payload.bankFile.detectedFormat,
              payload.bankFile.encoding,
              payload.bankFile.confidenceScore != null ? `${Math.round(payload.bankFile.confidenceScore * 100)}% confidence` : null,
            ]} />
          ) : (
            <div style={{ marginTop: 6, fontSize: 12, color: '#9e9e9e', fontStyle: 'italic' }}>No bank file uploaded</div>
          )}
        </div>
      );
    }
    if (stepNum === 3) {
      return (
        <div style={{ marginTop: 4 }}>
          <FileRow label="LEDGER" color="#2e7d32" items={[
            `${payload.columns?.length ?? 0} columns`,
            `${payload.rowCount?.toLocaleString() ?? '—'} rows`,
            `${Math.round((payload.completenessScore ?? 0) * 100)}% completeness`,
          ]} />
          {payload.bankColumns ? (
            <FileRow label="BANK" color="#1565c0" items={[
              `${payload.bankColumns.length} columns`,
              `${payload.bankRowCount?.toLocaleString() ?? '—'} rows`,
              payload.bankCompletenessScore != null ? `${Math.round(payload.bankCompletenessScore * 100)}% completeness` : null,
              payload.bankDetectedFormat && payload.bankDetectedFormat !== 'CSV' ? payload.bankDetectedFormat : null,
            ]} />
          ) : (
            <div style={{ marginTop: 6, fontSize: 12, color: '#9e9e9e', fontStyle: 'italic' }}>No bank file uploaded</div>
          )}
        </div>
      );
    }
    return null;
  })();

  const summary = (() => {
    if (!payload && !isActive) return null;
    if (dualFileSummary) return ''; // handled by dualFileSummary
    switch (stepNum) {
      case 33: return payload
        ? `✓ ${payload.rules?.length ?? 0} rules proposed · ${payload.enabledCount ?? 0} enabled · Types: ${(payload.ruleTypes ?? []).join(', ')}`
        : '⏳ Deriving transformation rules…';
      case 4: return payload
        ? `✓ Primary key: ${payload.selectedAccountKey} · Cardinality: ${Math.round((payload.cardinalityScore ?? 0) * 100)}%${payload.mergeResolution?.mergesIdentified ? ` · ${payload.mergeResolution.mergeCount} merges approved` : ''}`
        : '⏳ Discovering accounts…';
      case 5: return payload
        ? `✓ ${Object.keys(payload.feedCounts ?? {}).length} feeds · Roles assigned · Confidence: ${Math.round((payload.confidenceScore ?? 0) * 100)}%`
        : '⏳ Assigning selectiveness…';
      case 6: return payload
        ? `✓ Template: ${payload.templateIdentifier} v${payload.templateVersion} · ${payload.assetClass ?? 'CASH'} · Status: DRAFT`
        : '⏳ Applying defaults…';
      case 7: return payload
        ? `✓ ${payload.enabledRules?.length ?? 0} rules enabled · Validation: ${payload.validationPassResult}`
        : '⏳ Configuring validation…';
      case 8: return payload
        ? `✓ ${payload.mappings?.length ?? 0} fields mapped · Confidence: ${Math.round((payload.mappingConfidence ?? 0) * 100)}%${payload.unmappedRequiredFields?.length ? ' · ⚠️ ' + payload.unmappedRequiredFields.length + ' required field(s) unmapped' : ''}`
        : '⏳ Mapping fields to Common Cash schema…';
      case 9: return payload
        ? `✓ Amount tolerance: ${payload.amountTolerance?.value ?? 0} ${payload.amountTolerance?.currency ?? ''} · Date tolerance: ${payload.dateTolerance?.days ?? 1}d · Write-off threshold: ${payload.writeOff?.threshold ?? 100}`
        : '⏳ Configuring tolerances & write-off policy…';
      case 10: return payload
        ? `✓ Validation applied · Duplicate detection: ${payload.duplicateDetection?.enabled ? 'on' : 'off'} · Status: ${payload.validationStatus ?? 'PASS'}`
        : '⏳ Applying validation configuration…';
      case 11: return payload
        ? `✓ Dry run: ${payload.dryRunResult} · ${payload.sampleRowsProcessed?.toLocaleString() ?? 0} rows · Coverage: ${payload.accountCoverage ?? 100}% · Status: ${payload.status ?? 'READY_FOR_MATCHING'}`
        : '⏳ Running test & activation checks…';
      default: return null;
    }
  })();

  if (!summary && !dualFileSummary && !isActive) return null;

  const fieldEvidence = stepNum === 3 && payload?.columns?.length
    ? {
        ledger: payload.columns.map(c => ({
          column: c.name,
          sampleValues: Array.isArray(c.sampleValues) ? c.sampleValues.filter(Boolean).join(', ') : '—',
          dataType: c.inferredType ?? '—',
          nullPercent: c.nullable ? '~5%' : '0%',
        })),
        bank: (payload.bankColumns ?? []).map(c => ({
          column: c.name,
          sampleValues: Array.isArray(c.sampleValues) ? c.sampleValues.filter(Boolean).join(', ') : '—',
          dataType: c.inferredType ?? '—',
          nullPercent: c.nullable ? '~5%' : '0%',
        })),
      }
    : null;

  // Classification badge — only show for steps > 3 (steps 1-3 show it inline in FileRow)
  const classificationBadge = stepNum > 3 && stepNum === 2 && payload ? (() => {
    const cls = payload.classification;
    const conf = payload.classificationConfidence;
    const needsConfirm = payload.userConfirmationRequired;
    if (!cls) return null;
    const color = cls === 'CASH' ? '#2e7d32' : cls === 'NON_CASH' ? '#1565c0' : '#757575';
    const bg = cls === 'CASH' ? '#e8f5e9' : cls === 'NON_CASH' ? '#e3f2fd' : '#f5f5f5';
    return (
      <div style={{ marginTop: 8 }}>
        <span style={{ background: bg, color, fontSize: 11, fontWeight: 600, padding: '3px 10px', borderRadius: 10, marginRight: 8 }}>
          {cls === 'CASH' ? '💵 Cash' : cls === 'NON_CASH' ? '📊 Non-Cash' : '❓ Unknown'} · {Math.round((conf ?? 0) * 100)}% confidence
        </span>
        {needsConfirm && (
          <span style={{ fontSize: 11, color: '#f57f17', fontWeight: 500 }}>⚠️ Confirmation required</span>
        )}
      </div>
    );
  })() : null;

  const hasDetail = (microSteps?.length > 0) || fieldEvidence || (stepNum === 7 && payload);

  return (
    <div style={{
      background: '#fff',
      border: `1px solid ${isActive ? '#1e88e5' : '#e0e0e0'}`,
      borderLeft: `4px solid ${isActive ? '#1e88e5' : payload ? '#2e7d32' : '#e0e0e0'}`,
      borderRadius: 8, padding: '14px 18px', marginBottom: 10,
      fontFamily: 'var(--font-family)',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <span style={{ fontSize: 11, fontWeight: 600, color: '#757575', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
            {stepNum === 3 ? 'Step 3a' : stepNum === 33 ? 'Step 3b' : `Step ${stepNum}`} · {stepName}
          </span>
          {dualFileSummary ? (
            dualFileSummary
          ) : (
            <div style={{ fontSize: 14, color: '#0d2137', marginTop: 3 }}>
              {isActive && !payload ? (
                <span style={{ color: '#757575' }}>
                  {stepNum === 1 ? '⏳ Validating file…' : stepNum === 2 ? '⏳ Detecting format…' : stepNum === 3 ? '⏳ Profiling schema…' : summary}
                </span>
              ) : summary}
            </div>
          )}
          {classificationBadge}
        </div>
        {hasDetail && (
          <button
            onClick={() => setExpanded(v => !v)}
            style={{ background: 'none', border: '1px solid #e0e0e0', borderRadius: 4, padding: '4px 10px', fontSize: 12, color: '#757575', cursor: 'pointer', whiteSpace: 'nowrap', marginLeft: 12 }}
          >
            {expanded ? 'Hide ▲' : 'Show detail ▼'}
          </button>
        )}
      </div>

      {/* HITL card inline — appears at the step */}
      {hitlCard && <div style={{ marginTop: 12 }}>{hitlCard}</div>}

      {/* Step 2: Low-confidence classification confirmation banner */}
      {stepNum === 2 && payload?.userConfirmationRequired && classificationConfirmCard}

      {expanded && (
        <div style={{ marginTop: 14, borderTop: '1px solid #f0f0f0', paddingTop: 12 }}>
          {microSteps?.length > 0 && (
            <div style={{ marginBottom: fieldEvidence ? 14 : 0 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#9e9e9e', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>Agent steps</div>
              {microSteps.map(ms => (
                <div key={ms.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 0' }}>
                  <span style={{
                    width: 18, height: 18, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    background: ms.status === 'done' ? '#2e7d32' : ms.status === 'running' ? '#1e88e5' : '#e0e0e0',
                    fontSize: 10, color: '#fff', flexShrink: 0,
                  }}>
                    {ms.status === 'done' ? '✓' : ms.status === 'running' ? '…' : '○'}
                  </span>
                  <span style={{ fontSize: 13, color: ms.status === 'pending' ? '#9e9e9e' : '#424242' }}>{ms.label}</span>
                </div>
              ))}
            </div>
          )}

          {fieldEvidence && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: '#9e9e9e', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Detected fields</div>
                {fieldEvidence.bank?.length > 0 && (
                  <div style={{ display: 'flex', gap: 4 }}>
                    {['ledger', 'bank'].map(tab => (
                      <button
                        key={tab}
                        onClick={() => setSchemaTab(tab)}
                        style={{
                          padding: '3px 10px', fontSize: 11, fontWeight: 600, borderRadius: 4, cursor: 'pointer',
                          border: `1px solid ${schemaTab === tab ? (tab === 'ledger' ? '#2e7d32' : '#1565c0') : '#e0e0e0'}`,
                          background: schemaTab === tab ? (tab === 'ledger' ? '#e8f5e9' : '#e3f2fd') : '#fff',
                          color: schemaTab === tab ? (tab === 'ledger' ? '#2e7d32' : '#1565c0') : '#757575',
                          textTransform: 'uppercase', letterSpacing: '0.3px',
                        }}
                      >
                        {tab === 'ledger' ? 'Ledger' : 'Bank'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <FieldEvidenceTable fields={schemaTab === 'bank' && fieldEvidence.bank?.length > 0 ? fieldEvidence.bank : fieldEvidence.ledger} />
            </div>
          )}

          {stepNum === 7 && payload && (
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#9e9e9e', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>Validation rules</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: '#fafafa' }}>
                    <th style={{ padding: '6px 10px', textAlign: 'left', borderBottom: '1px solid #e0e0e0' }}>Rule</th>
                    <th style={{ padding: '6px 10px', textAlign: 'left', borderBottom: '1px solid #e0e0e0' }}>Policy</th>
                    <th style={{ padding: '6px 10px', textAlign: 'left', borderBottom: '1px solid #e0e0e0' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(payload.enabledRules ?? []).map(r => (
                    <tr key={r.ruleId}>
                      <td style={{ padding: '6px 10px', borderBottom: '1px solid #f0f0f0' }}>{r.ruleName}</td>
                      <td style={{ padding: '6px 10px', borderBottom: '1px solid #f0f0f0', color: '#757575' }}>{r.policyReference}</td>
                      <td style={{ padding: '6px 10px', borderBottom: '1px solid #f0f0f0', color: '#2e7d32' }}>Enabled</td>
                    </tr>
                  ))}
                  {(payload.disabledRules ?? []).map(r => (
                    <tr key={r.ruleId}>
                      <td style={{ padding: '6px 10px', borderBottom: '1px solid #f0f0f0', color: '#9e9e9e' }}>{r.ruleName}</td>
                      <td style={{ padding: '6px 10px', borderBottom: '1px solid #f0f0f0', color: '#9e9e9e' }}>—</td>
                      <td style={{ padding: '6px 10px', borderBottom: '1px solid #f0f0f0', color: '#9e9e9e' }}>Disabled — {r.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Final config card with inline viewer (issue 7)
// ---------------------------------------------------------------------------
function FinalConfigCard({ draft, configName }) {
  const [viewerOpen, setViewerOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!draft) return (
    <div style={{ padding: '16px 20px', background: '#f5f7fa', borderRadius: 8, color: '#757575', fontSize: 14, marginBottom: 16 }}>
      Loading configuration…
    </div>
  );

  const json = JSON.stringify(draft, null, 2);

  const handleDownload = () => {
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(configName ?? 'config').replace(/\s+/g, '_')}_PreMatchDraft.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(json);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div style={{ background: '#fff', border: '1px solid #2e7d32', borderLeft: '4px solid #2e7d32', borderRadius: 8, padding: '20px 24px', marginBottom: 16, fontFamily: 'var(--font-family)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#2e7d32', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Configuration Complete</div>
          <h3 style={{ margin: '4px 0 0', fontSize: 18, color: '#0d2137' }}>{configName ?? 'PreMatchConfigDraft'}</h3>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => setViewerOpen(v => !v)} style={{ padding: '7px 14px', border: '1px solid #1e88e5', borderRadius: 4, background: '#fff', fontSize: 13, cursor: 'pointer', color: '#1e88e5' }}>
            {viewerOpen ? 'Hide JSON ▲' : 'View JSON ▼'}
          </button>
          <button onClick={handleCopy} style={{ padding: '7px 14px', border: '1px solid #e0e0e0', borderRadius: 4, background: '#fff', fontSize: 13, cursor: 'pointer', color: '#424242' }}>
            {copied ? '✓ Copied' : 'Copy'}
          </button>
          <button onClick={handleDownload} style={{ padding: '7px 14px', border: 'none', borderRadius: 4, background: '#1e88e5', color: '#fff', fontSize: 13, cursor: 'pointer', fontWeight: 500 }}>
            Download JSON
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
        <div style={{ background: '#f5f7fa', borderRadius: 6, padding: '12px 14px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#757575', textTransform: 'uppercase', marginBottom: 6 }}>Schema</div>
          <div style={{ fontSize: 13, color: '#424242' }}>{draft.schemaProfile?.columns?.length ?? 0} columns · {draft.schemaProfile?.rowCount?.toLocaleString() ?? '—'} rows</div>
          <div style={{ fontSize: 12, color: '#9e9e9e', marginTop: 2 }}>Completeness: {Math.round((draft.schemaProfile?.completenessScore ?? 0) * 100)}%</div>
        </div>
        <div style={{ background: '#f5f7fa', borderRadius: 6, padding: '12px 14px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#757575', textTransform: 'uppercase', marginBottom: 6 }}>Account Key</div>
          <div style={{ fontSize: 13, color: '#424242' }}>{draft.accountDiscovery?.selectedAccountKey ?? '—'}</div>
          <div style={{ fontSize: 12, color: '#9e9e9e', marginTop: 2 }}>Cardinality: {Math.round((draft.accountDiscovery?.cardinalityScore ?? 0) * 100)}%</div>
        </div>
        <div style={{ background: '#f5f7fa', borderRadius: 6, padding: '12px 14px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#757575', textTransform: 'uppercase', marginBottom: 6 }}>Feed Roles</div>
          {draft.sidednessModel?.feeds?.map(f => (
            <div key={f.feedId} style={{ fontSize: 13, color: '#424242' }}>{f.feedId}: {f.role}</div>
          ))}
        </div>
        <div style={{ background: '#f5f7fa', borderRadius: 6, padding: '12px 14px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#757575', textTransform: 'uppercase', marginBottom: 6 }}>Validation</div>
          <div style={{ fontSize: 13, color: '#424242' }}>{draft.enabledValidations?.rules?.filter(r => r.enabled).length ?? 0} rules active</div>
          <div style={{ fontSize: 12, color: draft.enabledValidations?.validationPassResult === 'PASS' ? '#2e7d32' : '#b71c1c', marginTop: 2 }}>
            {draft.enabledValidations?.validationPassResult ?? '—'}
          </div>
        </div>
      </div>

      {/* Inline JSON viewer */}
      {viewerOpen && (
        <pre style={{
          background: '#0d2137', color: '#e8f5e9', borderRadius: 6, padding: '16px',
          fontSize: 12, lineHeight: 1.6, overflowX: 'auto', maxHeight: 400,
          overflowY: 'auto', margin: '12px 0 0', fontFamily: 'monospace',
        }}>
          {json}
        </pre>
      )}

      <div style={{ marginTop: 12, padding: '10px 14px', background: '#e8f5e9', borderRadius: 6, fontSize: 12, color: '#2e7d32' }}>
        Status: <strong>DRAFT_PRE_MATCH</strong> · Ready for review. Production activation requires a separate promotion step.
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Data Tab — persistent grid with Raw/Transformed toggle
// ---------------------------------------------------------------------------
function DataTab({ ingestionId }) {
  const [side, setSide] = useState('ledger');
  const [view, setView] = useState('raw');
  const [gridData, setGridData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(0);

  const fetchData = (s, v, pg) => {
    if (!ingestionId) return;
    setLoading(true);
    setGridData(null);
    api.getData(ingestionId, s, v, pg)
      .then(data => setGridData(data))
      .catch(() => setGridData(null))
      .finally(() => setLoading(false));
  };

  // Initial load
  useEffect(() => { fetchData('ledger', 'raw', 0); }, [ingestionId]);

  // Auto-refresh when transformation rules change in Step 3b
  useEffect(() => {
    const handler = () => fetchData(side, view, page);
    window.addEventListener('transformRulesChanged', handler);
    return () => window.removeEventListener('transformRulesChanged', handler);
  });

  const handleSide = (s) => { setSide(s); setPage(0); fetchData(s, view, 0); };
  const handleView = (v) => { setView(v); setPage(0); fetchData(side, v, 0); };
  const handlePage = (pg) => { setPage(pg); fetchData(side, view, pg); };

  const columns = gridData?.columns ?? [];
  const rows = gridData?.rows ?? [];
  const total = gridData?.total ?? 0;
  const pageSize = gridData?.pageSize ?? 100;
  const rules = gridData?.transformationRules ?? [];

  return (
    <div style={{ fontFamily: 'var(--font-family)' }}>
      {/* Controls */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        {['ledger', 'bank'].map(s => (
          <button key={s} type="button" onClick={() => handleSide(s)}
            style={{ padding: '5px 14px', fontSize: 12, fontWeight: 600, borderRadius: 4, cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.3px',
              border: `1px solid ${side === s ? (s === 'ledger' ? '#2e7d32' : '#1565c0') : '#e0e0e0'}`,
              background: side === s ? (s === 'ledger' ? '#e8f5e9' : '#e3f2fd') : '#fff',
              color: side === s ? (s === 'ledger' ? '#2e7d32' : '#1565c0') : '#757575',
            }}>
            {s}
          </button>
        ))}
        <div style={{ display: 'flex', gap: 4, marginLeft: 8 }}>
          {['raw', 'transformed'].map(v => (
            <button key={v} type="button" onClick={() => handleView(v)}
              style={{ padding: '5px 12px', fontSize: 12, borderRadius: 4, cursor: 'pointer',
                border: `1px solid ${view === v ? '#1e88e5' : '#e0e0e0'}`,
                background: view === v ? '#e3f2fd' : '#fff',
                color: view === v ? '#1565c0' : '#757575',
              }}>
              {v === 'raw' ? 'Raw' : 'Transformed'}
            </button>
          ))}
        </div>
        <span style={{ fontSize: 12, color: '#9e9e9e', marginLeft: 'auto' }}>
          {total.toLocaleString()} rows
        </span>
      </div>

      {/* Applied rules (transformed view) */}
      {view === 'transformed' && rules.length > 0 && (
        <div style={{ marginBottom: 10, padding: '8px 12px', background: '#f5f7fa', borderRadius: 6, fontSize: 12 }}>
          <span style={{ fontWeight: 600, color: '#424242', marginRight: 8 }}>Applied rules:</span>
          {rules.map(r => (
            <span key={r.ruleId} style={{ display: 'inline-block', background: '#e3f2fd', color: '#1565c0', padding: '2px 8px', borderRadius: 10, marginRight: 4, fontSize: 11 }}>
              {r.ruleName}
            </span>
          ))}
        </div>
      )}
      {view === 'transformed' && rules.length === 0 && (
        <div style={{ marginBottom: 10, padding: '8px 12px', background: '#fff8e1', borderRadius: 6, fontSize: 12, color: '#f57f17' }}>
          No transformation rules applied yet — complete Step 3b to add rules.
        </div>
      )}

      {/* Grid */}
      {loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: '#9e9e9e', fontSize: 13 }}>Loading…</div>
      ) : columns.length === 0 ? (
        <div style={{ padding: 40, textAlign: 'center', color: '#9e9e9e', fontSize: 13 }}>
          Data will be available after file ingestion completes.
        </div>
      ) : (
        <div style={{ overflowY: 'auto', maxHeight: 'calc(100vh - 320px)', border: '1px solid #e0e0e0', borderRadius: 8 }}>
          <div style={{ fontSize: 11, color: '#9e9e9e', padding: '4px 12px', borderBottom: '1px solid #f0f0f0', background: '#fafafa' }}>
            Showing {rows.length} rows (page {page + 1})
          </div>
          <div style={{ overflow: 'auto', maxHeight: 'calc(100vh - 360px)' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 12, minWidth: Math.max(columns.length * 140, 800) }}>
            <thead>
              <tr style={{ background: '#f5f7fa' }}>
                {columns.map(col => (
                  <th key={col} style={{ padding: '8px 12px', textAlign: 'left', borderBottom: '1px solid #e0e0e0', whiteSpace: 'nowrap', fontWeight: 600, color: '#424242', fontSize: 11, background: '#f5f7fa' }}>
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} style={{ background: i % 2 === 0 ? '#fff' : '#fafafa' }}>
                  {columns.map(col => (
                    <td key={col} style={{ padding: '6px 12px', borderBottom: '1px solid #f0f0f0', whiteSpace: 'nowrap', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', color: '#0d2137', fontSize: 12 }}>
                      {row[col] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Pagination */}
      {total > pageSize && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center', justifyContent: 'center' }}>
          <button type="button" disabled={page === 0} onClick={() => handlePage(page - 1)}
            style={{ padding: '5px 12px', border: '1px solid #e0e0e0', borderRadius: 4, background: '#fff', cursor: page === 0 ? 'not-allowed' : 'pointer', opacity: page === 0 ? 0.4 : 1, fontSize: 12 }}>
            ← Prev
          </button>
          <span style={{ fontSize: 12, color: '#757575' }}>
            {page * pageSize + 1}–{Math.min((page + 1) * pageSize, total)} of {total.toLocaleString()}
          </span>
          <button type="button" disabled={(page + 1) * pageSize >= total} onClick={() => handlePage(page + 1)}
            style={{ padding: '5px 12px', border: '1px solid #e0e0e0', borderRadius: 4, background: '#fff', cursor: (page + 1) * pageSize >= total ? 'not-allowed' : 'pointer', opacity: (page + 1) * pageSize >= total ? 0.4 : 1, fontSize: 12 }}>
            Next →
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------
export function AgentProgress() {
  const { id: ingestionId } = useParams();
  const { persona } = usePersona();
  const { configName } = useAgentOnboarding();

  const [pipelineStatus, setPipelineStatus] = useState(null);
  const [stepOutputs, setStepOutputs] = useState({});
  const [auditEntries, setAuditEntries] = useState([]);
  const [hitlPayload, setHitlPayload] = useState(null);
  const [hitlResolved, setHitlResolved] = useState(false);
  const [resolveError, setResolveError] = useState('');
  const [draft, setDraft] = useState(null);
  const pollingRef = useRef(null);
  const fetchAllRef = useRef(null);
  const mainRef = useRef(null);

  const fetchAll = useCallback(async () => {
    if (!ingestionId || ingestionId === 'new') return;
    try {
      const status = await api.getStatus(ingestionId);
      setPipelineStatus(status);

      const auditRes = await api.getAuditTrail(ingestionId);
      setAuditEntries(auditRes.entries ?? []);

      // Fetch outputs for all steps that have completed or are active
      // Step 3b uses internal key 33; ordering: 1,2,3,33,4,5,6,7,8,9,10,11
      const STEP_ORDER = [1, 2, 3, 33, 4, 5, 6, 7, 8, 9, 10, 11];
      const curIdx = STEP_ORDER.indexOf(status.currentStep);
      const stateKey = (n) => n === 33 ? '3B' : String(n);
      const stepsToFetch = [...new Set([
        ...STEP_DEFS.map(s => s.number).filter(n => {
          const s = status.currentState;
          return s === `STEP${stateKey(n)}_COMPLETED`
            || s === `STEP${stateKey(n)}_GATE_B_HITLT`
            || s === `STEP${stateKey(n)}_GATE_A_HITLR`
            || STEP_ORDER.indexOf(n) < curIdx
            || s === 'DRAFT_PRODUCED';
        }),
        ...(status.currentStep > 0 ? [status.currentStep] : []),
      ])];

      const newOutputs = {};
      await Promise.all(stepsToFetch.map(async n => {
        try { newOutputs[n] = await api.getStepDetail(ingestionId, n); } catch {}
      }));
      setStepOutputs(prev => ({ ...prev, ...newOutputs }));

      const isGate = status.currentState.includes('GATE_A') || status.currentState.includes('GATE_B');
      if (isGate) {
        try { setHitlPayload(await api.getHITLPayload(ingestionId, status.currentStep)); } catch {}
      } else {
        setHitlPayload(null);
        setHitlResolved(false);
      }

      if (status.currentState === 'CONFIGURATION_ACTIVATED' || status.currentState === 'DRAFT_PRODUCED') {
        api.getDraft(ingestionId).then(d => setDraft(d)).catch(() => {});
      }
    } catch (err) { console.error('Poll error:', err); }
  }, [ingestionId]); // no hitlResolved/draft in deps — use ref instead

  // Keep ref in sync so interval always calls latest version
  fetchAllRef.current = fetchAll;

  useEffect(() => {
    fetchAllRef.current?.();
    pollingRef.current = setInterval(() => {
      fetchAllRef.current?.();
    }, 2000);
    return () => clearInterval(pollingRef.current);
  }, [ingestionId]);

  const prevStateRef = useRef('');

  const resolveHITL = async (action, editedValue, reason) => {
    try {
      await api.resolveHITL(ingestionId, pipelineStatus.currentStep, {
        action,
        operatorId: persona === 'approver' ? 'business-approver' : 'technical-configurator',
        reason, editedValue,
      });
      setHitlResolved(true);
      setHitlPayload(null);
    } catch (err) { setResolveError(err.message ?? 'Failed to submit'); }
  };

  const currentState = pipelineStatus?.currentState ?? '';
  const currentStep  = pipelineStatus?.currentStep ?? 0;
  const isGateA = currentState.includes('GATE_A_HITLR');
  const isGateB = currentState.includes('GATE_B_HITLT');
  const isDone  = currentState === 'CONFIGURATION_ACTIVATED' || currentState === 'DRAFT_PRODUCED';
  const agentConfidence = calcConfidence(stepOutputs); // null until first scored step completes

  // Classification from status (available immediately after ingest)
  const classification = pipelineStatus?.classification;
  const classificationConfidence = pipelineStatus?.classificationConfidence;
  const classificationReason = pipelineStatus?.classificationReason;
  const classificationNeedsConfirm = pipelineStatus?.userConfirmationRequired && !confirmedClassification;

  // Scroll to top when pipeline completes
  useEffect(() => {
    if ((currentState === 'CONFIGURATION_ACTIVATED' || currentState === 'DRAFT_PRODUCED') && prevStateRef.current !== currentState) {
      mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
    prevStateRef.current = currentState;
  }, [currentState]);

  const steps = STEP_DEFS.map(s => ({
    ...s,
    tier: 'AUTO',
    status: deriveStepStatus(s.number, currentState, currentStep),
    duration: stepOutputs[s.number]?.output ? '✓' : null,
  }));

  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [confirmedClassification, setConfirmedClassification] = useState(null);
  const [activeTab, setActiveTab] = useState('pipeline'); // 'pipeline' | 'data' // user override

  const activeStepDef = STEP_DEFS.find(s => s.number === currentStep) ?? STEP_DEFS[0];
  const activityEntries = auditToActivity(auditEntries);

  const hitlTData = hitlPayload?.gateType === 'GATE_B' ? {
    fieldName: hitlPayload.payload?.title ?? `Step ${hitlPayload.stepNumber}: ${activeStepDef.name}`,
    recommendation: hitlPayload.payload?.recommendation?.summary ?? 'Review required',
    confidence: Math.round((hitlPayload.payload?.confidenceScore ?? 0) * 100),
    alternatives: ['Approve as suggested', 'Edit value', 'Reject'],
    rationale: hitlPayload.payload?.evidence?.map(e => e.description).join(' · ') ?? '',
    sampleValues: hitlPayload.payload?.evidence?.map(e => e.type) ?? [],
  } : null;

  const hitlRData = hitlPayload?.gateType === 'GATE_A' ? hitlPayload.payload : null;

  if (!pipelineStatus) {
    return <div style={{ padding: 40, fontFamily: 'var(--font-family)', color: 'var(--color-text-muted)' }}>Connecting to pipeline…</div>;
  }

  return (
    <>
      <AgentLayout
        sidebar={
          <StepSidebar
            configName={configName || ingestionId?.slice(0, 8) + '…'}
            configStatus={isDone ? 'Complete' : isGateA ? 'Awaiting Review' : isGateB ? 'Awaiting Triage' : 'In Progress'}
            steps={steps}
            agentConfidence={agentConfidence}
            onAuditPackClick={() => setAuditDrawerOpen(true)}
          />
        }
        mainRef={mainRef}
      >
        {/* Tab bar */}
        <div style={{ display: 'flex', gap: 0, borderBottom: '1px solid #e0e0e0', marginBottom: 20, fontFamily: 'var(--font-family)' }}>
          {[{ id: 'pipeline', label: 'Pipeline' }, { id: 'data', label: 'Data' }].map(tab => (
            <button key={tab.id} type="button"
              onClick={() => setActiveTab(tab.id)}
              style={{
                padding: '10px 20px', fontSize: 13, fontWeight: activeTab === tab.id ? 600 : 400,
                border: 'none', borderBottom: `2px solid ${activeTab === tab.id ? '#1e88e5' : 'transparent'}`,
                background: 'none', cursor: 'pointer', color: activeTab === tab.id ? '#1e88e5' : '#757575',
                fontFamily: 'var(--font-family)', marginBottom: -1,
              }}>
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'data' ? (
          <DataTab ingestionId={ingestionId} transformationRules={pipelineStatus?.transformationRules} />
        ) : (
          <>
        <div className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>
            {isDone ? 'Configuration Activated' : `Step ${currentStep === 33 ? '3b' : currentStep}: ${activeStepDef.name}`}
          </h1>
        </div>

        {/* Classification banner — shown as soon as file is ingested */}
        {classification && (
          <div style={{
            marginBottom: 16, padding: '12px 16px', borderRadius: 8,
            background: classificationNeedsConfirm ? '#fff8e1' : classification === 'CASH' ? '#e8f5e9' : '#e3f2fd',
            border: `1px solid ${classificationNeedsConfirm ? '#f9a825' : classification === 'CASH' ? '#2e7d32' : '#1565c0'}`,
            fontFamily: 'var(--font-family)',
          }}>
            {classificationNeedsConfirm ? (
              <>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#f57f17', marginBottom: 6 }}>
                  ⚠️ Classification confidence is {Math.round((classificationConfidence ?? 0) * 100)}% — please confirm how to treat this file
                </div>
                <div style={{ fontSize: 13, color: '#424242', marginBottom: 10 }}>
                  Agent recommends: <strong>{classification}</strong> — {classificationReason}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {['CASH', 'NON_CASH', 'UNKNOWN'].map(opt => (
                    <button
                      key={opt}
                      onClick={() => setConfirmedClassification(opt)}
                      style={{
                        padding: '6px 14px', borderRadius: 4, fontSize: 13, cursor: 'pointer',
                        background: classification === opt ? '#1e88e5' : '#fff',
                        color: classification === opt ? '#fff' : '#424242',
                        border: `1px solid ${classification === opt ? '#1e88e5' : '#e0e0e0'}`,
                        fontFamily: 'var(--font-family)',
                      }}
                    >
                      {opt === 'CASH' ? '💵 Cash' : opt === 'NON_CASH' ? '📊 Non-Cash' : '❓ Unknown'}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div style={{ fontSize: 13, color: classification === 'CASH' ? '#2e7d32' : '#1565c0', fontWeight: 500 }}>
                {classification === 'CASH' ? '💵' : '📊'} Detected: {classification === 'CASH' ? 'Cash file' : 'Non-cash file'}
                {confirmedClassification ? ' (confirmed by you)' : ` · ${Math.round((classificationConfidence ?? 0) * 100)}% confidence`}
                {classificationReason && <span style={{ fontWeight: 400, color: '#757575', marginLeft: 8 }}>— {classificationReason}</span>}
              </div>
            )}
          </div>
        )}

        {/* Final config card */}
        {isDone && <FinalConfigCard draft={draft} configName={configName} />}

        {/* Per-step output cards — HITL-T rendered inline at the active step (issue 5) */}
        <div className={styles.section}>
          {STEP_DEFS.map(s => {
            const isActive = s.number === currentStep && !isDone;
            const hasOutput = stepOutputs[s.number]?.output || isActive;
            if (!hasOutput) return null;

            // No inline classification card needed — shown at top level
            const classificationConfirmCard = null;

            // Attach HITL-T panel to the active step card
            const inlineHITL = isGateB && hitlPayload && s.number === currentStep ? (
              <div>
                <HITLReviewPanel
                  stepNumber={currentStep}
                  payload={hitlPayload.payload}
                  schemaColumns={stepOutputs[3]?.output?.payload?.columns ?? []}
                  ingestionId={ingestionId}
                  onConfirm={({ action, editedValue }) => resolveHITL(action, editedValue, 'Confirmed by operator')}
                  onSkip={() => resolveHITL('REJECT', undefined, 'Skipped by operator')}
                />
                {resolveError && <p style={{ color: '#b71c1c', fontSize: 13, marginTop: 8 }}>{resolveError}</p>}
              </div>
            ) : null;

            return (
              <StepOutputCard
                key={s.number}
                stepNum={s.number}
                stepName={s.name}
                output={stepOutputs[s.number]?.output}
                isActive={isActive}
                microSteps={stepOutputs[s.number]?.detail?.microSteps}
                hitlCard={inlineHITL}
                classificationConfirmCard={classificationConfirmCard}
              />
            );
          })}
        </div>

        {/* Activity log */}
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Agent Activity Log</h2>
          <AgentActivityFeed entries={activityEntries.length ? activityEntries : [
            { id: 'init', timestamp: '--:--:--', status: 'running', message: 'Waiting for pipeline events…' }
          ]} />
        </div>
          </>
        )}
      </AgentLayout>

      {/* HITL-R modal — Gate A — blocking overlay */}
      {isGateA && hitlRData && (
        <HITLRModal
          stepName={activeStepDef.name}
          complianceNote={hitlRData.context?.triggerReason ?? 'Human review required before pipeline can continue.'}
          agentSuggestions={{ amountTolerance: '£0.50', dateTolerance: 1, writeOffThreshold: 10 }}
          persona={persona}
          onApprove={() => resolveHITL('APPROVE', undefined, 'Approved')}
          onDefer={() => resolveHITL('DEFER', undefined, 'Deferred')}
        />
      )}

      {/* Audit Pack drawer */}
      {auditDrawerOpen && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 200,
          display: 'flex', justifyContent: 'flex-end',
        }}>
          {/* Backdrop */}
          <div
            style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.3)' }}
            onClick={() => setAuditDrawerOpen(false)}
          />
          {/* Drawer */}
          <div style={{
            position: 'relative', width: 480, background: '#fff',
            height: '100%', overflowY: 'auto', padding: '24px',
            boxShadow: '-4px 0 24px rgba(0,0,0,0.15)',
            fontFamily: 'var(--font-family)',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h2 style={{ margin: 0, fontSize: 18, color: '#0d2137' }}>Audit Pack</h2>
              <button
                onClick={() => setAuditDrawerOpen(false)}
                style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: '#757575' }}
              >✕</button>
            </div>

            <div style={{ fontSize: 12, color: '#757575', marginBottom: 16 }}>
              Pipeline: <strong style={{ color: '#0d2137' }}>{configName || ingestionId?.slice(0, 8)}</strong>
              {' · '}{auditEntries.length} entries
            </div>

            {auditEntries.length === 0 ? (
              <p style={{ color: '#9e9e9e', fontSize: 14 }}>No audit entries yet.</p>
            ) : (
              auditEntries.map((e, i) => (
                <div key={e.auditId} style={{
                  borderBottom: i < auditEntries.length - 1 ? '1px solid #f0f0f0' : 'none',
                  padding: '10px 0',
                }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                    <span style={{
                      fontSize: 10, fontFamily: 'monospace', color: '#9e9e9e',
                      minWidth: 60, paddingTop: 2,
                    }}>
                      {new Date(e.timestamp).toLocaleTimeString('en-GB', { hour12: false })}
                    </span>
                    <span style={{
                      width: 8, height: 8, borderRadius: '50%', marginTop: 4, flexShrink: 0,
                      background: e.outcome.includes('TRIGGERED') ? '#f9a825'
                        : e.outcome === 'RESOLVED' ? '#1e88e5'
                        : e.outcome === 'DRAFT_PRODUCED' ? '#2e7d32'
                        : '#9e9e9e',
                    }} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, color: '#0d2137', fontWeight: 500 }}>
                        {e.entryType === 'MICRO_STEP_EXECUTION' ? `Step ${e.stepNumber} — ${e.outcome}`
                          : e.entryType === 'GATE_EVALUATION' ? `Gate triggered at Step ${e.stepNumber}`
                          : e.entryType === 'HUMAN_INTERVENTION' ? `Human resolved Step ${e.stepNumber}`
                          : e.entryType}
                      </div>
                      {e.details && (
                        <div style={{ fontSize: 11, color: '#757575', marginTop: 2 }}>
                          {typeof e.details === 'object'
                            ? Object.entries(e.details).filter(([k]) => !['state'].includes(k)).map(([k, v]) => `${k}: ${v}`).join(' · ')
                            : String(e.details)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </>
  );
}
