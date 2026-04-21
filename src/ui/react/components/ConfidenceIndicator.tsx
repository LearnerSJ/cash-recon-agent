export interface ConfidenceIndicatorProps {
  score: number;
  level: 'high' | 'medium' | 'low';
}

export function ConfidenceIndicator(props: ConfidenceIndicatorProps): JSX.Element {
  const { score, level } = props;

  return (
    <div className={`confidence-indicator confidence-${level}`} aria-label={`Confidence: ${level}`}>
      <span className="confidence-score">{Math.round(score * 100)}%</span>
      <span className="confidence-level">{level}</span>
    </div>
  );
}
