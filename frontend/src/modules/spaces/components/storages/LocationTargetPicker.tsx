import { useState } from "react";
import {
  SearchableCombobox,
  type SearchableComboboxProps,
} from "@/components/ui/SearchableCombobox";
import {
  LocationSearchFailed,
  useLocationSearch,
  useLocationsById,
  type LocationScope,
} from "@/module-sdk";
import { locationOption, useAtPartnerName } from "@/module-sdk";
import { useDebounce } from "@/module-sdk";
import { isVirtualUsage } from "@/modules/shared/lib/storageUsage";
import type { StorageLocationSummary } from "@/types";
import { LOCATION_PATH_SEPARATOR } from "@/utils/helpers";

/** Rows one lookup returns; the exclusions are applied to them afterwards. */
const TARGET_PAGE_SIZE = 100;

type LocationTargetPickerProps = Omit<
  SearchableComboboxProps,
  "options" | "loading" | "onSearchChange"
> & {
  scope?: LocationScope;
  /**
   * Places that cannot be chosen, nor anything inside them: a moved place cannot go
   * into its own subtree.
   */
  excludeSubtreeOf?: readonly string[];
  /**
   * Places that cannot be chosen while what stands inside them can: an archived place,
   * whose inner places stay active.
   */
  excludePlaces?: readonly string[];
};

/**
 * Whether `path` is `inside` or a place below it. Names are unique within a parent, so
 * a full path names one place.
 */
export function isInsidePath(path: string | null | undefined, inside: string) {
  return (
    !!path &&
    (path === inside || path.startsWith(`${inside}${LOCATION_PATH_SEPARATOR}`))
  );
}

/**
 * A destination for a location or its records, searched on the server. Excluded
 * subtrees are taken out of the answer by path, without loading the tree; virtual
 * counterparts are never offered.
 */
export function LocationTargetPicker({
  scope = {},
  excludeSubtreeOf = [],
  excludePlaces = [],
  value,
  ...rest
}: LocationTargetPickerProps) {
  const [search, setSearch] = useState("");
  const atPartner = useAtPartnerName();
  const typed = search.trim();
  const debounced = useDebounce(typed, 300);
  const list = useLocationSearch(scope, debounced, {
    limit: TARGET_PAGE_SIZE,
  });
  const excluded = useLocationsById(excludeSubtreeOf);
  const chosen = useLocationsById(value ? [value] : []);

  const excludedPaths = excludeSubtreeOf.map(
    (id) => excluded.byId.get(id)?.full_path ?? "",
  );
  const offered = (row: StorageLocationSummary) =>
    !excludeSubtreeOf.includes(row.id) &&
    !excludePlaces.includes(row.id) &&
    !isVirtualUsage(row.usage) &&
    !excludedPaths.some((path) => path && isInsidePath(row.full_path, path));

  // A failed read of the excluded places is a failed search: without their paths the
  // picker would offer destinations the move is refused for.
  const failed = list.isError || excluded.isError;
  const rows = failed ? [] : (list.data?.items ?? []).filter(offered);
  const options = rows.map((row) => locationOption(row, atPartner));
  const held = chosen.byId.get(value ?? "");
  // The chosen place leads the list while nothing is typed, so the field can name it
  // even when it is not on this page.
  if (held && !typed && !rows.some((row) => row.id === held.id)) {
    options.unshift(locationOption(held, atPartner));
  }

  return (
    <SearchableCombobox
      {...rest}
      value={value}
      options={options}
      loading={list.isLoading || typed !== debounced}
      onSearchChange={setSearch}
      emptyMessage={
        failed ? (
          <LocationSearchFailed
            error={list.error ?? excluded.error}
            onRetry={() => {
              void list.refetch();
              void excluded.refetch();
            }}
          />
        ) : (
          rest.emptyMessage
        )
      }
    />
  );
}
