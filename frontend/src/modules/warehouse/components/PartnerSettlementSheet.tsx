import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { InlineQueryError } from "@/components/ui/QueryResult";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { queryKeys } from "@/hooks/queries/keys";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import { stockQuantsApi, useOrganizationCurrency } from "@/module-sdk";
import { useAppMutation } from "@/lib/api/mutationFactory";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import {
  currencySymbol,
  decimalForInput,
  formatDecimalQty,
  formatMoney,
  typedDecimal,
  typedNumber,
  typedNumberError,
} from "@/utils/formatters";
import { totalAmounts } from "@/utils/money";
import {
  partnerSettlementsApi,
  type PartnerSettlementCreate,
} from "@/modules/warehouse/api/partnerSettlements";
import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";

type Mode = "left" | "sold";

interface PartnerSettlementSheetProps {
  partnerId: string;
  partnerName: string;
  places: SlotDataMap["partner_goods_extra"]["places"];
  /** The currency the next settlement is written in, when a module keeps the books. */
  settlementCurrency?: string | null;
  /** The last exchange rate used for that currency; empty until one is given. */
  settlementRate?: string | null;
  onClose: () => void;
}

/**
 * A typed exchange rate as the server reads it: positive, up to eight decimals and
 * 18 digits in all.
 */
function rateFigure(value: string | undefined): string | null {
  const text = typedDecimal(value ?? "");
  if (!/^\d{1,18}(\.\d{1,8})?$/.test(text)) return null;
  if (text.replace(".", "").length > 18) return null;
  return Number(text) > 0 ? text : null;
}

interface ProductAtPlace {
  id: string;
  name: string;
  uom: string | null;
  onHand: number;
  /**
   * In a batch that may not leave (held or past its date), and not counted in
   * `onHand`.
   */
  heldBack: number;
}

/** Enough rows for any one partner's shelf; the read is not paged further. */
const PLACE_PAGE = 500;

/**
 * What the records hold at the place and below it, per product, in a batch that
 * may leave. Only places at this partner count: a shelf below that stands at
 * another partner holds that partner's goods, and the server settles without
 * it.
 */
function useProductsAtPlace(placeId: string, partnerPlaces: Set<string>) {
  const query = useQuery({
    queryKey: queryKeys.stockQuants.list({
      location_id: placeId,
      limit: PLACE_PAGE,
    }),
    queryFn: () =>
      stockQuantsApi.list({ location_id: placeId, limit: PLACE_PAGE }),
  });
  const products = useMemo(() => {
    const byId = new Map<string, ProductAtPlace>();
    // A failed or pending read lists nothing; the sheet says which it is.
    if (query.isError || !query.data) return [];
    for (const row of query.data.items) {
      if (!partnerPlaces.has(row.location_id)) continue;
      const held = !!row.lot_status && row.lot_status !== "active";
      const known = byId.get(row.product_template_id);
      byId.set(row.product_template_id, {
        id: row.product_template_id,
        name: row.product_name ?? "—",
        uom: row.uom_symbol ?? null,
        onHand: (known?.onHand ?? 0) + (held ? 0 : Number(row.quantity)),
        heldBack: (known?.heldBack ?? 0) + (held ? Number(row.quantity) : 0),
      });
    }
    return [...byId.values()].filter((product) => product.onHand > 0);
  }, [query.data, query.isError, partnerPlaces]);
  return { query, products };
}

/** How many of the product the entry says sold; null while it names no sale. */
function soldQuantity(
  product: ProductAtPlace,
  mode: Mode,
  entered: string | undefined,
): number | null {
  const typed = (entered ?? "").trim();
  const value = typed === "" ? Number.NaN : Number(typedDecimal(typed));
  if (!(value >= 0 && value <= product.onHand)) return null;
  return mode === "sold" ? value : product.onHand - value;
}

/**
 * What the records hold of the product and, when the reader enters what is
 * left, what that leaves sold, so the sale is seen before it is booked. A
 * figure past the records shows no sale, as the server refuses it. A batch held
 * or past its date is named beside the figure, not in it: the settlement cannot
 * sell it.
 */
