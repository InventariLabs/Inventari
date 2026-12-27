import { useTranslation } from "react-i18next";

import type { SlotDataMap } from "@/module-sdk";

import { RentalHistorySection } from "./RentalHistorySection";

/**
 * An asset's rentals on the equipment asset's timeline tab, contributed through the
 * `asset_detail_extra` slot because modules do not import each other
 * (frontend/AGENTS.md §7).
 */
export function AssetRentalHistory({
  data,
}: {
  data: SlotDataMap["asset_detail_extra"];
}) {
  const { t } = useTranslation("rentals");

  return (
    <RentalHistorySection
      sectionLabel={`${t("history.title")} — ${data.itemName}`}
      heading={t("history.assetTitle")}
      emptyTitle={t("history.emptyAsset")}
      params={{ item_id: data.itemId }}
      viewAllTo={`/rentals/bookings?item_id=${data.itemId}`}
      showBorrower
    />
  );
}
