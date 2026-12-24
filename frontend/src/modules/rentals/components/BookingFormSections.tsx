import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { PackageOpen, Plus, Trash2 } from "lucide-react";

import {
  Button,
  EmptyState,
  InlineQueryError,
  Input,
  NativeSelect,
  PARTNER_TYPES,
  SearchableCombobox,
  buttonVariants,
  categoryLabel,
  formatDateInZone,
  useOrganizationTimezone,
  type usePartnerPicker,
} from "@/module-sdk";
import {
  PartnerInlineCreate,
  usePartnerCreateLayer,
} from "@/modules/partners/moduleApi";

import type {
  AssetOption,
  ConflictDetail,
  KitListRow,
  LineCheck,
  ModelOption,
} from "../api/rentals";
import { useBufferRules } from "../hooks/useRentals";
import { holdText } from "../lib/hold";
import { useUnitNames } from "../hooks/useUnitNames";
import { DateTimeField } from "./DateTimeField";

type PartnerListFailure = ReturnType<typeof usePartnerPicker>["failure"];

export type Who = "partner" | "member" | "external";

const WHO_KEYS: Record<Who, string> = {
  partner: "form.whoKinds.partner",
  member: "form.whoKinds.member",
  external: "form.whoKinds.external",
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

/** The partner field's id — the inline create layer returns focus to it. */
const BOOKING_PARTNER_FIELD_ID = "rentals-booking-partner";

export function BorrowerSection({
  who,
  onWho,
  partnerId,
  onPartnerId,
  memberId,
  onMemberId,
  name,
  onName,
  email,
  onEmail,
  partners,
  partnersLoading,
  partnersFailure,
  onPartnerSearch,
  canCreatePartner,
  createPartnerLabel,
  partnerNote,
  members,
}: {
  who: Who;
  onWho: (value: Who) => void;
  partnerId: string;
  onPartnerId: (value: string) => void;
  memberId: string;
  onMemberId: (value: string) => void;
  name: string;
  onName: (value: string) => void;
  email: string;
  onEmail: (value: string) => void;
  partners: BorrowerOption[];
  partnersLoading?: boolean;
  partnersFailure?: PartnerListFailure;
  onPartnerSearch?: (query: string) => void;
  canCreatePartner: boolean;
  createPartnerLabel: string;
  /** Why the field offers no create door, in the reader's words. */
  partnerNote: string;
  members: BorrowerOption[];
}) {
  const { t } = useTranslation("rentals");
  return (
    <fieldset className="flex flex-col gap-2.5">
      <legend className="mb-2 text-sm font-semibold">{t("form.who")}</legend>
      <div className="flex flex-wrap gap-1.5">
        {(["partner", "member", "external"] as Who[]).map((kind) => (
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
        <BookingPartnerField
          partnerId={partnerId}
          onPartnerId={onPartnerId}
          partners={partners}
          partnersLoading={partnersLoading}
          partnersFailure={partnersFailure}
          onPartnerSearch={onPartnerSearch}
          canCreatePartner={canCreatePartner}
          createPartnerLabel={createPartnerLabel}
          partnerNote={partnerNote}
        />
      ) : who === "member" ? (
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
      ) : (
        <div className="field-row grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label={t("form.name")}
            value={name}
            onChange={(event) => onName(event.target.value)}
            required
          />
          <Input
            label={t("form.email")}
            type="email"
            value={email}
            onChange={(event) => onEmail(event.target.value)}
          />
        </div>
      )}
    </fieldset>
  );
}

/** The partner field, with the form that adds a partner this list lacks. */
function BookingPartnerField({
  partnerId,
  onPartnerId,
  partners,
  partnersLoading,
  partnersFailure,
  onPartnerSearch,
  canCreatePartner,
  createPartnerLabel,
  partnerNote,
}: {
  partnerId: string;
  onPartnerId: (value: string) => void;
  partners: BorrowerOption[];
  partnersLoading?: boolean;
  partnersFailure?: PartnerListFailure;
  onPartnerSearch?: (query: string) => void;
  canCreatePartner: boolean;
  createPartnerLabel: string;
  partnerNote: string;
}) {
  const { t } = useTranslation("rentals");
  const create = usePartnerCreateLayer({
    roleTypes: PARTNER_TYPES,
    onAccepted: (id) => {
      // The typed query narrowed the list the created partner is not on yet;
      // clearing it lets the field name the partner it now holds.
      onPartnerSearch?.("");
      onPartnerId(id);
    },
  });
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
        createLabel={canCreatePartner ? createPartnerLabel : undefined}
        onCreateNew={canCreatePartner ? create.handleCreate : undefined}
        alwaysOfferCreate
      />
      {canCreatePartner ? null : (
        <p className="mt-1 text-xs text-on-muted">{partnerNote}</p>
      )}
      {canCreatePartner && create.open ? (
        <div className="mt-3">
          <PartnerInlineCreate
            initialName={create.query}
            roleTypes={PARTNER_TYPES}
            onCreated={create.handleCreated}
            onCancel={create.handleCancel}
            returnFocusId={BOOKING_PARTNER_FIELD_ID}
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
      {/* The kit explanation sits with the section, not inside a line: it is
          shown before any kit is picked, so choosing that tab neither grows a
          card nor moves the Add equipment line under it. */}
      {kits.length ? (
        <p className="-mt-1 text-xs text-on-muted">{t("form.kitHint")}</p>
      ) : null}
      {lines.map((line, index) => (
        <LineEditor
          key={line.key}
          line={line}
          check={checks[index]}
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

function LineEditor({
  line,
  check,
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
  // One hint row under the picker in every kind. The block's height then does
  // not depend on which kind is chosen. A kit's contents occupy this row
  // rather than adding a second one.
  const lineHint =
    line.kind === "model" && check?.ok && modelTotal
      ? t("form.freeOf", {
          available: check.available,
          total: modelTotal,
        })
      : line.kind === "kit" && selectedKit
        ? selectedKit.summary
          ? `${selectedKit.summary} · ${t("kits.memberCount", { count: selectedKit.member_count })}`
          : t("kits.memberCount", { count: selectedKit.member_count })
        : null;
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
        {/* The count sits on the picker's own line and keeps its place in
            every kind, so switching to a unit or a kit does not re-shape the
            row the picker sits on. The hint row under it exists in every kind
            for the same reason. */}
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
          {/* The count keeps the picker's height on a desktop row. On a phone
              it drops under the picker instead of taking a fixed 144px beside
              it: a 44px touch stepper there left the model name clipped. */}
          {/* The shared actions name the buttons: on a phone the navigation
              bar also carries a More button, so the stepper never shares it. */}
          <div className="flex h-11 items-center justify-end gap-1 justify-self-end md:h-10 xs:w-[7.5rem] xs:justify-self-auto">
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
              <span className="flex h-11 items-center rounded-full bg-success-50 px-2.5 text-xs font-medium text-success-800 md:h-10">
                {t("form.fits")}
              </span>
            ) : null}
          </div>
          <div className="mt-1 min-h-4 text-xs leading-4 text-on-muted">
            {lineHint}
          </div>
        </div>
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
  // A kit's name is chosen whole, not cut at the width of a phone: the
  // trigger wraps the record it names, the same way every combobox trigger
  // does. A native select clipped the name silently, and the name is the only
  // place the sheet says which set is booked.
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

/** Holds the register's own status puts on a unit: what each says and opens. */
const REGISTER_HOLDS: Partial<
  Record<string, { text: string; open: string; openNamed: string }>
> = {
  maintenance: {
    text: "form.inMaintenance",
    open: "form.openRepair",
    openNamed: "form.openRepairNamed",
  },
  out_of_use: {
    text: "form.outOfUse",
    open: "form.openInspections",
    openNamed: "form.openInspectionsNamed",
  },
};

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
  // The same unit asked for twice is a defect of the form, not a shortage:
  // the count sentence would read "Only 0 of 1 are free" and explain nothing.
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
            const held = REGISTER_HOLDS[conflict.kind];
            if (held) {
              // A hold nobody gave an end: there is no date to name.
              text = t(held.text);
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
                // The count picks the plural form: i18next stops pluralising
                // when the count is a string, and the API sends the number as
                // one (a conflict's reason is text for the other kinds).
                count: Number(conflict.reason ?? 0),
              });
            } else {
              // A hold that says when it began and not when it ends lasts
              // until the return.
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
                {conflict.item_name
                  ? `${units.label(conflict.item_id ?? "", {
                      name: conflict.item_name,
                      serial_number: conflict.item_serial_number,
                    })}: `
                  : ""}
                {text}
                {held && conflict.item_id ? (
                  <>
                    {" "}
                    <Link
                      to={`/equipment/${conflict.item_id}?tab=maintenance`}
                      aria-label={t(held.openNamed, {
                        name: conflict.item_name
                          ? units.label(conflict.item_id, {
                              name: conflict.item_name,
                              serial_number: conflict.item_serial_number,
                            })
                          : conflict.label,
                      })}
                      className="font-medium underline underline-offset-2"
                    >
                      {t(held.open)}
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
