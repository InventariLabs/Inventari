import { useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CheckCircle2, CircleDashed, ScanLine } from "lucide-react";

import {
  Button,
  Card,
  Input,
  LoadingSpinner,
  NativeSelect,
  QueryError,
  ReadOnlyNotice,
  RecordNotFound,
  extractApiError,
  extractApiErrorCode,
  extractApiErrorRows,
  formatDateInZone,
  isNotFoundError,
  useCanWrite,
  useFormGuard,
  useModulePageHeader,
  useOrganizationTimezone,
  scannedCode,
  StaleRecordNotice,
  ActionBar,
  PHONE_QUERY,
  useMediaQuery,
} from "@/module-sdk";

import type { AssetOption, Booking, CalendarBar } from "../api/rentals";
import { ChoicesFailed } from "../components/ChoicesFailed";
import {
  useBooking,
  useCalendar,
  useKits,
  usePickupBooking,
  useRentalAssets,
} from "../hooks/useRentals";
import { useUnitNames } from "../hooks/useUnitNames";
import { bookedUnit, folded, unitsByCode, type NamedUnit } from "../lib/unit";

type Slot = {
  key: string;
  lineId: string;
  itemId: string | null;
  model: string | null;
  label: string;
  /** The booked unit as the booking names it, known without the equipment list. */
  unit: NamedUnit | null;
  kitId?: string | null;
  kitName?: string | null;
};

type TakenUnit = {
  item_id?: string;
  item_name?: string;
  item_serial_number?: string | null;
  reasons?: { kind: string; label?: string | null }[];
};

const BAR_KIND_KEYS: Record<string, string> = {
  reserved: "calendar.legend.reserved",
  out: "calendar.legend.out",
  late: "calendar.legend.late",
  returned: "calendar.legend.returned",
  block: "calendar.legend.block",
  maintenance: "form.inMaintenance",
  out_of_use: "form.outOfUse",
  buffer: "calendar.legend.buffer",
};

function takenUnit(error: unknown): TakenUnit | null {
  if (extractApiErrorCode(error) !== "RENTAL_PICKUP_ASSET_TAKEN") return null;
  return (extractApiErrorRows(error, "units")?.[0] as TakenUnit) ?? null;
}

const DAY_MS = 86_400_000;

/**
 * The units another booking, block or buffer holds before this booking ends, each with
 * the bar that holds it. An early hand-out takes its units from now on, so the time up to
 * the start counts too.
 */
function useUnitsBusyForHandOut(booking: Booking | undefined) {
  const [openedAt] = useState(() => new Date().toISOString());
  const startsAt = booking?.starts_at ?? "";
  const early = Boolean(startsAt) && new Date(startsAt) > new Date(openedAt);
  const from = early ? openedAt : startsAt;
  // An overdue loan is drawn only up to the server's now. Read from a day earlier, it is
  // in the answer even where this device's clock runs ahead.
  const readFrom = from
    ? new Date(new Date(from).getTime() - DAY_MS).toISOString()
    : "";
  const calendar = useCalendar(
    readFrom,
    booking?.ends_at ?? "",
    undefined,
    undefined,
    Boolean(booking),
  );
  const { data } = calendar;
  const busy = useMemo(() => {
    const found = new Map<string, CalendarBar>();
    // While the calendar is loading or failed, guess nothing: the confirm names a taken
    // unit and what holds it.
    if (!booking || !data) return found;
    const starts = new Date(from).getTime();
    const ends = new Date(booking.ends_at).getTime();
    const holds = (bar: CalendarBar) => {
      if (bar.kind === "returned" || bar.booking_id === booking.id)
        return false;
      // Still with somebody: whatever its bar's end, it is not here to hand out.
      if (bar.kind === "out" || bar.kind === "late") return true;
      return (
        new Date(bar.starts_at).getTime() < ends &&
        starts < new Date(bar.ends_at).getTime()
      );
    };
    for (const group of data.groups) {
      for (const unit of group.units) {
        const bar = (unit.bars ?? []).find(holds);
        if (bar) found.set(unit.item_id, bar);
      }
    }
    return found;
  }, [booking, data, from]);
  return { busy, early, calendar };
}

