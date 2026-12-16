import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";

import { Badge, Button, Input, SearchableCombobox } from "@/module-sdk";

import { useProductSearch } from "../hooks/useSales";
import {
  emptyLine,
  needsFixing,
  priceInCurrency,
  type LineDraft,
} from "../lib/lines";
import { useMoney } from "../lib/money";
import { LineSupply } from "./LineSupply";

const productFieldId = (key: number) => `sales-line-product-${key}`;
const quantityFieldId = (key: number) => `sales-line-quantity-${key}`;

/** The next keystrokes are the quantity; take what the prefill holds with them. */
function focusQuantity(key: number) {
  const field = document.getElementById(quantityFieldId(key));
  if (field instanceof HTMLInputElement) {
    field.focus();
    // A pick prefills the quantity with 1. Selecting it means a scan's digits
    // replace it, rather than landing after it as "130".
    field.select();
  }
}

/**
 * The lines of the order being typed, entered from the keyboard: choose the
 * product (a code, a name or a scan), Enter takes the quantity, type it, Enter
 * for the next line.
 */
export function OrderLinesEditor({
  lines,
  partnerId,
  currency,
  onChange,
  supply,
  standing = false,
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
}) {
  const { t } = useTranslation("sales");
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

  const addLine = (kind: LineDraft["kind"] = "product") => {
    const fresh = emptyLine(kind);
    onChange([...lines, fresh]);
    setFocusKey(fresh.key);
  };

  return (
    <div className="flex flex-col gap-3">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {lines.map((line, index) => (
          <li
            key={line.key}
            className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3"
          >
            <span className="w-6 pb-2 text-sm text-on-muted">{index + 1}</span>
            <div className="min-w-0 flex-[2_1_240px]">
              {line.kind === "product" ? (
                <ProductField
                  line={line}
                  partnerId={partnerId}
                  currency={currency}
                  onPick={(product) => {
                    // A price typed for the product picked before belongs to it,
                    // not to the one picked now.
                    update(line.key, {
                      product,
                      unitPrice: "",
                      pricePending: false,
                    });
                  }}
                  // The scanner's next keystrokes are the quantity. The pick
                  // hands the focus there once the panel is gone, and the
                  // panel's own hand-back is skipped so nothing takes it back.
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
            {line.kind === "service" ? (
              <div className="w-28">
                <Input
                  label={t("lines.netPrice")}
                  inputMode="decimal"
                  value={line.unitPrice}
                  onChange={(event) =>
                    update(line.key, { unitPrice: event.target.value })
                  }
                />
              </div>
            ) : null}
            {!standing &&
            line.kind === "product" &&
            line.product &&
            !priceInCurrency(line.product, currency) ? (
              <div className="w-36">
                <Input
                  label={t("lines.netPrice")}
                  description={
                    line.pricePending
                      ? t("lines.priceOptional")
                      : t("lines.needsPrice")
                  }
                  inputMode="decimal"
                  value={line.unitPrice}
                  onChange={(event) =>
                    update(line.key, { unitPrice: event.target.value })
                  }
                />
              </div>
            ) : null}
            <div className="w-24">
              <Input
                id={quantityFieldId(line.key)}
                label={t("lines.quantity")}
                inputMode="decimal"
                value={line.quantity}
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
            {standing ? null : (
              <div className="w-24">
                <Input
                  label={t("lines.discount")}
                  inputMode="decimal"
                  value={line.discount}
                  onChange={(event) =>
                    update(line.key, { discount: event.target.value })
                  }
                />
              </div>
            )}
            <Button
              variant="ghostDanger"
              aria-label={t("lines.removeNamed", {
                name: line.product ? line.product.name : line.name,
              })}
              disabled={lines.length === 1}
              onClick={() => onChange(lines.filter((l) => l.key !== line.key))}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
            {supply && line.kind === "product" && line.product ? (
              <LineSupply
                line={line}
                dispatchLocationId={supply.dispatchLocationId}
                partnerId={partnerId}
                wantedOn={supply.wantedOn}
                onChange={(patch) => update(line.key, patch)}
              />
            ) : null}
            {line.written !== undefined ? <FromMessage line={line} /> : null}
          </li>
        ))}
      </ul>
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

/** What the message said on a drafted line, and what the line still lacks. */
function FromMessage({ line }: { line: LineDraft }) {
  const { t } = useTranslation("sales");
  return (
    <p className="m-0 flex w-full flex-wrap items-center gap-2 text-sm text-on-muted">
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
  const money = useMoney();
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
