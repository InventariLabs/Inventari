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
  StaleRecordNotice,
  ActionBar,
  PHONE_QUERY,
  useMediaQuery,
} from "@/module-sdk";

import type { AssetOption, Booking, CalendarBar } from "../api/rentals";
import { rentalsApi } from "../api/rentals";
import {
  useBooking,
  useCalendar,
  useKits,
  usePickupBooking,
  useRentalAssets,
} from "../hooks/useRentals";
import { useUnitNames } from "../hooks/useUnitNames";

type Slot = {
  key: string;
  lineId: string;
  itemId: string | null;
  model: string | null;
  label: string;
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

/**
 * The units another booking, block or buffer holds before this booking ends: not
 * offered at pickup, and a scan of one is refused with the reason. An early hand-out
 * takes its units from now on, so the time up to the start counts too.
 */
function useUnitsBusyForHandOut(booking: Booking | undefined) {
  const [openedAt] = useState(() => new Date().toISOString());
  const startsAt = booking?.starts_at ?? "";
  const from =
    startsAt && new Date(startsAt) > new Date(openedAt) ? openedAt : startsAt;
  const { data, isError, isLoading } = useCalendar(
    from,
    booking?.ends_at ?? "",
    undefined,
    undefined,
    Boolean(booking),
  );
  const busy = useMemo(() => {
    const found = new Map<string, CalendarBar>();
    // While the calendar is loading or failed, guess nothing: the confirm names a taken
    // unit and what holds it.
    if (!booking || isLoading || isError) return found;
    const starts = new Date(from).getTime();
    const ends = new Date(booking.ends_at).getTime();
    for (const group of data?.groups ?? []) {
      for (const unit of group.units) {
        const bar = (unit.bars ?? []).find(
          (entry) =>
            entry.kind !== "returned" &&
            entry.booking_id !== booking.id &&
            new Date(entry.starts_at).getTime() < ends &&
            starts < new Date(entry.ends_at).getTime(),
        );
        if (bar) found.set(unit.item_id, bar);
      }
    }
    return found;
  }, [booking, data, from, isError, isLoading]);
  return { busy, isError };
}

/**
 * The slots a kit scan fills: its own members and, for a model member, the first free
 * units of that model.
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
  const candidates = (model: string | null) =>
    assets.filter(
      (asset) =>
        asset.model === model &&
        !used.has(asset.id) &&
        !busy.has(asset.id) &&
        !allSlots.some(
          (entry) => entry.model === null && entry.itemId === asset.id,
        ),
    );
  for (const slot of kitSlots) {
    if (next[slot.key]) {
      used.add(next[slot.key]);
      continue;
    }
    let chosen = slot.itemId;
    if (!chosen) {
      chosen =
        candidates(slot.model).find((asset) => !used.has(asset.id))?.id ?? null;
    }
    if (!chosen) return null;
    next[slot.key] = chosen;
    used.add(chosen);
  }
  return next;
}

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
  return assets.filter(
    (asset) =>
      asset.model === slot.model &&
      (asset.id === selected || !taken.has(asset.id)) &&
      !busy.has(asset.id) &&
      !allSlots.some(
        (entry) => entry.model === null && entry.itemId === asset.id,
      ),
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
  const { busy, isError: calendarFailed } = useUnitsBusyForHandOut(
    booking.data,
  );
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [code, setCode] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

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

  function assignSlot(slot: Slot, itemId: string, viaScan: boolean) {
    setPicked((current) => ({ ...current, [slot.key]: itemId }));
    const asset = assetsById.get(itemId);
    const name = asset ? units.label(asset.id, asset) : itemId;
    if (viaScan) {
      setMessage({
        ok: true,
        text:
          slot.model !== null
            ? t("pickup.scanResolvedModel", {
                name,
                model: slot.model,
              })
            : t("pickup.scanMatched", { name }),
      });
    }
  }

  function handOutKit(kitId: string, kitName: string) {
    const kitSlots = slots.filter((slot) => slot.kitId === kitId);
    if (kitSlots.length === 0) return false;
    const next = resolveKit(kitSlots, picked, assets.data ?? [], busy, slots);
    if (!next) {
      setMessage({
        ok: false,
        text: t("pickup.kitUnitsMissing", { name: kitName }),
      });
      return false;
    }
    setPicked(next);
    setMessage({ ok: true, text: t("pickup.kitScanned", { name: kitName }) });
    return true;
  }

  async function scan(raw: string) {
    const value = raw.trim();
    if (!value) return;
    setCode("");
    const kit = kits.isLoading
      ? undefined
      : (kits.data ?? []).find(
          (entry) =>
            entry.code.toLowerCase() === value.toLowerCase() ||
            entry.name.toLowerCase() === value.toLowerCase(),
        );
    if (kit) {
      handOutKit(kit.id, kit.name);
      return;
    }
    try {
      const matches = await rentalsApi.assets({ search: value });
      const exact =
        matches.find(
          (asset) =>
            asset.barcode === value ||
            asset.serial_number === value ||
            asset.asset_tag === value ||
            asset.label_code === value,
        ) ?? matches[0];
      if (!exact) {
        setMessage({ ok: false, text: t("pickup.nothingFound") });
        return;
      }
      if (Object.values(picked).includes(exact.id)) {
        setMessage({
          ok: false,
          text: t("pickup.alreadyPicked", {
            name: units.label(exact.id, exact),
          }),
        });
        return;
      }
      const slot =
        slots.find(
          (entry) =>
            entry.itemId === exact.id &&
            !picked[entry.key] &&
            entry.model === null,
        ) ??
        slots.find(
          (entry) => entry.model === exact.model && !picked[entry.key],
        );
      if (!slot) {
        setMessage({
          ok: false,
          text: t("pickup.notOnThisBooking", {
            name: units.label(exact.id, exact),
          }),
        });
        return;
      }
      const taken = busy.get(exact.id);
      if (taken) {
        setMessage({
          ok: false,
          text: t("pickup.busyUnit", {
            name: units.label(exact.id, exact),
            reason: busyReason(taken),
          }),
        });
        return;
      }
      assignSlot(slot, exact.id, true);
    } catch {
      setMessage({ ok: false, text: t("pickup.nothingFound") });
    }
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
      {assets.isError || kits.isError || calendarFailed ? (
        <p
          role="alert"
          className="m-0 rounded-lg bg-red-50 p-3 text-sm text-on-danger"
        >
          {t("errors.loadChoices")}
        </p>
      ) : null}

      <Card className="px-4 py-3">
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
      </Card>

      {message ? (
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
      ) : null}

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
  onAssign,
}: {
  slots: Slot[];
  picked: Record<string, string>;
  pickedCount: number;
  totalSlots: number;
  assetsById: Map<string, AssetOption>;
  optionsFor: (slot: Slot, selected: string) => AssetOption[];
  onAssign: (slot: Slot, itemId: string, viaScan: boolean) => void;
}) {
  const { t } = useTranslation("rentals");
  const units = useUnitNames();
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
            ? units.label(slot.itemId, { name: slot.label })
            : slot.label;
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
                {slot.itemId
                  ? value
                    ? t("pickup.specificUnitReady")
                    : t("pickup.specificUnit")
                  : t("pickup.anyUnitLine")}
                {slot.kitName
                  ? ` · ${t("pickup.kitPart", { name: slot.kitName })}`
                  : ""}
              </span>
            </div>
            {slot.itemId && value ? null : (
              <div className="w-full sm:w-56">
                <NativeSelect
                  aria-label={t("pickup.choose", { name })}
                  value={value}
                  onChange={(event) =>
                    onAssign(slot, event.target.value, false)
                  }
                >
                  <option value="">{t("pickup.chooseUnit")}</option>
                  {optionsFor(slot, value).map((option) => (
                    <option key={option.id} value={option.id}>
                      {units.label(option.id, option)}
                    </option>
                  ))}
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
