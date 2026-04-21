import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { usePollingStatus } from '../hooks/use-polling-status.js';
import { createApiClient } from '../api-client.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface MicroStep { id: string; label: string; status: 'pending' | 'running' | 'done'; model?: string; }
interface InfoField { label: string; value: string; }
interface StepDetail {
  stepNumber: number; stepName: string;
  microSteps: MicroStep[];
  infoCard: { title: string; mode: string; fields: InfoField[] };
}
interface StepOutput { detail: StepDetail | null; output: unknown }

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const STEP_NAMES: Record<number, string> = {
  1: 'File Ingestion', 2: 'Format Detection', 3: 'Schema Profiling',
  4: 'Account Discovery', 5: 'Selectiveness Assignment',
  6: 'Apply Defaults', 7: 'Validation Setup',
};
const STEP_ICONS: Record<number, string> = {
  1: '📁', 2: '🔍', 3: '🗂️', 4: '🔑', 5: '⚖️', 6: '⚙️', 7: '✅',
};

function stateIcon(state: string, step: number, currentState: string, currentStep: number): string {
  if (currentState === 'DRAFT_PRODUCED') return '✅';
  if (currentState === `STEP${step}_EXECUTING`) return '⏳';
  if (currentState === `STEP${step}_GATE_A_HITLR`) return '⛔';
  if (currentState === `STEP${step}_GATE_B_HITLT`) return '⚠️';
  if (currentState === `STEP${step}_COMPLETED`) return '✅';
  if (step < currentStep) return '✅';
  return '⬜';
}

function microStatusColor(status: string) {
  if (status === 'done') return '#198754';
  if (status === 'running') return '#0d6efd';
  return '#adb5bd';
}

