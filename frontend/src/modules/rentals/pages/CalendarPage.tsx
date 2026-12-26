import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CalendarX2, ChevronLeft, ChevronRight, Plus } from "lucide-react";

import {
  Button,
  EmptyState,
  NativeSelect,
  QueryResult,
  ReadOnlyNotice,
  ScrollRow,
  buttonVariants,
  categoryLabel,
  formatDateInZone,
  formatQuantityLocale,
  useCanAddEquipment,
  useCanWrite,
  useModulePageHeader,
  useOrganizationTimezone,
  PageActions,
} from "@/module-sdk";

import type { CalendarBar, CalendarGroup } from "../api/rentals";
import {
  useCalendar,
  useRentalCategories,
  useModels,
} from "../hooks/useRentals";
import {
  addDays,
  daysBetween,
  isoDate,
  startOfWeek,
  wallTimeToIso,
} from "../lib/datetime";
import { useUnitNames } from "../hooks/useUnitNames";

const DAYS = 14;
/** The narrowest a labelled bar is drawn, in days: room for its first letters. */
const MIN_BAR_DAYS = 0.6;
const MIN_BAR_MS = MIN_BAR_DAYS * 24 * 60 * 60 * 1000;

const LEGEND_KEYS: Record<string, string> = {
  reserved: "calendar.legend.reserved",
  out: "calendar.legend.out",
  late: "calendar.legend.late",
  returned: "calendar.legend.returned",
  block: "calendar.legend.block",
  maintenance: "calendar.legend.maintenance",
  out_of_use: "calendar.legend.outOfUse",
  buffer: "calendar.legend.buffer",
};

const HATCHED =
  "border-gray-400 bg-[repeating-linear-gradient(135deg,rgb(var(--color-gray-200))_0_6px,rgb(var(--color-gray-100))_6px_12px)]";

const BAR_STYLES: Record<string, string> = {
  reserved: "border-blue-200 bg-blue-100 text-on-info",
  out: "border-success-300 bg-success-100 text-on-success",
  late: "border-red-200 bg-red-100 text-on-danger",
  returned: "border-border bg-surface-raised text-on-secondary",
  block: `${HATCHED} text-on-secondary`,
  // Out of service like a block, but with no end anybody has set.
  maintenance: `${HATCHED} text-on-warning`,
  // Failed its inspection: unusable until it passes one, not away for service.
  out_of_use: `${HATCHED} text-on-danger`,
  buffer:
    "border-primary-200 bg-[repeating-linear-gradient(135deg,rgb(var(--color-primary-100))_0_3px,rgb(var(--surface-card))_3px_6px)] text-on-secondary",
};

