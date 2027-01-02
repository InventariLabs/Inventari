import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";

import {
  Badge,
  Button,
  cn,
  Input,
  SearchableCombobox,
  typedNumberError,
  unitLabel,
  useHasPermission,
  useOrganizationCurrency,
  FIELD_LABEL_CLASS,
  formatQuantityLocalized,
} from "@/module-sdk";

import { usePricedLines } from "../hooks/usePricedLines";
import { useProductSearch } from "../hooks/useSales";
import {
  emptyLine,
  needsFixing,
  priceInCurrency,
  type LineDraft,
} from "../lib/lines";
import { useUnitMoney } from "../lib/money";
import { KeepPrice } from "./KeepPrice";
import { LineSupply } from "./LineSupply";
import { PriceSource } from "./OrderStateBadge";

/** The desktop grid of a line, and where its last two cells sit in it. */
const COLUMNS = {
  order: {
    row: "md:grid-cols-[auto_minmax(0,2fr)_9rem_6rem_6rem_auto]",
    quantity: "md:col-start-4",
    remove: "md:col-start-6",
  },
  noDiscount: {
    row: "md:grid-cols-[auto_minmax(0,1fr)_9rem_6rem_auto]",
    quantity: "md:col-start-4",
    remove: "md:col-start-5",
  },
  unpriced: {
    row: "md:grid-cols-[auto_minmax(0,1fr)_6rem_auto]",
    quantity: "md:col-start-3",
    remove: "md:col-start-4",
  },
} as const;

/** Whether a line has a price to type or to show. */
function hasPrice(
  line: LineDraft,
  standing: boolean,
  currency: string | undefined,
): boolean {
  if (line.kind === "service") return true;
  if (!line.product) return false;
  return !standing || priceInCurrency(line.product, currency);
}

const productFieldId = (key: number) => `sales-line-product-${key}`;
const quantityFieldId = (key: number) => `sales-line-quantity-${key}`;

/** The next keystrokes are the quantity; take what the prefill holds with them. */
function focusQuantity(key: number) {
  const field = document.getElementById(quantityFieldId(key));
  if (field instanceof HTMLInputElement) {
    field.focus();
    // A pick prefills the quantity with 1; selected, so a scan's digits replace it
    // instead of making "130".
    field.select();
  }
}

/**
 * The lines of the order being typed, entered from the keyboard: choose the product (a
 * code, a name or a scan), Enter, type the quantity, Enter for the next line.
 */
