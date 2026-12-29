import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link } from "react-router-dom";
import { PackageOpen, Plus, Trash2 } from "lucide-react";

import {
  formatQuantityLocale,
  Button,
  EmptyState,
  InlineQueryError,
  NativeSelect,
  SearchableCombobox,
  buttonVariants,
  categoryLabel,
  formatDateInZone,
  useOrganizationTimezone,
  type usePartnerPicker,
} from "@/module-sdk";

import type {
  AssetOption,
  ConflictDetail,
  KitListRow,
  CheckPrices,
  LineCheck,
  ModelOption,
} from "../api/rentals";
import { useBufferRules } from "../hooks/useRentals";
import { holdText } from "../lib/hold";
import { countedText, useMoney } from "../lib/money";
import { useUnitNames } from "../hooks/useUnitNames";
import { DateTimeField } from "./DateTimeField";
import { NewClientBox, type ClientSuggestion } from "./NewClientBox";

type PartnerListFailure = ReturnType<typeof usePartnerPicker>["failure"];

export type Who = "partner" | "member";

const WHO_KEYS: Record<Who, string> = {
  partner: "form.whoKinds.partner",
  member: "form.whoKinds.member",
};

export type LineDraft = {
  key: number;
  kind: "model" | "asset" | "kit";
  model: string;
  itemId: string;
  kitId: string;
  quantity: number;
};

export type BorrowerOption = { id: string; name: string };

/** What one line of the sheet costs for the chosen window. */
export type LinePrice = {
  price: CheckPrices["lines"][number];
  currency?: string | null;
};

/** The client field's id: closing the new-client box gives the focus back to it. */
const BOOKING_PARTNER_FIELD_ID = "rentals-booking-partner";

/**
 * The clients added from this form, beside the ones the register lists. The register
 * answers nothing while its module is off, and the field must still name the client
 * just added. Under typed text a client is offered only when the name matches.
 */
function useAddedClients(
  listed: BorrowerOption[],
  onSearch?: (query: string) => void,
) {
  const [added, setAdded] = useState<BorrowerOption[]>([]);
  const [typed, setTyped] = useState("");
  const query = typed.trim().toLocaleLowerCase();
  const unlisted = added.filter(
    (client) =>
      client.name.toLocaleLowerCase().includes(query) &&
      !listed.some((option) => option.id === client.id),
  );
  return {
    options: [...unlisted, ...listed],
    add: (client: BorrowerOption) =>
      setAdded((current) => [client, ...current]),
    search: (value: string) => {
      setTyped(value);
      onSearch?.(value);
    },
  };
}

export function BorrowerSection({
  who,
  onWho,
  partnerId,
  onPartnerId,
  memberId,
  onMemberId,
  onClientDraft,
  partners,
  partnersLoading,
  partnersFailure,
  onPartnerSearch,
  members,
  suggested,
}: {
  who: Who;
  onWho: (value: Who) => void;
  partnerId: string;
  onPartnerId: (value: string) => void;
  memberId: string;
  onMemberId: (value: string) => void;
  /** Whether the new-client box holds something typed. */
  onClientDraft: (typed: boolean) => void;
  partners: BorrowerOption[];
  partnersLoading?: boolean;
  partnersFailure?: PartnerListFailure;
  onPartnerSearch?: (query: string) => void;
  members: BorrowerOption[];
  /** A client the register lacks: the box to add them opens filled in. */
  suggested?: ClientSuggestion;
}) {
  const { t } = useTranslation("rentals");
  // Held here, not in the client field, which unmounts when "Member" is chosen.
  const clients = useAddedClients(partners, onPartnerSearch);
  return (
    <fieldset className="flex flex-col gap-2.5">
      <legend className="mb-2 text-sm font-semibold">{t("form.who")}</legend>
      <div className="flex flex-wrap gap-2 md:gap-1.5">
        {(["partner", "member"] as Who[]).map((kind) => (
          <Button
            key={kind}
            type="button"
            variant={who === kind ? "primary" : "outline"}
            aria-pressed={who === kind}
            className="rounded-full"
            onClick={() => onWho(kind)}
          >
            {t(WHO_KEYS[kind])}
          </Button>
        ))}
      </div>
      {who === "partner" ? (
        <BookingClientField
          partnerId={partnerId}
          onPartnerId={onPartnerId}
          partners={clients.options}
          partnersLoading={partnersLoading}
          partnersFailure={partnersFailure}
          onPartnerSearch={clients.search}
          onAdded={clients.add}
          onDraft={onClientDraft}
          suggested={suggested}
        />
      ) : (
        <NativeSelect
          label={t("form.member")}
          value={memberId}
          onChange={(event) => onMemberId(event.target.value)}
        >
          <option value="">{t("form.chooseMember")}</option>
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </NativeSelect>
      )}
    </fieldset>
  );
}