/** The units of a model no other line of this booking names, free or not. */
function unitsOfModel(
  model: string | null,
  assets: AssetOption[],
  allSlots: Slot[],
): AssetOption[] {
  return assets.filter(
    (asset) =>
      asset.model === model &&
      !allSlots.some(
        (entry) => entry.model === null && entry.itemId === asset.id,
      ),
  );
}

/** A list as loaded, or asked for again where it is not; undefined when that fails too. */
async function loaded<T>(query: {
  data: T | undefined;
  refetch: () => Promise<{ data: T | undefined }>;
}): Promise<T | undefined> {
  return query.data ?? (await query.refetch()).data;
}

/**
 * The slots a kit scan fills: its own members and, for a model member, the first free
 * units of that model. `null` where there are too few; the caller has checked that the
 * kit's own members are free.
 */
function resolveKit(
  kitSlots: Slot[],
  picked: Record<string, string>,
  assets: AssetOption[],
  busy: Map<string, CalendarBar>,
  allSlots: Slot[],
): Record<string, string> | null {
  const next = { ...picked };
  const used = new Set(Object.values(picked));
  for (const slot of kitSlots) {
    if (next[slot.key]) continue;
    const chosen =
      slot.itemId ??
      unitsOfModel(slot.model, assets, allSlots).find(
        (asset) => !used.has(asset.id) && !busy.has(asset.id),
      )?.id;
    if (!chosen) return null;
    next[slot.key] = chosen;
    used.add(chosen);
  }
  return next;
}

/** The units a slot's list shows, the free ones first. */
function optionsForSlot(
  slot: Slot,
  selected: string,
  assets: AssetOption[],
  picked: Record<string, string>,
  busy: Map<string, CalendarBar>,
  allSlots: Slot[],
): AssetOption[] {
  if (slot.itemId) {
    return assets.filter((asset) => asset.id === slot.itemId);
  }
  const taken = new Set(Object.values(picked));
  const offered = unitsOfModel(slot.model, assets, allSlots).filter(
    (asset) => asset.id === selected || !taken.has(asset.id),
  );
  return [
    ...offered.filter((asset) => !busy.has(asset.id)),
    ...offered.filter((asset) => busy.has(asset.id)),
  ];
}

type ScanFeedback = { ok: boolean; text: string };

/** What the last scan did, or why it did nothing. */
function ScanMessage({ message }: { message: ScanFeedback | null }) {
  if (!message) return null;
  return (
    <div
      role="status"
      className={`flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-sm ${
        message.ok
          ? "bg-success-50 text-on-success"
          : "bg-red-50 text-on-danger"
      }`}
    >
      <span className="font-semibold">{message.text}</span>
    </div>
  );
}

