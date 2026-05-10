import { useState, useMemo } from 'react';
import styles from './HITLReviewPanel.module.css';

// --- Constants ---
const CURRENCIES = ['USD','EUR','GBP','JPY','CHF','CAD','AUD','NZD','HKD','SGD','SEK','NOK','DKK','ZAR','INR','BRL','CNY','MXN','KRW','TRY'];
const PROOFING_DISPLAY = ['Signed numbers', 'C/D marks'];

// --- Helpers ---

/** Patterns that indicate a column is an identifier/sequence, not a financial amount */
const ID_SEQ_PATTERN = /seq|sequence|id$|_id|num$|_num|number$|_no$|_nb$|count|index|row|line|page/i;

function fieldsOf(cols, filter) {
  if (!cols?.length) return ['(none)'];
  const names = cols.filter(c => {
    if (!filter) return true;
    const t = (c.inferredType ?? '').toUpperCase();
    if (filter === 'num') {
      if (!['INTEGER','DECIMAL','CURRENCY','NUMBER'].includes(t)) return false;
      // Exclude identifier/sequence columns from numeric amount dropdowns
      if (ID_SEQ_PATTERN.test(c.name)) return false;
      return true;
    }
    if (filter === 'date') return ['DATE','DATETIME'].includes(t);
    if (filter === 'ccy') return t === 'CURRENCY' || /ccy|currency/i.test(c.name);
    return true;
  }).map(c => c.name);
  return names.length ? names : ['(none)'];
}

/** Returns numeric fields including identifiers (for sequence number dropdowns) */
function numericFieldsAll(cols) {
  if (!cols?.length) return ['(none)'];
  const names = cols.filter(c => {
    const t = (c.inferredType ?? '').toUpperCase();
    return ['INTEGER','DECIMAL','CURRENCY','NUMBER'].includes(t);
  }).map(c => c.name);
  return names.length ? names : ['(none)'];
}

function inheritOptions(fieldName, cols) {
  const col = cols?.find(c => c.name === fieldName);
  const t = (col?.inferredType ?? '').toUpperCase();
  if (['INTEGER','DECIMAL','CURRENCY','NUMBER'].includes(t)) return ['Largest number','Smallest number'];
  if (['DATE','DATETIME'].includes(t)) return ['Latest date','Earliest date'];
  return ['First (A–Z)','Last (A–Z)'];
}

// --- Shared field components ---
function Toggle({ label, value, onChange }) {
  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'8px 0', borderBottom:'1px solid #f0f0f0' }}>
      <span style={{ fontSize:13, color:'#424242' }}>{label}</span>
      <button type="button" onClick={() => onChange(!value)}
        style={{ width:40, height:22, borderRadius:11, border:'none', cursor:'pointer', background: value ? '#1e88e5' : '#e0e0e0', position:'relative', transition:'background 150ms' }}>
        <span style={{ position:'absolute', top:2, left: value ? 20 : 2, width:18, height:18, borderRadius:'50%', background:'#fff', transition:'left 150ms', boxShadow:'0 1px 3px rgba(0,0,0,0.2)' }} />
      </button>
    </div>
  );
}

function Dropdown({ label, value, onChange, options }) {
  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'8px 0', borderBottom:'1px solid #f0f0f0' }}>
      <span style={{ fontSize:13, color:'#424242' }}>{label}</span>
      <select value={value} onChange={e => onChange(e.target.value)}
        style={{ padding:'4px 8px', border:'1px solid #e0e0e0', borderRadius:4, fontSize:12, fontFamily:'var(--font-family)', maxWidth:200 }}>
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}

function TextInput({ label, value, onChange, placeholder }) {
  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'8px 0', borderBottom:'1px solid #f0f0f0' }}>
      <span style={{ fontSize:13, color:'#424242' }}>{label}</span>
      <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder ?? ''}
        style={{ padding:'4px 8px', border:'1px solid #e0e0e0', borderRadius:4, fontSize:12, fontFamily:'var(--font-family)', width:140 }} />
    </div>
  );
}