/** The client field, with the box that adds a client the list lacks. */
function BookingClientField({
  partnerId,
  onPartnerId,
  partners,
  partnersLoading,
  partnersFailure,
  onPartnerSearch,
  onAdded,
  onDraft,
  suggested,
}: {
  partnerId: string;
  onPartnerId: (value: string) => void;
  partners: BorrowerOption[];
  partnersLoading?: boolean;
  partnersFailure?: PartnerListFailure;
  onPartnerSearch: (query: string) => void;
  onAdded: (client: BorrowerOption) => void;
  onDraft: (typed: boolean) => void;
  suggested?: ClientSuggestion;
}) {
  const { t } = useTranslation("rentals");
  // The name typed into the list, while the box for a new client is open.
  const [typedName, setAdding] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const offered = suggested && !partnerId && !dismissed ? suggested : undefined;
  const adding = typedName ?? offered?.name ?? null;

  function close() {
    setDismissed(true);
    document.getElementById(BOOKING_PARTNER_FIELD_ID)?.focus();
    setAdding(null);
  }

  return (
    <div>
      <SearchableCombobox
        id={BOOKING_PARTNER_FIELD_ID}
        label={t("form.partner")}
        options={partners}
        onSearchChange={onPartnerSearch}
        loading={partnersLoading}
        failure={partnersFailure}
        value={partnerId}
        onChange={onPartnerId}
        placeholder={t("form.choosePartner")}
        searchPlaceholder={t("form.searchPartner")}
        emptyMessage={t("form.noPartnersFound")}
        title={t("form.partner")}
        createLabel={t("client.new")}
        onCreateNew={setAdding}
        alwaysOfferCreate
      />
      {adding !== null ? (
        <div className="mt-3">
          <NewClientBox
            initialName={adding}
            suggested={offered}
            onDraft={onDraft}
            onCreated={(client) => {
              // The typed query filters out the client just added; clearing it lets
              // the field show their name.
              onPartnerSearch("");
              onAdded(client);
              onPartnerId(client.id);
              close();
            }}
            onCancel={close}
          />
        </div>
      ) : null}
    </div>
  );
}

/** The hours kept free around bookings, where any are set. */
function BufferHint() {
  const { t } = useTranslation("rentals");
  const rules = useBufferRules();
  if (rules.isError)
    return (
      <InlineQueryError
        error={rules.error}
        message={t("errors.loadBuffers")}
        onRetry={() => void rules.refetch()}
      />
    );
  if (!rules.data?.length) return null;
  const listed = rules.data.map((rule) => {
    const name =
      rule.model ??
      categoryLabel(t, rule.category_code, rule.category_name ?? "");
    const hours = t("buffers.hours", {
      before: rule.hours_before,
      after: rule.hours_after,
    });
    return `${name}: ${hours}`;
  });
  return (
    <p className="text-xs text-on-muted">
      {t("form.bufferHint", { rules: listed.join("; ") })}
    </p>
  );
}

export function WindowSection({
  startDate,
  onStartDate,
  startTime,
  onStartTime,
  endDate,
  onEndDate,
  endTime,
  onEndTime,
  windowReady,
}: {
  startDate: string;
  onStartDate: (value: string) => void;
  startTime: string;
  onStartTime: (value: string) => void;
  endDate: string;
  onEndDate: (value: string) => void;
  endTime: string;
  onEndTime: (value: string) => void;
  windowReady: boolean;
}) {
  const { t } = useTranslation("rentals");
  return (
    <fieldset className="flex flex-col gap-2.5">
      <legend className="mb-2 text-sm font-semibold">{t("form.when")}</legend>
      <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
        <DateTimeField
          id="rental-start"
          label={t("form.pickup")}
          date={startDate}
          time={startTime}
          onDateChange={onStartDate}
          onTimeChange={onStartTime}
        />
        <DateTimeField
          id="rental-end"
          label={t("form.return")}
          date={endDate}
          time={endTime}
          onDateChange={onEndDate}
          onTimeChange={onEndTime}
          error={!windowReady ? t("form.windowOrder") : undefined}
        />
      </div>
      <BufferHint />
    </fieldset>
  );
}

