import { useTranslation } from "react-i18next";
import { unitLabel } from "@/lib/i18nHelpers";

/**
 * A formatted amount with the unit it is for: "9.64 per kg". An amount that is
 * only a dash, or whose unit is not known, stays as it is.
 */
export function usePerUnit(): (
  amount: string,
  symbol: string | null | undefined,
) => string {
  const { t } = useTranslation("maker");
  return (amount, symbol) => {
    const unit = unitLabel(t, symbol);
    return unit && amount !== "—"
      ? t("detail.card.unitCost", { amount, unit })
      : amount;
  };
}
