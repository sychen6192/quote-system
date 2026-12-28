"use client";

import { createContext, useContext, type ReactNode } from "react";

/** Who is using the app, as far as the interface needs to know; the server checks for itself. */
export type ClientViewer = {
  /** null without user accounts */
  user: { name: string; email: string } | null;
  isAdmin: boolean;
};

/** Signed out: the least a page can assume. */
export const NOBODY: ClientViewer = { user: null, isAdmin: false };

const ViewerContext = createContext<ClientViewer>(NOBODY);

export function ViewerProvider({ value, children }: { value: ClientViewer; children: ReactNode }) {
  return <ViewerContext.Provider value={value}>{children}</ViewerContext.Provider>;
}

export const useViewer = (): ClientViewer => useContext(ViewerContext);
