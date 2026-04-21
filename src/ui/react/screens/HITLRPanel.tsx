import { useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { createApiClient } from '../api-client.js';
import type { ApiError, HITLPayloadResponse } from '../api-client.js';
import type { HITLReviewPayload } from '../../../types/hitl.js';
import { useApi } from '../hooks/use-api.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';

export function HITLRPanel(): JSX.Element {
  const { ingestionId, stepNumber } = useParams<{ ingestionId: string; stepNumber: string }>();
  const navigate = useNavigate();
  const step = Number(stepNumber);

  const { data: hitlResponse, loading: fetching, error: fetchError } = useApi<HITLPayloadResponse>(
    ingestionId && stepNumber
      ? (signal) => createApiClient({ baseUrl: '' }).getHITLPayload(ingestionId, step, signal)
      : null,
    [ingestionId, stepNumber],
  );

  const [action, setAction] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const payload = hitlResponse?.payload as HITLReviewPayload | undefined;

  const isReasonValid = reason.trim().length > 0;

  const handleSubmit = useCallback(async () => {
    if (!isReasonValid) return;

    setSubmitting(true);
    setSubmitError(null);

    try {
      const client = createApiClient({ baseUrl: '' });
      await client.resolveHITL(ingestionId!, step, {
        action,
        operatorId: 'operator',
        reason,
      });
      setConfirmed(true);
      setTimeout(() => navigate(`/progress/${ingestionId}`), 1500);
    } catch (err: unknown) {
      const apiErr = err as ApiError;
      setSubmitError(apiErr.message ?? 'An unexpected error occurred');
      setSubmitting(false);
    }
  }, [ingestionId, step, navigate, action, reason, isReasonValid]);

  if (fetching) {
    return (
      <section aria-label="HITL Review Panel">
        <div aria-live="polite">Loading HITL payload…</div>
        <LoadingSpinner />
      </section>
    );
  }

  if (fetchError) {
    return (
      <section aria-label="HITL Review Panel">
        <div className="error-message" role="alert">
          {(fetchError as unknown as ApiError).message ?? fetchError.message}
        </div>
      </section>
    );
  }

  if (!payload) {
    return (
      <section aria-label="HITL Review Panel">
        <p>No HITL payload available.</p>
      </section>
    );
  }

  if (confirmed) {
    return (
      <section aria-label="HITL Review Panel">
        <div role="status">Resolution submitted successfully. Redirecting…</div>
      </section>
    );
  }

  return (
    <section aria-label="HITL Review Panel">
      <h2>HITL-R Review — Step {payload.stepNumber}</h2>

      <div aria-live="polite">
        {submitting && 'Submitting resolution…'}
      </div>

      <div className="trigger-reason">
        <h3>Trigger Reason</h3>
        <p>{payload.context.triggerReason}</p>
      </div>

      <div className="context-data">
        <h3>Context Data</h3>
        {payload.context.affectedData != null && (
          <div className="affected-data">
            <h4>Affected Data</h4>
            <pre>{typeof payload.context.affectedData === 'string'
              ? payload.context.affectedData
              : JSON.stringify(payload.context.affectedData, null, 2)}</pre>
          </div>
        )}
        {payload.context.stepState != null && (
          <div className="step-state">
            <h4>Step State</h4>
            <pre>{typeof payload.context.stepState === 'string'
              ? payload.context.stepState
              : JSON.stringify(payload.context.stepState, null, 2)}</pre>
          </div>
        )}
      </div>

      {submitError && (
        <div className="error-message" role="alert">{submitError}</div>
      )}

      <form onSubmit={(e) => { e.preventDefault(); handleSubmit(); }}>
        <div className="form-field">
          <label htmlFor="hitlr-action">Action</label>
          <input
            id="hitlr-action"
            type="text"
            value={action}
            onChange={(e) => setAction(e.target.value)}
            placeholder="Enter action"
          />
        </div>

        <div className="form-field">
          <label htmlFor="hitlr-reason">Reason (required)</label>
          <textarea
            id="hitlr-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Provide a reason for your decision"
            required
          />
        </div>

        <button
          type="submit"
          disabled={!isReasonValid || submitting}
          className="submit-button"
        >
          {submitting ? 'Submitting…' : 'Submit Resolution'}
        </button>
      </form>

      {submitting && <LoadingSpinner />}
    </section>
  );
}
