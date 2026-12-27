import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatDate, todayIso } from "@/utils/formatters";
import { runSpan } from "@/modules/maker/lib/runSpan";
import { ProductionCoverageBadge } from "@/modules/maker/components/ProductionCoverageBadge";
import { useUpdateProductionOrder } from "@/modules/maker/hooks/useProduction";
import type { PlanPeriod } from "@/modules/maker/lib/planPeriod";
import type { ProductionOrder } from "@/modules/maker/types/maker";

interface PlanCalendarProps {
  period: PlanPeriod;
  orders: ProductionOrder[];
  /** Batches started and not finished, drawn on every day they take. */
  running?: ProductionOrder[];
  canWrite: boolean;
}

/**
 * The planned batches of a week or a month, by day, and the batches already
 * started on each day they still take — a cure of ten days is on the plan
 * for ten days, not only on the day it began.
 *
 * A grid of days from `md` up; on a phone it is a list by day, the days with
 * nothing planned left out — a month of empty rows says nothing. A run is
 * moved to another day from here, which also moves it in the queue the plan
 * counts the shelf in.
 */
export function PlanCalendar({
  period,
  orders,
  running = [],
  canWrite,
}: PlanCalendarProps) {
  const { t, i18n } = useTranslation("maker");
  const [moving, setMoving] = useState<ProductionOrder | null>(null);
  const today = todayIso();
  const spans = running.map((order) => ({
    order,
    span: runSpan(order, today),
  }));
  const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: "short" });
  // Seven days running name the seven columns, whichever day the month opens on.
  const weekColumns = period.days.slice(
    7 - period.leading,
    14 - period.leading,
  );
  const byDay = new Map<string, ProductionOrder[]>();
  for (const order of orders) {
    if (!order.production_date) continue;
    byDay.set(order.production_date, [
      ...(byDay.get(order.production_date) ?? []),
      order,
    ]);
  }

  return (
    <>
      <ol
        className="grid grid-cols-1 md:grid-cols-7 gap-2"
        data-testid="maker-plan-calendar"
      >
        {/* A month is read in weeks: its columns are named once, on top. */}
        {period.days.length > 7 &&
          weekColumns.map((day) => (
            <li
              key={`head-${day}`}
              aria-hidden
              className="hidden md:block text-center text-xs font-medium uppercase text-on-muted"
            >
              {weekday.format(new Date(`${day}T12:00:00`))}
            </li>
          ))}
        {Array.from({ length: period.leading }, (_, i) => (
          <li key={`blank-${i}`} aria-hidden className="hidden md:block" />
        ))}
        {period.days.map((day) => {
          const runs = byDay.get(day) ?? [];
          const started = spans.filter(
            ({ span }) => span.start <= day && day <= span.end,
          );
          return (
            <li
              key={day}
              aria-current={day === today ? "date" : undefined}
              className={`rounded-lg border bg-surface p-2 min-h-16 ${
                day === today
                  ? "border-primary-600 ring-1 ring-primary-600"
                  : "border-border"
              } ${runs.length + started.length === 0 ? "hidden md:block" : ""}`}
              data-testid={`maker-plan-day-${day}`}
            >
              <div className="text-xs font-medium text-on-secondary mb-1">
                {weekday.format(new Date(`${day}T12:00:00`))} {formatDate(day)}
                {day === today && (
                  <span className="ml-1 font-semibold text-on-primary">
                    · {t("planning.today")}
                  </span>
                )}
              </div>
              <ul className="space-y-2">
                {started.map(({ order, span }) => (
                  <li
                    key={order.id}
                    className="rounded border-l-4 border-accent bg-surface-card px-2 py-1 text-sm"
                    data-testid="maker-plan-running"
                  >
                    <Link
                      to={`/maker/production/${order.id}`}
                      className="font-medium text-on hover:text-accent"
                    >
                      {order.output_template_name ?? order.number}
                    </Link>
                    <div className="text-xs text-on-secondary">
                      {span.waitsUntil
                        ? t("planning.running", {
                            date: formatDate(span.waitsUntil),
                          })
                        : t("planning.runningNow")}
                    </div>
                  </li>
                ))}
                {runs.map((order) => (
                  <li key={order.id} className="text-sm">
                    <Link
                      to={`/maker/production/${order.id}`}
                      className="font-medium text-on hover:text-accent"
                    >
                      {order.output_template_name ?? order.number}
                    </Link>
                    <div className="text-xs text-on-secondary">
                      {formatQuantityLocalized(
                        t,
                        order.planned_qty,
                        order.output_uom_symbol,
                      )}
                    </div>
                    {/* In a day column the button keeps its own line, so
                        that no badge's length decides where it stands. Below
                        `xl` the column is narrower than a long label: the
                        badge wraps and the button gives up its icon. */}
                    <div className="mt-1 flex flex-wrap items-center gap-1 md:flex-col md:items-start md:max-xl:*:whitespace-normal">
                      <ProductionCoverageBadge coverage={order.coverage} />
                      {canWrite && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="md:max-xl:w-full md:max-xl:px-0"
                          leftIcon={
                            <CalendarClock
                              size={14}
                              className="md:max-xl:hidden"
                            />
                          }
                          onClick={() => setMoving(order)}
                          aria-label={t("planning.move.aria", {
                            name: order.output_template_name ?? order.number,
                          })}
                        >
                          {t("planning.move.button")}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
      <MoveRunSheet order={moving} onClose={() => setMoving(null)} />
    </>
  );
}

function MoveRunSheet({
  order,
  onClose,
}: {
  order: ProductionOrder | null;
  onClose: () => void;
}) {
  const { t } = useTranslation("maker");
  const update = useUpdateProductionOrder(t("planning.move.failed"));
  const [day, setDay] = useState("");
  const [seen, setSeen] = useState<string | null>(null);
  // Start from the run's own day each time the sheet opens on another run.
  if (order && seen !== order.id) {
    setSeen(order.id);
    setDay(order.production_date ?? "");
  }
  const changed = !!order && day !== "" && day !== order.production_date;
  return (
    <Sheet
      open={order !== null}
      onClose={onClose}
      maxWidth="sm"
      aria-label={t("planning.move.title", {
        name: order?.output_template_name ?? order?.number ?? "",
      })}
    >
      <SheetHeader
        title={t("planning.move.title", {
          name: order?.output_template_name ?? order?.number ?? "",
        })}
        onClose={onClose}
      />
      <SheetBody className="p-5">
        <DateInput
          label={t("planning.move.day")}
          value={day}
          onChange={setDay}
        />
        {order?.production_date && (
          <p className="mt-2 text-xs text-on-secondary">
            {t("planning.move.now", {
              date: formatDate(order.production_date),
            })}
          </p>
        )}
      </SheetBody>
      <SheetFooter>
        <SheetActions>
          <Button variant="ghost" onClick={onClose}>
            {t("planning.move.cancel")}
          </Button>
          <Button
            disabled={!changed}
            isLoading={update.isPending}
            onClick={() =>
              order &&
              update.mutate(
                { orderId: order.id, data: { production_date: day } },
                { onSuccess: onClose },
              )
            }
          >
            {t("planning.move.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
