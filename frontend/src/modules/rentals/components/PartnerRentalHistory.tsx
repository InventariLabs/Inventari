import { useTranslation } from "react-i18next";

import type { SlotDataMap } from "@/module-sdk";

import { RentalHistorySection } from "./RentalHistorySection";

/**
 * A partner's rentals — the rentals module's tab on the partner page.
 *
 * A slot, not an import: the partner page belongs to Partners and the
 * bookings belong to Rentals, and modules do not reach into each other
 * (frontend/AGENTS.md §7). The page renders `partner_tab` and this is the
 * rentals module's contribution to it.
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
