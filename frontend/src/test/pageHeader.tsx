import { useMemo, useState, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

/** A `render` wrapper standing in for the module shell: its header and router. */
export function PageHeaderShell({ children }: { children: ReactNode }) {
  const [data, setHeader] = useState<PageHeaderData>({});
  const value = useMemo(() => ({ data, setHeader }), [data]);
  return (
    <MemoryRouter>
      <PageHeaderContext.Provider value={value}>
        <header>
          {data.title}
          {data.actions}
        </header>
        {children}
      </PageHeaderContext.Provider>
    </MemoryRouter>
  );
}
