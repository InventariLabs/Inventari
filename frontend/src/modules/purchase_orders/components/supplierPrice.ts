import type { PartnerPricelist } from "../api/pricelist";
import type { POLineInput } from "./POLinesSection";

/**
 * The supplier's price for a line: the cheapest of the offers in the order's
 * currency and the line's unit whose minimum the quantity reaches.
 */
function offeredPrice(
  line: POLineInput,
  offers: PartnerPricelist[],
  currency: string | null,
): string | null {
  const prices = offers
    .filter(
      (offer) =>
        offer.product_template_id === line.product_template_id &&
        offer.currency === currency &&
        (offer.uom_id ?? line.uom_id) === line.uom_id &&
        Number(offer.min_quantity ?? 0) <= line.quantity_ordered,
    )
    .map((offer) => Number(offer.unit_price));
  return prices.length ? String(Math.min(...prices)) : null;
}

/**
 * Restates the price of every line the app priced and the reader has left
 * alone: the chosen supplier's offer, else what the product last cost where the
 * order is in the organization's currency, else nothing. Returns the same array
 * when no line changes.
 */
export function proposePrices(
  lines: POLineInput[],
  offers: PartnerPricelist[] | undefined,
  currency: string | null,
  organizationCurrency: string | null | undefined,
): POLineInput[] {
  let changed = false;
  const next = lines.map((line) => {
    if (
      line.proposed_price === undefined ||
      line.unit_price !== line.proposed_price
    )
      return line;
    const recorded =
      currency === (organizationCurrency ?? null) ? line.recorded_price : "";
    const price = offeredPrice(line, offers ?? [], currency) ?? recorded ?? "";
    if (price === line.unit_price) return line;
    changed = true;
    return { ...line, unit_price: price, proposed_price: price };
  });
  return changed ? next : lines;
}