function NumInput({ label, value, onChange }) {
  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'8px 0', borderBottom:'1px solid #f0f0f0' }}>
      <span style={{ fontSize:13, color:'#424242' }}>{label}</span>
      <input type="number" step="any" value={value} onChange={e => onChange(e.target.value)} 
        style={{ padding:'4px 8px', border:'1px solid #e0e0e0', borderRadius:4, fontSize:12, fontFamily:'var(--font-family)', width:100 }} />
    </div>
  );
}

function RadioGroup({ label, value, onChange, options }) {
  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'8px 0', borderBottom:'1px solid #f0f0f0' }}>
      <span style={{ fontSize:13, color:'#424242' }}>{label}</span>
      <div style={{ display:'flex', gap:12 }}>
        {options.map(o => (
          <label key={o} style={{ fontSize:12, display:'flex', alignItems:'center', gap:4, cursor:'pointer' }}>
            <input type="radio" checked={value === o} onChange={() => onChange(o)} style={{ accentColor:'#1e88e5' }} />{o}
          </label>
        ))}
      </div>
    </div>
  );
}

function SidePanel({ leftTitle, rightTitle, left, right, leftOff, rightOff }) {
  return (
    <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:16 }}>
      <div style={{ opacity: leftOff ? 0.4 : 1, pointerEvents: leftOff ? 'none' : 'auto' }}>
        <div style={{ fontSize:11, fontWeight:700, color:'#2e7d32', textTransform:'uppercase', marginBottom:8, padding:'4px 10px', background:'#e8f5e9', borderRadius:4, display:'inline-block' }}>{leftTitle}</div>
        {left}
      </div>
      <div style={{ opacity: rightOff ? 0.4 : 1, pointerEvents: rightOff ? 'none' : 'auto' }}>
        <div style={{ fontSize:11, fontWeight:700, color:'#1565c0', textTransform:'uppercase', marginBottom:8, padding:'4px 10px', background:'#e3f2fd', borderRadius:4, display:'inline-block' }}>{rightTitle}</div>
        {right}
      </div>
    </div>
  );
}

function Collapsible({ title, open, onToggle, children, onCopy }) {
  return (
    <div style={{ border:'1px solid #e0e0e0', borderRadius:6, marginBottom:8, overflow:'hidden' }}>
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'8px 12px', background:'#fafafa', cursor:'pointer' }} onClick={onToggle}>
        <span style={{ fontSize:13, fontWeight:600, color:'#0d2137' }}>{title}</span>
        <div style={{ display:'flex', gap:8, alignItems:'center' }}>
          {onCopy && <button type="button" onClick={e => { e.stopPropagation(); onCopy(); }} style={{ fontSize:11, color:'#1e88e5', background:'none', border:'1px solid #90caf9', borderRadius:4, padding:'2px 8px', cursor:'pointer' }}>Copy from other side</button>}
          <span style={{ fontSize:12, color:'#757575' }}>{open ? '▲' : '▼'}</span>
        </div>
      </div>
      {open && <div style={{ padding:'10px 12px' }}>{children}</div>}
    </div>
  );
}

function AgentNote({ id, text, open, onToggle }) {
  return (
    <div style={{ marginTop:8 }}>
      <button type="button" onClick={onToggle} style={{
        background: open ? '#fff' : '#f0f7ff', border:`1px solid ${open ? '#e0e0e0' : '#90caf9'}`,
        borderRadius:6, padding:'8px 14px', cursor:'pointer', width:'100%', textAlign:'left',
        display:'flex', justifyContent:'space-between', alignItems:'center', fontFamily:'var(--font-family)',
      }}>
        <span style={{ fontSize:12, color:'#1e88e5', fontWeight:500 }}>📋 Agent notes</span>
        <span style={{ fontSize:11, color:'#1e88e5' }}>{open ? 'Hide ▲' : 'Show ▼'}</span>
      </button>
      {open && <div style={{ padding:'10px 14px', fontSize:12, color:'#424242', lineHeight:1.6, background:'#fafafa', borderRadius:'0 0 6px 6px', border:'1px solid #e0e0e0', borderTop:'none' }}>{text}</div>}
    </div>
  );
}

