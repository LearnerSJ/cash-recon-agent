import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAgentOnboarding } from '../../context/AgentOnboardingContext.jsx';
import styles from './AgentIntentPage.module.css';

const OPTIONS = [
  {
    value: 'new_cash_recon',
    label: 'Create a new reconciliation',
    description: 'Upload files and let the agent configure your reconciliation end-to-end.',
    disabled: false,
  },
  {
    value: 'amend',
    label: 'Amend an existing configuration',
    description: 'View and modify your existing reconciliation configurations.',
    disabled: false,
  },
  {
    value: 'diagnostic',
    label: 'Run a diagnostic on unmatched items',
    description: 'Coming soon',
    disabled: true,
  },
];

export function AgentIntentPage() {
  const [selected, setSelected] = useState('new_cash_recon');
  const { setIntent } = useAgentOnboarding();
  const navigate = useNavigate();

  const handleContinue = () => {
    setIntent(selected);
    navigate('/agent/onboarding/select');
  };

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <h1 className={styles.heading}>What would you like to do?</h1>
        <p className={styles.subtext}>
          Select an option to continue. Only cash reconciliation onboarding is available in this prototype.
        </p>

        <div className={styles.radioGroup} role="radiogroup" aria-label="Onboarding intent">
          {OPTIONS.map(opt => (
            <label
              key={opt.value}
              className={`${styles.radioRow}${selected === opt.value ? ` ${styles.selected}` : ''}${opt.disabled ? ` ${styles.disabled}` : ''}`}
            >
              <input
                type="radio"
                name="intent"
                value={opt.value}
                checked={selected === opt.value}
                disabled={opt.disabled}
                onChange={() => !opt.disabled && setSelected(opt.value)}
              />
              <div>
                <p className={styles.radioLabel}>{opt.label}</p>
                <p className={styles.radioDesc}>{opt.description}</p>
              </div>
            </label>
          ))}
        </div>

        <div className={styles.footer}>
          <button
            className={styles.primaryBtn}
            disabled={!selected}
            onClick={handleContinue}
          >
            Continue →
          </button>
        </div>
      </div>
    </div>
  );
}