export function LinesSection({
  lines,
  models,
  assets,
  kits,
  checks,
  prices,
  noEquipment,
  onUpdate,
  onAdd,
  onRemove,
  onMoveWindow,
}: {
  lines: LineDraft[];
  models: ModelOption[];
  assets: AssetOption[];
  kits: KitListRow[];
  /** One entry per line, in order; none for a line with nothing chosen. */
  checks: (LineCheck | undefined)[];
  /** One entry per line, in order; none where the line has no price. */
  prices: (LinePrice | undefined)[];
  /** The fleet is empty: a picker would offer nothing and cannot save. */
  noEquipment: boolean;
  onUpdate: (key: number, patch: Partial<LineDraft>) => void;
  onAdd: () => void;
  onRemove: (key: number) => void;
  onMoveWindow: (startsAt: string, endsAt: string) => void;
}) {
  const { t } = useTranslation("rentals");
  if (noEquipment) {
    return (
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-semibold">{t("form.what")}</legend>
        <EmptyState
          variant="compact"
          icon={PackageOpen}
          title={t("form.noEquipment")}
          description={t("form.noEquipmentHint")}
          primaryAction={
            <Link
              to="/equipment/add"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              {t("form.addEquipment")}
            </Link>
          }
        />
      </fieldset>
    );
  }
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-sm font-semibold">{t("form.what")}</legend>
      {/* In the section, before any kit is picked, so choosing the kit tab neither
          grows a card nor moves the Add equipment line. */}
      {kits.length ? (
        <p className="-mt-1 text-xs text-on-muted">{t("form.kitHint")}</p>
      ) : null}
      {lines.map((line, index) => (
        <LineEditor
          key={line.key}
          line={line}
          check={checks[index]}
          price={prices[index]}
          models={models}
          assets={assets}
          kits={kits}
          onUpdate={(patch) => onUpdate(line.key, patch)}
          onRemove={lines.length > 1 ? () => onRemove(line.key) : undefined}
          onMoveWindow={onMoveWindow}
          canAdd={line.kind === "model"}
        />
      ))}
      <Button
        type="button"
        variant="outline"
        className="w-full border-dashed"
        onClick={onAdd}
      >
        <Plus className="mr-1.5 h-4 w-4" />
        {t("form.addLine")}
      </Button>
    </fieldset>
  );
}

function lineKindHint(
  t: TFunction<["rentals", "common"]>,
  line: LineDraft,
  check: LineCheck | undefined,
  modelTotal: number | undefined,
  selectedKit: KitListRow | undefined,
): string | null {
  if (line.kind === "model" && check?.ok && modelTotal) {
    return t("form.freeOf", {
      available: check.available,
      total: modelTotal,
    });
  }
  if (line.kind === "kit" && selectedKit) {
    return selectedKit.summary
      ? `${selectedKit.summary} · ${t("kits.memberCount", { count: selectedKit.member_count })}`
      : t("kits.memberCount", { count: selectedKit.member_count });
  }
  return null;
}

