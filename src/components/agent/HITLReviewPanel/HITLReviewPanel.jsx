import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../api/client.js';
import { ValidationAndRulesReview } from './ValidationAndRulesReview.jsx';
import { PropertiesWizardForm } from '../PropertiesWizardForm/PropertiesWizardForm.jsx';
import { SettingsSummaryConfirm } from '../SettingsSummaryConfirm/SettingsSummaryConfirm.jsx';
import styles from './HITLReviewPanel.module.css';

/**
 * Step-specific HITL-T review panel.
 * Renders the agent's suggestion and lets the user confirm or edit it
 * before the pipeline continues.
 *
 * Props:
 *   stepNumber   - which step triggered the gate
 *   payload      - the full HITL payload from the backend
 *   onConfirm    - called with { action, editedValue } when user submits
 *   onSkip       - called when user skips (rejects)
 */
export function HITLReviewPanel({ stepNumber, payload, schemaColumns = [], onConfirm, onSkip, ingestionId }) {
  switch (stepNumber) {
    case 33: return <TransformationRulesReview payload={payload} onConfirm={onConfirm} ingestionId={ingestionId} />;
    case 4:  return <AccountDiscoveryReview payload={payload} schemaColumns={schemaColumns} onConfirm={onConfirm} onSkip={onSkip} />;
    case 5:  return <SelectivenessReview    payload={payload} onConfirm={onConfirm} onSkip={onSkip} />;
    case 7:
      // Route to properties wizard if payload has visibility (properties HITL-T)
      if (payload?.visibility) {
        return <PropertiesWizardForm payload={payload} onConfirm={onConfirm} onSkip={onSkip} />;
      }
      // Route to settings summary confirmation if payload indicates summary phase
      if (payload?.settingsSummary) {
        return <SettingsSummaryConfirm
          formValues={payload.settingsSummary.formValues}
          recType={payload.settingsSummary.recType}
          enabledRules={payload.settingsSummary.enabledRules ?? []}
          onConfirm={() => onConfirm({ action: 'APPROVE' })}
          onBack={onSkip}
        />;
      }
      return <ValidationAndRulesReview payload={payload} schemaColumns={schemaColumns} onConfirm={onConfirm} onSkip={onSkip} />;
    case 8:  return <FieldMappingReview     payload={payload} schemaColumns={schemaColumns} onConfirm={onConfirm} onSkip={onSkip} />;
    case 9:  return <TestActivateReview     payload={payload} onConfirm={onConfirm} onSkip={onSkip} ingestionId={ingestionId} />;
    default: return <GenericReview          payload={payload} onConfirm={onConfirm} onSkip={onSkip} />;
  }
}

// ---------------------------------------------------------------------------
// Step 3b — Data Preparation (chat + grid)
// ---------------------------------------------------------------------------
const RULE_TYPE_COLORS = {
  FILTER:        { bg: '#fff3e0', color: '#e65100' },
  TRANSLATION:   { bg: '#e8f5e9', color: '#2e7d32' },
  NORMALISATION: { bg: '#e3f2fd', color: '#1565c0' },
  ENRICHMENT:    { bg: '#f3e5f5', color: '#6a1b9a' },
  CALCULATION:   { bg: '#fce4ec', color: '#880e4f' },
  DEDUPLICATION: { bg: '#e0f2f1', color: '#00695c' },
};