export default function CalendarPage() {
  const { t, i18n } = useTranslation("rentals");
  const { setHeader } = useModulePageHeader();
  const timezone = useOrganizationTimezone();
  const canWrite = useCanWrite("rentals");
  const canAddEquipment = useCanAddEquipment();
  const models = useModels();
  const categories = useRentalCategories();
  const todayDate = isoDate(new Date().toISOString(), timezone);
  const [anchor, setAnchor] = useState(() => startOfWeek(todayDate));
  const [revealTick, setRevealTick] = useState(0);
  const [model, setModel] = useState("");
  const [category, setCategory] = useState("");
  const scrollHostRef = useRef<HTMLDivElement>(null);
  const todayCellRef = useRef<HTMLDivElement>(null);
  const nameHeadRef = useRef<HTMLDivElement>(null);

  const days = useMemo(() => daysBetween(anchor, DAYS), [anchor]);
  const rangeStart = wallTimeToIso(anchor, "00:00", timezone);
  const rangeEnd = wallTimeToIso(addDays(anchor, DAYS), "00:00", timezone);
  const calendar = useCalendar(
    rangeStart,
    rangeEnd,
    model || undefined,
    category || undefined,
  );
  const optionsFailed = models.isError || categories.isError;

  // On a narrow screen the two-week grid scrolls sideways; open it with
  // today's column beside the sticky name column so today is in view.
  useEffect(() => {
    const track = scrollHostRef.current?.firstElementChild;
    if (!(track instanceof HTMLElement)) return;
    if (track.scrollWidth <= track.clientWidth + 1) return;
    const cell = todayCellRef.current;
    const nameHead = nameHeadRef.current;
    if (!cell || !nameHead) {
      track.scrollLeft = 0;
      return;
    }
    // Measured, not assumed: the track's own padding shifts the name column.
    const next =
      track.scrollLeft +
      cell.getBoundingClientRect().left -
      nameHead.getBoundingClientRect().right;
    track.scrollLeft = Math.max(
      0,
      Math.min(next, track.scrollWidth - track.clientWidth),
    );
  }, [anchor, revealTick, calendar.data, todayDate, timezone]);

  useEffect(() => {
    setHeader({
      title: t("title"),
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "new",
              label: t("today.newBooking"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              to: "/rentals/bookings/new",
            },
          ]}
        />
      ) : undefined,
    });
  }, [setHeader, t, canWrite]);

  const startMs = new Date(rangeStart).getTime();
  const endMs = new Date(rangeEnd).getTime();
  const span = endMs - startMs;
  const now = Date.now();
  const nowPercent = ((now - startMs) / span) * 100;
  const dayFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(i18n.language, {
        weekday: "short",
        day: "numeric",
      }),
    [i18n.language],
  );

  return (
    <div className="flex flex-col gap-3.5 md:gap-5">
      <ReadOnlyNotice module="rentals" />
      {optionsFailed ? (
        <p
          role="alert"
          className="m-0 rounded-lg bg-red-50 p-3 text-sm text-on-danger"
        >
          {t("errors.loadChoices")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("calendar.previous")}
            onClick={() => setAnchor(addDays(anchor, -DAYS))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="px-2 text-sm font-semibold">
            {formatDateInZone(rangeStart, timezone)} –{" "}
            {formatDateInZone(new Date(endMs - 1).toISOString(), timezone)}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("calendar.next")}
            onClick={() => setAnchor(addDays(anchor, DAYS))}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            className="ml-1"
            onClick={() => {
              setAnchor(startOfWeek(todayDate));
              setRevealTick((tick) => tick + 1);
            }}
          >
            {t("calendar.today")}
          </Button>
        </div>
        <div className="w-full sm:w-52">
          <NativeSelect
            label={t("calendar.model")}
            value={model}
            onChange={(event) => setModel(event.target.value)}
          >
            <option value="">{t("calendar.allModels")}</option>
            {(models.data ?? []).map((entry) => (
              <option key={entry.model} value={entry.model}>
                {entry.model}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="w-full sm:w-48">
          <NativeSelect
            label={t("calendar.category")}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            <option value="">{t("calendar.allCategories")}</option>
            {(categories.data ?? []).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {categoryLabel(t, entry.code, entry.name)}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      <ScrollRow className="text-xs text-on-secondary">
        <div className="flex flex-wrap gap-4">
          {(
            [
              "reserved",
              "out",
              "late",
              "returned",
              "block",
              "maintenance",
              "out_of_use",
              "buffer",
            ] as const
          ).map((kind) => (
            <span key={kind} className="flex items-center gap-1.5">
              <span
                className={`inline-block h-2.5 w-4 rounded-sm border ${BAR_STYLES[kind]}`}
              />
              {t(LEGEND_KEYS[kind])}
            </span>
          ))}
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-3.5 w-0.5 bg-primary-600" />
            {t("calendar.legend.now")}
          </span>
        </div>
      </ScrollRow>

      <QueryResult query={calendar}>
        {(data) =>
          // With no filter set, an empty grid means there is no equipment at
          // all, and no filter to change would bring any back.
          data.groups.length === 0 && !model && !category ? (
            <EmptyState
              icon={CalendarX2}
              title={t("calendar.nothingYet")}
              description={
                canAddEquipment
                  ? t("calendar.nothingYetHint")
                  : t("calendar.nothingYetHintReadOnly")
              }
              primaryAction={
                canAddEquipment ? (
                  <Link
                    to="/equipment/add"
                    className={buttonVariants({ variant: "primary" })}
                  >
                    {t("form.addEquipment")}
                  </Link>
                ) : undefined
              }
            />
          ) : data.groups.length === 0 ? (
            // Outside the grid: inside its 980px a phone showed half of this.
            <EmptyState
              icon={CalendarX2}
              title={t("calendar.empty")}
              description={t("calendar.emptyHint")}
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-surface-card">
              {/* A size container, so a group title can take the visible width
                  as its limit while the grid under it is wider. */}
              <div ref={scrollHostRef} className="[container-type:inline-size]">
                <ScrollRow arrows={false}>
                  <div className="min-w-[980px]">
                    <div className="flex border-b border-border">
                      <div
                        ref={nameHeadRef}
                        className="sticky left-0 z-10 w-[210px] flex-none bg-surface-card pl-6 pr-4 py-2.5 text-xs text-on-muted shadow-[1px_0_0_0_rgb(var(--border-default))]"
                      >
                        {t("calendar.equipment")}
                      </div>
                      <div
                        className="grid flex-1"
                        style={{
                          gridTemplateColumns: `repeat(${DAYS}, minmax(0, 1fr))`,
                        }}
                      >
                        {days.map((day) => {
                          const isToday = todayDate === day;
                          return (
                            <div
                              key={day}
                              ref={isToday ? todayCellRef : undefined}
                              aria-current={isToday ? "date" : undefined}
                              className={`border-l border-border py-2 text-center text-xs ${
                                isToday
                                  ? "bg-primary-50 font-medium text-on"
                                  : "text-on-muted"
                              }`}
                            >
                              {dayFormat.format(new Date(`${day}T12:00:00Z`))}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {data.groups.map((group) => (
                      <Group
                        key={group.model ?? "none"}
                        group={group}
                        days={days}
                        startMs={startMs}
                        span={span}
                        nowPercent={nowPercent}
                        timezone={timezone}
                      />
                    ))}
                  </div>
                </ScrollRow>
              </div>
              {data.groups.some((group) => group.any_unit.length > 0) ? (
                <p className="px-4 py-3 text-xs text-on-muted">
                  {t("calendar.anyUnitNote")}
                </p>
              ) : null}
            </div>
          )
        }
      </QueryResult>
    </div>
  );
}

function Group({
  group,
  days,
  startMs,
  span,
  nowPercent,
  timezone,
}: {
  group: CalendarGroup;
  days: string[];
  startMs: number;
  span: number;
  nowPercent: number;
  timezone?: string;
}) {
  const { t } = useTranslation("rentals");
  const names = useUnitNames();
  const label = group.model ?? t("calendar.noModel");
  return (
    <>
      <div className="border-b border-border bg-surface-raised">
        <div className="sticky left-0 z-10 flex w-fit max-w-[100cqw] flex-wrap items-center gap-x-2 gap-y-0.5 bg-surface-raised px-6 py-2">
          <span className="text-sm font-semibold [overflow-wrap:anywhere]">
            {label}
          </span>
          <span className="text-xs text-on-muted">
            {t("calendar.units", { count: group.total_units })}
            {group.service_units
              ? ` · ${t("calendar.inService", { count: group.service_units })}`
              : ""}
          </span>
        </div>
      </div>
      {group.any_unit.length ? (
        <Row
          name={t("calendar.anyUnit")}
          italic
          bars={group.any_unit.map((entry) => {
            // `count` picks the plural form; `quantity` carries the number
            // in the reader's format, so a raw field never reaches the label.
            const units = entry.quantity;
            return {
              kind: entry.status === "RESERVED" ? "reserved" : "out",
              label: t("calendar.anyUnitLabel", {
                name: entry.borrower_name,
                count: units,
                quantity: formatQuantityLocale(units),
              }),
              starts_at: entry.starts_at,
              ends_at: entry.ends_at,
              booking_id: entry.booking_id,
            };
          })}
          days={days}
          startMs={startMs}
          span={span}
          nowPercent={nowPercent}
          timezone={timezone}
        />
      ) : null}
      {group.units.map((unit) => (
        <Row
          key={unit.item_id}
          name={names.label(unit.item_id, unit)}
          bars={unit.bars ?? []}
          days={days}
          startMs={startMs}
          span={span}
          nowPercent={nowPercent}
          timezone={timezone}
        />
      ))}
    </>
  );
}

function Row({
  name,
  bars,
  days,
  startMs,
  span,
  nowPercent,
  italic,
  timezone,
}: {
  name: string;
  bars: CalendarBar[];
  days: string[];
  startMs: number;
  span: number;
  nowPercent: number;
  italic?: boolean;
  timezone?: string;
}) {
  const { t } = useTranslation("rentals");
  // Bars that overlap in time are stacked instead of drawn over each other:
  // a returned stretch beside a new reservation is two facts, not one label.
  const laidOut = useMemo(() => {
    const laneEnds: number[] = [];
    return bars.map((bar) => {
      const start = new Date(bar.starts_at).getTime();
      // A loan returned minutes after it left is still drawn wide enough to be
      // read; the lanes are laid out on that drawn width, so it covers nothing.
      const end = Math.max(
        new Date(bar.ends_at).getTime(),
        bar.kind === "buffer" ? 0 : Math.max(start, startMs) + MIN_BAR_MS,
      );
      let lane = laneEnds.findIndex((until) => start >= until);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(end);
      } else {
        laneEnds[lane] = end;
      }
      return { bar, lane, start, end };
    });
  }, [bars, startMs]);
  const lanes = Math.max(1, ...laidOut.map((entry) => entry.lane + 1));
  const height = 44 + (lanes - 1) * 30;

  return (
    <div className="flex border-b border-border">
      <div
        className={`row-name sticky left-0 z-10 flex w-[210px] flex-none items-center bg-surface-card pl-6 pr-4 py-2 text-sm shadow-[1px_0_0_0_rgb(var(--border-default))] ${
          italic ? "italic text-on-muted" : "text-on"
        }`}
        style={{ minHeight: height }}
      >
        {name}
      </div>
      <div className="relative flex-1" style={{ minHeight: height }}>
        <div
          className="absolute inset-0 grid"
          style={{
            gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
          }}
        >
          {days.map((day) => (
            <div key={day} className="border-l border-border" />
          ))}
        </div>
        {laidOut.map(({ bar, lane, start, end }, index) => {
          const left = ((start - startMs) / span) * 100;
          const width = ((end - start) / span) * 100;
          const label =
            bar.kind === "buffer"
              ? ""
              : bar.kind === "block"
                ? `${t("calendar.legend.block")} · ${bar.label}`
                : bar.kind === "maintenance"
                  ? t("form.inMaintenance")
                  : bar.kind === "out_of_use"
                    ? t("form.outOfUse")
                    : bar.label;
          return (
            <div
              key={`${bar.kind}-${index}`}
              title={`${label} · ${formatDateInZone(bar.starts_at, timezone)}`}
              className={`absolute block h-7 overflow-hidden text-ellipsis whitespace-nowrap rounded-md border px-2 py-[5px] text-xs font-medium leading-4 ${
                BAR_STYLES[bar.kind] ?? BAR_STYLES.reserved
              }`}
              style={{
                left: `${left}%`,
                width: `${width}%`,
                top: 8 + lane * 30,
              }}
            >
              {label}
            </div>
          );
        })}
        {nowPercent >= 0 && nowPercent <= 100 ? (
          <div
            className="absolute inset-y-0 w-0.5 bg-primary-600"
            style={{ left: `${nowPercent}%` }}
          />
        ) : null}
      </div>
    </div>
  );
}
