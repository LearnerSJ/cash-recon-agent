export interface EvidenceItemProps {
  type: string;
  description: string;
  data: unknown;
  expanded: boolean;
  onToggle: () => void;
}

export function EvidenceItem(props: EvidenceItemProps): JSX.Element {
  const { type, description, data, expanded, onToggle } = props;

  return (
    <div className="evidence-item">
      <span className="evidence-type">{type}</span>
      <p className="evidence-description">{description}</p>
      <button
        type="button"
        className="evidence-toggle"
        onClick={onToggle}
        aria-expanded={expanded}
      >
        {expanded ? 'Hide data' : 'Show data'}
      </button>
      {expanded && (
        <pre className="evidence-data">
          {typeof data === 'string' ? data : JSON.stringify(data, null, 2)}
        </pre>
      )}
    </div>
  );
}
