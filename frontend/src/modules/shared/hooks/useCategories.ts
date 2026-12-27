import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { categoriesApi } from "@/lib/api/categories";
import type { CategoryDTO } from "@/types";
import { queryKeys } from "@/hooks/queries/keys";
import { invalidation } from "@/lib/api/invalidation";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";

/**
 * The raw category list; the caller decides the scope.
 * `scripts/check-category-scope.mjs` refuses a bare `useCategories()`, so a
 * call site has to say which it needs:
 *
 * - **Names a row**: `useAllCategories`, because a category already on a record
 *   has to resolve whatever the module-data policy is, or the row reads
 *   "Unknown".
 * - **Offers a choice**: `useScopedCategories`, because a picker or filter on a
 *   general screen must not offer a category whose rows the policy hides.
 * - **Own scope**: the management screens (`CategoriesPage`,
 *   `EquipmentCategoriesPage`) pass `excludeModuleContexts` themselves to
 *   include or count hidden rows.
 */
export function useCategories(
  includeInactive?: boolean,
  excludeModuleContexts?: boolean,
  withCounts?: boolean,
  options?: { enabled?: boolean; countRecords?: boolean },
) {
  return useQuery<CategoryDTO[]>({
    // The flags belong in the key: a list cached without counts cannot answer a
    // caller that asked for them.
    queryKey: [
      ...queryKeys.categories.all,
      {
        includeInactive,
        excludeModuleContexts,
        withCounts,
        countRecords: options?.countRecords,
      },
    ],
    queryFn: () =>
      categoriesApi.getAll(
        includeInactive,
        excludeModuleContexts,
        withCounts,
        options?.countRecords,
      ),
    enabled: options?.enabled ?? true,
  });
}

/**
 * Every category the organization has, for naming a record already on screen
 * whatever the module-data policy hides. The explicit `false` means "do not
 * exclude", not "unspecified".
 */
export function useAllCategories(options?: { enabled?: boolean }) {
  return useCategories(undefined, false, undefined, options);
}

export interface ScopedCategories {
  /** Every category the organization has — what naming a row needs. */
  all: CategoryDTO[] | undefined;
  /** The categories a general screen may offer as a filter. */
  scoped: CategoryDTO[] | undefined;
  /**
   * Why `scoped` is missing once the lookup has failed; a screen must not read
   * the gap as "no categories".
   */
  error: unknown;
  refetch: () => void;
}

/**
 * The two category lists a general (non-module) screen needs. Like
 * `useLocationOffer`, it applies the module-data policy to what a screen
 * offers, so no filter narrows to rows the policy hides.
 *
 * `keepId` keeps one category in `scoped` regardless of its context, so a
 * filter already in the URL does not clear itself.
 */
export function useScopedCategories(keepId?: string | null): ScopedCategories {
  const excludeModuleContexts = !useShowModuleData();
  const allQuery = useAllCategories();
  const all = allQuery.data;
  const scopedQuery = useCategories(
    undefined,
    excludeModuleContexts,
    undefined,
    // With the policy off both queries would return the same list.
    { enabled: excludeModuleContexts },
  );
  const scopedData = scopedQuery.data;
  const failing = excludeModuleContexts ? scopedQuery : allQuery;
  const lookup = {
    error: failing.error,
    refetch: () => void failing.refetch(),
  };

  if (!excludeModuleContexts) return { all, scoped: all, ...lookup };
  if (!scopedData) return { all, scoped: undefined, ...lookup };
  if (!keepId || scopedData.some((c) => c.id === keepId))
    return { all, scoped: scopedData, ...lookup };

  const kept = all?.find((c) => c.id === keepId);
  return {
    all,
    scoped: kept ? [...scopedData, kept] : scopedData,
    ...lookup,
  };
}

/**
 * How many categories the module-data policy keeps off a general list: the
 * difference between one unfiltered probe and what the list shows. A populated
 * list can hide some too, so the probe runs beside it for as long as the reader
 * has not narrowed the list themselves.
 */
export function useHiddenCategoryCount(
  excludeModuleContexts: boolean,
  isLoading: boolean,
  listLength: number | undefined,
  filtersActive: boolean,
): {
  count: number;
  isError: boolean;
  error: unknown;
  refetch: () => void;
} {
  const shouldProbe = excludeModuleContexts && !isLoading && !filtersActive;
  const { data, isError, error, refetch } = useCategories(true, false, true, {
    enabled: shouldProbe,
  });
  // While the reader narrows the list, a stale probe answer must not speak over
  // their filter.
  if (!shouldProbe)
    return { count: 0, isError: false, error: null, refetch: () => {} };
  const unfilteredCount = data?.length ?? 0;
  // A failed probe is not "nothing is hidden": the caller says so instead of
  // showing zero.
  return {
    count: Math.max(unfilteredCount - (listLength ?? 0), 0),
    isError,
    error,
    refetch: () => void refetch(),
  };
}

export function useCreateCategory() {
  const { t } = useTranslation("categories");
  return useAppMutation(
    (data: Partial<CategoryDTO>) => categoriesApi.create(data),
    (qc) => {
      invalidation.categories(qc);
    },
    // The server's message (e.g. a duplicate name) comes first; this shows only
    // when the answer carries none.
    { errorFallback: t("messages.createError") },
  );
}

export function useUpdateCategory() {
  return useAppMutation(
    ({ id, data }: { id: string; data: Partial<CategoryDTO> }) =>
      categoriesApi.update(id, data),
    (qc) => {
      invalidation.categories(qc);
    },
  );
}

export function useRenameCategoryGroup() {
  return useAppMutation(
    ({
      currentName,
      newName,
      categoryIds,
    }: {
      currentName: string;
      newName: string | null;
      categoryIds?: string[];
    }) => categoriesApi.renameGroup(currentName, newName, categoryIds),
    (qc) => {
      invalidation.categories(qc);
    },
  );
}

export function useDeleteCategory() {
  return useAppMutation(
    (id: string) => categoriesApi.delete(id),
    (qc) => {
      invalidation.categories(qc);
    },
  );
}
