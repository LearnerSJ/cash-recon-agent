import { Link, useLocation } from 'react-router-dom';
import { useIngestion } from '../context/ingestion-context.js';
import { usePollingStatus } from '../hooks/use-polling-status.js';

const STEPS = [
  { number: 1, name: 'File Ingestion',           icon: '📁' },
  { number: 2, name: 'Format Detection',          icon: '🔍' },
  { number: 3, name: 'Schema Profiling',          icon: '🗂️' },
  { number: 4, name: 'Account Discovery',         icon: '🔑' },
  { number: 5, name: 'Selectiveness Assignment',  icon: '⚖️' },
  { number: 6, name: 'Apply Defaults',            icon: '⚙️' },
  { number: 7, name: 'Validation Setup',          icon: '✅' },
];

function stepStatusIcon(stepNum: number, currentState: string, currentStep: number): string {
  if (currentState === 'DRAFT_PRODUCED') return '✅';
  if (currentState === `STEP${stepNum}_EXECUTING`) return '⏳';
  if (currentState === `STEP${stepNum}_GATE_A_HITLR`) return '⛔';
  if (currentState === `STEP${stepNum}_GATE_B_HITLT`) return '⚠️';
  if (currentState === `STEP${stepNum}_COMPLETED`) return '✅';
  if (stepNum < currentStep) return '✅';
  return '⬜';
}

function stepStatusColor(icon: string): string {
  if (icon === '✅') return '#198754';
  if (icon === '⏳') return '#ffc107';
  if (icon === '⛔') return '#dc3545';
  if (icon === '⚠️') return '#fd7e14';
  return '#adb5bd';
}

export function NavSidebar(): JSX.Element {
  const { ingestionId } = useIngestion();
  const location = useLocation();
  const { pipelineState } = usePollingStatus(ingestionId, 3000);

  const currentState = pipelineState?.currentState ?? '';
  const currentStep = pipelineState?.currentStep ?? 0;

  return (
    <nav aria-label="Main navigation" style={{ height: '100%' }}>
      {/* Header */}
      <div style={{ fontWeight: 700, fontSize: '1rem', marginBottom: '1rem', color: '#212529', borderBottom: '2px solid #dee2e6', paddingBottom: '0.75rem' }}>
        Cash Onboarding
      </div>

      {/* Upload link */}
      <Link
        to="/"
        style={{
          display: 'block', marginBottom: '1rem', textDecoration: 'none',
          color: location.pathname === '/' ? '#0d6efd' : '#495057',
          fontWeight: location.pathname === '/' ? 600 : 400,
        }}
      >
        📤 Upload File
      </Link>

      {/* 7 Pipeline Steps */}
      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#6c757d', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}>
        Pipeline Steps
      </div>
      <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 1rem 0' }}>
        {STEPS.map((step) => {
          const statusIcon = ingestionId ? stepStatusIcon(step.number, currentState, currentStep) : '⬜';
          const color = stepStatusColor(statusIcon);
          const isActive = currentState === `STEP${step.number}_EXECUTING`
            || currentState === `STEP${step.number}_GATE_A_HITLR`
            || currentState === `STEP${step.number}_GATE_B_HITLT`;

          return (
            <li key={step.number} style={{
              marginBottom: '0.25rem',
              background: isActive ? '#fff3cd' : 'transparent',
              borderRadius: 4,
              padding: '0.35rem 0.5rem',
              borderLeft: isActive ? `3px solid ${color}` : '3px solid transparent',
            }}>
              <span style={{ marginRight: '0.4rem', fontSize: '0.85rem' }}>{statusIcon}</span>
              <span style={{ fontSize: '0.85rem', color: statusIcon === '⬜' ? '#adb5bd' : '#212529' }}>
                {step.icon} {step.name}
              </span>
            </li>
          );
        })}
      </ul>

      {/* Bottom links — only when ingestion is active */}
      {ingestionId && (
        <>
          <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#6c757d', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}>
            Results
          </div>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            <li style={{ marginBottom: '0.4rem' }}>
              <Link to={`/draft/${ingestionId}`} style={{ textDecoration: 'none', color: '#0d6efd', fontSize: '0.875rem' }}>
                📋 PreMatch Review
              </Link>
            </li>
            <li>
              <Link to={`/audit/${ingestionId}`} style={{ textDecoration: 'none', color: '#0d6efd', fontSize: '0.875rem' }}>
                📝 Audit Trail
              </Link>
            </li>
          </ul>
        </>
      )}
    </nav>
  );
}