export default function PickupPage() {
  const { t } = useTranslation("rentals");
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { setHeader } = useModulePageHeader();
  const timezone = useOrganizationTimezone();
  const canWrite = useCanWrite("rentals");
  const booking = useBooking(id);
  const assets = useRentalAssets("");
  const units = useUnitNames();
  const kits = useKits();
  const pickup = usePickupBooking();
  const { busy, early, calendar } = useUnitsBusyForHandOut(booking.data);
  const [choices, setPicked] = useState<Record<string, string>>({});
  // A chosen unit that somebody else has since taken does not count as a choice.
  const picked = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(choices).filter(([, itemId]) => !busy.has(itemId)),
      ),
    [choices, busy],
  );
  const [code, setCode] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [message, setMessage] = useState<ScanFeedback | null>(null);

  const borrower = booking.data?.borrower_name;
  useEffect(() => {
    setHeader({
      title: t("pickup.title"),
      backTo: `/rentals/bookings/${id}`,
      backLabel: borrower,
    });
  }, [setHeader, t, id, borrower]);

  const slots: Slot[] = useMemo(() => {
    if (!booking.data) return [];
    const list: Slot[] = [];
    for (const line of booking.data.lines) {
      if (line.item_id) {
        list.push({
          key: `${line.id}:0`,
          lineId: line.id,
          itemId: line.item_id,
          model: null,
          label: line.item_name ?? "",
          unit: bookedUnit(line),
          kitId: line.kit_id,
          kitName: line.kit_name,
        });
        continue;
      }
      for (let index = 0; index < line.quantity; index += 1) {
        list.push({
          key: `${line.id}:${index}`,
          lineId: line.id,
          itemId: null,
          model: line.model ?? null,
          label: line.model ?? "",
          unit: null,
          kitId: line.kit_id,
          kitName: line.kit_name,
        });
      }
    }
    return list;
  }, [booking.data]);

  const totalSlots = booking.isLoading ? 0 : slots.length;
  const pickedCount = slots.filter((slot) => picked[slot.key]).length;
  const ready = totalSlots > 0 && pickedCount === totalSlots;
  // The way back would drop the chosen units; after the hand-out the page
  // moves on by itself.
  useFormGuard(
    (pickedCount > 0 || documentNumber !== "") && !pickup.isSuccess,
    t("pickup.guardName"),
  );
  const assetsById = useMemo(
    () => new Map((assets.data ?? []).map((asset) => [asset.id, asset])),
    [assets.data],
  );
  const busyReason = (bar: CalendarBar) =>
    bar.label || t(BAR_KIND_KEYS[bar.kind] ?? "calendar.legend.block");

  function sayBusy(itemId: string, unit: NamedUnit | null) {
    const bar = busy.get(itemId);
    if (!bar) return;
    setMessage({
      ok: false,
      text: t("pickup.busyUnit", {
        name: units.label(itemId, unit ?? { name: "" }),
        reason: busyReason(bar),
      }),
    });
  }

  function assignSlot(slot: Slot, itemId: string, scannedName?: string) {
    setPicked((current) => ({ ...current, [slot.key]: itemId }));
    if (scannedName) {
      setMessage({
        ok: true,
        text:
          slot.model !== null
            ? t("pickup.scanResolvedModel", {
                name: scannedName,
                model: slot.model,
              })
            : t("pickup.scanMatched", { name: scannedName }),
      });
    }
  }

  function handOutKit(
    kitId: string,
    kitName: string,
    fleet: AssetOption[] | undefined,
  ) {
    const kitSlots = slots.filter((slot) => slot.kitId === kitId);
    if (kitSlots.length === 0) return false;
    const held = kitSlots.find((slot) => slot.itemId && busy.has(slot.itemId));
    if (held?.itemId) {
      sayBusy(held.itemId, assetsById.get(held.itemId) ?? held.unit);
      return false;
    }
    const next = resolveKit(kitSlots, picked, fleet ?? [], busy, slots);
    if (!next) {
      setMessage({
        ok: false,
        text: fleet
          ? t("pickup.kitUnitsMissing", { name: kitName })
          : t("errors.loadChoices"),
      });
      return false;
    }
    setPicked(next);
    setMessage({ ok: true, text: t("pickup.kitScanned", { name: kitName }) });
    return true;
  }

  async function scan(raw: string) {
    const value = scannedCode(raw);
    if (!value) return;
    setCode("");
    const [kitList, fleet] = await Promise.all([loaded(kits), loaded(assets)]);
    const kit = kitList?.find(
      (entry) =>
        folded(entry.code) === folded(value) ||
        folded(entry.name) === folded(value),
    );
    if (kit) {
      handOutKit(kit.id, kit.name, fleet);
      return;
    }
    let matches = unitsByCode(fleet ?? [], value);
    if (matches.length === 0) {
      // The code may be newer than the list on the page.
      const reread = fleet ? await assets.refetch() : undefined;
      matches = unitsByCode(reread?.data ?? [], value);
      if (matches.length === 0 && (!kitList || !reread || reread.isError)) {
        setMessage({ ok: false, text: t("errors.loadChoices") });
        return;
      }
    }
    const [exact] = matches;
    if (!exact) {
      setMessage({ ok: false, text: t("pickup.nothingFound") });
      return;
    }
    if (matches.length > 1) {
      setMessage({ ok: false, text: t("pickup.sharedCode") });
      return;
    }
    takeUnit(exact);
  }

  function takeUnit(exact: AssetOption) {
    const name = units.label(exact.id, exact);
    if (Object.values(picked).includes(exact.id)) {
      setMessage({ ok: false, text: t("pickup.alreadyPicked", { name }) });
      return;
    }
    const slot =
      slots.find((entry) => entry.itemId === exact.id) ??
      slots.find(
        (entry) =>
          entry.model !== null &&
          entry.model === exact.model &&
          !picked[entry.key],
      );
    if (!slot) {
      setMessage({ ok: false, text: t("pickup.notOnThisBooking", { name }) });
      return;
    }
    if (busy.has(exact.id)) {
      sayBusy(exact.id, exact);
      return;
    }
    assignSlot(slot, exact.id, name);
  }

  if (booking.isPending || booking.isLoading) return <LoadingSpinner />;
  if (booking.isError && !isNotFoundError(booking.error) && !booking.data) {
    return (
      <QueryError
        error={booking.error}
        message={t("errors.loadBookingFailed")}
        onRetry={() => void booking.refetch()}
        backTo="/rentals/bookings"
        backLabel={t("common:actions.backToList")}
      />
    );
  }
  if (!booking.data) {
    return (
      <RecordNotFound title={t("detail.notFound")} backTo="/rentals/bookings" />
    );
  }
  const data = booking.data;
  // Handing out is writing: an account that may only read is told before it scans, and
  // sent to the booking.
  if (!canWrite) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <ReadOnlyNotice
          module="rentals"
          instead={{
            to: `/rentals/bookings/${data.id}`,
            label: t("detail.title"),
          }}
        />
      </div>
    );
  }
  // A booking handed out, returned, cancelled or past its window has nothing to hand
  // out; its own page says what happened.
  if (!data.can_pickup) {
    return <Navigate to={`/rentals/bookings/${data.id}`} replace />;
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <ReadOnlyNotice module="rentals" />
      <StaleRecordNotice
        error={booking.error}
        onRetry={() => void booking.refetch()}
      />
      {assets.isError || kits.isError || calendar.isError ? (
        <ChoicesFailed choices={[assets, kits, calendar]} />
      ) : null}

      <Card className="flex flex-col gap-1 px-4 py-3">
        <span className="text-sm text-on-secondary">
          {t("pickup.returnBy", {
            name: data.borrower_name,
            date: `${formatDateInZone(data.ends_at, timezone)} ${formatDateInZone(
              data.ends_at,
              timezone,
              { variant: "time" },
            )}`,
          })}
        </span>
        {early ? (
          <span className="text-sm text-on-warning">
            {t("pickup.early", {
              date: formatDateInZone(data.starts_at, timezone, {
                variant: "datetime",
              }),
            })}
          </span>
        ) : null}
      </Card>

      <ScanMessage message={message} />

      <ScanCard
        code={code}
        onCode={setCode}
        onScan={scan}
        anyUnit={slots.some((slot) => slot.itemId === null)}
        kit={slots.some((slot) => Boolean(slot.kitId))}
      />
      <PickupSlots
        slots={slots}
        picked={picked}
        pickedCount={pickedCount}
        totalSlots={totalSlots}
        assetsById={assetsById}
        optionsFor={(slot, selected) =>
          optionsForSlot(slot, selected, assets.data ?? [], picked, busy, slots)
        }
        busy={busy}
        busyReason={busyReason}
        known={Boolean(assets.data && calendar.data)}
        onAssign={assignSlot}
      />
      {data.charges ? (
        <Card className="flex flex-col gap-1.5 px-3.5 py-3">
          <Input
            label={t("pickup.documentNumber")}
            maxLength={100}
            autoComplete="off"
            value={documentNumber}
            onChange={(event) => setDocumentNumber(event.target.value)}
          />
          <p className="m-0 text-xs text-on-muted">
            {t("pickup.documentHint")}
          </p>
        </Card>
      ) : null}
      <ConfirmBar
        ready={ready}
        canWrite={canWrite}
        pending={pickup.isPending}
        missing={totalSlots - pickedCount}
        onConfirm={() =>
          pickup.mutate(
            {
              id: data.id,
              data: {
                item_ids: slots
                  .map((slot) => picked[slot.key])
                  .filter((value): value is string => Boolean(value)),
                document_number: documentNumber.trim() || undefined,
              },
            },
            {
              // Replaced, not stacked: Back from the booking must not return to a
              // finished hand-out.
              onSuccess: () =>
                navigate(`/rentals/bookings/${data.id}`, { replace: true }),
              onError: (failure: unknown) => {
                const taken = takenUnit(failure);
                if (taken) {
                  const refused = new Set(
                    extractApiErrorRows(failure, "units")?.map(
                      (row) => (row as TakenUnit).item_id,
                    ),
                  );
                  setPicked((current) =>
                    Object.fromEntries(
                      Object.entries(current).filter(
                        ([, itemId]) => !refused.has(itemId),
                      ),
                    ),
                  );
                  void calendar.refetch();
                  const reason = taken.reasons?.[0];
                  setMessage({
                    ok: false,
                    text: t("pickup.assetTaken", {
                      name: units.label(taken.item_id ?? "", {
                        name: taken.item_name ?? "",
                        serial_number: taken.item_serial_number,
                      }),
                      reason:
                        reason?.label ||
                        (reason?.kind
                          ? t(BAR_KIND_KEYS[reason.kind] ?? "errors.generic")
                          : t("errors.generic")),
                    }),
                  });
                  return;
                }
                setMessage({
                  ok: false,
                  text: extractApiError(failure, t("errors.generic")),
                });
              },
            },
          )
        }
      />
    </div>
  );
}

