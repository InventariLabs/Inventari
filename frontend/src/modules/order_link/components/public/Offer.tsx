import { type Ref, useState } from "react";
import { useTranslation } from "react-i18next";

import { Repeat } from "lucide-react";

import {
  Badge,
  Button,
  Card,
  categoryLabel,
  cn,
  formatQuantityLocalized,
  Input,
  unitLabel,
  formatLocale,
} from "@/module-public-sdk";

import type {
  PageBasket,
  PageContent,
  PageProduct,
} from "../../api/publicOrder";
import { formatDay, formatMoney, formatUnitMoney } from "../../lib/format";
import {
  addsTax,
  offeredLines,
  quantityProblem,
  typedFrom,
} from "../../lib/wanted";

const PROBLEMS = {
  badQuantity: "public.badQuantity",
  belowMinimum: "public.belowMinimum",
} as const;

/** From this many products on, the offer can be searched. */
const SEARCH_FROM = 8;

// A list on a narrow screen, one row of five columns on a wide one. The minimum widths
// hold each column's longest one-word heading in every language; the product names get
// the rest.
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_96px] gap-x-3 gap-y-1 lg:grid-cols-[minmax(0,2fr)_minmax(5.75rem,1fr)_minmax(7.25rem,1fr)_96px_minmax(5.75rem,1fr)]";

