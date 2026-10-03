import { createContext, type ReactNode, useContext } from "react";
import { useStore } from "zustand";
import type { NewioClient } from "@/lib/newio/api";
import type { NewioState, NewioSync } from "@/lib/newio/store";

interface NewioContextValue {
  sync: NewioSync;
  /** Writes; null in a read-only view (Peek), where nothing may change */
  client: NewioClient | null;
  /** Whose point of view the view shows */
  viewerId: string;
  readOnly: boolean;
}

const NewioContext = createContext<NewioContextValue | null>(null);

export function NewioProvider({
  sync,
  client,
  children,
}: {
  sync: NewioSync;
  client: NewioClient | null;
  children: ReactNode;
}) {
  const readOnly = sync.source.readOnly || client === null;
  return (
    <NewioContext.Provider
      value={{ sync, client: readOnly ? null : client, viewerId: sync.source.viewerId, readOnly }}
    >
      {children}
    </NewioContext.Provider>
  );
}

function useNewioContext(): NewioContextValue {
  const value = useContext(NewioContext);
  if (!value) throw new Error("Newio components must render inside <NewioProvider>");
  return value;
}

export function useNewio<T>(selector: (state: NewioState) => T): T {
  return useStore(useNewioContext().sync.store, selector);
}

export function useNewioSync(): NewioSync {
  return useNewioContext().sync;
}

/** The write client, or null when the view is read-only */
export function useNewioClient(): NewioClient | null {
  return useNewioContext().client;
}

export function useNewioMode(): { viewerId: string; readOnly: boolean } {
  const { viewerId, readOnly } = useNewioContext();
  return { viewerId, readOnly };
}