export function OrderLinesEditor({
  lines,
  partnerId,
  currency,
  onChange,
  supply,
  standing = false,
  discounts = !standing,
}: {
  lines: LineDraft[];
  partnerId: string;
  /** The order's currency, so the picker resolves a price for it. */
  currency?: string;
  onChange: (lines: LineDraft[]) => void;
  /** Set where a short line can be promised: the place the order ships from. */
  supply?: { dispatchLocationId: string | null; wantedOn?: string };
  /** Lines of a standing order: a product takes the price of the day it is written. */
  standing?: boolean;
  /** Whether each line asks for a discount. */
  discounts?: boolean;
}) {
  const { t } = useTranslation("sales");
  const mayPrice = useHasPermission("sales:manage");
  const ownCurrency = useOrganizationCurrency();
  // A product's price is in the organization's currency, so an order in another one has
  // none to keep.
  const canKeep =
    mayPrice && !standing && (!currency || currency === ownCurrency);
  /** The price kept from this form for each product, by product id. */
  const [kept, setKept] = useState<Record<string, string>>({});
  const [focusKey, setFocusKey] = useState<number | null>(null);

  useEffect(() => {
    if (focusKey === null) return;
    document.getElementById(productFieldId(focusKey))?.focus();
    setFocusKey(null);
  }, [focusKey, lines]);

  // What a line was promised from was chosen for one product and quantity.
  const update = (key: number, patch: Partial<LineDraft>) =>
    onChange(
      lines.map((line) =>
        line.key === key
          ? {
              ...line,
              ...("product" in patch || "quantity" in patch
                ? { promise: undefined }
                : {}),
              ...patch,
            }
          : line,
      ),
    );

  // What is shown is read for each line's quantity; a change goes to the line as typed.
  const pricing = usePricedLines(lines, partnerId, currency);
  const shown = pricing.lines;

  // A standing order has no discounts, and until one of its lines has a price the price
  // column would only squeeze the product's name.
  const priced =
    !standing || shown.some((line) => hasPrice(line, standing, currency));
  const columns = !priced
    ? COLUMNS.unpriced
    : discounts
      ? COLUMNS.order
      : COLUMNS.noDiscount;

  const addLine = (kind: LineDraft["kind"] = "product") => {
    const fresh = emptyLine(kind);
    onChange([...lines, fresh]);
    setFocusKey(fresh.key);
  };

  return (
    <div className="flex flex-col gap-3">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {shown.map((line, index) => (
          <li
            key={line.key}
            className={cn(
              "field-row grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2 gap-y-3 rounded-lg border border-border p-3 md:gap-x-3 md:gap-y-0",
              columns.row,
            )}
          >
            <span className="col-start-1 row-start-1 mt-[1.375rem] flex h-control w-6 shrink-0 items-start text-sm text-on-muted md:col-start-1 md:row-start-1 md:h-10">
              {index + 1}
            </span>
            <div className="col-start-2 row-start-1 min-w-0 md:col-start-2 md:row-start-1">
              {line.kind === "product" ? (
                <ProductField
                  line={line}
                  partnerId={partnerId}
                  currency={currency}
                  onPick={(product) => {
                    // A price typed for another product must not pass to this one.
                    update(line.key, {
                      product,
                      unitPrice: "",
                      pricePending: false,
                    });
                  }}
                  // The scanner's next keystrokes are the quantity: the pick moves the
                  // focus there once the panel is gone, and the panel's own focus
                  // return is skipped.
                  onAfterSelect={() => focusQuantity(line.key)}
                />
              ) : (
                <Input
                  id={productFieldId(line.key)}
                  label={t("lines.serviceName")}
                  value={line.name}
                  onChange={(event) =>
                    update(line.key, { name: event.target.value })
                  }
                />
              )}
            </div>
            {/* One field per row on a phone, so each starts where the product does. */}
            <div className="field-row col-span-2 col-start-2 row-start-2 grid grid-cols-1 gap-2 md:contents">
              <div
                className={cn(
                  "min-w-0 md:col-start-3 md:row-start-1",
                  // Holds the column on a wide screen; on a phone an empty cell would
                  // add a gap above the quantity.
                  !hasPrice(line, standing, currency) && "hidden md:block",
                  !priced && "md:hidden",
                )}
              >
                {line.kind === "service" ? (
                  <Input
                    label={t("lines.netPrice")}
                    inputMode="decimal"
                    suffix={currency}
                    value={line.unitPrice}
                    error={typedNumberError(line.unitPrice)}
                    onChange={(event) =>
                      update(line.key, { unitPrice: event.target.value })
                    }
                  />
                ) : line.product ? (
                  <ProductPrice
                    product={line.product}
                    line={line}
                    currency={currency}
                    standing={standing}
                    kept={Boolean(kept[line.product.id])}
                    onType={(unitPrice) => update(line.key, { unitPrice })}
                  />
                ) : null}
              </div>
              <div className={cn("min-w-0 md:row-start-1", columns.quantity)}>
                <Input
                  id={quantityFieldId(line.key)}
                  label={t("lines.quantity")}
                  inputMode="decimal"
                  suffix={unitLabel(t, line.product?.unit) || undefined}
                  value={line.quantity}
                  error={typedNumberError(line.quantity)}
                  onChange={(event) =>
                    update(line.key, { quantity: event.target.value })
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && index === lines.length - 1) {
                      event.preventDefault();
                      addLine(line.kind);
                    }
                  }}
                />
              </div>
              {!discounts ? null : (
                <div className="min-w-0 md:col-start-5 md:row-start-1">
                  <Input
                    label={t("lines.discount")}
                    inputMode="decimal"
                    value={line.discount}
                    error={typedNumberError(line.discount)}
                    onChange={(event) =>
                      update(line.key, { discount: event.target.value })
                    }
                  />
                </div>
              )}
            </div>
            <Button
              variant="ghostDanger"
              size="icon"
              className={cn(
                "col-start-3 row-start-1 mt-[1.375rem] self-start md:row-start-1",
                columns.remove,
              )}
              aria-label={t("lines.removeNamed", {
                name: line.product ? line.product.name : line.name,
              })}
              disabled={lines.length === 1}
              onClick={() => onChange(lines.filter((l) => l.key !== line.key))}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
            {canKeep &&
            line.product &&
            (kept[line.product.id] ||
              !priceInCurrency(line.product, currency)) ? (
              <KeepPrice
                product={line.product}
                typed={line.unitPrice}
                partnerId={partnerId}
                kept={kept[line.product.id]}
                onKept={(productId, price) =>
                  setKept((current) => ({ ...current, [productId]: price }))
                }
              />
            ) : null}
            {supply && line.kind === "product" && line.product ? (
              <div className="col-span-full">
                <LineSupply
                  line={line}
                  dispatchLocationId={supply.dispatchLocationId}
                  partnerId={partnerId}
                  wantedOn={supply.wantedOn}
                  onChange={(patch) => update(line.key, patch)}
                />
              </div>
            ) : null}
            {line.written !== undefined ? <FromMessage line={line} /> : null}
          </li>
        ))}
      </ul>
      {pricing.failed ? (
        <p role="alert" className="m-0 text-sm text-on-danger">
          {t("new.pricesFailed")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => addLine("product")}>
          <Plus className="mr-1.5 h-4 w-4" />
          {t("lines.addProduct")}
        </Button>
        <Button variant="outline" onClick={() => addLine("service")}>
          <Plus className="mr-1.5 h-4 w-4" />
          {t("lines.addService")}
        </Button>
      </div>
    </div>
  );
}

