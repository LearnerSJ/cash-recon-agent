import { createContext, useContext, useState } from 'react';

const AgentOnboardingContext = createContext(null);

export function AgentOnboardingProvider({ children }) {
  const [intent, setIntent] = useState(null);
  const [files, setFiles] = useState([]);
  const [configName, setConfigName] = useState('');
  const [ingestionId, setIngestionId] = useState(null);
  const [sides, setSides] = useState(2);
  const [recordType, setRecordType] = useState('single'); // 'single' | 'multiple'
  const [reconciliationType, setReconciliationType] = useState('single'); // 'single' | 'multiple'
  const [reconDomain, setReconDomain] = useState(null); // 'cash' | 'data' | 'security' | 'payment'
  const [unmatchedPolicy, setUnmatchedPolicy] = useState('snapshot'); // 'rolling' | 'snapshot'
  const [feedRoles, setFeedRoles] = useState({}); // { [fileId]: role }

  const addFiles = (newFiles) => setFiles(prev => [...prev, ...newFiles]);
  const removeFile = (id) => setFiles(prev => prev.filter(f => f.id !== id));

  return (
    <AgentOnboardingContext.Provider value={{
      intent, setIntent,
      files, addFiles, removeFile,
      configName, setConfigName,
      ingestionId, setIngestionId,
      sides, setSides,
      recordType, setRecordType,
      reconciliationType, setReconciliationType,
      reconDomain, setReconDomain,
      unmatchedPolicy, setUnmatchedPolicy,
      feedRoles, setFeedRoles,
    }}>
      {children}
    </AgentOnboardingContext.Provider>
  );
}

export function useAgentOnboarding() {
  const ctx = useContext(AgentOnboardingContext);
  if (!ctx) throw new Error('useAgentOnboarding must be used within AgentOnboardingProvider');
  return ctx;
}