function microStatusIcon(status: string) {
  if (status === 'done') return '✅';
  if (status === 'running') return '⏳';
  return '○';
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export function StepProgressView(): JSX.Element {
  const { ingestionId } = useParams<{ ingestionId: string }>();
  const navigate = useNavigate();
  const { pipelineState, error: pollError } = usePollingStatus(ingestionId ?? null, 2000);

  const [stepDetail, setStepDetail] = useState<StepDetail | null>(null);
  const [selectedStep, setSelectedStep] = useState<number | null>(null);

  const currentState = pipelineState?.currentState ?? '';
  const currentStep = pipelineState?.currentStep ?? 0;
  const isGateA = currentState.includes('GATE_A_HITLR');
  const isGateB = currentState.includes('GATE_B_HITLT');
  const isDraft = currentState === 'DRAFT_PRODUCED';
  const isRejected = currentState === 'PIPELINE_REJECTED';

  // Auto-select the active step
  useEffect(() => {
    if (currentStep > 0) setSelectedStep(currentStep);
  }, [currentStep]);

  // Fetch step detail whenever selected step or pipeline state changes
  useEffect(() => {
    if (!ingestionId || !selectedStep) return;
    const client = createApiClient({ baseUrl: '' });
    client.getStepDetail(ingestionId, selectedStep)
      .then((data) => {
        const d = data as unknown as StepOutput;
        if (d.detail) setStepDetail(d.detail);
      })
      .catch(() => {});
  }, [ingestionId, selectedStep, currentState]);

  if (!pipelineState) {
    return (
      <div style={{ padding: '2rem' }}>
        {pollError ? <div style={{ color: '#dc3545' }}>Error: {pollError.message}</div> : <LoadingSpinner />}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', gap: '1.5rem', height: '100%' }}>

      {/* ── Centre: Step list + micro-step timeline ── */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
          <h2 style={{ margin: 0 }}>Pipeline Progress</h2>
          {isDraft && (
            <button
              onClick={() => navigate(`/draft/${ingestionId}`)}
              style={{ padding: '0.4rem 1rem', background: '#198754', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer', fontWeight: 600 }}
            >
              View PreMatch Draft →
            </button>
          )}
        </div>

        {/* Steps */}
        {[1, 2, 3, 4, 5, 6, 7].map((step) => {
          const icon = stateIcon('', step, currentState, currentStep);
          const isActive = currentStep === step && !isDraft;
          const isSelected = selectedStep === step;
          const gateA = currentState === `STEP${step}_GATE_A_HITLR`;
          const gateB = currentState === `STEP${step}_GATE_B_HITLT`;

          return (
            <div key={step}>
              {/* Step row */}
              <div
                onClick={() => setSelectedStep(isSelected ? null : step)}
                style={{
                  display: 'flex', alignItems: 'center', gap: '0.75rem',
                  padding: '0.6rem 0.75rem', borderRadius: 6, cursor: 'pointer',
                  background: isSelected ? '#e7f1ff' : isActive ? '#fff3cd' : 'transparent',
                  borderLeft: `4px solid ${gateA ? '#dc3545' : gateB ? '#fd7e14' : isActive ? '#ffc107' : icon === '✅' ? '#198754' : '#dee2e6'}`,
                  marginBottom: '0.25rem',
                  transition: 'background 0.15s',
                }}
              >
                <span style={{ fontSize: '1.1rem', width: 24, textAlign: 'center' }}>{icon}</span>
                <span style={{ fontSize: '0.9rem', fontWeight: isActive ? 700 : 400 }}>
                  {STEP_ICONS[step]} Step {step}: {STEP_NAMES[step]}
                </span>
                {gateA && <span style={{ marginLeft: 'auto', fontSize: '0.75rem', background: '#f8d7da', color: '#842029', padding: '0.15rem 0.5rem', borderRadius: 4, fontWeight: 600 }}>HITL-R Required</span>}
                {gateB && <span style={{ marginLeft: 'auto', fontSize: '0.75rem', background: '#fff3cd', color: '#664d03', padding: '0.15rem 0.5rem', borderRadius: 4, fontWeight: 600 }}>HITL-T Required</span>}
              </div>

              {/* Micro-step horizontal timeline — shown when step is selected */}
              {isSelected && stepDetail && stepDetail.stepNumber === step && (
                <div style={{ marginLeft: '2.5rem', marginBottom: '0.75rem', padding: '0.75rem', background: '#f8f9fa', borderRadius: 6, border: '1px solid #dee2e6' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#6c757d', marginBottom: '0.5rem', textTransform: 'uppercase' }}>
                    Micro-steps
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 0, overflowX: 'auto', paddingBottom: '0.25rem' }}>
                    {stepDetail.microSteps.map((ms, i) => (
                      <div key={ms.id} style={{ display: 'flex', alignItems: 'flex-start' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 90, maxWidth: 110 }}>
                          <div style={{
                            width: 28, height: 28, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                            background: ms.status === 'done' ? '#d1e7dd' : ms.status === 'running' ? '#cfe2ff' : '#f8f9fa',
                            border: `2px solid ${microStatusColor(ms.status)}`,
                            fontSize: '0.75rem', fontWeight: 700, color: microStatusColor(ms.status),
                          }}>
                            {ms.status === 'done' ? '✓' : ms.status === 'running' ? '…' : ms.id}
                          </div>
                          <div style={{ fontSize: '0.7rem', textAlign: 'center', marginTop: '0.3rem', color: '#495057', lineHeight: 1.2 }}>{ms.label}</div>
                          {ms.model && <div style={{ fontSize: '0.65rem', color: '#0d6efd', marginTop: '0.15rem', textAlign: 'center' }}>{ms.model}</div>}
                        </div>
                        {i < stepDetail.microSteps.length - 1 && (
                          <div style={{ width: 24, height: 2, background: ms.status === 'done' ? '#198754' : '#dee2e6', marginTop: 13, flexShrink: 0 }} />
                        )}
                      </div>
                    ))}
                  </div>

                  {/* HITL action buttons */}
                  {(gateA || gateB) && step === currentStep && (
                    <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid #dee2e6' }}>
                      {gateA && (
                        <button
                          onClick={() => navigate(`/hitl-r/${ingestionId}/${step}`)}
                          style={{ padding: '0.4rem 1rem', background: '#dc3545', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer', fontWeight: 600 }}
                        >
                          ⛔ Review & Approve Merge
                        </button>
                      )}
                      {gateB && (
                        <button
                          onClick={() => navigate(`/hitl-t/${ingestionId}/${step}`)}
                          style={{ padding: '0.4rem 1rem', background: '#fd7e14', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer', fontWeight: 600 }}
                        >
                          ⚠️ Triage Confidence Score
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {isRejected && (
          <div style={{ marginTop: '1rem', padding: '0.75rem 1rem', background: '#f8d7da', borderRadius: 6, color: '#842029' }}>
            ⛔ Pipeline rejected at Step {currentStep}.
          </div>
        )}
      </div>

      {/* ── Right: Live info card ── */}
      <div style={{ width: 300, flexShrink: 0 }}>
        {stepDetail ? (
          <div style={{ background: '#fff', border: '1px solid #dee2e6', borderRadius: 8, padding: '1rem', position: 'sticky', top: '1rem' }}>
            <div style={{ fontWeight: 700, fontSize: '0.95rem', marginBottom: '0.25rem' }}>
              {stepDetail.infoCard.title as string}
            </div>
            <div style={{ fontSize: '0.75rem', color: '#6c757d', marginBottom: '0.75rem', paddingBottom: '0.5rem', borderBottom: '1px solid #dee2e6' }}>
              {stepDetail.infoCard.mode as string}
            </div>
            {((stepDetail.infoCard.fields ?? []) as InfoField[]).map((f) => (
              <div key={f.label} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem', fontSize: '0.8rem' }}>
                <span style={{ color: '#6c757d', flexShrink: 0, marginRight: '0.5rem' }}>{f.label}</span>
                <span style={{
                  fontWeight: 500, textAlign: 'right',
                  color: f.value.includes('TRIGGERED') || f.value.includes('⛔') || f.value.includes('⚠️') ? '#dc3545' : f.value.includes('PASS') ? '#198754' : '#212529',
                }}>{f.value}</span>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ background: '#f8f9fa', border: '1px dashed #dee2e6', borderRadius: 8, padding: '1.5rem', textAlign: 'center', color: '#6c757d', fontSize: '0.875rem' }}>
            Click a step to see details
          </div>
        )}
      </div>

    </div>
  );
}
