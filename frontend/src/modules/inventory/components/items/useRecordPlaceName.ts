import { useTranslation } from "react-i18next";
import {
  isVirtualUsage,
  virtualUsageLabel,
} from "@/modules/shared/lib/storageUsage";
import { useAtPartnerName } from "@/module-sdk";
import {
  getStorageLocationPath,
  LOCATION_PATH_SEPARATOR,
} from "@/utils/helpers";
import type { StorageLocationSummary } from "@/types";

/**
 * The words for where a record stands. `short` drops the path, for a one-line row,
 * unless another place on screen has the same name.
 */
export function useRecordPlaceName(
  storages: StorageLocationSummary[] | undefined,
) {
  const { t } = useTranslation(["items", "common"]);
  const atPartner = useAtPartnerName();
  return (
    storageId: string | null | undefined,
    shelfLocation?: string | null,
    { short = false }: { short?: boolean } = {},
  ): string => {
    const unknown = String(
      t("unknown", { ns: "common", defaultValue: "Unknown" }),
    );
    if (!storageId) return unknown;
    // Not "Unknown" while the places are still loading.
    if (!storages) return "";
    const storage = storages.find((s) => s.id === storageId);
    if (!storage) return unknown;
    // A system place is named by what happened to the stock: disposed is a loss, not
    // consumption.
    if (isVirtualUsage(storage.usage)) {
      return virtualUsageLabel(t, storage.usage ?? "");
    }

    // The whole path, as on the desktop row: it tells same-named places apart.
    const namesake = storages.some(
      (s) => s.id !== storage.id && s.name === storage.name,
    );
    const path =
      short && !namesake
        ? [storage.name, shelfLocation]
            .filter(Boolean)
            .join(LOCATION_PATH_SEPARATOR)
        : getStorageLocationPath(storage, shelfLocation, undefined, storages);
    // A place at a partner says so: its goods are offered to nobody else.
    return storage.at_partner_name
      ? atPartner(path, storage.at_partner_name)
      : path;
  };
}
