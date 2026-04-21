export function LoadingSpinner(): JSX.Element {
  return (
    <div className="loading-spinner" role="status" aria-label="Loading">
      <span aria-hidden="true">⏳</span>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
