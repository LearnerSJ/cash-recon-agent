import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';

// ---------------------------------------------------------------------------
// Context types
// ---------------------------------------------------------------------------

export interface IngestionContextValue {
  ingestionId: string | null;
  setIngestionId: (id: string | null) => void;
}

// ---------------------------------------------------------------------------
// Context + Provider + Hook
// ---------------------------------------------------------------------------

export const IngestionContext = createContext<IngestionContextValue>({
  ingestionId: null,
  setIngestionId: () => {},
});

export function IngestionProvider(props: { children: ReactNode }): JSX.Element {
  const [ingestionId, setIngestionId] = useState<string | null>(null);

  return (
    <IngestionContext.Provider value={{ ingestionId, setIngestionId }}>
      {props.children}
    </IngestionContext.Provider>
  );
}

export function useIngestion(): IngestionContextValue {
  return useContext(IngestionContext);
}
