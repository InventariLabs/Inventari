import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { moduleRegistry } from "@/lib/moduleRegistry";
import type { ListFilterContributor } from "@/lib/moduleRegistry";

export interface ModuleListFilterChip {
  key: string;
  label: string;
  active: boolean;
  onToggle: () => void;
}

/**
 * Filter chips modules contribute to a Core list. Core cannot filter by a module's
 * attribute, so each contributor answers with product template ids for Core's neutral
 * `template_ids` filter, for the whole catalogue (the table is virtualised).
 *
 * `useQueries`, as the number of contributors changes with enabled modules.
 *
 * Ceiling: ids travel in the query string (~37 bytes each) against nginx's 8 KB request
 * line, roughly 200 templates; past that it fails with 414, and the filter would need a
 * POST body.
 */
/**
 * One answer per contributor. `combine` keeps the array's identity until an answer
 * changes, and keeps "loading" (`undefined`) apart from "nothing matches" (`[]`).
 * Module-level, or each render would re-run it.
 */
function pickData(
  results: { data: string[] | undefined }[],
): (string[] | undefined)[] {
  return results.map((r) => r.data);
}

export function useModuleListFilters(
  table: string,
  enabledModules: string[],
  active: string[],
  onToggle: (key: string) => void,
): { chips: ModuleListFilterChip[]; templateIds: string[] | undefined } {
  const { t } = useTranslation();

  const contributors: ListFilterContributor[] = useMemo(
    () => moduleRegistry.getListFilterContributors(table, enabledModules),
    [table, enabledModules],
  );

  const idSets = useQueries({
    queries: contributors.map((contributor) => ({
      queryKey: contributor.queryKey,
      queryFn: () => contributor.fetchTemplateIds(),
      // Fetch only for active chips; the label does not depend on the ids.
      enabled: active.includes(contributor.key),
      staleTime: 60_000,
    })),
    combine: pickData,
  });

  const chips = contributors.map((contributor) => ({
    key: contributor.key,
    label: t(contributor.label),
    active: active.includes(contributor.key),
    onToggle: () => onToggle(contributor.key),
  }));

  // Active chips intersect. `undefined` while one loads, so the list is left alone;
  // `[]` would match nothing.
  const templateIds = useMemo(() => {
    const loaded = contributors
      .map((contributor, index) =>
        active.includes(contributor.key) ? idSets[index] : null,
      )
      .filter((ids) => ids !== null);
    if (loaded.length === 0) return undefined;
    if (loaded.some((ids) => ids === undefined)) return undefined;
    return (loaded as string[][]).reduce((acc, ids) =>
      acc.filter((id) => ids.includes(id)),
    );
  }, [contributors, active, idSets]);

  return { chips, templateIds };
}
