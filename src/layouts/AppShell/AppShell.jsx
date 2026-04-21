import { NavLink } from 'react-router-dom';
import { usePersona } from '../../context/AgentPersonaContext.jsx';
import styles from './AppShell.module.css';

const NAV_LINKS = [
  { to: '/',              label: 'Dashboard'       },
  { to: '/reconciliations', label: 'Reconciliations' },
  { to: '/exceptions',    label: 'Exceptions'      },
  { to: '/reports',       label: 'Reports'         },
];

export function AppShell({ children }) {
  const { persona, setPersona } = usePersona();

  return (
    <>
      <nav className={styles.navbar}>
        <span className={styles.logo}>SmartStream Air</span>

        <div className={styles.navLinks}>
          {NAV_LINKS.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `${styles.navLink}${isActive ? ` ${styles.navLinkActive}` : ''}`
              }
            >
              {label}
            </NavLink>
          ))}
        </div>

        <button
          className={styles.personaBtn}
          onClick={() => setPersona(p => p === 'technical' ? 'approver' : 'technical')}
          title={`Switch to ${persona === 'technical' ? 'Approver' : 'Technical'} view`}
        >
          {/* Heroicons: user-circle outline */}
          <svg className={styles.personaIcon} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M17.982 18.725A7.488 7.488 0 0 0 12 15.75a7.488 7.488 0 0 0-5.982 2.975m11.963 0a9 9 0 1 0-11.963 0m11.963 0A8.966 8.966 0 0 1 12 21a8.966 8.966 0 0 1-5.982-2.275M15 9.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
          </svg>
          Technical Configurator ▾
        </button>
      </nav>

      {children}
    </>
  );
}
