import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import {
  Button,
  Card,
  Input,
  NativeSelect,
  QueryResult,
  Table,
  Th,
  buttonVariants,
  decimalForInput,
  formatDateInZone,
  formatQuantityLocale,
  formatQuantityLocalized,
  useCanWrite,
  useDebounce,
  useHasPermission,
  useOrganizationCurrency,
  newUuid,
  typedDecimal,
  typedNumberError,
} from "@/module-sdk";

import type { Held, HeldLine } from "../api/sales";
import { useHeld, useSettle } from "../hooks/useSales";
import { useMoney, useUnitMoney } from "../lib/money";

type Typed = Record<string, string>;

/** A typed number as the server reads it, or nothing while it is not one. */
function figure(value: string | undefined): string | null {
  const text = typedDecimal(value ?? "");
  return /^\d{1,9}(\.\d{1,6})?$/.test(text) ? text : null;
}

/** A typed exchange rate as the server reads it: positive, up to eight decimals. */
function rateFigure(value: string | undefined): string | null {
  const text = typedDecimal(value ?? "");
  if (!/^\d{1,18}(\.\d{1,8})?$/.test(text)) return null;
  if (text.replace(".", "").length > 18) return null;
  return Number(text) > 0 ? text : null;
}

const pairs = (typed: Typed) =>
  Object.entries(typed).flatMap(([product, value]) => {
    const number = figure(value);
    return number === null ? [] : [`${product}:${number}`];
  });

/** A box holding text that is no number, or a sold line that has no price yet. */
function holdsBack(lines: HeldLine[], left: Typed, prices: Typed) {
  return lines.some(
    ({ product_template_id: id, sold, unit_price }) =>
      typedNumberError(left[id] ?? "") ||
      (Number(sold ?? 0) > 0 &&
        (unit_price === null || typedNumberError(prices[id] ?? ""))),
  );
}

/**
 * The goods on the partner's shelf, and settling what they sold: type what is left, and
 * the difference becomes an order with its WZ.
 */
export function GoodsAtPartner({ partnerId }: { partnerId: string }) {
  const [placeId, setPlaceId] = useState<string>();
  const [left, setLeft] = useState<Typed>({});
  const [prices, setPrices] = useState<Typed>({});
  const [rate, setRate] = useState<string | undefined>(undefined);
  const typed = useMemo(
    () => ({ left: pairs(left), price: pairs(prices) }),
    [left, prices],
  );
  const settled = useDebounce(typed, 300);
  const held = useHeld(partnerId, { location_id: placeId, ...settled });

  // A partner with no place of their own holds nothing of ours: no card.
  if (held.data && held.data.places.length === 0) return null;

  return (
    <QueryResult query={held}>
      {(data) => (
        <HeldCard
          partnerId={partnerId}
          data={data}
          upToDate={
            settled.left.join() === typed.left.join() &&
            settled.price.join() === typed.price.join() &&
            !held.isPlaceholderData
          }
          left={left}
          prices={prices}
          rate={rate}
          onPlace={(id) => {
            setPlaceId(id);
            setLeft({});
            setPrices({});
          }}
          onLeft={(product, value) =>
            setLeft((old) => ({ ...old, [product]: value }))
          }
          onPrice={(product, value) =>
            setPrices((old) => ({ ...old, [product]: value }))
          }
          onRate={setRate}
          onSettled={() => {
            setLeft({});
            setPrices({});
            setRate(undefined);
          }}
        />
      )}
    </QueryResult>
  );
}