/** The customer's offer by category, each product with a field for its quantity. */
export function Offer({
  content,
  typed,
  priced,
  onType,
  onAsLastTime,
  headingRef,
}: {
  content: PageContent;
  typed: Record<string, string>;
  priced: PageBasket["lines"] | undefined;
  onType: (productId: string, text: string) => void;
  onAsLastTime: (quantities: Record<string, string>, note: string) => void;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const { t } = useTranslation("order_link");
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLocaleLowerCase();
  const found = content.products.filter((product) =>
    product.name.toLocaleLowerCase().includes(wanted),
  );
  const categoryKey = (product: PageProduct) =>
    `${product.category_code ?? ""}\u0000${product.category ?? ""}`;
  // A heading tells categories apart; with one there is nothing to tell.
  const headed = new Set(content.products.map(categoryKey)).size > 1;
  const groups = new Map<
    string,
    {
      code: string | null;
      name: string | null;
      products: PageProduct[];
    }
  >();
  for (const product of found) {
    const key = categoryKey(product);
    const group = groups.get(key) ?? {
      code: product.category_code,
      name: product.category,
      products: [],
    };
    group.products.push(product);
    groups.set(key, group);
  }
  const categories = [...groups.values()];
  const last = content.last_order;
  const { again } = offeredLines(last?.lines ?? [], content.products);
  const taxed = addsTax(content.products);

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="order-2 lg:order-none">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="m-0 text-sm md:text-base font-semibold"
          >
            {t("public.offer")}
          </h2>
          {taxed ? (
            <p className="m-0 text-xs text-on-muted">{t("public.offerHint")}</p>
          ) : null}
          {content.products.length ? (
            <p className="m-0 mt-1 text-sm text-on">
              {t("public.nothingChosen")}
            </p>
          ) : null}
        </div>
        <div className="order-1 flex flex-col gap-3 empty:hidden lg:order-none lg:flex-row-reverse lg:items-start">
          {last && again.length ? (
            <div className="flex flex-col gap-1 text-center lg:text-right">
              <Button
                type="button"
                variant="outline"
                leftIcon={<Repeat size={16} />}
                onClick={() => onAsLastTime(typedFrom(again), last.note ?? "")}
              >
                {t("public.asLastTime")}
              </Button>
              <span className="text-xs text-on-muted">
                {t("public.asLastTimeHint", {
                  number: last.day
                    ? `${last.number} (${t("orders.forDay", {
                        day: formatDay(last.day, formatLocale()),
                      })})`
                    : last.number,
                })}
              </span>
              <span className="break-words text-xs text-on lg:max-w-xs lg:self-end">
                {again
                  .map(
                    ({ product, quantity }) =>
                      `${formatQuantityLocalized(t, quantity, product.unit)} × ${product.name}`,
                  )
                  .join(", ")}
              </span>
            </div>
          ) : null}
          {content.products.length >= SEARCH_FROM ? (
            <Input
              type="search"
              aria-label={t("public.searchOffer")}
              placeholder={t("public.searchOffer")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          ) : null}
        </div>
      </div>
      {found.length ? (
        <div
          aria-hidden
          className={cn(
            COLUMNS,
            "hidden border-b border-border pb-1 text-xs uppercase text-on-muted lg:grid",
          )}
        >
          <span>{t("public.columns.product")}</span>
          <span className="text-right">
            {t(taxed ? "public.columns.grossPrice" : "public.columns.price")}
          </span>
          <span>{t("public.columns.availability")}</span>
          <span>{t("public.columns.quantity")}</span>
          <span className="text-right">
            {t(taxed ? "public.columns.grossValue" : "public.columns.value")}
          </span>
        </div>
      ) : null}
      {found.length === 0 ? (
        <p className="m-0 text-sm text-on-muted">
          {content.products.length
            ? t("public.noMatch")
            : t("public.noProducts")}
        </p>
      ) : null}
      {categories.map((category, index) => (
        <section
          key={category.code || `other-${index}`}
          className="flex flex-col"
        >
          {headed ? (
            <h3 className="m-0 border-b border-border pb-1 text-xs font-medium uppercase text-on-muted">
              {categoryLabel(t, category.code, category.name ?? "") ||
                t("public.otherCategory")}
            </h3>
          ) : null}
          <ul className="m-0 list-none p-0">
            {category.products.map((product) => (
              <Product
                key={product.product_id}
                product={product}
                currency={content.currency}
                taxed={taxed}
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
  taxed,
  text,
  line,
  onType,
}: {
  product: PageProduct;
  currency: string | null;
  taxed: boolean;
  text: string;
  line: PageBasket["lines"][number] | undefined;
  onType: (text: string) => void;
}) {
  const { t, i18n } = useTranslation("order_link");
  const money = (amount: string) =>
    formatMoney(amount, currency, i18n.language);
  const priceOfOne = (price: string) =>
    formatUnitMoney(price, currency, i18n.language);
  const amount = (quantity: string) =>
    formatQuantityLocalized(t, quantity, product.unit);
  const sum = (priced: PageBasket["lines"][number]) => ({
    quantity: amount(priced.quantity),
    price: priceOfOne(priced.unit_price),
    gross: money(priced.gross),
  });
  const unit = unitLabel(t, product.unit);
  const problem = quantityProblem(text, product);

  return (
    <li
      className={cn(
        COLUMNS,
        "content-start items-center border-b border-border py-3 text-sm last:border-b-0",
      )}
    >
      <div className="col-start-1 flex min-w-0 flex-col gap-0.5 lg:row-start-1">
        <span className="break-words font-semibold text-on">
          {product.name}
        </span>
        {product.min_quantity ? (
          <span className="text-xs text-on-muted">
            {t("public.minimum", { quantity: amount(product.min_quantity) })}
          </span>
        ) : null}
      </div>
      <div className="col-start-1 flex min-w-0 flex-col gap-0.5 tabular-nums lg:col-start-2 lg:row-start-1 lg:text-right">
        <span className="flex flex-wrap items-baseline gap-x-2 lg:justify-end">
          <span className="text-on">
            {unit
              ? t("public.pricePerUnit", {
                  price: priceOfOne(product.gross_price),
                  unit,
                })
              : priceOfOne(product.gross_price)}
          </span>
          {taxed ? (
            <span className="text-xs text-on-muted">
              {t("public.netPrice", {
                price: priceOfOne(product.net_price),
              })}
            </span>
          ) : null}
        </span>
        {product.breaks.map((step) => (
          <span key={step.min_quantity} className="text-xs text-on-muted">
            {t("public.fromPrice", {
              quantity: amount(step.min_quantity),
              price: priceOfOne(step.gross_price),
            })}
            {taxed
              ? ` · ${t("public.netPrice", { price: priceOfOne(step.net_price) })}`
              : null}
          </span>
        ))}
      </div>
      <div className="col-start-1 flex flex-wrap gap-1 lg:col-start-3 lg:row-start-1">
        <Badge variant={product.in_stock ? "success" : "info"}>
          {product.free_quantity !== null
            ? t("public.free", { quantity: amount(product.free_quantity) })
            : product.in_stock
              ? t("public.inStock")
              : t("public.onOrder")}
        </Badge>
        {product.available_from ? (
          <Badge variant="warning" className="whitespace-normal">
            {t("public.from", {
              day: formatDay(product.available_from, formatLocale()),
            })}
          </Badge>
        ) : null}
      </div>
      {line?.short ? (
        <span className="col-start-1 text-xs text-on-warning lg:row-start-2">
          {t("public.short")}
        </span>
      ) : null}
      <div className="col-start-2 row-span-3 row-start-1 lg:col-start-4 lg:row-span-1">
        <Input
          label={t("public.columns.quantity")}
          // On a wide screen the column's heading says it.
          labelClassName="lg:hidden"
          inputMode="decimal"
          autoComplete="off"
          aria-label={t("public.quantityOf", { name: product.name })}
          value={text}
          error={problem ? t(PROBLEMS[problem]) : undefined}
          onChange={(event) => onType(event.target.value)}
        />
      </div>
      {line ? (
        <span className="col-start-1 text-xs tabular-nums text-on-secondary lg:hidden">
          {taxed
            ? t("public.lineSum", sum(line))
            : t("public.lineSumPlain", sum(line))}
        </span>
      ) : null}
      <span className="hidden text-right tabular-nums lg:col-start-5 lg:row-start-1 lg:block">
        {line ? money(line.gross) : "—"}
      </span>
    </li>
  );
}
