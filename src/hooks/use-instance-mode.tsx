"use client";

import { createContext, type ReactNode, useContext } from "react";

type InstanceMode = { local: boolean; demo: boolean; embedded: boolean };

const InstanceModeContext = createContext<InstanceMode>({
  local: false,
  demo: false,
  embedded: false,
});

/** Server-resolved `LOCAL_MODE` / `DEMO_MODE` flags and the native app's embed cookie, provided by `AppShell`. */
export function InstanceModeProvider({
  value,
  children,
}: {
  value: InstanceMode;
  children: ReactNode;
}) {
  return (
    <InstanceModeContext.Provider value={value}>
      {children}
    </InstanceModeContext.Provider>
  );
}

export function useInstanceMode(): InstanceMode {
  return useContext(InstanceModeContext);
}