function HeldCard({
  partnerId,
  data,
  upToDate,
  left,
  prices,
  rate,
  onPlace,
  onLeft,
  onPrice,
  onRate,
  onSettled,
}: {
  partnerId: string;
  data: Held;
  /** False while the figures shown are for an older count than the typed one. */
  upToDate: boolean;
  left: Typed;
  prices: Typed;
  rate: string | undefined;
  onPlace: (id: string) => void;
  onLeft: (product: string, value: string) => void;
  onPrice: (product: string, value: string) => void;
  onRate: (value: string) => void;
  onSettled: () => void;
}) {
  const { t } = useTranslation("sales");
  const organizationCurrency = useOrganizationCurrency();
  // Settling and bringing goods both go through the warehouse's doors.
  const canWrite = useCanWrite("warehouse");
  // The move form searches the stock, which asks for the read as well.
  const readsWarehouse = useHasPermission("warehouse:read");
  const settle = useSettle();
  // One press, one key: a retry of the same press settles once.
  const press = useRef<string | null>(null);
  const sold = data.lines.filter((line) => Number(line.sold ?? 0) > 0);
  const place = data.places.find((item) => item.id === data.location_id);
  const onRecord = (line: HeldLine) =>
    formatQuantityLocalized(t, line.on_record, line.unit);
  const foreign = Boolean(
    data.currency && data.currency !== organizationCurrency,
  );
  const shownRate =
    rate ??
    (data.exchange_rate == null ? "" : decimalForInput(data.exchange_rate, 8));
  const typedRate = foreign ? rateFigure(shownRate) : null;
  const unreadable = holdsBack(data.lines, left, prices);

  const submit = () => {
    if (!data.location_id || unreadable) return;
    if (foreign && typedRate === null) return;
    press.current ??= newUuid();
    settle.mutate(
      {
        press: press.current,
        data: {
          partner_id: partnerId,
          location_id: data.location_id,
          ...(typedRate ? { exchange_rate: typedRate } : {}),
          lines: sold.map((line) => ({
            product_template_id: line.product_template_id,
            left_quantity: figure(left[line.product_template_id]),
            unit_price: figure(prices[line.product_template_id]),
          })),
        },
      },
      {
        onSuccess: () => {
          press.current = null;
          onSettled();
          toast.success(t("held.settled"));
        },
      },
    );
  };

  return (
    <Card className="min-w-0 p-0">
      <div className="flex flex-wrap items-start justify-between gap-2 px-4 pt-4">
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-sm md:text-base font-semibold">
            {t("held.title")}
          </h2>
          <p className="m-0 text-xs text-on-muted">
            {place?.name}
            {data.last_settled_on
              ? ` · ${t("held.lastSettled", {
                  date: formatDateInZone(data.last_settled_on, undefined),
                })}`
              : null}
          </p>
        </div>
        {canWrite && readsWarehouse ? (
          <Link
            to="/warehouse/move"
            className={buttonVariants({ variant: "outline" })}
          >
            {t("held.bring")}
          </Link>
        ) : null}
      </div>
      {data.places.length > 1 ? (
        <div className="px-4 pt-3">
          <NativeSelect
            label={t("held.place")}
            value={data.location_id ?? ""}
            onChange={(event) => onPlace(event.target.value)}
          >
            {data.places.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      ) : null}
      {data.lines.length === 0 ? (
        <p className="m-0 px-4 py-3 text-sm text-on-muted">{t("held.empty")}</p>
      ) : (
        <>
          <div className="mt-2 overflow-x-auto">
            <Table caption={t("held.title")}>
              <thead>
                <tr>
                  <Th>{t("lines.product")}</Th>
                  <Th className="hidden text-right sm:table-cell">
                    {t("held.onRecord")}
                  </Th>
                  {canWrite ? (
                    <>
                      <Th className="text-right">{t("held.left")}</Th>
                      <Th className="text-right">{t("held.sold")}</Th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {data.lines.map((line) => (
                  <tr
                    key={line.product_template_id}
                    className="border-b border-border last:border-b-0"
                  >
                    <td className="px-4 py-2">
                      {line.name}
                      {/* On a phone the records' column is under the name. */}
                      <span className="block text-xs text-on-muted sm:hidden">
                        {t("held.onRecord")}: {onRecord(line)}
                      </span>
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-2 text-right tabular-nums text-on-secondary sm:table-cell">
                      {onRecord(line)}
                    </td>
                    {canWrite ? (
                      <>
                        <td className="px-2 py-2 text-right sm:px-4">
                          <Input
                            aria-label={t("held.leftOf", { name: line.name })}
                            inputMode="decimal"
                            wrapperClassName="ml-auto w-16 sm:w-20"
                            className="text-right"
                            value={left[line.product_template_id] ?? ""}
                            error={typedNumberError(
                              left[line.product_template_id] ?? "",
                            )}
                            onChange={(event) =>
                              onLeft(
                                line.product_template_id,
                                event.target.value,
                              )
                            }
                          />
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          <Sold
                            line={line}
                            currency={data.currency}
                            price={prices[line.product_template_id]}
                            onPrice={(value) =>
                              onPrice(line.product_template_id, value)
                            }
                          />
                        </td>
                      </>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
          {canWrite ? (
            <div className="flex flex-col gap-3 border-t border-border p-4">
              <HeldTotal data={data} unreadable={unreadable} />
              <p className="m-0 text-xs text-on-muted">{t("held.explain")}</p>
              <div className="flex flex-wrap items-end justify-end gap-3">
                {foreign ? (
                  <Input
                    label={t("incoming.rate", {
                      currency: data.currency ?? "",
                    })}
                    inputMode="decimal"
                    wrapperClassName="w-40"
                    value={shownRate}
                    error={typedNumberError(shownRate)}
                    onChange={(event) => onRate(event.target.value)}
                  />
                ) : null}
                <Button
                  className="self-end"
                  disabled={
                    !upToDate ||
                    sold.length === 0 ||
                    unreadable ||
                    (foreign && typedRate === null)
                  }
                  isLoading={settle.isPending}
                  onClick={submit}
                >
                  {t("held.settle")}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}

/** The sum of what sold; a dash while a line is held back, as the rest would read as less sold. */
function HeldTotal({ data, unreadable }: { data: Held; unreadable: boolean }) {
  const { t } = useTranslation("sales");
  const money = useMoney();
  return (
    <p className="m-0 flex flex-wrap justify-between gap-2 text-sm">
      <span className="text-on-secondary">
        {data.price_list_name
          ? t("held.totalFromList", { name: data.price_list_name })
          : t("held.total")}
      </span>
      <span className="font-semibold tabular-nums">
        {unreadable ? "—" : money(data.total_net, data.currency)}
      </span>
    </p>
  );
}

/** "8 × 13.05", or a price to type where the partner has none for the product. */
function Sold({
  line,
  currency,
  price,
  onPrice,
}: {
  line: HeldLine;
  currency: string | null | undefined;
  price: string | undefined;
  onPrice: (value: string) => void;
}) {
  const { t } = useTranslation("sales");
  const unitPrice = useUnitMoney();
  if (!line.sold || Number(line.sold) === 0) return <>—</>;
  const quantity = formatQuantityLocale(line.sold);
  // The field stays once typed in, so the figure can still be corrected.
  if (line.unit_price !== null && price === undefined) {
    return (
      <span className="whitespace-nowrap">
        {quantity} × {unitPrice(line.unit_price, currency)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center justify-end gap-2 whitespace-nowrap">
      {quantity} ×
      <Input
        aria-label={t("held.priceOf", { name: line.name })}
        inputMode="decimal"
        wrapperClassName="w-20 sm:w-24"
        className="text-right"
        value={price ?? ""}
        error={typedNumberError(price ?? "")}
        onChange={(event) => onPrice(event.target.value)}
      />
    </span>
  );
}
