"use client";

import type { ViewMode } from "@/components/content-grid";
import dynamic from "next/dynamic";
import { createContext, useContext, useState } from "react";

const ViewModeCompactDock = dynamic(
  () =>
    import("@/components/layout/dock/compact-dock").then(
      (module) => module.ViewModeCompactDock,
    ),
  { ssr: false },
);

interface GlobalDockContextType {
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  showDock: boolean;
  setShowDock: (show: boolean) => void;
}

const GlobalDockContext = createContext<GlobalDockContextType | null>(null);

export function useGlobalDock() {
  const context = useContext(GlobalDockContext);
  if (!context) {
    throw new Error("useGlobalDock must be used within a GlobalDockProvider");
  }
  return context;
}

export function useOptionalGlobalDock() {
  return useContext(GlobalDockContext);
}

interface GlobalDockProviderProps {
  pathname: string;
  children: React.ReactNode;
}

export function GlobalDockProvider({
  pathname,
  children,
}: GlobalDockProviderProps) {
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [showDock, setShowDock] = useState(false);
  const hidesViewModeDock =
    pathname === "/" ||
    pathname === "/people" ||
    pathname.startsWith("/people/");

  const shouldShowDock = showDock && !hidesViewModeDock;

  return (
    <GlobalDockContext.Provider
      value={{
        viewMode,
        setViewMode,
        showDock,
        setShowDock,
      }}
    >
      {children}
      {shouldShowDock && (
        <ViewModeCompactDock
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          position="bottom-right"
          showScrollToTop={true}
        />
      )}
    </GlobalDockContext.Provider>
  );
}
