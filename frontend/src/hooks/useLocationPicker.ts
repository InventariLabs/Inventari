import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { storagesApi } from "@/lib/api/storages";
import { queryKeys } from "@/hooks/queries/keys";
import {
  locationScopeParams,
  useLocationsById,
  type LocationScope,
} from "@/hooks/queries/useLocations";
import { useDebounce } from "@/hooks/useDebounce";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import type { StorageLocationSummary } from "@/types";
import { LOCATION_PATH_SEPARATOR } from "@/utils/helpers";

/** Rows one lookup returns — enough to read, the search narrows the rest. */
const PICKER_PAGE_SIZE = 30;
const SEARCH_DEBOUNCE_MS = 300;

export interface LocationOption {
  id: string;
  /** The place's own name, whole — the title of its row. */
  name: string;
  /** The places above it, the caption under the name. */
  path?: string;
  /** The icon of the place's type, when it has one. */
  icon?: string;
  /** The module context the place carries — a picker that mixes module
   *  places says whose one is (`LocationCombobox` turns it into a badge). */
  contextTag?: string | null;
}

/** Names a place that stands at a partner: "Café Lipowa · at Lipowa". */
export type AtPartnerName = (place: string, partner: string) => string;

/** The `AtPartnerName` a screen prints, in the reader's language. */
export function useAtPartnerName(): AtPartnerName {
  const { t } = useTranslation("locations");
  return useCallback(
    (place: string, partner: string) =>
      t("locations:atPartnerLabel", { location: place, partner }),
    [t],
  );
}

/** A place as a picker row: its own name first, the way to it as the caption.
 *  A place at a partner says so beside its name, given `atPartner`: its goods
 *  are offered to nobody else, and a bare name would read as one's own shelf. */
export function locationOption(
  location: Pick<StorageLocationSummary, "id" | "name" | "full_path"> &
    Partial<
      Pick<
        StorageLocationSummary,
        "location_type" | "context_tag" | "at_partner_name"
      >
    >,
  atPartner?: AtPartnerName,
): LocationOption {
  const parts = (location.full_path ?? "").split(LOCATION_PATH_SEPARATOR);
  const above = parts.length > 1 ? parts.slice(0, -1) : [];
  return {
    id: location.id,
    name:
      location.at_partner_name && atPartner
        ? atPartner(location.name, location.at_partner_name)
        : location.name,
    path: above.length > 0 ? above.join(LOCATION_PATH_SEPARATOR) : undefined,
    icon: location.location_type?.icon || undefined,
    contextTag: location.context_tag,
  };
}

/**
 * The location field of a form: the places a scope offers, looked up on the
 * server by name, code or path as the reader types. The list is one page,
 * never the catalogue, so an organization with two thousand shelves finds the
 * last of them the same way as the first.
 *
 * A place already chosen may not be on that page; it is read on its own so the
 * field can name it. `keepId` places stay selectable whatever the scope says
 * (opening a record never blanks the place it stands in).
 */
export function useLocationPicker(
  scope: LocationScope,
  selectedId?: string | null,
  options?: { enabled?: boolean },
) {
  const showModuleData = useShowModuleData();
  const atPartner = useAtPartnerName();
  const [search, setSearch] = useState("");
  const typed = search.trim();
  const debounced = useDebounce(typed, SEARCH_DEBOUNCE_MS);
  const params = {
    ...locationScopeParams(scope, showModuleData),
    q: debounced || undefined,
    limit: PICKER_PAGE_SIZE,
  };
  const list = useQuery({
    queryKey: [...queryKeys.storages.all, "picker", params],
    queryFn: () => storagesApi.getPage(params),
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
  });
  const listed = list.data?.items;
  const onPage = listed?.some((row) => row.id === selectedId) ?? false;
  const named = useLocationsById(!selectedId || onPage ? [] : [selectedId]);
  const selected = named.byId.get(selectedId ?? "");

  const rows: LocationOption[] = (listed ?? []).map((row) =>
    locationOption(row, atPartner),
  );
  // The chosen place leads the list while nothing is typed, so the field can
  // name it. Under a typed query it would be an answer to nothing.
  const pinned =
    !onPage && !search && selected ? [locationOption(selected, atPartner)] : [];

  return {
    options: [...pinned, ...rows],
    setSearch,
    // Typed text the server has not been asked about yet is also "on its
    // way": the rows on screen answer the previous query.
    loading: list.isLoading || typed !== debounced,
    /** Set only when the read failed — a failed list says nothing about
     *  whether there are places. */
    error: list.isError ? list.error : null,
    retry: () => void list.refetch(),
    /** How many places match in all; `undefined` until the list answers. */
    total: list.data?.total,
  };
}
