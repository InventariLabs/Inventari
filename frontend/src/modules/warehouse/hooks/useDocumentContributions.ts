import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ListControlBarSecondaryFilter } from "@/components/ui/ListControlBar";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import { moduleRegistry } from "@/lib/moduleRegistry";
import type {
  DocumentActionContributor,
  DocumentColumnContributor,
  DocumentFilterContributor,
  DocumentMetaData,
  DocumentView,
} from "@/lib/moduleRegistry";
import type {
  WarehouseDocument,
  WarehouseDocumentRow,
} from "@/modules/warehouse/types";

/** A contribution, beside the module that made it. */
export type FromModule<T> = T & { moduleName: string };

export interface DocumentContributions {
  columns: FromModule<DocumentColumnContributor>[];
  filters: FromModule<DocumentFilterContributor>[];
  actions: FromModule<DocumentActionContributor>[];
}

/**
 * What the enabled modules add to documents, tagged by module (a filter names
 * it to the server). Read here, not in the registry, which ships on every
 * screen's first paint.
 */
function documentContributions(
  enabledModules: string[],
): DocumentContributions {
  const contributions: DocumentContributions = {
    columns: [],
    filters: [],
    actions: [],
  };
  for (const moduleName of enabledModules) {
    const module = moduleRegistry.getModule(moduleName);
    if (!module) continue;
    for (const c of module.documentColumnContributors ?? [])
      contributions.columns.push({ ...c, moduleName });
    for (const c of module.documentFilterContributors ?? [])
      contributions.filters.push({ ...c, moduleName });
    for (const c of module.documentActionContributors ?? [])
      contributions.actions.push({ ...c, moduleName });
  }
  return contributions;
}

/**
 * The modules' columns, filter chips and page actions; the arrays keep their
 * identity while the enabled modules do.
 */
export function useDocumentContributions(): DocumentContributions {
  const enabledModules = useEnabledModulesOptional();
  return useMemo(() => documentContributions(enabledModules), [enabledModules]);
}

/** The active module filters, each `<module>:<name>`, sent to the server. */
export function useModuleFilters() {
  const [active, setActive] = useState<string[]>([]);
  return {
    active,
    toggle: (name: string) =>
      setActive((names) =>
        names.includes(name)
          ? names.filter((n) => n !== name)
          : [...names, name],
      ),
    clear: () => setActive([]),
  };
}

/** The columns some document on the page fills and the module filters, for both
 * History and Documents. */
export function useDocumentListContributions(
  documents: WarehouseDocumentRow[],
  moduleFilters: ReturnType<typeof useModuleFilters>,
): {
  columns: FromModule<DocumentColumnContributor>[];
  filters: ListControlBarSecondaryFilter[];
} {
  const { t } = useTranslation();
  const contributions = useDocumentContributions();
  const columns = useMemo(
    () =>
      contributions.columns.filter(
        (column) =>
          !column.hasValue ||
          documents.some((doc) => column.hasValue!(toDocumentView(doc))),
      ),
    [contributions.columns, documents],
  );
  const filters = contributions.filters.map((filter) => {
    const name = `${filter.moduleName}:${filter.key}`;
    return {
      key: name,
      label: t(filter.label),
      active: moduleFilters.active.includes(name),
      onToggle: () => moduleFilters.toggle(name),
    };
  });
  return { columns, filters };
}

function metaData(value: unknown): DocumentMetaData {
  return (value ?? {}) as DocumentMetaData;
}

/** The document as a module's `DocumentView` reads it. A list row carries only
 * the lines with a module's fields (`module_lines`). */
export function toDocumentView(
  doc: WarehouseDocument | WarehouseDocumentRow,
): DocumentView {
  const lines = "module_lines" in doc ? doc.module_lines : (doc.lines ?? []);
  return {
    id: doc.id,
    type: doc.type,
    number: doc.number,
    status: doc.status,
    metaData: metaData(doc.meta_data),
    lines: lines.map((line) => ({
      id: line.id,
      batchNumber: line.batch_number ?? null,
      metaData: metaData(line.meta_data),
    })),
  };
}
