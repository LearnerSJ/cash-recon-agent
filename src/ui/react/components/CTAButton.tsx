import type { CTAType } from '../../step-progress-view.js';

export interface CTAButtonProps {
  label: string;
  type: CTAType;
  enabled: boolean;
  onClick: () => void;
}

export function CTAButton(props: CTAButtonProps): JSX.Element {
  const { label, type, enabled, onClick } = props;

  return (
    <button
      type="button"
      className={`cta-button cta-${type}`}
      disabled={!enabled}
      onClick={onClick}
    >
      {label}
    </button>
  );
}
