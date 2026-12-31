import { memo, useDeferredValue, useMemo } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  ListControlBar,
  categoryLabel,
  cn,
  formatQuantityLocale,
  scannedCode,
} from "@/module-sdk";

import type { Catalogue } from "../api/rentals";
import { useBookingDates } from "../hooks/useBookingDates";
import { useMoney } from "../lib/money";
import {
  ALL_TAB,
  KITS_TAB,
  lineId,
  mostOf,
  shownThings,
  type LineDraft,
  type Shelf as ShelfData,
  type Thing,
} from "../lib/shelf";
import { Picture } from "./Picture";

/** When a thing that is not free now is next free, as far as it is known. */
function useFreeFrom(startsAt: string) {
  const { t } = useTranslation("rentals");
  const dates = useBookingDates();
  return (at?: string | null) => {
    if (!at) return t("shelf.taken");
    // Within the day of the pickup the hour is what tells.
    const sameDay = dates.day(at) === dates.day(startsAt);
    return t("shelf.freeFrom", {
      date: sameDay ? dates.moment(at) : dates.day(at),
    });
  };
}

function Availability({
  thing,
  short,
  startsAt,
}: {
  thing: Thing;
  /** Chosen in a number the window does not leave free. */
  short: boolean;
  startsAt: string;
}) {
  const { t } = useTranslation("rentals");
  const freeFrom = useFreeFrom(startsAt);
  if (short || thing.free === 0) {
    return (
      <p className="m-0 text-xs font-medium text-on-danger">
        {short ? t("shelf.noLongerFree") : freeFrom(thing.freeFrom)}
      </p>
    );
  }
  return (
    <p className="m-0 text-xs text-on-muted">
      {thing.kind === "asset"
        ? t("shelf.unitFree")
        : t("form.freeOf", { available: thing.free, total: thing.total })}
    </p>
  );
}

function Stepper({
  thing,
  quantity,
  most,
  onQuantity,
}: {
  thing: Thing;
  quantity: number;
  most: number;
  onQuantity: (thing: Thing, quantity: number) => void;
}) {
  const { t } = useTranslation(["rentals", "common"]);
  if (!quantity) {
    return (
      <Button
        type="button"
        variant="outline"
        disabled={most < 1}
        aria-label={t("shelf.addNamed", { name: thing.name })}
        onClick={() => onQuantity(thing, 1)}
      >
        {t("shelf.add")}
      </Button>
    );
  }
  return (
    <div role="group" aria-label={thing.name} className="flex items-center">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t("common:actions.decrease")}
        onClick={() => onQuantity(thing, quantity - 1)}
      >
        −
      </Button>
      <span className="min-w-8 text-center text-sm font-semibold tabular-nums">
        {formatQuantityLocale(quantity)}
      </span>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t("common:actions.increase")}
        disabled={quantity >= most}
        onClick={() => onQuantity(thing, quantity + 1)}
      >
        +
      </Button>
    </div>
  );
}

// Memoized: a shelf holds hundreds, and a press changes one of them.
const Tile = memo(function Tile({
  thing,
  quantity,
  most,
  currency,
  startsAt,
  onQuantity,
}: {
  thing: Thing;
  quantity: number;
  most: number;
  currency?: string | null;
  startsAt: string;
  onQuantity: (thing: Thing, quantity: number) => void;
}) {
  const money = useMoney();
  const chosen = quantity > 0;
  const short = quantity > most;
  const none = !chosen && thing.free === 0;
  return (
    <li
      aria-label={thing.name}
      className={cn(
        "flex gap-3 rounded-xl border p-3",
        none ? "bg-surface-inset" : "bg-surface-card",
        short
          ? "border-red-200 bg-red-50"
          : chosen
            ? "border-primary-500 bg-primary-50"
            : "border-border",
      )}
    >
      <Picture
        url={thing.imageUrl}
        className={cn("md:h-16 md:w-16", none && "opacity-50")}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 className="m-0 break-words text-sm font-semibold">{thing.name}</h2>
        {thing.detail ? (
          <p className="m-0 line-clamp-2 break-words text-xs text-on-secondary">
            {thing.detail}
          </p>
        ) : null}
        <Availability thing={thing} short={short} startsAt={startsAt} />
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold tabular-nums">
            {thing.price != null
              ? money(thing.price, currency, { short: true })
              : null}
          </span>
          <Stepper
            thing={thing}
            quantity={quantity}
            most={most}
            onQuantity={onQuantity}
          />
        </div>
      </div>
    </li>
  );
});

function useTabs(catalogue: Catalogue | undefined) {
  const { t } = useTranslation("rentals");
  const kits = catalogue?.entries.some((entry) => entry.kind === "kit");
  return [
    { value: ALL_TAB, label: t("shelf.all") },
    ...(catalogue?.categories ?? []).map((category) => ({
      value: category.id,
      label: categoryLabel(t, category.code, category.name),
    })),
    ...(kits ? [{ value: KITS_TAB, label: t("shelf.kits") }] : []),
  ];
}

/** The things there are to take: searched, filtered and one tile each. */
export function Shelf({
  shelf,
  catalogue,
  lines,
  startsAt,
  search,
  onSearch,
  tab,
  onTab,
  onCode,
  onQuantity,
}: {
  shelf: ShelfData;
  catalogue: Catalogue | undefined;
  lines: LineDraft[];
  startsAt: string;
  search: string;
  onSearch: (value: string) => void;
  tab: string;
  onTab: (value: string) => void;
  /** Enter in the search field: what was typed may be a label's code. */
  onCode: (code: string) => void;
  onQuantity: (thing: Thing, quantity: number) => void;
}) {
  const { t } = useTranslation("rentals");
  const tabs = useTabs(catalogue);
  // Typing stays quick over a long shelf: the tiles follow the field.
  const wanted = scannedCode(useDeferredValue(search));
  const things = useMemo(
    () => shownThings(shelf, wanted, tab, lines),
    [shelf, wanted, tab, lines],
  );
  const quantities = useMemo(
    () => new Map(lines.map((line) => [lineId(line), line.quantity])),
    [lines],
  );
  return (
    <section aria-label={t("form.what")} className="flex flex-col gap-3">
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          onCode(scannedCode(search));
        }}
      >
        <ListControlBar
          search={{
            value: search,
            onChange: onSearch,
            placeholder: t("shelf.search"),
          }}
        />
      </form>
      {/* A row of their own: beside many categories the search shrinks until
          what it asks for is cut off. */}
      <ListControlBar
        primaryTabs={{
          value: tab,
          onChange: onTab,
          options: tabs,
        }}
      />
      {tab === KITS_TAB ? (
        <p className="m-0 text-xs text-on-muted">{t("form.kitHint")}</p>
      ) : null}
      {things.length ? (
        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3 p-0">
          {things.map((thing) => (
            <Tile
              key={thing.id}
              thing={thing}
              quantity={quantities.get(thing.id) ?? 0}
              most={mostOf(shelf, thing, lines)}
              currency={catalogue?.currency}
              startsAt={startsAt}
              onQuantity={onQuantity}
            />
          ))}
        </ul>
      ) : (
        <p role="status" className="m-0 py-6 text-center text-sm text-on-muted">
          {t("shelf.noMatch")}
        </p>
      )}
    </section>
  );
}
