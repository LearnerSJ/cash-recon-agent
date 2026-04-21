import { useParams } from 'react-router-dom';
import { createApiClient } from '../api-client.js';
import type { ApiError } from '../api-client.js';
import type { PreMatchConfigDraft } from '../../../types/draft.js';
import { buildPreMatchReviewScreenViewModel } from '../../prematch-review-screen.js';
import { useApi } from '../hooks/use-api.js';
import { LoadingSpinner } from '../components/LoadingSpinner.js';

export function PreMatchReviewScreen(): JSX.Element {
  const { ingestionId } = useParams<{ ingestionId: string }>();

  const { data: draft, loading, error } = useApi<PreMatchConfigDraft>(
    ingestionId
      ? (signal) => createApiClient({ baseUrl: '' }).getDraft(ingestionId, signal)
      : null,
    [ingestionId],
  );

  if (loading) {
    return (
      <section aria-label="PreMatch Review">
        <h2>PreMatch Configuration Review</h2>
        <LoadingSpinner />
      </section>
    );
  }

  if (error) {
    const apiErr = error as unknown as ApiError;
    if (apiErr.statusCode === 404) {
      return (
        <section aria-label="PreMatch Review">
          <h2>PreMatch Configuration Review</h2>
          <p>No draft available</p>
        </section>
      );
    }
    return (
      <section aria-label="PreMatch Review">
        <h2>PreMatch Configuration Review</h2>
        <div className="error-message" role="alert">{apiErr.message ?? error.message}</div>
      </section>
    );
  }

  if (!draft) {
    return (
      <section aria-label="PreMatch Review">
        <h2>PreMatch Configuration Review</h2>
        <p>No draft available</p>
      </section>
    );
  }

  const vm = buildPreMatchReviewScreenViewModel(draft);

  return (
    <section aria-label="PreMatch Review">
      <h2>PreMatch Configuration Review</h2>

      <div className="draft-header">
        <p>Draft ID: {vm.draftId} | Version: {vm.version} | Created: {vm.createdAt}</p>
      </div>

      {/* Schema Summary */}
      <div className="schema-summary">
        <h3>Schema Summary</h3>
        <p>Completeness: {Math.round(vm.schemaSummary.completenessScore * 100)}%
          {vm.schemaSummary.rowCount != null && ` | Rows: ${vm.schemaSummary.rowCount}`}
        </p>
        <table>
          <thead>
            <tr>
              <th>Column</th>
              <th>Type</th>
              <th>Format</th>
              <th>Nullable</th>
            </tr>
          </thead>
          <tbody>
            {vm.schemaSummary.columns.map((col) => (
              <tr key={col.name}>
                <td>{col.name}</td>
                <td>{col.inferredType}</td>
                <td>{col.detectedFormat ?? '—'}</td>
                <td>{col.nullable ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Accounts & Sidedness */}
      <div className="accounts-sidedness">
        <h3>Accounts &amp; Sidedness</h3>
        <p>Account Key: {vm.accountsSidedness.selectedAccountKey} | Cardinality: {Math.round(vm.accountsSidedness.cardinalityScore * 100)}%</p>
        <table>
          <thead>
            <tr>
              <th>Feed ID</th>
              <th>Role</th>
              <th>Confidence</th>
            </tr>
          </thead>
          <tbody>
            {vm.accountsSidedness.feeds.map((feed) => (
              <tr key={feed.feedId}>
                <td>{feed.feedId}</td>
                <td>{feed.role}</td>
                <td>{feed.confidence != null ? `${Math.round(feed.confidence * 100)}%` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Merges: {vm.accountsSidedness.mergeResolution.mergesIdentified ? 'Yes' : 'No'}
          {vm.accountsSidedness.mergeResolution.mergeCount > 0 && ` (${vm.accountsSidedness.mergeResolution.mergeCount})`}
        </p>
      </div>

      {/* Balance Handling */}
      <div className="balance-handling">
        <h3>Balance Handling</h3>
        <p>Balance Rows Detected: {vm.balanceHandling.balanceRowsDetected ? 'Yes' : 'No'}
          {vm.balanceHandling.balanceRowCount != null && ` | Count: ${vm.balanceHandling.balanceRowCount}`}
        </p>
        {vm.balanceHandling.balanceIndicators.length > 0 && (
          <ul>
            {vm.balanceHandling.balanceIndicators.map((bi, i) => (
              <li key={i}>{bi.column}: {bi.indicatorType}</li>
            ))}
          </ul>
        )}
      </div>

      {/* Enabled Validations */}
      <div className="enabled-validations">
        <h3>Enabled Validations</h3>
        <p>Pass Result: {vm.enabledValidations.validationPassResult}</p>
        <table>
          <thead>
            <tr>
              <th>Rule</th>
              <th>Enabled</th>
              <th>Policy</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {vm.enabledValidations.rules.map((rule) => (
              <tr key={rule.ruleId}>
                <td>{rule.ruleName}</td>
                <td>{rule.enabled ? 'Yes' : 'No'}</td>
                <td>{rule.policyReference ?? '—'}</td>
                <td>{rule.reason ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Confidence Summary */}
      <div className="confidence-summary">
        <h3>Confidence Summary</h3>
        <p>Overall: {Math.round(vm.confidenceSummary.overallConfidence * 100)}%</p>
        <table>
          <thead>
            <tr>
              <th>Step</th>
              <th>Name</th>
              <th>Confidence</th>
              <th>HITL</th>
            </tr>
          </thead>
          <tbody>
            {vm.confidenceSummary.stepScores.map((s) => (
              <tr key={s.stepNumber}>
                <td>{s.stepNumber}</td>
                <td>{s.stepName}</td>
                <td>{s.confidenceScore != null ? `${Math.round(s.confidenceScore * 100)}%` : '—'}</td>
                <td>{s.hitlTriggered ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Proceed Button */}
      <div className="proceed-section">
        <button
          type="button"
          disabled
          title="Step 8 (Mapping) is out of scope"
          className="proceed-button"
        >
          Proceed to Mapping
        </button>
      </div>
    </section>
  );
}