function recordLine(
  t: TFunction,
  product: ProductAtPlace,
  left: string | undefined,
): string {
  const amount = (value: number) =>
    formatQuantityLocalized(t, formatDecimalQty(value), product.uom);
  const onRecord =
    product.heldBack > 0
      ? t("warehouse:partnerSettlement.onRecordHeldBack", {
          quantity: amount(product.onHand),
          held: amount(product.heldBack),
        })
      : t("warehouse:partnerSettlement.onRecord", {
          quantity: amount(product.onHand),
        });
  const sold = soldQuantity(product, "left", left);
  if (sold === null) return onRecord;
  return t("warehouse:partnerSettlement.onRecordSold", {
    onRecord,
    quantity: amount(sold),
  });
}

/** The net value of the priced sales entered; null while there is none. */
function pricedSalesTotal(
  products: ProductAtPlace[],
  mode: Mode,
  quantities: Record<string, string>,
  prices: Record<string, string>,
): number | null {
  const priced = products.flatMap((product) => {
    const quantity = soldQuantity(product, mode, quantities[product.id]);
    const price = (prices[product.id] ?? "").trim();
    return quantity && !Number.isNaN(typedNumber(price))
      ? [{ quantity, unit_price: typedDecimal(price), tax_rate: null }]
      : [];
  });
  return priced.length > 0 ? totalAmounts(priced).net : null;
}

/**
 * Settling with a partner: per product the reader enters what sold or what is
 * still on the shelf, and a price. The server works out the sold quantity from
 * the records, posts it as one dispatch to the partner from their place, and
 * leaves the rest there.
 */