function PickupSlots({
  slots,
  picked,
  pickedCount,
  totalSlots,
  assetsById,
  optionsFor,
  busy,
  busyReason,
  known,
  onAssign,
}: {
  slots: Slot[];
  picked: Record<string, string>;
  pickedCount: number;
  totalSlots: number;
  assetsById: Map<string, AssetOption>;
  optionsFor: (slot: Slot, selected: string) => AssetOption[];
  busy: Map<string, CalendarBar>;
  busyReason: (bar: CalendarBar) => string;
  /** The units and what holds them have loaded, so an empty list means none is free. */
  known: boolean;
  onAssign: (slot: Slot, itemId: string) => void;
}) {
  const { t } = useTranslation("rentals");
  const units = useUnitNames();

  /** Why nothing in the slot's list can be chosen, or null where something can. */
  function stuck(slot: Slot, options: AssetOption[]): string | null {
    const bar = slot.itemId ? busy.get(slot.itemId) : undefined;
    if (bar) return t("pickup.specificUnitHeld", { reason: busyReason(bar) });
    if (!known || options.some((option) => !busy.has(option.id))) return null;
    return slot.itemId ? t("pickup.specificUnitGone") : t("pickup.noneFree");
  }

  function slotState(slot: Slot, value: string, reason: string | null) {
    if (!slot.itemId) return t("pickup.anyUnitLine");
    if (value) return t("pickup.specificUnitReady");
    // No scan helps a unit that cannot go out.
    return reason ? null : t("pickup.specificUnit");
  }

  return (
    <Card className="overflow-hidden">
      <h2 className="m-0 border-b border-border px-3.5 py-3 text-sm font-semibold">
        {t("pickup.toHandOut", {
          count: totalSlots,
          picked: pickedCount,
          total: totalSlots,
        })}
      </h2>
      {slots.map((slot) => {
        const value = picked[slot.key] ?? "";
        const asset = value ? assetsById.get(value) : undefined;
        const expected = slot.itemId ? assetsById.get(slot.itemId) : undefined;
        const shown = asset ?? expected;
        const name = shown
          ? units.label(shown.id, shown)
          : slot.itemId
            ? units.label(slot.itemId, slot.unit ?? { name: slot.label })
            : slot.label;
        const options = optionsFor(slot, value);
        const reason = value ? null : stuck(slot, options);
        return (
          <div
            key={slot.key}
            className="flex flex-wrap items-center gap-2.5 border-b border-border px-3.5 py-3 last:border-b-0"
          >
            {asset ? (
              <CheckCircle2 className="h-5 w-5 flex-none text-success-700" />
            ) : (
              <CircleDashed className="h-5 w-5 flex-none text-on-muted" />
            )}
            <div className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{name}</span>
              <span className="block text-xs text-on-muted">
                {[
                  slotState(slot, value, reason),
                  slot.kitName && t("pickup.kitPart", { name: slot.kitName }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {reason ? (
                <span className="block text-xs text-on-danger [overflow-wrap:anywhere]">
                  {reason}
                </span>
              ) : null}
            </div>
            {slot.itemId && value ? null : (
              <div className="w-full sm:w-56">
                <NativeSelect
                  aria-label={t("pickup.choose", { name })}
                  value={value}
                  onChange={(event) => onAssign(slot, event.target.value)}
                >
                  <option value="">{t("pickup.chooseUnit")}</option>
                  {options.map((option) => {
                    const bar = busy.get(option.id);
                    const label = units.label(option.id, option);
                    return (
                      <option
                        key={option.id}
                        value={option.id}
                        disabled={Boolean(bar)}
                      >
                        {bar
                          ? t("pickup.heldOption", {
                              name: label,
                              reason: busyReason(bar),
                            })
                          : label}
                      </option>
                    );
                  })}
                </NativeSelect>
              </div>
            )}
          </div>
        );
      })}
    </Card>
  );
}

function ScanCard({
  code,
  onCode,
  onScan,
  anyUnit,
  kit,
}: {
  code: string;
  onCode: (value: string) => void;
  onScan: (value: string) => void;
  /** Some line books a model, so a scan is what names its unit. */
  anyUnit: boolean;
  /** Some line came from a kit, which has a code of its own. */
  kit: boolean;
}) {
  const { t } = useTranslation("rentals");
  return (
    <Card className="flex flex-col gap-2 px-3.5 py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <Input
          id="pickup-scan"
          label={t("pickup.scan")}
          value={code}
          onChange={(event) => onCode(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onScan(code);
            }
          }}
          placeholder={t("pickup.scanPlaceholder")}
        />
        <Button
          type="button"
          variant="outline"
          className="w-full sm:w-auto"
          onClick={() => onScan(code)}
        >
          <ScanLine className="mr-1.5 h-4 w-4" />
          {t("pickup.scanButton")}
        </Button>
      </div>
      {anyUnit ? (
        <p className="m-0 text-xs text-on-muted">{t("pickup.scanHint")}</p>
      ) : null}
      {kit ? (
        <p className="m-0 text-xs text-on-muted">{t("pickup.kitScanHint")}</p>
      ) : null}
    </Card>
  );
}

function ConfirmBar({
  ready,
  canWrite,
  pending,
  missing,
  onConfirm,
}: {
  ready: boolean;
  canWrite: boolean;
  pending: boolean;
  missing: number;
  onConfirm: () => void;
}) {
  const { t } = useTranslation("rentals");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const label = ready
    ? t("pickup.confirm")
    : t("pickup.missing", { count: missing });
  const disabled = !ready || !canWrite;
  if (isPhone) {
    return (
      <ActionBar
        next={{ label, disabled, isLoading: pending, onClick: onConfirm }}
      />
    );
  }
  return (
    <div className="sticky bottom-2 z-[var(--z-sticky)] rounded-xl border border-border bg-surface-card p-3">
      <Button
        type="button"
        variant="primary"
        className="w-full"
        disabled={disabled}
        isLoading={pending}
        onClick={onConfirm}
      >
        {label}
      </Button>
    </div>
  );
}
