import { useParams } from 'react-router-dom';
import { createApiClient } from '../api-client.js';
import type { ApiError } from '../api-client.js';
import type { AuditLogEntry } from '../../../types/audit.js';
import { useApi } from '../hooks/use-api.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';

export function AuditTrailView(): JSX.Element {
  const { ingestionId } = useParams<{ ingestionId: string }>();

  const { data, loading, error } = useApi<{ entries: AuditLogEntry[] }>(
    ingestionId
      ? (signal) => createApiClient({ baseUrl: '' }).getAuditTrail(ingestionId, signal)
      : null,
    [ingestionId],
  );

  if (loading) {
    return (
      <section aria-label="Audit Trail">
        <h2>Audit Trail</h2>
        <LoadingSpinner />
      </section>
    );
  }

  if (error) {
    return (
      <section aria-label="Audit Trail">
        <h2>Audit Trail</h2>
        <div className="error-message" role="alert">
          {(error as unknown as ApiError).message ?? error.message}
        </div>
      </section>
    );
  }

  const entries = data?.entries ?? [];

  return (
    <section aria-label="Audit Trail">
      <h2>Audit Trail</h2>
      {entries.length === 0 ? (
        <p>No audit entries found.</p>
      ) : (
        <ol className="audit-list">
          {entries.map((entry) => (
            <li key={entry.auditId} className="audit-entry">
              <span className="audit-type">{entry.entryType}</span>
              <time className="audit-timestamp" dateTime={entry.timestamp}>
                {entry.timestamp}
              </time>
              <span className="audit-outcome">{entry.outcome}</span>
              {entry.details && (
                <pre className="audit-details">
                  {JSON.stringify(entry.details, null, 2)}
                </pre>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