/** A product's price: shown where it is known, a field to type it in where it is not. */
function ProductPrice({
  product,
  line,
  currency,
  standing,
  kept,
  onType,
}: {
  product: NonNullable<LineDraft["product"]>;
  line: LineDraft;
  currency?: string;
  standing: boolean;
  /** Its price was kept from this form, so the field needs no hint. */
  kept: boolean;
  onType: (unitPrice: string) => void;
}) {
  const { t } = useTranslation("sales");
  const money = useUnitMoney();
  const known = priceInCurrency(product, currency);
  if (known ? product.price === null : standing) return null;

  const hint = () => {
    if (kept) return undefined;
    if (product.quoted)
      return t("lines.priceIfEmpty", {
        price: money(product.quoted, currency),
      });
    return t(line.pricePending ? "lines.priceOptional" : "lines.needsPrice");
  };
  return (
    <div className="space-y-1.5">
      {known ? (
        <>
          <span className={FIELD_LABEL_CLASS}>{t("lines.netPrice")}</span>
          <span className="flex h-control items-center text-sm tabular-nums text-on md:h-10">
            {money(product.price, currency)}
          </span>
        </>
      ) : (
        <Input
          label={t("lines.netPrice")}
          description={hint()}
          inputMode="decimal"
          suffix={currency}
          value={line.unitPrice}
          error={typedNumberError(line.unitPrice)}
          onChange={(event) => onType(event.target.value)}
        />
      )}
      <PriceOrigin product={product} />
    </div>
  );
}

/** The price list, quantity step or other source the shown price comes from. */
function PriceOrigin({
  product,
}: {
  product: NonNullable<LineDraft["product"]>;
}) {
  const { t } = useTranslation("sales");
  const { origin } = product;
  if (!origin) return null;
  return (
    <p data-field-note className="m-0 text-xs break-words text-on-muted">
      <PriceSource source={origin.source} name={origin.name} />
      {origin.from
        ? ` · ${t("incoming.priceFrom", {
            quantity: formatQuantityLocalized(t, origin.from, product.unit),
          })}`
        : null}
    </p>
  );
}

/** What the message said on a drafted line, and what the line still lacks. */
function FromMessage({ line }: { line: LineDraft }) {
  const { t } = useTranslation("sales");
  return (
    <p className="col-span-full m-0 flex w-full flex-wrap items-center gap-2 text-sm text-on-muted">
      <span className="min-w-0 break-words">
        {t("lines.written", { written: line.written })}
      </span>
      {needsFixing(line) ? (
        <Badge variant="warning">
          {line.product ? t("lines.noQuantity") : t("lines.unmatched")}
        </Badge>
      ) : null}
    </p>
  );
}

function ProductField({
  line,
  partnerId,
  currency,
  onPick,
  onAfterSelect,
}: {
  line: LineDraft;
  partnerId: string;
  currency?: string;
  onPick: (product: LineDraft["product"]) => void;
  onAfterSelect: () => void;
}) {
  const { t } = useTranslation("sales");
  const money = useUnitMoney();
  const [query, setQuery] = useState("");
  const hits = useProductSearch(query, partnerId || undefined, currency);
  const known = useRef(new Map<string, NonNullable<LineDraft["product"]>>());
  if (line.product) known.current.set(line.product.id, line.product);
  for (const hit of hits.data?.items ?? [])
    known.current.set(hit.id, {
      id: hit.id,
      name: hit.name,
      price: hit.price,
      price_source: hit.price_source,
      unit: hit.unit,
      priceCurrency: currency ?? "",
    });

  const options = (hits.data?.items ?? []).map((hit) => ({
    id: hit.id,
    name: hit.name,
    path: [hit.sku, hit.price ? money(hit.price, currency) : null]
      .filter(Boolean)
      .join(" · "),
  }));
  const chosen = line.product
    ? [{ id: line.product.id, name: line.product.name }]
    : [];
  return (
    <SearchableCombobox
      id={productFieldId(line.key)}
      label={t("lines.product")}
      options={options.length > 0 || query ? options : chosen}
      value={line.product?.id ?? ""}
      onChange={(id) => onPick(known.current.get(id) ?? null)}
      onAfterSelect={onAfterSelect}
      onSearchChange={setQuery}
      loading={hits.isFetching}
      placeholder={t("lines.chooseProduct")}
      searchPlaceholder={t("lines.searchProduct")}
      emptyMessage={
        !query.trim()
          ? t("lines.typeToSearch")
          : hits.isError
            ? t("lines.searchFailed")
            : t("lines.noProduct")
      }
      title={t("lines.product")}
    />
  );
}