function DataGrid({ rows, columns, maxHeight = 220 }) {
  if (!rows?.length) return (
    <div style={{ padding: '20px', textAlign: 'center', color: '#9e9e9e', fontSize: 13, border: '1px solid #e0e0e0', borderRadius: 6 }}>No data available — upload files to see data preview</div>
  );
  return (
    <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight, border: '1px solid #e0e0e0', borderRadius: 6 }}>
      <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%', minWidth: columns.length * 100 }}>
        <thead>
          <tr style={{ background: '#f5f7fa', position: 'sticky', top: 0, zIndex: 1 }}>
            {columns.map(col => (
              <th key={col} style={{ padding: '6px 10px', textAlign: 'left', borderBottom: '1px solid #e0e0e0', whiteSpace: 'nowrap', fontWeight: 600, color: '#424242', fontSize: 11 }}>
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} style={{ background: i % 2 === 0 ? '#fff' : '#fafafa' }}>
              {columns.map(col => (
                <td key={col} style={{ padding: '5px 10px', borderBottom: '1px solid #f0f0f0', whiteSpace: 'nowrap', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', color: '#0d2137' }}>
                  {row[col] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TransformationRulesReview({ payload, onConfirm, ingestionId }) {
  const [rules, setRules] = useState([]);
  const [messages, setMessages] = useState([
    { role: 'agent', text: 'How would you like to prepare the data? Type @ to pick a column.' }
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [dataView, setDataView] = useState('raw'); // 'raw' | 'transformed'
  const [dataSide, setDataSide] = useState('ledger');
  const [gridData, setGridData] = useState(null);
  const [gridLoading, setGridLoading] = useState(false);
  const chatEndRef = useState(null)[0];
  const [showColPicker, setShowColPicker] = useState(false);
  const [colFilter, setColFilter] = useState('');
  const [colPickerIdx, setColPickerIdx] = useState(0);
  const [ruleTarget, setRuleTarget] = useState('both'); // 'ledger' | 'bank' | 'both'
  const inputRef = useRef(null);

  const loadGrid = async (side, view) => {
    if (!ingestionId) return;
    setGridLoading(true);
    try {
      const data = await api.getData(ingestionId, side, view, 0);
      setGridData(data);
    } catch {
      setGridData(null);
    }
    setGridLoading(false);
  };

  // Load grid on mount
  useEffect(() => { loadGrid('ledger', 'raw'); }, [ingestionId]);

  const switchView = (newSide, newView) => {
    setDataSide(newSide);
    setDataView(newView);
    loadGrid(newSide, newView);
  };

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || loading) return;
    setInput('');
    setMessages(prev => [...prev, { role: 'user', text }]);
    setLoading(true);
    try {
      const result = await api.interpretTransform(ingestionId, text);
      if (result.rule) {
        await handleRuleAdded(result.rule);
      }
      setMessages(prev => [...prev, { role: 'agent', text: result.message }]);
    } catch {
      setMessages(prev => [...prev, { role: 'agent', text: 'Something went wrong. Please try again.' }]);
    }
    setLoading(false);
  };

  const removeRule = async (ruleId) => {
    const updated = rules.filter(r => r.ruleId !== ruleId);
    setRules(updated);
    try {
      await api.confirmTransform(ingestionId, updated);
      const nextView = updated.length > 0 ? 'transformed' : 'raw';
      setDataView(nextView);
      await loadGrid(dataSide, nextView);
      window.dispatchEvent(new CustomEvent('transformRulesChanged'));
    } catch {
      setMessages(prev => [...prev, { role: 'agent', text: 'Failed to remove rule. Please try again.' }]);
    }
  };

  const handleRuleAdded = async (rule) => {
    const taggedRule = { ...rule, target: ruleTarget };
    const updated = [...rules, taggedRule];
    setRules(updated);
    try {
      await api.confirmTransform(ingestionId, updated);
      setDataView('transformed');
      await loadGrid(dataSide, 'transformed');
      window.dispatchEvent(new CustomEvent('transformRulesChanged'));
    } catch (err) {
      console.error('[handleRuleAdded] error:', err);
      setMessages(prev => [...prev, { role: 'agent', text: 'Failed to apply rule. Please try again.' }]);
    }
  };

  const columns = gridData?.columns ?? [];
  const rows = gridData?.rows ?? [];

  // @ column autocomplete helpers
  const filteredCols = columns.filter(c => c.toLowerCase().includes(colFilter.toLowerCase()));

  const handleInputChange = (e) => {
    const val = e.target.value;
    setInput(val);
    // Check if user just typed @ or is mid-@ query
    const atIdx = val.lastIndexOf('@');
    if (atIdx >= 0 && (atIdx === val.length - 1 || !/\s/.test(val.slice(atIdx + 1)))) {
      setColFilter(val.slice(atIdx + 1));
      setShowColPicker(true);
      setColPickerIdx(0);
    } else {
      setShowColPicker(false);
    }
  };

  const insertColumn = (colName) => {
    const atIdx = input.lastIndexOf('@');
    const before = atIdx >= 0 ? input.slice(0, atIdx) : input;
    setInput(before + colName + ' ');
    setShowColPicker(false);
    inputRef.current?.focus();
  };

  const handleInputKeyDown = (e) => {
    if (showColPicker && filteredCols.length > 0) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setColPickerIdx(i => Math.min(i + 1, filteredCols.length - 1)); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setColPickerIdx(i => Math.max(i - 1, 0)); return; }
      if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); insertColumn(filteredCols[colPickerIdx]); return; }
      if (e.key === 'Escape') { e.preventDefault(); setShowColPicker(false); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !showColPicker) { e.preventDefault(); sendMessage(); }
  };

  return (
    <>
      <div className={styles.banner} role="alert">
        ⚠️ Step 3b — Prepare your data before the agent continues. Confirm when done.
      </div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Data Preparation</h3>

        {/* File + view toggles */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 10, alignItems: 'center' }}>
          {['ledger', 'bank'].map(side => {
            const isActive = ruleTarget === 'both' ? true : dataSide === side;
            const activeColor = side === 'ledger' ? '#2e7d32' : '#1565c0';
            const activeBg = side === 'ledger' ? '#e8f5e9' : '#e3f2fd';
            return (
              <button key={side} type="button"
                onClick={() => switchView(side, dataView)}
                style={{ padding: '4px 12px', fontSize: 12, fontWeight: 600, borderRadius: 4, cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.3px',
                  border: `1px solid ${isActive ? activeColor : '#e0e0e0'}`,
                  background: isActive ? activeBg : '#fff',
                  color: isActive ? activeColor : '#757575',
                }}>
                {side}
              </button>
            );
          })}
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
            {['raw', 'transformed'].map(v => (
              <button key={v} type="button"
                onClick={() => switchView(dataSide, v)}
                style={{ padding: '4px 10px', fontSize: 11, borderRadius: 4, cursor: 'pointer',
                  border: `1px solid ${dataView === v ? '#1e88e5' : '#e0e0e0'}`,
                  background: dataView === v ? '#e3f2fd' : '#fff',
                  color: dataView === v ? '#1565c0' : '#757575',
                }}>
                {v === 'raw' ? 'Raw' : 'Transformed'}
              </button>
            ))}
          </div>
          {gridData && (
            <span style={{ fontSize: 11, color: '#9e9e9e' }}>{gridData.total?.toLocaleString()} rows</span>
          )}
        </div>

        {/* Data grid */}
        {gridLoading ? (
          <div style={{ padding: 20, textAlign: 'center', color: '#9e9e9e', fontSize: 13 }}>Loading data…</div>
        ) : (
          <DataGrid rows={rows} columns={columns} maxHeight={220} />
        )}

        {/* Applied rule chips */}
        {rules.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
            {rules.map(r => {
              const { bg, color } = RULE_TYPE_COLORS[r.ruleType] ?? { bg: '#f5f5f5', color: '#424242' };
              return (
                <span key={r.ruleId} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: bg, color, fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: 10 }}>
                  <span style={{ fontSize: 9, opacity: 0.7, textTransform: 'uppercase' }}>[{r.target ?? 'both'}]</span>
                  {r.ruleName}
                  <button type="button" onClick={() => removeRule(r.ruleId)}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', color, fontSize: 12, lineHeight: 1, padding: 0, marginLeft: 2 }}>✕</button>
                </span>
              );
            })}
          </div>
        )}

        {/* Chat */}
        <div style={{ marginTop: 14, border: '1px solid #e0e0e0', borderRadius: 8, overflow: 'visible', position: 'relative' }}>
          {/* Dataset target selector */}
          <div style={{ padding: '4px 10px', background: '#f0f4f8', borderBottom: '1px solid #e0e0e0', display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
            <span style={{ color: '#757575' }}>Apply to:</span>
            {['ledger', 'bank', 'both'].map(target => (
              <button key={target} type="button"
                onClick={() => { setDataSide(target === 'both' ? 'ledger' : target); setRuleTarget(target); }}
                style={{
                  padding: '2px 8px', borderRadius: 10, fontSize: 10, fontWeight: 600, cursor: 'pointer',
                  border: `1px solid ${ruleTarget === target ? '#1e88e5' : '#e0e0e0'}`,
                  background: ruleTarget === target ? '#e3f2fd' : '#fff',
                  color: ruleTarget === target ? '#1565c0' : '#757575',
                }}>
                {target.toUpperCase()}
              </button>
            ))}
            <span style={{ color: '#bdbdbd', marginLeft: 4 }}>·</span>
            <span style={{ color: '#9e9e9e' }}>{columns.length} cols · {gridData?.total?.toLocaleString() ?? 0} rows</span>
          </div>
          <div style={{ maxHeight: 320, overflowY: 'auto', padding: '10px 12px', background: '#fafafa', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {messages.map((m, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
                <div style={{
                  maxWidth: '80%', padding: '7px 12px', borderRadius: 10, fontSize: 13, lineHeight: 1.5,
                  background: m.role === 'user' ? '#1e88e5' : '#fff',
                  color: m.role === 'user' ? '#fff' : '#0d2137',
                  border: m.role === 'agent' ? '1px solid #e0e0e0' : 'none',
                  whiteSpace: 'pre-wrap',
                }}>
                  {m.text}
                </div>
              </div>
            ))}
            {loading && (
              <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
                <div style={{ padding: '7px 12px', borderRadius: 10, fontSize: 13, background: '#fff', border: '1px solid #e0e0e0', color: '#9e9e9e' }}>
                  Interpreting…
                </div>
              </div>
            )}
          </div>
          <div style={{ position: 'relative', borderTop: '1px solid #e0e0e0', background: '#fff' }}>
            {/* @ column picker dropdown */}
            {showColPicker && filteredCols.length > 0 && (
              <div style={{
                position: 'absolute', bottom: '100%', left: 12, maxHeight: 180, overflowY: 'auto', width: 220,
                background: '#fff', border: '1px solid #e0e0e0', borderRadius: 6, boxShadow: '0 -4px 12px rgba(0,0,0,0.08)',
                zIndex: 10,
              }}>
                <div style={{ padding: '4px 8px', fontSize: 10, color: '#9e9e9e', borderBottom: '1px solid #f0f0f0', fontWeight: 600 }}>
                  Columns — type to filter
                </div>
                {filteredCols.map((col, i) => (
                  <div key={col}
                    onMouseDown={(e) => { e.preventDefault(); insertColumn(col); }}
                    style={{
                      padding: '6px 10px', fontSize: 12, cursor: 'pointer',
                      background: i === colPickerIdx ? '#e3f2fd' : '#fff',
                      color: i === colPickerIdx ? '#1565c0' : '#424242',
                      fontFamily: 'monospace',
                    }}>
                    {col}
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex' }}>
              <input
                ref={inputRef}
                value={input}
                onChange={handleInputChange}
                onKeyDown={handleInputKeyDown}
                onBlur={() => setTimeout(() => setShowColPicker(false), 150)}
                placeholder='Type @ to pick a column, e.g. "filter where @Amount > 100"'
                style={{ flex: 1, padding: '20px 12px', border: 'none', outline: 'none', fontSize: 14, fontFamily: 'var(--font-family)', background: 'transparent', minHeight: 52 }}
              />
              <button type="button" onClick={sendMessage} disabled={loading || !input.trim()}
                style={{ padding: '10px 16px', background: '#1e88e5', color: '#fff', border: 'none', cursor: input.trim() ? 'pointer' : 'not-allowed', fontSize: 13, opacity: input.trim() ? 1 : 0.5, fontFamily: 'var(--font-family)' }}>
                →
              </button>
            </div>
          </div>
        </div>

        <div className={styles.actions}>
          <button className={styles.btnAccept}
            onClick={() => onConfirm({ action: 'APPROVE', editedValue: { rules } })}>
            Confirm &amp; Continue
          </button>
          {rules.length === 0 && (
            <span style={{ fontSize: 12, color: '#9e9e9e' }}>No transformations applied — data will be used as-is.</span>
          )}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Step 4 — Account Discovery
// ---------------------------------------------------------------------------
function AccountDiscoveryReview({ payload, schemaColumns, onConfirm, onSkip }) {
  const rec = payload?.recommendation?.suggestedValue ?? {};
  // Use all schema columns as options, falling back to candidate keys from the payload
  const candidateKeys = payload?.evidence?.find(e => e.type === 'PRIMARY_KEY')?.data ?? [];
  const allColumns = schemaColumns.length
    ? schemaColumns.map(c => ({ column: c.name, cardinalityScore: null }))
    : candidateKeys;

  // Ensure agent's selection is always in the list
  const agentKey = rec.primaryKey ?? '';
  const columnList = allColumns.length ? allColumns : (agentKey ? [{ column: agentKey, cardinalityScore: null }] : []);
  const [primaryKey, setPrimaryKey] = useState(agentKey || (columnList[0]?.column ?? ''));
  const [approveMerge, setApproveMerge] = useState(rec.mergeApproved ?? false);

  return (
    <>
      <div className={styles.banner} role="alert">
        ⚠️ Agent paused — review account discovery results before continuing.
      </div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Account Discovery — Review &amp; Confirm</h3>
        <p className={styles.summary}>{payload?.recommendation?.summary}</p>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>Primary Account Key</span>
          <div className={styles.agentRow}>
            <span className={styles.agentLabel}>Agent selected</span>
            <span className={styles.agentValue}>{rec.primaryKey}</span>
          </div>
          <div className={styles.fieldRow}>
            <label className={styles.fieldLabel} htmlFor="primary-key">Select key column</label>
            <select
              id="primary-key"
              className={styles.select}
              value={primaryKey}
              onChange={e => setPrimaryKey(e.target.value)}
            >
              {columnList.map(c => (
                <option key={c.column} value={c.column}>
                  {c.column}{c.cardinalityScore != null ? ` — cardinality ${Math.round(c.cardinalityScore * 100)}%` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        {rec.mergeApproved !== undefined && (
          <div className={styles.section}>
            <span className={styles.sectionLabel}>Merge Approval</span>
            <label className={styles.ruleRow} style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={approveMerge}
                onChange={e => setApproveMerge(e.target.checked)}
              />
              <span className={styles.ruleName}>Approve identified account merges</span>
            </label>
          </div>
        )}

        <div className={styles.actions}>
          <button
            className={styles.btnAccept}
            onClick={() => onConfirm({ action: 'APPROVE', editedValue: { primaryKey, mergeApproved: approveMerge } })}
          >
            Confirm &amp; Continue
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Step 5 — Selectiveness Assignment
// ---------------------------------------------------------------------------
function SelectivenessReview({ payload, onConfirm, onSkip }) {
  const rec = payload?.recommendation?.suggestedValue ?? {};
  const initialRoles = (rec.inferredRoles ?? []).map(r => ({ ...r }));
  const [roles, setRoles] = useState(initialRoles.length ? initialRoles : [
    { feedId: 'ledger', role: 'INTERNAL_LEDGER' },
    { feedId: 'bank',   role: 'BANK_STATEMENT'  },
  ]);

  const ROLE_OPTIONS = ['INTERNAL_LEDGER', 'BANK_STATEMENT', 'NOSTRO', 'VOSTRO', 'MIRROR', 'CUSTOM'];

  const updateRole = (idx, newRole) => {
    setRoles(prev => prev.map((r, i) => i === idx ? { ...r, role: newRole } : r));
  };

  return (
    <>
      <div className={styles.banner} role="alert">
        ⚠️ Agent paused — confirm feed roles and sidedness before continuing.
      </div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Selectiveness Assignment — Review &amp; Confirm</h3>
        <p className={styles.summary}>{payload?.recommendation?.summary}</p>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>Feed Roles</span>
          {roles.map((r, i) => (
            <div key={r.feedId} className={styles.fieldRow}>
              <label className={styles.fieldLabel} htmlFor={`role-${r.feedId}`}>{r.feedId}</label>
              <select
                id={`role-${r.feedId}`}
                className={styles.select}
                value={r.role}
                onChange={e => updateRole(i, e.target.value)}
              >
                {ROLE_OPTIONS.map(opt => <option key={opt}>{opt}</option>)}
              </select>
            </div>
          ))}
        </div>

        <div className={styles.actions}>
          <button
            className={styles.btnAccept}
            onClick={() => onConfirm({ action: 'APPROVE', editedValue: { inferredRoles: roles } })}
          >
            Confirm &amp; Continue
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Step 7 — Validation Rules
// ---------------------------------------------------------------------------
function ValidationRulesReview({ payload, onConfirm, onSkip }) {
  const rec = payload?.recommendation?.suggestedValue ?? {};

  // Merge enabled + disabled into a single editable list
  const initialRules = [
    ...(rec.enabledRules ?? []).map(r => ({ ...r, enabled: true, isCustom: false })),
    ...(rec.disabledRules ?? []).map(r => ({ ...r, enabled: false, isCustom: false })),
  ];

  const [rules, setRules] = useState(initialRules);
  const [newRule, setNewRule] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState('');

  const toggleRule = (ruleId) =>
    setRules(prev => prev.map(r => r.ruleId === ruleId ? { ...r, enabled: !r.enabled } : r));

  const deleteRule = (ruleId) =>
    setRules(prev => prev.filter(r => r.ruleId !== ruleId));

  const startEdit = (rule) => {
    setEditingId(rule.ruleId);
    setEditingName(rule.ruleName);
  };

  const saveEdit = (ruleId) => {
    setRules(prev => prev.map(r => r.ruleId === ruleId ? { ...r, ruleName: editingName } : r));
    setEditingId(null);
  };

  const addRule = () => {
    if (!newRule.trim()) return;
    setRules(prev => [...prev, {
      ruleId: `CUSTOM-${Date.now()}`,
      ruleName: newRule.trim(),
      policyReference: 'CUSTOM',
      enabled: true,
      isCustom: true,
    }]);
    setNewRule('');
  };

  return (
    <>
      <div className={styles.banner} role="alert">
        ⚠️ Agent paused — review and adjust validation rules before producing the final configuration.
      </div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Validation Setup — Review &amp; Confirm</h3>
        <p className={styles.summary}>{payload?.recommendation?.summary}</p>
        <div style={{ fontSize: 12, color: '#757575', background: '#f5f7fa', padding: '8px 12px', borderRadius: 6, marginBottom: 16 }}>
          ℹ️ This step controls which validation rules are active. Tolerance values (amounts, dates) are set in the next step.
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>Validation Rules</span>
          <div className={styles.ruleList}>
            {rules.map(r => (
              <div key={r.ruleId} className={styles.ruleRow}>
                <input
                  type="checkbox"
                  checked={r.enabled}
                  onChange={() => toggleRule(r.ruleId)}
                />
                {editingId === r.ruleId ? (
                  <input
                    className={styles.input}
                    value={editingName}
                    onChange={e => setEditingName(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') saveEdit(r.ruleId); if (e.key === 'Escape') setEditingId(null); }}
                    autoFocus
                    style={{ flex: 1 }}
                  />
                ) : (
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span className={styles.ruleName} style={{ textDecoration: r.enabled ? 'none' : 'line-through', color: r.enabled ? undefined : 'var(--color-text-muted)' }}>
                      {r.ruleName}
                    </span>
                    {r.description && (
                      <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>{r.description}</div>
                    )}
                  </div>
                )}
                <span className={styles.rulePolicy}>{r.policyReference}</span>
                <div style={{ display: 'flex', gap: 6, marginLeft: 'auto', flexShrink: 0 }}>
                  {editingId === r.ruleId ? (
                    <button onClick={() => saveEdit(r.ruleId)} style={{ fontSize: 11, color: '#2e7d32', background: 'none', border: 'none', cursor: 'pointer' }}>Save</button>
                  ) : (
                    <button onClick={() => startEdit(r)} style={{ fontSize: 11, color: 'var(--color-blue-500)', background: 'none', border: 'none', cursor: 'pointer' }}>Edit</button>
                  )}
                  <button onClick={() => deleteRule(r.ruleId)} style={{ fontSize: 11, color: '#b71c1c', background: 'none', border: 'none', cursor: 'pointer' }}>✕</button>
                </div>
              </div>
            ))}
          </div>

          <div className={styles.addRuleRow}>
            <input
              className={styles.addRuleInput}
              placeholder="Add a custom validation rule…"
              value={newRule}
              onChange={e => setNewRule(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') addRule(); }}
            />
            <button className={styles.addRuleBtn} onClick={addRule}>+ Add</button>
          </div>
        </div>

        <div className={styles.actions}>
          <button
            className={styles.btnAccept}
            onClick={() => onConfirm({
              action: 'APPROVE',
              editedValue: {
                enabledRules: rules.filter(r => r.enabled).map(({ isCustom, ...r }) => r),
                disabledRules: rules.filter(r => !r.enabled).map(({ isCustom, ...r }) => r),
              },
            })}
          >
            Confirm &amp; Continue
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Step 8 — Field Mapping
// ---------------------------------------------------------------------------
const CASH_TARGET_FIELDS = [
  'amount', 'valueDate', 'entryDate', 'reference', 'accountId',
  'balance', 'description', 'currency', 'debitCredit', 'counterparty', 'unmapped',
];

// ---------------------------------------------------------------------------
// Step 7 — Validation & Rules (5 cards in one step)
// ---------------------------------------------------------------------------
const RECORD_TYPES = ['Balance', 'Transaction', 'Message Sequence'];
const SIGN_OPTIONS = ['Positive', 'Negative', 'Signed', 'C/D'];
const PROOFING_DISPLAY = ['Signed numbers', 'C/D marks'];
const INHERIT_ORDER = ['Largest number', 'Smallest number', 'Latest date', 'Earliest date', 'First A–Z', 'Last A–Z'];

function PerSidePanel({ leftTitle, rightTitle, leftContent, rightContent, leftDisabled, rightDisabled }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
      <div style={{ opacity: leftDisabled ? 0.4 : 1, pointerEvents: leftDisabled ? 'none' : 'auto' }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: '#2e7d32', textTransform: 'uppercase', marginBottom: 8, padding: '4px 10px', background: '#e8f5e9', borderRadius: 4, display: 'inline-block' }}>{leftTitle}</div>
        {leftContent}
      </div>
      <div style={{ opacity: rightDisabled ? 0.4 : 1, pointerEvents: rightDisabled ? 'none' : 'auto' }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: '#1565c0', textTransform: 'uppercase', marginBottom: 8, padding: '4px 10px', background: '#e3f2fd', borderRadius: 4, display: 'inline-block' }}>{rightTitle}</div>
        {rightContent}
      </div>
    </div>
  );
}

function ToggleField({ label, value, onChange }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
      <span style={{ fontSize: 13, color: '#424242' }}>{label}</span>
      <button type="button" onClick={() => onChange(!value)}
        style={{ width: 40, height: 22, borderRadius: 11, border: 'none', cursor: 'pointer', background: value ? '#1e88e5' : '#e0e0e0', position: 'relative', transition: 'background 150ms' }}>
        <span style={{ position: 'absolute', top: 2, left: value ? 20 : 2, width: 18, height: 18, borderRadius: '50%', background: '#fff', transition: 'left 150ms', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
      </button>
    </div>
  );
}

function SelectField({ label, value, onChange, options }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
      <span style={{ fontSize: 13, color: '#424242' }}>{label}</span>
      <select value={value} onChange={e => onChange(e.target.value)}
        style={{ padding: '4px 8px', border: '1px solid #e0e0e0', borderRadius: 4, fontSize: 12, fontFamily: 'var(--font-family)' }}>
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}

function CollapsibleBlock({ title, expanded, onToggle, children, onCopy }) {
  return (
    <div style={{ border: '1px solid #e0e0e0', borderRadius: 6, marginBottom: 8, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', background: '#fafafa', cursor: 'pointer' }} onClick={onToggle}>
        <span style={{ fontSize: 13, fontWeight: 600, color: '#0d2137' }}>{title}</span>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {onCopy && <button type="button" onClick={e => { e.stopPropagation(); onCopy(); }} style={{ fontSize: 11, color: '#1e88e5', background: 'none', border: '1px solid #90caf9', borderRadius: 4, padding: '2px 8px', cursor: 'pointer' }}>Copy from other side</button>}
          <span style={{ fontSize: 12, color: '#757575' }}>{expanded ? '▲' : '▼'}</span>
        </div>
      </div>
      {expanded && <div style={{ padding: '10px 12px' }}>{children}</div>}
    </div>
  );
}

function FieldMappingReview({ payload, schemaColumns, onConfirm, onSkip }) {
  const rec = payload?.recommendation?.suggestedValue ?? {};

  const initialLedger = rec.ledgerMappings ?? rec.mappings?.filter(m => m.side === 'ledger' || !m.side) ?? schemaColumns.map(c => ({ sourceColumn: c.name, side: 'ledger', targetField: 'unmapped', confidence: 0.5, sampleValues: c.sampleValues ?? [] }));
  const bankPool = rec.bankMappings ?? rec.mappings?.filter(m => m.side === 'bank') ?? [];

  // Build initial pairings: for each ledger column, find the bank column with the same targetField
  const buildPairings = (ledger) => ledger.map(m => {
    // First try: match by targetField
    let bankMatch = bankPool.find(b => b.targetField === m.targetField && m.targetField !== 'unmapped') ?? null;
    // Second try: exact name match (case-insensitive)
    if (!bankMatch) {
      bankMatch = bankPool.find(b => b.sourceColumn.toLowerCase() === m.sourceColumn.toLowerCase()) ?? null;
      if (bankMatch) {
        bankMatch = { ...bankMatch, confidence: 0.95 };
      }
    }
    return { ledger: m, bank: bankMatch, excluded: false };
  });

  const [pairings, setPairings] = useState(() => buildPairings(initialLedger));

  const updateBankPairing = (idx, bankSourceColumn) => {
    setPairings(prev => prev.map((p, i) => {
      if (i !== idx) return p;
      if (!bankSourceColumn) return { ...p, bank: null };
      const bankCol = bankPool.find(b => b.sourceColumn === bankSourceColumn) ?? null;
      if (!bankCol) return { ...p, bank: null };
      // Recalculate confidence: boost if target fields match, penalise if they don't
      const fieldsMatch = bankCol.targetField === p.ledger.targetField && p.ledger.targetField !== 'unmapped';
      const adjustedConfidence = fieldsMatch
        ? Math.min(1.0, (p.ledger.confidence + bankCol.confidence) / 2 + 0.15)
        : Math.max(0.2, (p.ledger.confidence + bankCol.confidence) / 2 - 0.20);
      return { ...p, bank: { ...bankCol, confidence: adjustedConfidence } };
    }));
  };

  const toggleExclude = (idx) => {
    setPairings(prev => prev.map((p, i) => i === idx ? { ...p, excluded: !p.excluded } : p));
  };

  const unmappedCount = pairings.filter(p => !p.bank && !p.excluded).length;
  const requiredUnmapped = pairings.filter(p => !p.bank && !p.excluded &&
    ['amount', 'valueDate', 'reference', 'accountId'].includes(p.ledger.targetField)).length;

  return (
    <>
      <div className={styles.banner} role="alert">
        ⚠️ Agent paused — confirm which ledger columns match which bank columns before continuing.
      </div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Field Mapping — Review &amp; Confirm</h3>
        <p className={styles.summary}>{payload?.recommendation?.summary}</p>

        {requiredUnmapped > 0 && (
          <div style={{ padding: '8px 12px', background: '#ffebee', border: '1px solid #ef9a9a', borderRadius: 6, marginBottom: 12, fontSize: 13, color: '#b71c1c' }}>
            ⚠️ {requiredUnmapped} required field{requiredUnmapped > 1 ? 's' : ''} not yet matched. Please pair them before confirming.
          </div>
        )}

        {/* Column headers */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 24px 1fr', gap: 8, marginBottom: 6, padding: '0 4px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#2e7d32', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Ledger</div>
          <div />
          <div style={{ fontSize: 11, fontWeight: 700, color: '#1565c0', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
            {bankPool.length > 0 ? 'Bank' : ''}
          </div>
        </div>

        <div className={styles.section}>
          {pairings.map((pair, i) => {
            const { ledger, bank, excluded } = pair;
            const isRequired = ['amount', 'valueDate', 'reference', 'accountId'].includes(ledger.targetField);
            const needsAttention = !bank && !excluded;

            return (
              <div key={`${ledger.sourceColumn}-${i}-${bank?.sourceColumn ?? 'none'}`} style={{
                display: 'grid', gridTemplateColumns: '1fr 80px 1fr', gap: 8, alignItems: 'start',
                marginBottom: 8, padding: '10px 12px',
                background: excluded ? '#fafafa' : needsAttention && isRequired ? '#fff8e1' : '#fafafa',
                borderRadius: 8,
                border: `1px solid ${excluded ? '#e0e0e0' : needsAttention && isRequired ? '#f9a825' : '#e0e0e0'}`,
                opacity: excluded ? 0.5 : 1,
              }}>
                {/* Ledger column */}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                    <span style={{ fontSize: 13, fontWeight: 600, color: excluded ? '#9e9e9e' : '#2e7d32' }}>
                      {ledger.sourceColumn}
                    </span>
                    {isRequired && !excluded && (
                      <span style={{ fontSize: 9, background: '#ffebee', color: '#b71c1c', padding: '1px 5px', borderRadius: 4, fontWeight: 600 }}>required</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                    {(ledger.sampleValues ?? []).filter(Boolean).slice(0, 4).map((v, vi) => (
                      <span key={vi} style={{ fontSize: 10, background: '#e8f5e9', color: '#2e7d32', padding: '1px 5px', borderRadius: 6, fontFamily: 'monospace' }}>
                        {String(v)}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Centre: confidence score — updates when bank column changes */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, paddingTop: 2 }}>
                  {(() => {
                    const bankConf = bank?.confidence ?? null;
                    const avgConf = bankConf != null
                      ? Math.round((ledger.confidence + bankConf) / 2 * 100)
                      : Math.round(ledger.confidence * 100);
                    const color = avgConf >= 80 ? '#2e7d32' : avgConf >= 60 ? '#f57f17' : '#b71c1c';
                    return (
                      <>
                        <span style={{ fontSize: 16, fontWeight: 700, color }}>{avgConf}%</span>
                        <span style={{ fontSize: 9, color: '#9e9e9e', textTransform: 'uppercase', letterSpacing: '0.3px' }}>match</span>
                      </>
                    );
                  })()}
                </div>

                {/* Bank column — dropdown to select or "Exclude" */}
                <div>
                  {bankPool.length > 0 ? (
                    <>
                      <select
                        style={{ width: '100%', fontSize: 12, padding: '4px 6px', border: `1px solid ${needsAttention && isRequired ? '#f9a825' : '#e0e0e0'}`, borderRadius: 4, fontFamily: 'var(--font-family)', background: '#fff', marginBottom: 4 }}
                        value={bank?.sourceColumn ?? ''}
                        onChange={e => updateBankPairing(i, e.target.value)}
                        disabled={excluded}
                      >
                        <option value="">— not matched —</option>
                        {bankPool.map(b => (
                          <option key={b.sourceColumn} value={b.sourceColumn}>{b.sourceColumn}</option>
                        ))}
                      </select>
                      {bank && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
                          {(bank.sampleValues ?? []).filter(Boolean).slice(0, 4).map((v, vi) => (
                            <span key={vi} style={{ fontSize: 10, background: '#e3f2fd', color: '#1565c0', padding: '1px 5px', borderRadius: 6, fontFamily: 'monospace' }}>
                              {String(v)}
                            </span>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <span style={{ fontSize: 12, color: '#9e9e9e', fontStyle: 'italic' }}>Single file</span>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleExclude(i)}
                    style={{ marginTop: 4, fontSize: 11, color: excluded ? '#1e88e5' : '#9e9e9e', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'var(--font-family)' }}
                  >
                    {excluded ? '+ Include in reconciliation' : 'Exclude from reconciliation'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className={styles.actions}>
          <button
            className={styles.btnAccept}
            disabled={requiredUnmapped > 0}
            style={{ opacity: requiredUnmapped > 0 ? 0.45 : 1, cursor: requiredUnmapped > 0 ? 'not-allowed' : 'pointer' }}
            onClick={() => onConfirm({
              action: 'APPROVE',
              editedValue: {
                pairings: pairings.filter(p => !p.excluded).map(p => ({
                  ledgerColumn: p.ledger.sourceColumn,
                  bankColumn: p.bank?.sourceColumn ?? null,
                  targetField: p.ledger.targetField,
                })),
                excludedColumns: pairings.filter(p => p.excluded).map(p => p.ledger.sourceColumn),
              },
            })}
          >
            Confirm Mappings
          </button>
        </div>
      </div>
    </>
  );
}

function MappingRow({ m, idx, updateMapping, accent }) {
  return (
    <div style={{ marginBottom: 10, padding: '10px 12px', background: '#f9f9f9', borderRadius: 6, border: `1px solid ${accent}22` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: m.sampleValues?.length ? 6 : 0 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: accent, minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {m.sourceColumn.replace(/^\[Ledger\] |\[Bank\] /, '')}
        </span>
        <select
          style={{ fontSize: 12, padding: '3px 6px', border: '1px solid #e0e0e0', borderRadius: 4, fontFamily: 'var(--font-family)', background: '#fff', flexShrink: 0 }}
          value={m.targetField}
          onChange={e => updateMapping(idx, e.target.value)}
        >
          {CASH_TARGET_FIELDS.map(f => <option key={f} value={f}>{f}</option>)}
        </select>
        <span style={{ fontSize: 10, color: m.confidence >= 0.80 ? '#2e7d32' : '#f57f17', flexShrink: 0 }}>
          {Math.round(m.confidence * 100)}%
        </span>
      </div>
      {m.sampleValues?.filter(Boolean).length > 0 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {m.sampleValues.filter(Boolean).slice(0, 4).map((v, vi) => (
            <span key={vi} style={{ fontSize: 10, background: '#e3f2fd', color: '#1565c0', padding: '1px 6px', borderRadius: 8, fontFamily: 'monospace' }}>
              {String(v)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 9 — Tolerances & Write-offs
// ---------------------------------------------------------------------------
function ToleranceReview({ payload, onConfirm, onSkip }) {
  const rec = payload?.recommendation?.suggestedValue ?? {};
  const [amountTol, setAmountTol] = useState(rec.amountTolerance?.value ?? 0.01);
  const [currency, setCurrency] = useState(rec.amountTolerance?.currency ?? 'GBP');
  const [dateTol, setDateTol] = useState(rec.dateTolerance?.days ?? 1);
  const [writeOffThreshold, setWriteOffThreshold] = useState(rec.writeOff?.threshold ?? 100);
  const [writeOffReversible, setWriteOffReversible] = useState(rec.writeOff?.reversible ?? true);

  return (
    <>
      <div className={styles.banner} role="alert">
        ⚠️ Agent paused — Business Analyst approval required for tolerance policy.
      </div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Tolerances &amp; Write-offs — Confirm Policy</h3>
        <p className={styles.summary}>{payload?.recommendation?.summary}</p>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>Amount Tolerance</span>
          <div className={styles.fieldRow}>
            <label className={styles.fieldLabel} htmlFor="tol-currency">Currency</label>
            <select id="tol-currency" className={styles.select} value={currency} onChange={e => setCurrency(e.target.value)}>
              {['GBP', 'USD', 'EUR', 'JPY', 'CHF'].map(c => <option key={c}>{c}</option>)}
            </select>
          </div>
          <div className={styles.fieldRow}>
            <label className={styles.fieldLabel} htmlFor="tol-amount">Amount</label>
            <input id="tol-amount" className={styles.input} type="number" step="0.01" min="0" value={amountTol} onChange={e => setAmountTol(parseFloat(e.target.value))} />
          </div>
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>Date Tolerance</span>
          <div className={styles.segmented}>
            {[0, 1, 2, 3].map(d => (
              <button
                key={d}
                type="button"
                className={`${styles.segBtn}${dateTol === d ? ` ${styles.active}` : ''}`}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDateTol(d); }}
              >
                {d}d
              </button>
            ))}
          </div>
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>Write-off Policy</span>
          <div className={styles.fieldRow}>
            <label className={styles.fieldLabel} htmlFor="writeoff-threshold">Threshold</label>
            <input id="writeoff-threshold" className={styles.input} type="number" min="0" value={writeOffThreshold} onChange={e => setWriteOffThreshold(parseFloat(e.target.value))} />
          </div>
          <label className={styles.ruleRow} style={{ cursor: 'pointer', marginTop: 8 }}>
            <input type="checkbox" checked={writeOffReversible} onChange={e => setWriteOffReversible(e.target.checked)} />
            <span className={styles.ruleName}>Write-offs are reversible</span>
          </label>
        </div>

        <div className={styles.actions}>
          <button className={styles.btnAccept} onClick={() => onConfirm({
            action: 'APPROVE',
            editedValue: { amountTolerance: { value: amountTol, currency }, dateTolerance: { days: dateTol }, writeOff: { threshold: writeOffThreshold, reversible: writeOffReversible } },
          })}>
            Approve Policy
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Step 10 — Apply Validations
// ---------------------------------------------------------------------------
function ValidationApplyReview({ payload, onConfirm, onSkip }) {
  const rec = payload?.recommendation?.suggestedValue ?? {};

  // Build full rule list from Step 7 output embedded in the payload
  const allRules = [
    ...(rec.enabledRules ?? []).map(r => ({ ...r, enabled: true })),
    ...(rec.disabledRules ?? []).map(r => ({ ...r, enabled: false })),
  ];
  const [rules, setRules] = useState(allRules.length ? allRules : [
    { ruleId: 'RULE_001', ruleName: 'Balance Check', policyReference: 'POL-CASH-001', enabled: true },
    { ruleId: 'RULE_002', ruleName: 'Duplicate Detection', policyReference: 'POL-CASH-002', enabled: true },
    { ruleId: 'RULE_003', ruleName: 'Amount Tolerance', policyReference: 'POL-CASH-003', enabled: true },
  ]);
  const [dupKeyFields, setDupKeyFields] = useState((rec.duplicateDetection?.keyFields ?? []).join(', '));
  const [seqEnabled, setSeqEnabled] = useState(rec.sequenceValidation?.enabled ?? true);

  const toggleRule = (ruleId) => setRules(prev => prev.map(r => r.ruleId === ruleId ? { ...r, enabled: !r.enabled } : r));

  return (
    <>
      <div className={styles.banner} role="alert">
        ⚠️ Agent paused — confirm validation configuration before applying.
      </div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Apply Validations — Confirm &amp; Apply</h3>
        <p className={styles.summary}>{payload?.recommendation?.summary}</p>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>Validation Rules</span>
          <div className={styles.ruleList}>
            {rules.map(r => (
              <label key={r.ruleId} className={styles.ruleRow} style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={r.enabled} onChange={() => toggleRule(r.ruleId)} />
                <div style={{ flex: 1 }}>
                  <span className={styles.ruleName} style={{ textDecoration: r.enabled ? 'none' : 'line-through', color: r.enabled ? undefined : 'var(--color-text-muted)' }}>
                    {r.ruleName}
                  </span>
                  {r.description && <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>{r.description}</div>}
                </div>
                <span className={styles.rulePolicy}>{r.policyReference}</span>
              </label>
            ))}
          </div>
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>Duplicate Detection Key Fields</span>
          <input
            className={styles.input}
            value={dupKeyFields}
            onChange={e => setDupKeyFields(e.target.value)}
            placeholder="e.g. reference, amount, valueDate"
          />
          <div style={{ fontSize: 11, color: '#757575', marginTop: 4 }}>Comma-separated column names used to detect duplicates</div>
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>Sequence Validation</span>
          <label className={styles.ruleRow} style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={seqEnabled} onChange={e => setSeqEnabled(e.target.checked)} />
            <span className={styles.ruleName}>Enable balance gap processing and sequence validation</span>
          </label>
        </div>

        {rec.conflictsDetected?.length > 0 && (
          <div style={{ padding: '10px 14px', background: '#ffebee', borderRadius: 6, marginBottom: 16, fontSize: 13, color: '#b71c1c' }}>
            ⚠️ {rec.conflictsDetected.length} conflict(s) detected — review before confirming.
          </div>
        )}

        <div className={styles.actions}>
          <button className={styles.btnAccept} onClick={() => onConfirm({
            action: 'APPROVE',
            editedValue: {
              enabledRules: rules.filter(r => r.enabled),
              disabledRules: rules.filter(r => !r.enabled),
              duplicateDetection: { enabled: rules.some(r => r.ruleId === 'RULE_002' && r.enabled), keyFields: dupKeyFields.split(',').map(s => s.trim()).filter(Boolean) },
              sequenceValidation: { enabled: seqEnabled },
            },
          })}>
            Apply Validations
          </button>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Step 11 — Test & Activate
// ---------------------------------------------------------------------------
function TestActivateReview({ payload, onConfirm, onSkip, ingestionId }) {
  const rec = payload?.recommendation?.suggestedValue ?? {};
  const [confirmed, setConfirmed] = useState(false);
  const [showAmend, setShowAmend] = useState(false);
  const [showAbandon, setShowAbandon] = useState(false);
  const [abandonReason, setAbandonReason] = useState('');
  const [working, setWorking] = useState(false);
  const navigate = useNavigate();

  const AMENDABLE_STEPS = [
    { step: 4,  label: 'Account Discovery — change primary key or merge decision' },
    { step: 5,  label: 'Selectiveness — change feed roles' },
    { step: 7,  label: 'Validation Rules — change which rules are active' },
    { step: 8,  label: 'Field Mapping — change column pairings' },
    { step: 9,  label: 'Tolerances — change amount/date tolerance values' },
    { step: 10, label: 'Apply Validations — change validation settings' },
  ];

  const handleAmend = async (stepNum) => {
    setWorking(true);
    try {
      await api.amendStep(ingestionId, stepNum, `User requested amendment of Step ${stepNum}`);
      setShowAmend(false);
      // The pipeline is now back at the gate for that step — the polling will pick it up
    } catch (err) {
      console.error('Amend failed:', err);
    } finally {
      setWorking(false);
    }
  };

  const handleAbandon = async () => {
    if (!abandonReason.trim()) return;
    setWorking(true);
    try {
      await api.abandonPipeline(ingestionId, abandonReason);
      navigate('/');
    } catch (err) {
      console.error('Abandon failed:', err);
      setWorking(false);
    }
  };

  // Build config summary from evidence + payload
  const evidence = payload?.evidence ?? [];

  return (
    <>
      <div className={styles.banner} role="alert">
        ⚠️ Final confirmation required — this will activate the configuration for matching.
      </div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Test &amp; Activate — Configuration Summary</h3>
        <p className={styles.summary}>{payload?.recommendation?.summary}</p>

        {/* Dry run results */}
        <div className={styles.section}>
          <span className={styles.sectionLabel}>Dry Run Results</span>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 16 }}>
            {evidence.map(e => (
              <div key={e.type} style={{ background: '#f5f7fa', borderRadius: 6, padding: '10px 12px' }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: '#757575', textTransform: 'uppercase', marginBottom: 4 }}>{e.type.replace(/_/g, ' ')}</div>
                <div style={{ fontSize: 13, color: '#0d2137' }}>{e.description}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Full configuration summary */}
        {rec.configSummary && (
          <div className={styles.section}>
            <span className={styles.sectionLabel}>Configuration Summary</span>

            {rec.configSummary.template && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#424242', marginBottom: 4 }}>Template Applied</div>
                <div style={{ fontSize: 13, color: '#0d2137' }}>{rec.configSummary.template.identifier} v{rec.configSummary.template.version} · {rec.configSummary.template.assetClass}</div>
                <div style={{ fontSize: 12, color: '#757575' }}>{rec.configSummary.template.description}</div>
              </div>
            )}

            {rec.configSummary.fieldMappings?.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#424242', marginBottom: 4 }}>Field Mappings</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {rec.configSummary.fieldMappings.filter(m => m.targetField !== 'unmapped').map(m => (
                    <span key={m.sourceColumn} style={{ fontSize: 11, background: '#e8f5e9', color: '#2e7d32', padding: '3px 8px', borderRadius: 10 }}>
                      {m.sourceColumn} → {m.targetField}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {rec.configSummary.tolerances && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#424242', marginBottom: 4 }}>Tolerance Policy</div>
                <div style={{ fontSize: 13, color: '#0d2137' }}>
                  Amount: {rec.configSummary.tolerances.amountTolerance?.value ?? 0} {rec.configSummary.tolerances.amountTolerance?.currency ?? ''} ·
                  Date: {rec.configSummary.tolerances.dateTolerance?.days ?? 1}d ·
                  Write-off threshold: {rec.configSummary.tolerances.writeOff?.threshold ?? 100}
                </div>
              </div>
            )}

            {rec.configSummary.validationRules?.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#424242', marginBottom: 4 }}>Validation Rules</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {rec.configSummary.validationRules.filter(r => r.enabled).map(r => (
                    <span key={r.ruleId} style={{ fontSize: 11, background: '#e3f2fd', color: '#1565c0', padding: '3px 8px', borderRadius: 10 }}>
                      {r.ruleName}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {rec.configSummary.hitlDecisions?.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#424242', marginBottom: 4 }}>Human Decisions</div>
                {rec.configSummary.hitlDecisions.map((d, i) => (
                  <div key={i} style={{ fontSize: 12, color: '#424242', padding: '3px 0', borderBottom: '1px solid #f0f0f0' }}>
                    ✓ Step {d.step}: {d.action} — {d.summary}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <label className={styles.ruleRow} style={{ cursor: 'pointer', marginBottom: 16 }}>
          <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          <span className={styles.ruleName}>I confirm this configuration is correct and ready for activation</span>
        </label>

        <div className={styles.actions}>
          <button
            className={styles.btnAccept}
            disabled={!confirmed || working}
            style={{ opacity: confirmed && !working ? 1 : 0.45, cursor: confirmed && !working ? 'pointer' : 'not-allowed' }}
            onClick={() => onConfirm({ action: 'APPROVE', editedValue: { activate: true, configurationId: rec.configurationId } })}
          >
            Activate Configuration
          </button>

          {/* Amend a step */}
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              onClick={() => { setShowAmend(v => !v); setShowAbandon(false); }}
              style={{ padding: '9px 16px', border: '1px solid #1e88e5', borderRadius: 4, background: '#fff', color: '#1e88e5', fontSize: 13, fontFamily: 'var(--font-family)', cursor: 'pointer' }}
            >
              Amend a step ▾
            </button>
            {showAmend && (
              <div style={{
                position: 'absolute', bottom: '110%', left: 0, background: '#fff',
                border: '1px solid #e0e0e0', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
                zIndex: 100, minWidth: 340, padding: 8,
              }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: '#757575', textTransform: 'uppercase', padding: '4px 8px 8px', borderBottom: '1px solid #f0f0f0', marginBottom: 4 }}>
                  Which step would you like to change?
                </div>
                {AMENDABLE_STEPS.map(({ step, label }) => (
                  <button
                    key={step}
                    type="button"
                    disabled={working}
                    onClick={() => handleAmend(step)}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, color: '#0d2137', borderRadius: 4, fontFamily: 'var(--font-family)' }}
                    onMouseEnter={e => e.currentTarget.style.background = '#f5f7fa'}
                    onMouseLeave={e => e.currentTarget.style.background = 'none'}
                  >
                    <span style={{ fontWeight: 600, color: '#1e88e5', marginRight: 8 }}>Step {step}</span>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Abandon */}
          <button
            type="button"
            onClick={() => { setShowAbandon(v => !v); setShowAmend(false); }}
            style={{ padding: '9px 16px', border: '1px solid #b71c1c', borderRadius: 4, background: '#fff', color: '#b71c1c', fontSize: 13, fontFamily: 'var(--font-family)', cursor: 'pointer' }}
          >
            Abandon
          </button>
        </div>

        {/* Abandon confirmation */}
        {showAbandon && (
          <div style={{ marginTop: 12, padding: '14px 16px', background: '#ffebee', border: '1px solid #ef9a9a', borderRadius: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#b71c1c', marginBottom: 8 }}>
              Abandon this configuration?
            </div>
            <p style={{ fontSize: 13, color: '#424242', margin: '0 0 10px' }}>
              This will permanently discard all work done in this pipeline. You will need to start a new onboarding session.
            </p>
            <textarea
              placeholder="Please provide a reason for abandoning (required)"
              value={abandonReason}
              onChange={e => setAbandonReason(e.target.value)}
              style={{ width: '100%', padding: '8px 10px', border: '1px solid #e0e0e0', borderRadius: 4, fontSize: 13, fontFamily: 'var(--font-family)', minHeight: 60, resize: 'vertical', boxSizing: 'border-box' }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button
                type="button"
                disabled={!abandonReason.trim() || working}
                onClick={handleAbandon}
                style={{ padding: '7px 16px', background: '#b71c1c', color: '#fff', border: 'none', borderRadius: 4, fontSize: 13, cursor: abandonReason.trim() ? 'pointer' : 'not-allowed', opacity: abandonReason.trim() ? 1 : 0.45, fontFamily: 'var(--font-family)' }}
              >
                Confirm Abandon
              </button>
              <button
                type="button"
                onClick={() => { setShowAbandon(false); setAbandonReason(''); }}
                style={{ padding: '7px 16px', background: '#fff', color: '#424242', border: '1px solid #e0e0e0', borderRadius: 4, fontSize: 13, cursor: 'pointer', fontFamily: 'var(--font-family)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Generic fallback
// ---------------------------------------------------------------------------
function GenericReview({ payload, onConfirm, onSkip }) {  return (
    <>
      <div className={styles.banner} role="alert">
        ⚠️ Agent paused — your review is required before continuing.
      </div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Review Required</h3>
        <p className={styles.summary}>{payload?.recommendation?.summary ?? 'Please review the agent output and confirm.'}</p>
        <div className={styles.actions}>
          <button className={styles.btnAccept} onClick={() => onConfirm({ action: 'APPROVE' })}>
            Confirm &amp; Continue
          </button>
        </div>
      </div>
    </>
  );
}
