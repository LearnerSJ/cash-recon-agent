import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { IngestionProvider } from './context/ingestion-context.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import { NavSidebar } from './components/NavSidebar.js';
import { IngestionScreen } from './screens/IngestionScreen.js';
import { StepProgressView } from './screens/StepProgressView.js';
import { HITLTPanel } from './screens/HITLTPanel.js';
import { HITLRPanel } from './screens/HITLRPanel.js';
import { PreMatchReviewScreen } from './screens/PreMatchReviewScreen.js';
import { AuditTrailView } from './screens/AuditTrailView.js';
import styles from './styles/app.module.css';

export function App(): JSX.Element {
  return (
    <BrowserRouter>
      <IngestionProvider>
        <div className={styles.appShell}>
          <nav className={styles.sidebar}>
            <NavSidebar />
          </nav>
          <main className={styles.mainContent}>
            <ErrorBoundary>
              <Routes>
                <Route path="/" element={<IngestionScreen />} />
                <Route path="/progress/:ingestionId" element={<StepProgressView />} />
                <Route path="/hitl-t/:ingestionId/:stepNumber" element={<HITLTPanel />} />
                <Route path="/hitl-r/:ingestionId/:stepNumber" element={<HITLRPanel />} />
                <Route path="/draft/:ingestionId" element={<PreMatchReviewScreen />} />
                <Route path="/audit/:ingestionId" element={<AuditTrailView />} />
              </Routes>
            </ErrorBoundary>
          </main>
        </div>
      </IngestionProvider>
    </BrowserRouter>
  );
}
