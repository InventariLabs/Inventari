import { useTranslation } from "react-i18next";

import { Button, typedDecimal } from "@/module-sdk";

import { useProductSearch, useSetBasePrice } from "../hooks/useSales";
import type { LineDraft } from "../lib/lines";
import { useUnitMoney } from "../lib/money";

/** A typed price as the API takes it, or null while it is not a price. */
function priceOf(typed: string): string | null {
  const text = typedDecimal(typed);
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? text : null;
}

/**
 * Offers the price typed on a line as the product's own, where it has none.
 *
 * The draft cannot tell: a line copied from the last order or looked up for another
 * currency carries no price either. So the product is looked up again in the
 * organization's currency, and the save names no version, so the server refuses it when
 * a price exists after all.
 */
export function KeepPrice({
  product,
  typed,
  partnerId,
  kept,
  onKept,
}: {
  product: NonNullable<LineDraft["product"]>;
  typed: string;
  partnerId: string;
  /** The price already kept for this product from the open form. */
  kept?: string;
  onKept: (productId: string, price: string) => void;
}) {
  const { t } = useTranslation("sales");
  const money = useUnitMoney();
  const save = useSetBasePrice();
  const price = priceOf(typed);
  const found = useProductSearch(
    price && !kept ? product.name : "",
    partnerId || undefined,
  );

  if (kept) {
    return (
      <p
        role="status"
        className="col-span-full m-0 text-sm md:py-2 text-on-muted"
      >
        {t("lines.keptPrice", { price: money(kept), name: product.name })}
      </p>
    );
  }
  const hit = found.data?.items.find((item) => item.id === product.id);
  if (!price || !hit || hit.price !== null) return null;
  return (
    <div className="col-span-full md:py-2">
      <Button
        variant="outline"
        size="contentSm"
        className="min-h-control-sm max-w-full py-1.5 text-left whitespace-normal [overflow-wrap:anywhere] md:min-h-8"
        disabled={save.isPending}
        onClick={() =>
          save.mutate(
            { productId: product.id, price },
            { onSuccess: () => onKept(product.id, price) },
          )
        }
      >
        {t("lines.keepPrice", { price: money(price), name: product.name })}
      </Button>
    </div>
  );
}