function LineEditor({
  line,
  check,
  price,
  models,
  assets,
  kits,
  onUpdate,
  onRemove,
  onMoveWindow,
  canAdd,
}: {
  line: LineDraft;
  check?: LineCheck;
  price?: LinePrice;
  models: ModelOption[];
  assets: AssetOption[];
  kits: KitListRow[];
  onUpdate: (patch: Partial<LineDraft>) => void;
  onRemove?: () => void;
  onMoveWindow: (startsAt: string, endsAt: string) => void;
  canAdd: boolean;
}) {
  const { t } = useTranslation(["rentals", "common"]);
  const timezone = useOrganizationTimezone();
  const conflicts = check && !check.ok ? (check.conflicts ?? []) : [];
  const nearest = check?.nearest_window;
  const modelTotal = models.find(
    (option) => option.model === line.model,
  )?.total_units;
  const selectedKit = kits.find((kit) => kit.id === line.kitId);
  // One hint row in every kind, so the block's height does not depend on the kind; a
  // kit's contents take this row.
  const lineHint = lineKindHint(t, line, check, modelTotal, selectedKit);
  return (
    <div
      className={`rounded-xl border ${
        conflicts.length ? "border-red-200" : "border-border"
      }`}
    >
      <div className="flex flex-col gap-2 px-3.5 py-3">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={line.kind === "model" ? "primary" : "outline"}
              aria-pressed={line.kind === "model"}
              onClick={() => onUpdate({ kind: "model" })}
            >
              {t("form.modelLine")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={line.kind === "asset" ? "primary" : "outline"}
              aria-pressed={line.kind === "asset"}
              onClick={() => onUpdate({ kind: "asset" })}
            >
              {t("form.assetLine")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={line.kind === "kit" ? "primary" : "outline"}
              onClick={() => onUpdate({ kind: "kit" })}
            >
              {t("form.kitLine")}
            </Button>
          </div>
          {onRemove ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0"
              aria-label={t("form.removeLine")}
              onClick={onRemove}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          ) : null}
        </div>
        {/* The count keeps its place in every kind, so switching to a unit or a kit
            does not reshape the picker's row. */}
        <div className="grid grid-cols-1 gap-2 xs:grid-cols-[minmax(0,1fr)_auto] xs:items-start">
          <div className="min-w-0">
            <LinePicker
              line={line}
              models={models}
              assets={assets}
              kits={kits}
              onUpdate={onUpdate}
            />
          </div>
          {/* On a phone the count drops under the picker: beside it a 144px stepper
              clipped the model name. */}
          {/* Named by the shared actions: "More" would clash with the phone
              navigation bar's button. */}
          <div className="flex h-control items-center justify-end gap-1 justify-self-end md:h-10 xs:w-[7.5rem] xs:justify-self-auto">
            {canAdd ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t("common:actions.decrease")}
                  onClick={() =>
                    onUpdate({ quantity: Math.max(1, line.quantity - 1) })
                  }
                >
                  −
                </Button>
                <span className="w-6 text-center text-sm tabular-nums">
                  {line.quantity}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t("common:actions.increase")}
                  onClick={() => onUpdate({ quantity: line.quantity + 1 })}
                >
                  +
                </Button>
              </>
            ) : check?.ok ? (
              <span className="flex h-control items-center rounded-full bg-success-50 px-2.5 text-xs font-medium text-success-800 md:h-10">
                {t("form.fits")}
              </span>
            ) : null}
          </div>
          <div className="mt-1 min-h-4 text-xs leading-4 text-on-muted">
            {lineHint}
          </div>
        </div>
        {price && !conflicts.length ? (
          <LinePriceRow line={line} quoted={price} />
        ) : null}
      </div>
      {conflicts.length ? (
        <LineConflict
          line={line}
          check={check}
          conflicts={conflicts}
          nearest={nearest}
          timezone={timezone}
          onUpdate={onUpdate}
          onMoveWindow={onMoveWindow}
        />
      ) : null}
    </div>
  );
}

/** How the line was counted, and what it comes to. */
function LinePriceRow({
  line,
  quoted: { price, currency },
}: {
  line: LineDraft;
  quoted: LinePrice;
}) {
  const { t } = useTranslation("rentals");
  const money = useMoney();
  if (price.amount == null) return null;
  const counted = countedText(t, price.counted);
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2 text-sm">
      <span className="min-w-0 text-on-muted">
        {line.kind === "model" && line.quantity > 1
          ? t("price.lineCounted", {
              counted,
              quantity: formatQuantityLocale(line.quantity),
            })
          : counted}
      </span>
      <span className="whitespace-nowrap font-medium tabular-nums">
        {money(price.amount, currency)}
      </span>
    </div>
  );
}

/** What an equipment line picks: a model and a count, a specific unit, or a kit. */
function LinePicker({
  line,
  models,
  assets,
  kits,
  onUpdate,
}: {
  line: LineDraft;
  models: ModelOption[];
  assets: AssetOption[];
  kits: KitListRow[];
  onUpdate: (patch: Partial<LineDraft>) => void;
}) {
  const units = useUnitNames();
  const { t } = useTranslation("rentals");
  if (line.kind === "model") {
    return (
      <NativeSelect
        aria-label={t("form.model")}
        value={line.model}
        onChange={(event) => onUpdate({ model: event.target.value })}
      >
        <option value="">{t("form.chooseModel")}</option>
        {models.map((model) => (
          <option key={model.model} value={model.model}>
            {model.model} · {t("form.units", { count: model.total_units })}
          </option>
        ))}
      </NativeSelect>
    );
  }
  if (line.kind === "asset") {
    return (
      <NativeSelect
        aria-label={t("form.asset")}
        value={line.itemId}
        onChange={(event) => onUpdate({ itemId: event.target.value })}
      >
        <option value="">{t("form.chooseAsset")}</option>
        {assets.map((asset) => (
          <option key={asset.id} value={asset.id}>
            {units.label(asset.id, asset)}
          </option>
        ))}
      </NativeSelect>
    );
  }
  // Not a native select, which cuts a long name silently: this trigger wraps it, and
  // the name is the only place the sheet says which set is booked.
  return (
    <SearchableCombobox
      aria-label={t("form.chooseKit")}
      placeholder={t("form.chooseKit")}
      title={t("form.chooseKit")}
      clearable
      options={kits.map((kit) => ({
        id: kit.id,
        name: `${kit.name} · ${t("kits.memberCount", {
          count: kit.member_count,
        })}`,
      }))}
      value={line.kitId}
      onChange={(kitId) => onUpdate({ kitId })}
    />
  );
}

