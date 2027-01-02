import { useTranslation } from "react-i18next";
import { roundHalfUp } from "@/module-sdk";
import { formatMoney } from "@/utils/formatters";
import type { Row } from "@/modules/maker/lib/runLines";

function formatSigned(
  value: number,
  currency: string | null | undefined,
  language: string,
) {
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${formatMoney(value, currency, language)}`;
}

/**
 * The estimate kept when the run closed, where it differs from the cost, and
 * what the difference came from. A run without a stored estimate shows nothing:
 * a zero would read as a perfect guess.
 */
export function LineEstimateNote({
  row,
  currency,
}: {
  row: Row;
  currency: string | null | undefined;
}) {
  const { t, i18n } = useTranslation("maker");
  if (row.estimatedUnitCost == null || row.estimatedQty == null) return null;
  // The product can land on half a grosz: round it as the server does.
  const estimated = roundHalfUp(
    Number(row.estimatedUnitCost) * Number(row.estimatedQty),
  );
  const apart = (value: number | null | undefined): value is number =>
    value != null && Math.abs(value) >= 0.005;
  const differs =
    row.lineCost === null || apart(estimated - Number(row.lineCost));
  const { priceEffect, qtyEffect } = row;
  // The estimate averages the stock's prices and the draw adds up the stock it
  // took, so the planned amount can still come out a grosz apart. That is
  // rounding, not a plan missed.
  if (
    row.lineCost !== null &&
    !apart(qtyEffect) &&
    Math.abs(estimated - Number(row.lineCost)) < 0.015
  )
    return null;
  if (!differs && !apart(priceEffect) && !apart(qtyEffect)) return null;
  const signed = (value: number) =>
    formatSigned(value, currency, i18n.language);
  return (
    <div
      className="text-xs text-on-muted mt-0.5 space-y-0.5"
      data-testid="maker-line-estimate"
    >
      {differs && (
        <div>
          {t("detail.line.estimated", {
            amount: formatMoney(estimated, currency, i18n.language),
          })}
        </div>
      )}
      {apart(priceEffect) && (
        <div data-testid="maker-line-price-effect">
          {t("detail.line.priceEffect", { amount: signed(priceEffect) })}
        </div>
      )}
      {apart(qtyEffect) && (
        <div data-testid="maker-line-qty-effect">
          {t("detail.line.qtyEffect", { amount: signed(qtyEffect) })}
        </div>
      )}
    </div>
  );
}
