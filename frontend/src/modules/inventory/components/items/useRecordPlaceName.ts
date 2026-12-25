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
 * The words for where a record stands. `short` names the place without the
 * road to it, for a row with one line to spare — unless another place on
 * screen has the same name, where only the road tells them apart.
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
    // The places have not arrived yet: a record is not "Unknown" for as long
    // as the list that names it is still on its way.
    if (!storages) return "";
    const storage = storages.find((s) => s.id === storageId);
    if (!storage) return unknown;
    // A record in a system place is named by what happened to its stock: a
    // disposed one is a loss, not something somebody consumed.
    if (isVirtualUsage(storage.usage)) {
      return virtualUsageLabel(t, storage.usage ?? "");
    }

    // The whole path, as on the desktop row: two places of one name are told
    // apart by what holds them.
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