function LineConflict({
  line,
  check,
  conflicts,
  nearest,
  timezone,
  onUpdate,
  onMoveWindow,
}: {
  line: LineDraft;
  check?: LineCheck;
  conflicts: ConflictDetail[];
  nearest?: LineCheck["nearest_window"];
  timezone?: string;
  onUpdate: (patch: Partial<LineDraft>) => void;
  onMoveWindow: (startsAt: string, endsAt: string) => void;
}) {
  const { t } = useTranslation("rentals");
  const units = useUnitNames();
  const maxQuantity = check?.max_quantity ?? 1;
  // The same unit asked for twice is an error in the form, not a shortage: "Only 0 of 1
  // are free" would explain nothing.
  const duplicateUnit = conflicts.some(
    (conflict) => conflict.kind === "duplicate_unit",
  );
  return (
    <div role="alert" className="flex flex-col gap-2.5 bg-red-50 px-3.5 py-3">
      <span className="text-sm font-semibold text-on-danger">
        {duplicateUnit
          ? t("form.duplicateUnit")
          : t("form.doesNotFit", {
              available: check?.available ?? 0,
              requested: check?.requested ?? line.quantity,
            })}
      </span>
      <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4 text-xs text-on-danger">
        {conflicts
          .filter((conflict) => conflict.kind !== "duplicate_unit")
          .slice(0, 6)
          .map((conflict, conflictIndex) => {
            let text: string;
            const outOfUse = conflict.kind === "out_of_use";
            // A hold by the register's own status has no end date to name.
            const heldByStatus = outOfUse || conflict.kind === "maintenance";
            const unitName = conflict.item_name
              ? units.label(conflict.item_id ?? "", {
                  name: conflict.item_name,
                  serial_number: conflict.item_serial_number,
                })
              : null;
            if (heldByStatus) {
              text = outOfUse ? t("form.outOfUse") : t("form.inMaintenance");
            } else if (conflict.kind === "block") {
              text = t("form.blocked", {
                reason: conflict.reason ?? conflict.label,
                date: conflict.ends_at
                  ? formatDateInZone(conflict.ends_at, timezone)
                  : "",
              });
            } else if (conflict.kind === "model_booking") {
              text = t("form.heldBy", {
                name: conflict.label,
                // i18next pluralises only on a number, and the API sends the count as a
                // string (a conflict's reason is text for the other kinds).
                count: Number(conflict.reason ?? 0),
              });
            } else {
              // A hold with a start and no end lasts until the return.
              const open = conflict.held_from && !conflict.held_until;
              text = holdText(
                t,
                timezone,
                conflict.label,
                conflict.held_from ?? conflict.starts_at,
                open ? null : (conflict.ends_at ?? ""),
              );
            }
            return (
              <li key={`${conflict.kind}-${conflictIndex}`}>
                {unitName ? `${unitName}: ` : ""}
                {text}
                {heldByStatus && conflict.item_id ? (
                  <>
                    {" "}
                    <Link
                      to={`/equipment/${conflict.item_id}?tab=maintenance`}
                      aria-label={
                        outOfUse
                          ? t("form.openInspectionsNamed", {
                              name: unitName ?? conflict.label,
                            })
                          : t("form.openRepairNamed", {
                              name: unitName ?? conflict.label,
                            })
                      }
                      className="font-medium underline underline-offset-2"
                    >
                      {outOfUse
                        ? t("form.openInspections")
                        : t("form.openRepair")}
                    </Link>
                  </>
                ) : null}
              </li>
            );
          })}
      </ul>
      <div className="flex flex-wrap gap-2">
        {line.kind === "model" && (check?.max_quantity ?? 0) > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onUpdate({ quantity: maxQuantity })}
          >
            {t("form.reduceTo", { count: maxQuantity })}
          </Button>
        ) : null}
        {nearest ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onMoveWindow(nearest.starts_at, nearest.ends_at)}
          >
            {t("form.moveTo", {
              from: formatDateInZone(nearest.starts_at, timezone, {
                variant: "datetime",
              }),
              to: formatDateInZone(nearest.ends_at, timezone, {
                variant: "datetime",
              }),
            })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