export function PartnerSettlementSheet({
  partnerId,
  partnerName,
  places,
  settlementCurrency,
  settlementRate,
  onClose,
}: PartnerSettlementSheetProps) {
  const { t, i18n } = useTranslation(["warehouse", "common"]);
  // The currency of the dispatch this books, so a typed figure is not read as
  // another money.
  const { data: profile } = useDocumentProfile();
  const documentCurrency = useDocumentCurrency(profile?.default_currency);
  const organizationCurrency = useOrganizationCurrency();
  const currency = settlementCurrency || documentCurrency;
  // Only a module that keeps the books names a settlement currency; without one
  // the warehouse books in its own document currency and reads no rate.
  const foreign = Boolean(
    settlementCurrency && settlementCurrency !== organizationCurrency,
  );
  const [placeId, setPlaceId] = useState(places[0]?.id ?? "");
  const [mode, setMode] = useState<Mode>("left");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [rate, setRate] = useState<string | undefined>(undefined);
  const shownRate =
    rate ?? (settlementRate == null ? "" : decimalForInput(settlementRate, 8));
  const typedRate = foreign ? rateFigure(shownRate) : null;
  // One press, one key: a retry of the same press settles once.
  const press = useRef<string | null>(null);
  const partnerPlaces = useMemo(
    () => new Set(places.map((place) => place.id)),
    [places],
  );
  const { query, products } = useProductsAtPlace(placeId, partnerPlaces);

  const settle = useAppMutation(
    (body: PartnerSettlementCreate) => {
      press.current ??= crypto.randomUUID();
      return partnerSettlementsApi.settle(body, press.current);
    },
    (queryClient) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.partners.stock(partnerId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.stockQuants.all,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.documents.all });
    },
    { errorFallback: t("warehouse:partnerSettlement.failed") },
  );

  const lines = products
    .filter((product) => (quantities[product.id] ?? "").trim() !== "")
    .map((product) => ({
      product_template_id: product.id,
      [mode === "sold" ? "sold_quantity" : "left_quantity"]: typedDecimal(
        quantities[product.id] ?? "",
      ),
      unit_price: (prices[product.id] ?? "").trim()
        ? typedDecimal(prices[product.id] ?? "")
        : null,
    }));

  const unreadable = products.some(
    ({ id }) =>
      typedNumberError(quantities[id] ?? "") ||
      typedNumberError(prices[id] ?? ""),
  );

  const submit = () => {
    if (unreadable || (foreign && typedRate === null)) return;
    settle.mutate(
      {
        partner_id: partnerId,
        location_id: placeId,
        ...(typedRate ? { exchange_rate: typedRate } : {}),
        lines,
      },
      {
        onSuccess: (doc) => {
          toast.success(
            t("warehouse:partnerSettlement.settled", { number: doc.number }),
          );
          onClose();
        },
      },
    );
  };

  const total = pricedSalesTotal(products, mode, quantities, prices);
  const title = t("warehouse:partnerSettlement.title", {
    partner: partnerName,
  });
  return (
    <Sheet
      open
      onClose={onClose}
      maxWidth="md"
      zIndex="modal-nested"
      aria-label={title}
    >
      <SheetHeader title={title} onClose={onClose} />
      <SheetBody className="p-5">
        <div className="space-y-4">
          {places.length > 1 && (
            <NativeSelect
              id="partner-settlement-place"
              label={t("warehouse:partnerSettlement.place")}
              value={placeId}
              onChange={(event) => setPlaceId(event.target.value)}
              className="w-full"
            >
              {places.map((place) => (
                <option key={place.id} value={place.id}>
                  {place.fullPath ?? place.name}
                </option>
              ))}
            </NativeSelect>
          )}
          <ChoiceGroup
            label={t("warehouse:partnerSettlement.modeLabel")}
            options={[
              { id: "left", label: t("warehouse:partnerSettlement.modeLeft") },
              { id: "sold", label: t("warehouse:partnerSettlement.modeSold") },
            ]}
            value={mode}
            onChange={(id) => setMode(id as Mode)}
          />
          {query.isError ? (
            <InlineQueryError
              error={query.error}
              onRetry={() => void query.refetch()}
            />
          ) : products.length === 0 ? (
            <p className="text-sm text-on-muted">
              {query.isLoading
                ? t("common:messages.loading")
                : t("warehouse:partnerSettlement.nothingThere")}
            </p>
          ) : (
            <ul className="space-y-3">
              {products.map((product) => (
                <li key={product.id} className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                    <span className="min-w-0 break-words text-on">
                      {product.name}
                    </span>
                    <span className="shrink-0 text-xs text-on-muted">
                      {recordLine(
                        t,
                        product,
                        mode === "left" ? quantities[product.id] : undefined,
                      )}
                    </span>
                  </div>
                  <div className="field-row grid grid-cols-2 gap-2">
                    <Input
                      id={`partner-settlement-qty-${product.id}`}
                      label={
                        mode === "sold"
                          ? t("warehouse:partnerSettlement.soldQuantity")
                          : t("warehouse:partnerSettlement.leftQuantity")
                      }
                      inputMode="decimal"
                      value={quantities[product.id] ?? ""}
                      error={typedNumberError(quantities[product.id] ?? "")}
                      onChange={(event) =>
                        setQuantities({
                          ...quantities,
                          [product.id]: event.target.value,
                        })
                      }
                    />
                    <Input
                      id={`partner-settlement-price-${product.id}`}
                      label={t("warehouse:partnerSettlement.unitPrice")}
                      inputMode="decimal"
                      suffix={
                        currencySymbol(currency, i18n.language) || undefined
                      }
                      value={prices[product.id] ?? ""}
                      error={typedNumberError(prices[product.id] ?? "")}
                      onChange={(event) =>
                        setPrices({
                          ...prices,
                          [product.id]: event.target.value,
                        })
                      }
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          {foreign ? (
            <Input
              id="partner-settlement-rate"
              label={t("warehouse:partnerSettlement.rate", {
                currency: currency ?? "",
              })}
              inputMode="decimal"
              wrapperClassName="w-40"
              value={shownRate}
              error={typedNumberError(shownRate)}
              onChange={(event) => setRate(event.target.value)}
            />
          ) : null}
          {total !== null && (
            <p className="flex items-baseline justify-between gap-3 border-t border-border pt-3 text-sm text-on">
              <span>{t("warehouse:value.totalNet")}</span>
              <span className="font-semibold tabular-nums">
                {formatMoney(total, currency, i18n.language)}
              </span>
            </p>
          )}
        </div>
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            onClick={submit}
            disabled={
              lines.length === 0 ||
              settle.isPending ||
              unreadable ||
              (foreign && typedRate === null)
            }
            isLoading={settle.isPending}
          >
            {t("warehouse:partnerSettlement.submit")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
