import type { StepStatusIcon } from '../../step-progress-view.js';
import type { ExecutionMode } from '../../../types/enums.js';

export interface StepNodeProps {
  stepNumber: number;
  stepName: string;
  statusIcon: StepStatusIcon;
  executionMode: ExecutionMode | null;
  isCurrent: boolean;
}

const STATUS_CLASS_MAP: Record<StepStatusIcon, string> = {
  '⏳': 'executing',
  '✅': 'completed',
  '⛔': 'gate-a-halted',
  '⚠️': 'gate-b-paused',
  '⬜': 'pending',
};

const STATUS_LABEL_MAP: Record<StepStatusIcon, string> = {
  '⏳': 'executing',
  '✅': 'completed',
  '⛔': 'gate-a-halted',
  '⚠️': 'gate-b-paused',
  '⬜': 'pending',
};

export function StepNode(props: StepNodeProps): JSX.Element {
  const { stepNumber, stepName, statusIcon, isCurrent } = props;
  const statusClass = STATUS_CLASS_MAP[statusIcon];
  const statusLabel = STATUS_LABEL_MAP[statusIcon];

  return (
    <div
      className={`step-node ${statusClass}${isCurrent ? ' current' : ''}`}
      role="listitem"
      aria-label={`${stepName} – ${statusLabel}`}
    >
      <span className="step-icon" aria-hidden="true">
        {statusIcon}
      </span>
      <span className="step-number">Step {stepNumber}</span>
      <span className="step-name">{stepName}</span>
    </div>
  );
}
