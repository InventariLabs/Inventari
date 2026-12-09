import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { PackageOpen, Plus, Trash2 } from "lucide-react";

import {
  Button,
  EmptyState,
  Input,
  NativeSelect,
  PARTNER_TYPES,
  SearchableCombobox,
  buttonVariants,
  formatDateInZone,
  useOrganizationTimezone,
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
import { holdText } from "../lib/hold";
import { DateTimeField } from "./DateTimeField";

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
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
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
  onPartnerSearch,
  canCreatePartner,
  createPartnerLabel,
  partnerNote,
}: {
  partnerId: string;
  onPartnerId: (value: string) => void;
  partners: BorrowerOption[];
  partnersLoading?: boolean;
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
      <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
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
      <p className="text-xs text-on-muted">{t("form.bufferHint")}</p>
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
  checks: LineCheck[];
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
  const { t } = useTranslation("rentals");
  const timezone = useOrganizationTimezone();
  const conflicts = check && !check.ok ? (check.conflicts ?? []) : [];
  const nearest = check?.nearest_window;
  const modelTotal = models.find(
    (option) => option.model === line.model,
  )?.total_units;
  return (
    <div
      className={`rounded-xl border ${
        conflicts.length ? "border-red-200" : "border-border"
      }`}
    >
      <div className="flex flex-wrap items-center gap-3 px-3.5 py-3">
        <div className="min-w-0 flex-1 basis-48">
          <div className="mb-1 flex flex-wrap gap-1.5">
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
          <LinePicker
            line={line}
            models={models}
            assets={assets}
            kits={kits}
            onUpdate={onUpdate}
          />
          {line.kind === "model" && check?.ok && modelTotal ? (
            <span className="mt-1 block text-xs text-on-muted">
              {t("form.freeOf", {
                available: check.available,
                total: modelTotal,
              })}
            </span>
          ) : null}
        </div>
        {canAdd ? (
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={t("form.less")}
              onClick={() =>
                onUpdate({ quantity: Math.max(1, line.quantity - 1) })
              }
            >
              −
            </Button>
            <span className="w-10 text-center text-sm">{line.quantity}</span>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={t("form.more")}
              onClick={() => onUpdate({ quantity: line.quantity + 1 })}
            >
              +
            </Button>
          </div>
        ) : check?.ok ? (
          <span className="rounded-full bg-success-50 px-2.5 py-1 text-xs font-medium text-success-800">
            {t("form.fits")}
          </span>
        ) : null}
        {onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("form.removeLine")}
            onClick={onRemove}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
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
            {asset.name}
            {asset.serial_number ? ` · ${asset.serial_number}` : ""}
          </option>
        ))}
      </NativeSelect>
    );
  }
  const selectedKit = kits.find((kit) => kit.id === line.kitId);
  return (
    <>
      <NativeSelect
        aria-label={t("form.chooseKit")}
        value={line.kitId}
        onChange={(event) => onUpdate({ kitId: event.target.value })}
      >
        <option value="">{t("form.chooseKit")}</option>
        {kits.map((kit) => (
          <option key={kit.id} value={kit.id}>
            {kit.name} · {t("kits.memberCount", { count: kit.member_count })}
          </option>
        ))}
      </NativeSelect>
      <span className="mt-1 block text-xs text-on-muted">
        {t("form.kitHint")}
      </span>
      {selectedKit ? (
        <span className="mt-0.5 block text-xs text-on-muted">
          {selectedKit.summary} ·{" "}
          {t("kits.memberCount", { count: selectedKit.member_count })}
        </span>
      ) : null}
    </>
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
            if (conflict.kind === "maintenance") {
              // A repair nobody gave an end: there is no date to name.
              text = t("form.inMaintenance");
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
                  ? `${conflict.item_name}${
                      conflict.item_serial_number
                        ? ` · ${conflict.item_serial_number}`
                        : ""
                    }: `
                  : ""}
                {text}
                {conflict.kind === "maintenance" && conflict.item_id ? (
                  <>
                    {" "}
                    <Link
                      to={`/equipment/${conflict.item_id}?tab=maintenance`}
                      aria-label={t("form.openRepairNamed", {
                        name: conflict.item_name ?? conflict.label,
                      })}
                      className="font-medium underline underline-offset-2"
                    >
                      {t("form.openRepair")}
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
