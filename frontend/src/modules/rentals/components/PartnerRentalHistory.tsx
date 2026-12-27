import { useTranslation } from "react-i18next";

import type { SlotDataMap } from "@/module-sdk";

import { RentalHistorySection } from "./RentalHistorySection";

/**
 * A partner's rentals, contributed to the partner page through the `partner_tab` slot
 * because modules do not import each other (frontend/AGENTS.md §7).
 */
export function PartnerRentalHistory({
  data,
}: {
  data: SlotDataMap["partner_tab"];
}) {
  const { t } = useTranslation("rentals");
  const { partner } = data;

  return (
    <RentalHistorySection
      sectionLabel={`${t("history.title")} — ${partner.name}`}
      heading={t("history.partnerTitle")}
      emptyTitle={t("history.emptyPartner")}
      params={{ partner_id: partner.id }}
      viewAllTo={`/rentals/bookings?partner_id=${partner.id}`}
    />
  );
}
