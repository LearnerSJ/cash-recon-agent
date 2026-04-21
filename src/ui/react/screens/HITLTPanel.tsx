import { useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { createApiClient } from '../api-client.js';
import type { ApiError, HITLPayloadResponse } from '../api-client.js';
import type { HITLTriagePayload } from '../../../types/hitl.js';
import { buildHITLReviewPanelViewModel } from '../../hitl-review-panel.js';
import type { HITLReviewPanelViewModel } from '../../hitl-review-panel.js';
import { useApi } from '../hooks/use-api.js';
import { ConfidenceIndicator } from '../components/ConfidenceIndicator.js';
import { EvidenceItem } from '../components/EvidenceItem.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';

export function HITLTPanel(): JSX.Element {
  const { ingestionId, stepNumber } = useParams<{ ingestionId: string; stepNumber: string }>();
  const navigate = useNavigate();
  const step = Number(stepNumber);

  const { data: hitlResponse, loading: fetching, error: fetchError } = useApi<HITLPayloadResponse>(
    ingestionId && stepNumber
      ? (signal) => createApiClient({ baseUrl: '' }).getHITLPayload(ingestionId, step, signal)
      : null,
    [ingestionId, stepNumber],
  );

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [editedValue, setEditedValue] = useState('');
  const [expandedEvidence, setExpandedEvidence] = useState<Set<number>>(new Set());

  let vm: HITLReviewPanelViewModel | null = null;
  if (hitlResponse?.payload) {
    vm = buildHITLReviewPanelViewModel(hitlResponse.payload as HITLTriagePayload);
  }

  const handleAction = useCallback(async (action: string) => {
    if (action === 'EDIT') {
      setEditMode(true);
      if (vm?.suggestedValue != null) {
        setEditedValue(typeof vm.suggestedValue === 'string' ? vm.suggestedValue : JSON.stringify(vm.suggestedValue));
      }
      return;
    }

    setSubmitting(true);
    setSubmitError(null);

    try {
      const client = createApiClient({ baseUrl: '' });
      await client.resolveHITL(ingestionId!, step, {
        action,
        operatorId: 'operator',
      });
      setConfirmed(true);
      setTimeout(() => navigate(`/progress/${ingestionId}`), 1500);
    } catch (err: unknown) {
      const apiErr = err as ApiError;
      setSubmitError(apiErr.message ?? 'An unexpected error occurred');
      setSubmitting(false);
    }
  }, [ingestionId, step, navigate, vm]);

  const handleEditSubmit = useCallback(async () => {
    setSubmitting(true);
    setSubmitError(null);

    try {
      const client = createApiClient({ baseUrl: '' });
      let parsedValue: unknown = editedValue;
      try { parsedValue = JSON.parse(editedValue); } catch { /* keep as string */ }

      await client.resolveHITL(ingestionId!, step, {
        action: 'EDIT',
        operatorId: 'operator',
        editedValue: parsedValue,
      });
      setConfirmed(true);
      setTimeout(() => navigate(`/progress/${ingestionId}`), 1500);
    } catch (err: unknown) {
      const apiErr = err as ApiError;
      setSubmitError(apiErr.message ?? 'An unexpected error occurred');
      setSubmitting(false);
    }
  }, [ingestionId, step, navigate, editedValue]);

  const toggleEvidence = useCallback((index: number) => {
    setExpandedEvidence((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);

  if (fetching) {
    return (
      <section aria-label="HITL Triage Review">
        <div aria-live="polite">Loading HITL payload…</div>
        <LoadingSpinner />
      </section>
    );
  }

  if (fetchError) {
    return (
      <section aria-label="HITL Triage Review">
        <div className="error-message" role="alert">{(fetchError as unknown as ApiError).message ?? fetchError.message}</div>
      </section>
    );
  }

  if (!vm) {
    return (
      <section aria-label="HITL Triage Review">
        <p>No HITL payload available.</p>
      </section>
    );
  }

  if (confirmed) {
    return (
      <section aria-label="HITL Triage Review">
        <div role="status">Resolution submitted successfully. Redirecting…</div>
      </section>
    );
  }

  return (
    <section aria-label="HITL Triage Review">
      <h2>HITL-T Review — Step {vm.stepNumber}</h2>

      <div aria-live="polite">
        {submitting && 'Submitting resolution…'}
      </div>

      <div className="recommendation-summary">
        <h3>Recommendation</h3>
        <p>{vm.recommendationSummary}</p>
      </div>

      <ConfidenceIndicator score={vm.confidenceScore} level={vm.confidenceLevel} />

      <div className="evidence-list">
        <h3>Evidence</h3>
        {vm.evidenceItems.map((item, i) => (
          <EvidenceItem
            key={i}
            type={item.type}
            description={item.description}
            data={item.data}
            expanded={expandedEvidence.has(i)}
            onToggle={() => toggleEvidence(i)}
          />
        ))}
      </div>

      {submitError && (
        <div className="error-message" role="alert">{submitError}</div>
      )}

      {editMode ? (
        <div className="edit-section">
          <label htmlFor="edit-value">Edited Value</label>
          <input
            id="edit-value"
            type="text"
            value={editedValue}
            onChange={(e) => setEditedValue(e.target.value)}
          />
          <button type="button" onClick={handleEditSubmit} disabled={submitting}>
            {submitting ? 'Submitting…' : 'Submit Edit'}
          </button>
          <button type="button" onClick={() => setEditMode(false)} disabled={submitting}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="action-buttons">
          {vm.actionButtons.map((btn) => (
            <button
              key={btn.action}
              type="button"
              className={`action-btn action-${btn.variant}`}
              disabled={submitting || !btn.enabled}
              onClick={() => handleAction(btn.action)}
            >
              {btn.label}
            </button>
          ))}
        </div>
      )}

      {submitting && <LoadingSpinner />}
    </section>
  );
}
