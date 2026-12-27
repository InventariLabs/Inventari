import { useTranslation } from "react-i18next";
import { formatMoney } from "@/utils/formatters";
import type { Partner } from "@/types";

/**
 * A partner's turnover text, from the list item.
 *
 * The API tells three cases apart: a single-currency total (`turnover_currency`),
 * documents that carry no value (a zero total with no currency, which `formatMoney`
 * would print with a "?" for an unknown currency), and a mix of currencies (no total).
 * Null means nothing to show: a column or a tile prints a dash, a row leaves it out.
 */
export function usePartnerTurnover() {
  const { t, i18n } = useTranslation("partners");
  const lang = i18n.language?.substring(0, 2) ?? "en";
  return (partner: Partner): string | null => {
    if (partner.total_amount != null) {
      if (!partner.turnover_currency && Number(partner.total_amount) === 0) {
        return null;
      }
      return formatMoney(
        partner.total_amount,
        partner.turnover_currency ?? undefined,
        lang,
      );
    }
    return partner.document_count != null && partner.document_count > 0
      ? t("stats.multipleCurrencies")
      : null;
  };
}
