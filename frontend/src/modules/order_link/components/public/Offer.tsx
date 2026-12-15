import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Card, formatQuantityLocale, Input } from "@/module-public-sdk";

import type {
  PageBasket,
  PageContent,
  PageProduct,
} from "../../api/publicOrder";
import { formatMoney } from "../../lib/format";
import { quantityProblem } from "../../lib/wanted";

const PROBLEMS = {
  badQuantity: "public.badQuantity",
  belowMinimum: "public.belowMinimum",
} as const;

/** From this many products on, the offer can be searched. */
const SEARCH_FROM = 8;

/** The customer's offer by category, each product with a field for its quantity. */
export function Offer({
  content,
  typed,
  priced,
  onType,
  onAsLastTime,
}: {
  content: PageContent;
  typed: Record<string, string>;
  priced: PageBasket["lines"] | undefined;
  onType: (productId: string, text: string) => void;
  onAsLastTime: (quantities: Record<string, string>) => void;
}) {
  const { t } = useTranslation("order_link");
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLocaleLowerCase();
  const found = content.products.filter((product) =>
    product.name.toLocaleLowerCase().includes(wanted),
  );
  const categories = [...new Set(found.map((product) => product.category))];
  const last = content.last_order;
  const offered = new Set(content.products.map((p) => p.product_id));
  const again =
    last?.lines.filter((line) => offered.has(line.product_id)) ?? [];

  return (
    <Card className="flex flex-col gap-3 p-4">
      {last && again.length ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              onAsLastTime(
                Object.fromEntries(
                  again.map((line) => [
                    line.product_id,
                    String(Number(line.quantity)),
                  ]),
                ),
              )
            }
          >
            {t("public.asLastTime")}
          </Button>
          <span className="text-xs text-on-muted">
            {t("public.asLastTimeHint", { number: last.number })}
          </span>
        </div>
      ) : null}
      <div>
        <h2 className="m-0 text-base font-semibold">{t("public.offer")}</h2>
        <p className="m-0 text-xs text-on-muted">{t("public.offerHint")}</p>
      </div>
      {content.products.length >= SEARCH_FROM ? (
        <Input
          type="search"
          aria-label={t("public.searchOffer")}
          placeholder={t("public.searchOffer")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      ) : null}
      {found.length === 0 ? (
        <p className="m-0 text-sm text-on-muted">
          {content.products.length
            ? t("public.noMatch")
            : t("public.noProducts")}
        </p>
      ) : null}
      {categories.map((category) => (
        <section key={category ?? ""} className="flex flex-col">
          <h3 className="m-0 border-b border-border pb-1 text-sm font-semibold text-on-secondary">
            {category ?? t("public.otherCategory")}
          </h3>
          <ul className="m-0 list-none p-0">
            {found
              .filter((product) => product.category === category)
              .map((product) => (
                <Product
                  key={product.product_id}
                  product={product}
                  currency={content.currency}
                  text={typed[product.product_id] ?? ""}
                  line={priced?.find(
                    (line) => line.product_id === product.product_id,
                  )}
                  onType={(text) => onType(product.product_id, text)}
                />
              ))}
          </ul>
        </section>
      ))}
    </Card>
  );
}

function Product({
  product,
  currency,
  text,
  line,
  onType,
}: {
  product: PageProduct;
  currency: string | null;
  text: string;
  line: PageBasket["lines"][number] | undefined;
  onType: (text: string) => void;
}) {
  const { t, i18n } = useTranslation("order_link");
  const money = (amount: string) =>
    formatMoney(amount, currency, i18n.language);
  const amount = (quantity: string) =>
    [formatQuantityLocale(quantity, 3, i18n.language), product.unit]
      .filter(Boolean)
      .join(" ");
  const problem = quantityProblem(text, product);

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_96px] items-start gap-3 border-b border-border py-3 last:border-b-0">
      <div className="flex min-w-0 flex-col gap-0.5 text-sm">
        <span className="break-words font-semibold text-on">
          {product.name}
        </span>
        <span className="text-on tabular-nums">
          {product.unit
            ? t("public.pricePerUnit", {
                price: money(product.net_price),
                unit: product.unit,
              })
            : money(product.net_price)}
        </span>
        {product.breaks.map((step) => (
          <span key={step.min_quantity} className="text-xs text-on-muted">
            {t("public.fromPrice", {
              quantity: amount(step.min_quantity),
              price: money(step.net_price),
            })}
          </span>
        ))}
        {product.min_quantity ? (
          <span className="text-xs text-on-muted">
            {t("public.minimum", { quantity: amount(product.min_quantity) })}
          </span>
        ) : null}
        <span
          className={
            product.in_stock
              ? "text-xs text-on-success"
              : "text-xs text-on-secondary"
          }
        >
          {product.free_quantity !== null
            ? t("public.free", { quantity: amount(product.free_quantity) })
            : product.in_stock
              ? t("public.inStock")
              : t("public.onOrder")}
        </span>
        {line?.short ? (
          <span className="text-xs text-on-warning">{t("public.short")}</span>
        ) : null}
        {line ? (
          <span className="text-xs text-on-secondary tabular-nums">
            {t("public.lineSum", {
              quantity: amount(line.quantity),
              price: money(line.unit_price),
              net: money(line.net),
            })}
          </span>
        ) : null}
      </div>
      <Input
        inputMode="decimal"
        autoComplete="off"
        aria-label={t("public.quantityOf", { name: product.name })}
        value={text}
        error={problem ? t(PROBLEMS[problem]) : undefined}
        onChange={(event) => onType(event.target.value)}
      />
    </li>
  );
}
