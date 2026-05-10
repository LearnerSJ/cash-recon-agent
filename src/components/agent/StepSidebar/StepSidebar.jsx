import styles from './StepSidebar.module.css';

function ConfidenceGauge({ value }) {
  // value is null when no steps have completed yet
  const pct = value ?? 0;
  const r = 28, cx = 36, cy = 36, stroke = 5;
  const circ = 2 * Math.PI * r;
  const filled = (pct / 100) * circ;
  const color = pct >= 80 ? '#2e7d32' : pct >= 60 ? '#f57f17' : pct > 0 ? '#b71c1c' : '#e0e0e0';
  return (
    <svg width="72" height="72" viewBox="0 0 72 72" aria-label={`Agent confidence ${value != null ? pct + '%' : 'calculating'}`}>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="#e0e0e0" strokeWidth={stroke} />
      {value != null && (
        <circle
          cx={cx} cy={cy} r={r} fill="none"
          stroke={color} strokeWidth={stroke}
          strokeDasharray={`${filled} ${circ}`}
          strokeLinecap="round"
          transform={`rotate(-90 ${cx} ${cy})`}
        />
      )}
      <text x={cx} y={cy + 1} textAnchor="middle" dominantBaseline="middle"
        fontSize="11.137" fontWeight="400" fill="#424242" fontFamily="Inter, system-ui, sans-serif">
        {value != null ? `${pct}%` : '—'}
      </text>
    </svg>
  );
}

function StepIcon({ status }) {
  const circleClass = status === 'complete' ? styles.iconComplete
    : status === 'active' ? styles.iconActive : styles.iconPending;

  if (status === 'complete') return (
    <div className={`${styles.iconCircle} ${circleClass}`}>
      {/* Heroicons: check outline */}
      <svg width="14" height="14" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="#fff">
        <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
      </svg>
    </div>
  );

  if (status === 'active') return (
    <div className={`${styles.iconCircle} ${circleClass}`}>
      {/* Heroicons: arrow-path (spinner) */}
      <svg className={styles.spinIcon} width="14" height="14" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="#fff">
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
      </svg>
    </div>
  );

  return (
    <div className={`${styles.iconCircle} ${circleClass}`}>
      {/* Heroicons: lock-closed outline */}
      <svg width="12" height="12" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="#9e9e9e">
        <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z" />
      </svg>
    </div>
  );
}

export function StepSidebar({ configName, configStatus, steps, agentConfidence, onAuditPackClick }) {
  return (
    <div className={styles.sidebar}>
      <div className={styles.header}>
        <p className={styles.configName}>{configName}</p>
        <span className={styles.statusBadge}>{configStatus}</span>
      </div>

      <div className={styles.stepList}>
        {steps.map((step, i) => {
          const isLast = i === steps.length - 1;
          const connClass = step.status === 'complete' ? styles.connectorComplete : styles.connectorPending;
          return (
            <div key={step.number} className={styles.stepRow}>
              <div className={styles.iconCol}>
                <StepIcon status={step.status} />
                {!isLast && <div className={`${styles.connector} ${connClass}`} />}
              </div>
              <div className={styles.stepContent}>
                <div className={styles.stepMeta}>
                  <span className={styles.stepNum}>
                    {step.number === 3 ? 'Step 2a' : step.number === 33 ? 'Step 2b' : step.number === 4 ? 'Step 3' : step.number === 6 ? 'Step 4' : step.number === 7 ? 'Step 5' : step.number === 8 ? 'Step 6' : step.number === 9 ? 'Step 7' : `Step ${step.number}`}
                  </span>
                </div>
                <div className={styles.stepName}>{step.name}</div>
                {step.duration && <div className={styles.stepDuration}>{step.duration}</div>}
              </div>
            </div>
          );
        })}
      </div>

      <div className={styles.bottom}>
        <div className={styles.gaugeWrap}>
          <ConfidenceGauge value={agentConfidence} />
          <span className={styles.gaugeLabel}>Agent Confidence</span>
        </div>
        <button className={styles.auditBtn} onClick={onAuditPackClick}>
          Audit Pack
        </button>
      </div>
    </div>
  );
}
