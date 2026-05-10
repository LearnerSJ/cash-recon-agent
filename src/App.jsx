import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AgentPersonaProvider } from './context/AgentPersonaContext.jsx';
import { AgentOnboardingProvider } from './context/AgentOnboardingContext.jsx';
import { AppShell } from './layouts/AppShell/AppShell.jsx';
import { Dashboard } from './pages/Dashboard/Dashboard.jsx';
import { AgentIntentPage } from './pages/AgentIntent/AgentIntentPage.jsx';
import { AgentFileInputPage } from './pages/AgentFileInput/AgentFileInputPage.jsx';
import { AgentContractPage } from './pages/AgentContract/AgentContractPage.jsx';
import { AgentSelectPage } from './pages/AgentSelect/AgentSelectPage.jsx';
import { AgentProgress } from './pages/AgentProgress/AgentProgress.jsx';
import './styles/tokens.css';

export function App() {
  return (
    <BrowserRouter>
      <AgentPersonaProvider>
        <AppShell>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/reconciliations" element={<Dashboard />} />
            <Route path="/exceptions" element={<Dashboard />} />
            <Route path="/reports" element={<Dashboard />} />

            {/* New onboarding flow — wrapped in shared context */}
            <Route
              path="/agent/onboarding/*"
              element={
                <AgentOnboardingProvider>
                  <Routes>
                    <Route path="intent"    element={<AgentIntentPage />} />
                    <Route path="select"    element={<AgentSelectPage />} />
                    <Route path="files"     element={<AgentFileInputPage />} />
                    <Route path="contract"  element={<AgentContractPage />} />
                    {/* Existing pipeline progress — must be last (dynamic segment) */}
                    <Route path=":id"       element={<AgentProgress />} />
                  </Routes>
                </AgentOnboardingProvider>
              }
            />
          </Routes>
        </AppShell>
      </AgentPersonaProvider>
    </BrowserRouter>
  );
}
