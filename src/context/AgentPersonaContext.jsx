import { createContext, useContext, useState } from 'react';

const AgentPersonaContext = createContext(null);

export function AgentPersonaProvider({ children }) {
  const [persona, setPersona] = useState('technical');
  return (
    <AgentPersonaContext.Provider value={{ persona, setPersona }}>
      {children}
    </AgentPersonaContext.Provider>
  );
}

export function usePersona() {
  const ctx = useContext(AgentPersonaContext);
  if (!ctx) throw new Error('usePersona must be used within AgentPersonaProvider');
  return ctx;
}