// --- Main component ---
export function ValidationAndRulesReview({ payload, schemaColumns = [], onConfirm, onSkip }) {
  const rec = payload?.recommendation?.suggestedValue ?? {};
  const cols = schemaColumns.length ? schemaColumns : rec.columns ?? payload?.evidence?.find(e => e.type === 'SCHEMA')?.data ?? [];
  const RT = useMemo(() => { const names = [...new Set(cols.map(c => c.recordType).filter(Boolean))]; return names.length ? names : ['Balance','Transaction','Message Sequence']; }, [cols]);
  const F = useMemo(() => fieldsOf(cols), [cols]);
  const Fnum = useMemo(() => fieldsOf(cols, 'num'), [cols]);
  const Fseq = useMemo(() => numericFieldsAll(cols), [cols]);
  const Fdate = useMemo(() => fieldsOf(cols, 'date'), [cols]);
  const Fccy = useMemo(() => fieldsOf(cols, 'ccy'), [cols]);

  // --- State for all 13 sections ---
  // 1. Balances block
  const [balExp, setBalExp] = useState({ bal: true, txn: true, msg: false });
  const toggleBal = k => setBalExp(p => ({ ...p, [k]: !p[k] }));
  const [s1, setS1] = useState({
    l: { rt: RT[0], obField: Fnum[0], obSigned: false, obSignField: F[0], obPos: '', obNeg: '', cbField: Fnum[0], cbSigned: false, cbSignField: F[0], cbPos: '', cbNeg: '', obCcy: Fccy[0], cbCcy: Fccy[0], cbDate: Fdate[0] },
    r: { rt: RT[0], obField: Fnum[0], obSigned: false, obSignField: F[0], obPos: '', obNeg: '', cbField: Fnum[0], cbSigned: false, cbSignField: F[0], cbPos: '', cbNeg: '', obCcy: Fccy[0], cbCcy: Fccy[0], cbDate: Fdate[0] },
  });
  const upS1 = (side, k, v) => setS1(p => ({ ...p, [side]: { ...p[side], [k]: v } }));

  // 2. Transactions block
  const [s2, setS2] = useState({
    l: { rt: RT[0], amtField: Fnum[0], amtSigned: false, amtSignField: F[0], amtPos: '', amtNeg: '', ccyField: Fccy[0] },
    r: { rt: RT[0], amtField: Fnum[0], amtSigned: false, amtSignField: F[0], amtPos: '', amtNeg: '', ccyField: Fccy[0] },
  });
  const upS2 = (side, k, v) => setS2(p => ({ ...p, [side]: { ...p[side], [k]: v } }));

  // 3. Message sequence block
  const [s3, setS3] = useState({
    l: { rt: RT[0], stmtDate: Fdate[0], stmtNum: F[0], seqNum: Fseq[0], signed: false, signField: F[0], pos: '', neg: '' },
    r: { rt: RT[0], stmtDate: Fdate[0], stmtNum: F[0], seqNum: Fseq[0], signed: false, signField: F[0], pos: '', neg: '' },
  });
  const upS3 = (side, k, v) => setS3(p => ({ ...p, [side]: { ...p[side], [k]: v } }));

  // 4. Proofing
  const [proofingOn, setProofingOn] = useState(false);
  const [proofingDisplay, setProofingDisplay] = useState('Signed numbers');
  // 5. Cross-currency
  const [crossCcyOff, setCrossCcyOff] = useState(true);
  // 6. Edit records
  const [editOn, setEditOn] = useState(false);
  const [editFields, setEditFields] = useState([]);
  // 7. Split
  const [splitOn, setSplitOn] = useState(false);
  const [splitL, setSplitL] = useState({ basis: Fnum[0], signOn: false, signField: F[0], pos: '', neg: '' });
  const [splitR, setSplitR] = useState({ basis: Fnum[0], signOn: false, signField: F[0], pos: '', neg: '' });
  // 8. Back-out
  const [backoutOn, setBackoutOn] = useState(false);
  // 9. Write-offs
  const [woOn, setWoOn] = useState(false);
  const [woSide, setWoSide] = useState('Side one');
  const [woRT, setWoRT] = useState(RT[0]);
  const [woCalcField, setWoCalcField] = useState(Fnum[0]);
  const [woSignField, setWoSignField] = useState(F[0]);
  const [woPos, setWoPos] = useState('');
  const [woNeg, setWoNeg] = useState('');
  const [woInheritOn, setWoInheritOn] = useState(false);
  const [woInheritField, setWoInheritField] = useState(F[0]);
  const [woInheritOrder, setWoInheritOrder] = useState('Largest number');
  // 10. Approvals
  const [approvalsOn, setApprovalsOn] = useState(false);
  const [rejNoteOn, setRejNoteOn] = useState(false);
  // 11. Tolerance
  const [tolOn, setTolOn] = useState(false);
  const [tolRT, setTolRT] = useState(RT[0]);
  const [tolL, setTolL] = useState({ base: Fnum[0], signOn: false, signField: F[0], pos: '', neg: '', ccyOn: false, ccyField: Fccy[0] });
  const [tolR, setTolR] = useState({ base: Fnum[0], signOn: false, signField: F[0], pos: '', neg: '', ccyOn: false, ccyField: Fccy[0] });
  const [tolValue, setTolValue] = useState('');
  const [tolCcy, setTolCcy] = useState('USD');
  // 12. Limit
  const [limOn, setLimOn] = useState(false);
  const [limRT, setLimRT] = useState(RT[0]);
  const [limL, setLimL] = useState({ base: Fnum[0], ccyOn: false, ccyField: Fccy[0] });
  const [limR, setLimR] = useState({ base: Fnum[0], ccyOn: false, ccyField: Fccy[0] });
  const [limValue, setLimValue] = useState('');
  const [limCcy, setLimCcy] = useState('USD');
  // 13. Sign-offs
  const [signOffOn, setSignOffOn] = useState(false);
  const [signOffNote, setSignOffNote] = useState(false);

  const [notes, setNotes] = useState({});
  const toggleNote = k => setNotes(p => ({ ...p, [k]: !p[k] }));

  const cardStyle = { background:'#fff', border:'1px solid #e0e0e0', borderRadius:8, padding:'16px 20px', marginBottom:12 };
  const heading = (icon, t) => <div style={{ fontSize:15, fontWeight:600, color:'#0d2137', marginBottom:12, display:'flex', alignItems:'center', gap:8 }}><span>{icon}</span>{t}</div>;
  const subHead = t => <div style={{ fontSize:13, fontWeight:600, color:'#424242', marginBottom:8, marginTop:12 }}>{t}</div>;

  const balBlock = (side, data, up) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Collapsible title="Balances" open={balExp.bal} onToggle={() => toggleBal('bal')} onCopy={side === 'r' ? () => setS1(p => ({ ...p, r: { ...p.l } })) : undefined}>
        <Dropdown label="Record type" value={data.rt} onChange={v => up(side,'rt',v)} options={RT} />
        <Dropdown label="Opening balance field" value={data.obField} onChange={v => up(side,'obField',v)} options={Fnum} />
        <Toggle label="Opening balance has signed values?" value={data.obSigned} onChange={v => up(side,'obSigned',v)} />
        {data.obSigned && <><Dropdown label="Opening balance sign field" value={data.obSignField} onChange={v => up(side,'obSignField',v)} options={F} /><TextInput label="Positive indicator" value={data.obPos} onChange={v => up(side,'obPos',v)} /><TextInput label="Negative indicator" value={data.obNeg} onChange={v => up(side,'obNeg',v)} /></>}
        <Dropdown label="Closing balance field" value={data.cbField} onChange={v => up(side,'cbField',v)} options={Fnum} />
        <Toggle label="Closing balance has signed values?" value={data.cbSigned} onChange={v => up(side,'cbSigned',v)} />
        {data.cbSigned && <><Dropdown label="Closing balance sign field" value={data.cbSignField} onChange={v => up(side,'cbSignField',v)} options={F} /><TextInput label="Positive indicator" value={data.cbPos} onChange={v => up(side,'cbPos',v)} /><TextInput label="Negative indicator" value={data.cbNeg} onChange={v => up(side,'cbNeg',v)} /></>}
        <Dropdown label="Opening balance currency" value={data.obCcy} onChange={v => up(side,'obCcy',v)} options={Fccy} />
        <Dropdown label="Closing balance currency" value={data.cbCcy} onChange={v => up(side,'cbCcy',v)} options={Fccy} />
        <Dropdown label="Closing balance date" value={data.cbDate} onChange={v => up(side,'cbDate',v)} options={Fdate} />
      </Collapsible>
      <Collapsible title="Transactions" open={balExp.txn} onToggle={() => toggleBal('txn')} onCopy={side === 'r' ? () => setS2(p => ({ ...p, r: { ...p.l } })) : undefined}>
        <Dropdown label="Record type" value={s2[side].rt} onChange={v => upS2(side,'rt',v)} options={RT} />
        <Dropdown label="Amount field" value={s2[side].amtField} onChange={v => upS2(side,'amtField',v)} options={Fnum} />
        <Toggle label="Amount has signed values?" value={s2[side].amtSigned} onChange={v => upS2(side,'amtSigned',v)} />
        {s2[side].amtSigned && <><Dropdown label="Amount sign field" value={s2[side].amtSignField} onChange={v => upS2(side,'amtSignField',v)} options={F} /><TextInput label="Positive indicator" value={s2[side].amtPos} onChange={v => upS2(side,'amtPos',v)} /><TextInput label="Negative indicator" value={s2[side].amtNeg} onChange={v => upS2(side,'amtNeg',v)} /></>}
        <Dropdown label="Currency field" value={s2[side].ccyField} onChange={v => upS2(side,'ccyField',v)} options={Fccy} />
      </Collapsible>
      <Collapsible title="Message sequence" open={balExp.msg} onToggle={() => toggleBal('msg')} onCopy={side === 'r' ? () => setS3(p => ({ ...p, r: { ...p.l } })) : undefined}>
        <Dropdown label="Record type" value={s3[side].rt} onChange={v => upS3(side,'rt',v)} options={RT} />
        <Dropdown label="Statement date" value={s3[side].stmtDate} onChange={v => upS3(side,'stmtDate',v)} options={Fdate} />
        <Dropdown label="Statement number" value={s3[side].stmtNum} onChange={v => upS3(side,'stmtNum',v)} options={F} />
        <Dropdown label="Sequence number" value={s3[side].seqNum} onChange={v => upS3(side,'seqNum',v)} options={Fseq} />
        <Toggle label="Has signed values?" value={s3[side].signed} onChange={v => upS3(side,'signed',v)} />
        {s3[side].signed && <><Dropdown label="Sign field" value={s3[side].signField} onChange={v => upS3(side,'signField',v)} options={F} /><TextInput label="Positive indicator" value={s3[side].pos} onChange={v => upS3(side,'pos',v)} /><TextInput label="Negative indicator" value={s3[side].neg} onChange={v => upS3(side,'neg',v)} /></>}
      </Collapsible>
    </div>
  );

  const handleConfirm = () => onConfirm({ action:'APPROVE', editedValue: { s1, s2, s3, proofingOn, proofingDisplay, crossCcyOff, editOn, editFields, splitOn, splitL, splitR, backoutOn, woOn, woSide, woRT, woCalcField, woSignField, woPos, woNeg, woInheritOn, woInheritField, woInheritOrder, approvalsOn, rejNoteOn, tolOn, tolRT, tolL, tolR, tolValue, tolCcy, limOn, limRT, limL, limR, limValue, limCcy, signOffOn, signOffNote } });

  return (
    <>
      <div className={styles.banner} role="alert">⚠️ Step 7 — Configure validation rules, write-offs, approvals and sign-offs. Confirm when done.</div>
      <div className={styles.panel}>
        <h3 className={styles.title}>Validation & Rules</h3>

        {/* Card 1: Balance & Cash Foundation */}
        <div style={cardStyle}>
          {heading('🏦','Balance & Cash Foundation')}
          {subHead('1. Balance processing (per side)')}
          <SidePanel leftTitle="Ledger (Side one)" rightTitle="Statement (Side two)"
            left={balBlock('l', s1.l, upS1)} right={balBlock('r', s1.r, upS1)} />
          {subHead('4. Reconciliation proofing')}
          <Toggle label="Reconciliation proofing" value={proofingOn} onChange={setProofingOn} />
          {proofingOn && <RadioGroup label="Display" value={proofingDisplay} onChange={setProofingDisplay} options={PROOFING_DISPLAY} />}
          {subHead('5. Prevent cross-currency matching')}
          <Toggle label="Prevent cross-currency matching" value={crossCcyOff} onChange={setCrossCcyOff} />
          <AgentNote id="bal" text="The balance record type and its fields are locked out of matching. Proofing requires multiple reconciliations + multiple record types. Balance-gap display requires message feeds with Currency balances and Balance gap processing." open={!!notes.bal} onToggle={() => toggleNote('bal')} />
        </div>

        {/* Card 2: Data Manipulation */}
        <div style={cardStyle}>
          {heading('✏️','Data Manipulation')}
          {subHead('6. Edit records (per side, per record type)')}
          <Toggle label="Edit records" value={editOn} onChange={setEditOn} />
          {editOn && <div style={{ padding:'8px 0', borderBottom:'1px solid #f0f0f0' }}><span style={{ fontSize:13, color:'#424242' }}>Add fields</span><div style={{ display:'flex', flexWrap:'wrap', gap:4, marginTop:6 }}>{F.filter(f => f !== '(none)').map(f => { const sel = editFields.includes(f); return <button key={f} type="button" onClick={() => setEditFields(sel ? editFields.filter(x => x !== f) : [...editFields, f])} style={{ padding:'3px 8px', fontSize:11, borderRadius:10, border:`1px solid ${sel ? '#1e88e5' : '#e0e0e0'}`, background: sel ? '#e3f2fd' : '#fff', color: sel ? '#1565c0' : '#757575', cursor:'pointer' }}>{f}</button>; })}</div></div>}
          {subHead('7. Split (per side, per record type)')}
          <Toggle label="Split" value={splitOn} onChange={setSplitOn} />
          {splitOn && <SidePanel leftTitle="Ledger (Side one)" rightTitle="Statement (Side two)"
            left={<><Dropdown label="Basis field" value={splitL.basis} onChange={v => setSplitL(p => ({...p, basis:v}))} options={Fnum} /><Toggle label="Use +/- indicator" value={splitL.signOn} onChange={v => setSplitL(p => ({...p, signOn:v}))} />{splitL.signOn && <><Dropdown label="Sign field" value={splitL.signField} onChange={v => setSplitL(p => ({...p, signField:v}))} options={F} /><TextInput label="Positive" value={splitL.pos} onChange={v => setSplitL(p => ({...p, pos:v}))} /><TextInput label="Negative" value={splitL.neg} onChange={v => setSplitL(p => ({...p, neg:v}))} /></>}</>}
            right={<><Dropdown label="Basis field" value={splitR.basis} onChange={v => setSplitR(p => ({...p, basis:v}))} options={Fnum} /><Toggle label="Use +/- indicator" value={splitR.signOn} onChange={v => setSplitR(p => ({...p, signOn:v}))} />{splitR.signOn && <><Dropdown label="Sign field" value={splitR.signField} onChange={v => setSplitR(p => ({...p, signField:v}))} options={F} /><TextInput label="Positive" value={splitR.pos} onChange={v => setSplitR(p => ({...p, pos:v}))} /><TextInput label="Negative" value={splitR.neg} onChange={v => setSplitR(p => ({...p, neg:v}))} /></>}</>}
          />}
          {subHead('8. Back-out (reconciliation level)')}
          <Toggle label="Back-out" value={backoutOn} onChange={setBackoutOn} />
          <AgentNote id="manip" text="Editing reduces mismatch noise but is audit-logged. Back-out reverts all automatic and manual activity tied to the message. Applies only to messages with status LOADED." open={!!notes.manip} onToggle={() => toggleNote('manip')} />
        </div>

        {/* Card 3: Write-offs */}
        <div style={cardStyle}>
          {heading('📝','Write-offs')}
          <Toggle label="Write-offs" value={woOn} onChange={setWoOn} />
          {woOn && <>
            <RadioGroup label="Write-off belongs to" value={woSide} onChange={setWoSide} options={['Side one','Side two']} />
            <SidePanel leftTitle="Ledger (Side one)" rightTitle="Statement (Side two)" leftOff={woSide !== 'Side one'} rightOff={woSide !== 'Side two'}
              left={<><Dropdown label="Record type" value={woRT} onChange={setWoRT} options={RT} /><Dropdown label="Base calculation on" value={woCalcField} onChange={setWoCalcField} options={Fnum} /><Dropdown label="Sign field" value={woSignField} onChange={setWoSignField} options={F} /><TextInput label="Positive indicator" value={woPos} onChange={setWoPos} /><TextInput label="Negative indicator" value={woNeg} onChange={setWoNeg} /></>}
              right={<><Dropdown label="Record type" value={woRT} onChange={setWoRT} options={RT} /><Dropdown label="Base calculation on" value={woCalcField} onChange={setWoCalcField} options={Fnum} /><Dropdown label="Sign field" value={woSignField} onChange={setWoSignField} options={F} /><TextInput label="Positive indicator" value={woPos} onChange={setWoPos} /><TextInput label="Negative indicator" value={woNeg} onChange={setWoNeg} /></>}
            />
            <Toggle label="Use one record to inherit all values" value={woInheritOn} onChange={setWoInheritOn} />
            {woInheritOn && <><Dropdown label="Inherit field" value={woInheritField} onChange={v => { setWoInheritField(v); setWoInheritOrder(inheritOptions(v, cols)[0]); }} options={F} /><Dropdown label="Ordering rule" value={woInheritOrder} onChange={setWoInheritOrder} options={inheritOptions(woInheritField, cols)} /></>}
          </>}
          <AgentNote id="wo" text="Write-offs are single-side only. Multi-currency matching with write-offs is not supported. Disabling write-offs later does not remove existing write-offs." open={!!notes.wo} onToggle={() => toggleNote('wo')} />
        </div>

        {/* Card 4: Approvals, Tolerance, Limit */}
        <div style={cardStyle}>
          {heading('✅','Approvals for Manual Matches')}
          {subHead('10. Approvals')}
          <Toggle label="Approvals for manual matches" value={approvalsOn} onChange={setApprovalsOn} />
          {approvalsOn && <Toggle label="Require a note for rejection" value={rejNoteOn} onChange={setRejNoteOn} />}
          {subHead('11. Tolerance')}
          <Toggle label="Use tolerance" value={tolOn} onChange={setTolOn} />
          {tolOn && <>
            <Dropdown label="Record type" value={tolRT} onChange={setTolRT} options={RT} />
            <SidePanel leftTitle="Ledger (Side one)" rightTitle="Statement (Side two)"
              left={<><Dropdown label="Base tolerance on" value={tolL.base} onChange={v => setTolL(p => ({...p, base:v}))} options={Fnum} /><Toggle label="Use +/- indicator" value={tolL.signOn} onChange={v => setTolL(p => ({...p, signOn:v}))} />{tolL.signOn && <><Dropdown label="Sign field" value={tolL.signField} onChange={v => setTolL(p => ({...p, signField:v}))} options={F} /><TextInput label="Positive" value={tolL.pos} onChange={v => setTolL(p => ({...p, pos:v}))} /><TextInput label="Negative" value={tolL.neg} onChange={v => setTolL(p => ({...p, neg:v}))} /></>}<Toggle label="Use a currency" value={tolL.ccyOn} onChange={v => setTolL(p => ({...p, ccyOn:v}))} />{tolL.ccyOn && <Dropdown label="Currency field" value={tolL.ccyField} onChange={v => setTolL(p => ({...p, ccyField:v}))} options={Fccy} />}</>}
              right={<><Dropdown label="Base tolerance on" value={tolR.base} onChange={v => setTolR(p => ({...p, base:v}))} options={Fnum} /><Toggle label="Use +/- indicator" value={tolR.signOn} onChange={v => setTolR(p => ({...p, signOn:v}))} />{tolR.signOn && <><Dropdown label="Sign field" value={tolR.signField} onChange={v => setTolR(p => ({...p, signField:v}))} options={F} /><TextInput label="Positive" value={tolR.pos} onChange={v => setTolR(p => ({...p, pos:v}))} /><TextInput label="Negative" value={tolR.neg} onChange={v => setTolR(p => ({...p, neg:v}))} /></>}<Toggle label="Use a currency" value={tolR.ccyOn} onChange={v => setTolR(p => ({...p, ccyOn:v}))} />{tolR.ccyOn && <Dropdown label="Currency field" value={tolR.ccyField} onChange={v => setTolR(p => ({...p, ccyField:v}))} options={Fccy} />}</>}
            />
            <NumInput label="Enter tolerance" value={tolValue} onChange={setTolValue} />
            <Dropdown label="Tolerance currency" value={tolCcy} onChange={setTolCcy} options={CURRENCIES} />
          </>}
          {subHead('12. Limit')}
          <Toggle label="Use limit" value={limOn} onChange={setLimOn} />
          {limOn && <>
            <Dropdown label="Record type" value={limRT} onChange={setLimRT} options={RT} />
            <SidePanel leftTitle="Ledger (Side one)" rightTitle="Statement (Side two)"
              left={<><Dropdown label="Base limit on" value={limL.base} onChange={v => setLimL(p => ({...p, base:v}))} options={Fnum} /><Toggle label="Use a currency" value={limL.ccyOn} onChange={v => setLimL(p => ({...p, ccyOn:v}))} />{limL.ccyOn && <Dropdown label="Currency field" value={limL.ccyField} onChange={v => setLimL(p => ({...p, ccyField:v}))} options={Fccy} />}</>}
              right={<><Dropdown label="Base limit on" value={limR.base} onChange={v => setLimR(p => ({...p, base:v}))} options={Fnum} /><Toggle label="Use a currency" value={limR.ccyOn} onChange={v => setLimR(p => ({...p, ccyOn:v}))} />{limR.ccyOn && <Dropdown label="Currency field" value={limR.ccyField} onChange={v => setLimR(p => ({...p, ccyField:v}))} options={Fccy} />}</>}
            />
            <NumInput label="Enter limit" value={limValue} onChange={setLimValue} />
            <Dropdown label="Limit currency" value={limCcy} onChange={setLimCcy} options={CURRENCIES} />
          </>}
          <AgentNote id="approvals" text="Only manual matches are governed (not group break-up). Only one record type can carry tolerance or limit. A breach only triggers approval — no matching logic is applied at configuration time." open={!!notes.approvals} onToggle={() => toggleNote('approvals')} />
        </div>

        {/* Card 5: Sign-offs */}
        <div style={cardStyle}>
          {heading('🔏','Sign-offs')}
          <Toggle label="Sign-offs" value={signOffOn} onChange={setSignOffOn} />
          {signOffOn && <Toggle label="Require a note" value={signOffNote} onChange={setSignOffNote} />}
          <AgentNote id="signoff" text='Clicking "Mark as Reconciled" moves the status to "Authorisation requested" before final "Reconciled". Reconciliation level with per-reconciliation override available on the Reconciliations page.' open={!!notes.signoff} onToggle={() => toggleNote('signoff')} />
        </div>

        <div className={styles.actions}>
          <button className={styles.btnAccept} onClick={handleConfirm}>Confirm & Continue</button>
        </div>
      </div>
    </>
  );
}
