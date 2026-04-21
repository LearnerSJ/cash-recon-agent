import styles from './TierBadge.module.css';

const CLASS_MAP = { 'AUTO': styles.auto, 'HITL-T': styles.hitlt, 'HITL-R': styles.hitlr };

export function TierBadge({ tier }) {
  return (
    <span
      className={`${styles.badge} ${CLASS_MAP[tier] ?? styles.auto}`}
      aria-label={`Automation tier: ${tier}`}
    >
      {tier}
    </span>
  );
}
