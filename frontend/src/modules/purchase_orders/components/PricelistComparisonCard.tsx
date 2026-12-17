import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@/components/ui/Card";
import { TableOrCards } from "@/module-sdk";
import { UnitPriceText } from "@/modules/shared/components/UnitPrice";
import { ProductCombobox } from "@/components/ui/ProductCombobox";
import type { CatalogueSearchResult } from "@/modules/warehouse/moduleApi";
import type { PartnerPricelist } from "../api/pricelist";
import { minQuantityText, validityText } from "./priceListText";

interface PricelistComparisonCardProps {
  /** The product being compared, once one is picked. */
  compareProduct: CatalogueSearchResult | null;
  entries: PartnerPricelist[];
  /** Supplier names by partner id; an id with no name prints as the id. */
  supplierNames: ReadonlyMap<string, string>;
  /**
   * Product search for the picker. The page owns the concrete API so the card
   * stays vocabulary-free.
   */
  searchProducts: (q: string) => Promise<CatalogueSearchResult[]>;
  onSelect: (product: CatalogueSearchResult) => void;
  onClear: () => void;
}

export function PricelistComparisonCard({
  compareProduct,
  entries,
  supplierNames,
  searchProducts,
  onSelect,
  onClear,
}: PricelistComparisonCardProps) {
  const { t } = useTranslation("purchase_orders");

  return (
    <Card className="p-4 sm:p-6">
      <CardContent>
        {/* Title, the control it belongs to, and what the card will show once
            it has an answer, in one block. */}
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-sm font-medium text-on">
              {t("pricelist.comparisonTitle")}
            </h2>
            <p className="mt-0.5 text-sm text-on-muted">
              {t("pricelist.comparisonSubtitle")}
            </p>
            {/* the picker searches product templates only, while an
                order can carry a free-text ad-hoc line. Say the limit instead
                of letting a fresh org search for the very line it just typed. */}
            <p className="mt-0.5 text-xs text-on-muted">
              {t("pricelist.comparisonCatalogOnly")}
            </p>
          </div>
          <div className="w-full sm:w-72 sm:shrink-0">
            <ProductCombobox
              label={t("pricelist.product")}
              value={compareProduct}
              onSelect={onSelect}
              onClear={onClear}
              search={searchProducts}
              placeholder={t("productPicker.search")}
            />
          </div>
        </div>
        {compareProduct && entries.length === 0 && (
          <p className="py-6 text-center text-sm text-on-muted">
            {t("pricelist.comparisonEmpty")}
          </p>
        )}
        {compareProduct && entries.length > 0 && (
          <TableOrCards
            table={<OfferTable {...{ entries, supplierNames }} />}
            cards={<OfferCards {...{ entries, supplierNames }} />}
          />
        )}
      </CardContent>
    </Card>
  );
}

type OfferListProps = Pick<
  PricelistComparisonCardProps,
  "entries" | "supplierNames"
>;

function OfferPrice({ entry }: { entry: PartnerPricelist }) {
  return (
    <UnitPriceText
      amount={entry.unit_price}
      currency={entry.currency}
      uomId={entry.uom_id}
      uomSymbol={entry.uom_symbol}
      unitClassName="text-xs font-normal text-on-muted"
    />
  );
}

/** A phone gets one card per offer: the last columns did not fit its width. */
function OfferCards({ entries, supplierNames }: OfferListProps) {
  const { t } = useTranslation("purchase_orders");
  return (
    <ul className="divide-y divide-surface-inset/60 text-sm">
      {entries.map((entry) => (
        <li key={entry.id} className="space-y-1 py-3">
          <div className="flex items-start justify-between gap-3">
            <p className="row-name min-w-0 flex-1">
              {supplierNames.get(entry.partner_id) ?? entry.partner_id}
            </p>
            <p className="shrink-0 font-medium">
              <OfferPrice entry={entry} />
            </p>
          </div>
          <p className="text-xs text-on-secondary">
            {minQuantityText(t, entry)}
          </p>
          <p className="text-xs text-on-secondary">{validityText(t, entry)}</p>
        </li>
      ))}
    </ul>
  );
}

function OfferTable({ entries, supplierNames }: OfferListProps) {
  const { t } = useTranslation("purchase_orders");
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-surface-inset text-left text-xs uppercase tracking-wide text-on-muted">
            <th scope="col" className="px-4 py-2">
              {t("pricelist.supplier")}
            </th>
            <th scope="col" className="px-4 py-2">
              {t("pricelist.price")}
            </th>
            {/* Without it two quantity tiers of one supplier read alike. */}
            <th scope="col" className="px-4 py-2">
              {t("pricelist.minQuantity")}
            </th>
            <th scope="col" className="px-4 py-2">
              {t("pricelist.validity")}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr
              key={entry.id}
              className="border-b border-surface-inset/60 last:border-0"
            >
              <td className="px-4 py-2">
                {supplierNames.get(entry.partner_id) ?? entry.partner_id}
              </td>
              <td className="px-4 py-2 font-medium">
                <OfferPrice entry={entry} />
              </td>
              <td className="px-4 py-2 text-on-secondary">
                {minQuantityText(t, entry)}
              </td>
              <td className="px-4 py-2 text-on-secondary">
                {validityText(t, entry)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
