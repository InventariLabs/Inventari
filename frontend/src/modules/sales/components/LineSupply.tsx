import { useTranslation } from "react-i18next";

import {
  Button,
  DateInput,
  formatDateInZone,
  formatQuantityLocalized,
  useIsHomeProfile,
} from "@/module-sdk";

import type { PromiseChoice, SupplySource } from "../api/sales";
import { useSupply } from "../hooks/useSales";
import type { LineDraft } from "../lib/lines";

const WORDS = {
  business: {
    run: "supply.source.run",
    purchase: "supply.source.purchase",
    partNow: "supply.partNow",
    from: "supply.from",
    planRun: "supply.planRun",
    planRunNamed: "supply.planRunNamed",
    runDay: "supply.runDay",
  },
  home: {
    run: "supply.home.run",
    purchase: "supply.home.purchase",
    partNow: "supply.home.partNow",
    from: "supply.home.from",
    planRun: "supply.home.planRun",
    planRunNamed: "supply.home.planRunNamed",
    runDay: "supply.home.runDay",
  },
} as const;

/** A quantity of three decimals at most, the way the API takes it. */
const quantityOf = (value: number) => String(Math.round(value * 1000) / 1000);

/**
 * What the shelf says about a line being typed. A short line chooses where the
 * rest comes from: a dated run or delivery, a run planned for it, or a backorder.
 */
export function LineSupply({
  line,
  dispatchLocationId,
  partnerId,
  wantedOn,
  onChange,
}: {
  line: LineDraft;
  dispatchLocationId: string | null;
  partnerId?: string;
  wantedOn?: string;
  onChange: (patch: Partial<LineDraft>) => void;
}) {
  const { t } = useTranslation("sales");
  const profile = useIsHomeProfile() ? "home" : "business";
  const wanted = Number(line.quantity.trim().replace(",", "."));
  const supply = useSupply(
    line.product?.id ?? "",
    dispatchLocationId,
    wanted > 0,
    partnerId,
    wantedOn,
  );

  if (supply.isError) {
    return (
      <p className="m-0 w-full text-sm text-on-muted">{t("supply.failed")}</p>
    );
  }
  if (!supply.data || !(wanted > 0)) return null;
  const { sources, can_plan_run: canPlanRun } = supply.data;
  const available = Number(supply.data.available);
  const { unit } = supply.data;
  const shownQty = (value: number) =>
    formatQuantityLocalized(t, quantityOf(value), unit);
  if (wanted <= available) {
    return (
      <p className="m-0 w-full text-sm text-on-muted">
        {supply.data.dispatch_location_id
          ? t("supply.onShelf", {
              available: shownQty(available),
              quantity: shownQty(wanted),
            })
          : t("supply.noPlace", { available: shownQty(available) })}
      </p>
    );
  }

  const missing = wanted - available;
  const chosen = line.promise;
  const productName = line.product?.name ?? "";
  const fromSource = (source: SupplySource) => {
    const rest = Math.min(missing, Number(source.free));
    const from = t(
      WORDS[profile][source.source_type === "run" ? "run" : "purchase"],
      {
        number: source.number ?? "",
        date: formatDateInZone(source.day, undefined),
      },
    );
    const label =
      available > 0
        ? t(WORDS[profile].partNow, {
            now: shownQty(available),
            rest: shownQty(rest),
            from,
          })
        : t(WORDS[profile].from, { rest: shownQty(rest), from });
    return rest < missing
      ? `${label} ${t("supply.leftover", { left: shownQty(missing - rest) })}`
      : label;
  };
  const choose = (promise: PromiseChoice | undefined) => onChange({ promise });

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm font-semibold text-on-warning">
        {t("supply.short", {
          available: shownQty(available),
          missing: shownQty(missing),
        })}
      </p>
      <div
        role="group"
        aria-label={t("supply.choices", { name: productName })}
        className="flex flex-wrap gap-2"
      >
        {sources.map((source) => {
          const picked = chosen?.source_id === source.source_id;
          return (
            <Choice
              key={source.source_id}
              picked={picked}
              onClick={() =>
                choose({
                  source_type:
                    source.source_type === "run" ? "run" : "purchase",
                  source_id: source.source_id,
                  quantity: quantityOf(Math.min(missing, Number(source.free))),
                })
              }
            >
              {fromSource(source)}
            </Choice>
          );
        })}
        {sources.length === 0 && canPlanRun ? (
          <Choice
            aria-label={t(WORDS[profile].planRunNamed, { name: productName })}
            picked={chosen?.source_type === "new_run"}
            onClick={() =>
              choose({ source_type: "new_run", quantity: quantityOf(missing) })
            }
          >
            {t(WORDS[profile].planRun)}
          </Choice>
        ) : null}
        {available > 0 ? (
          <Choice
            picked={false}
            onClick={() => onChange({ quantity: quantityOf(available) })}
          >
            {t("supply.only", { available: shownQty(available) })}
          </Choice>
        ) : null}
        <Choice picked={!chosen} onClick={() => choose(undefined)}>
          {t("supply.backorder", { missing: shownQty(missing) })}
        </Choice>
      </div>
      {chosen?.source_type === "new_run" ? (
        <div className="max-w-xs">
          <DateInput
            label={t(WORDS[profile].runDay)}
            value={chosen.day ?? ""}
            onChange={(day) => choose({ ...chosen, day: day || null })}
          />
        </div>
      ) : null}
      {chosen ? (
        <p className="m-0 text-sm text-on-muted">{t("supply.onConfirm")}</p>
      ) : null}
    </div>
  );
}

function Choice({
  picked,
  onClick,
  "aria-label": ariaLabel,
  children,
}: {
  "aria-label"?: string;
  picked: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <Button
      size="sm"
      variant={picked ? "success" : "outline"}
      aria-pressed={picked}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
