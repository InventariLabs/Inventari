import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SearchableCombobox } from "@/components/ui/SearchableCombobox";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useLocationsById } from "@/module-sdk";
import {
  locationOption,
  useAtPartnerName,
  useLocationPicker,
  useNewLocationSheet,
  type LocationOption,
} from "@/module-sdk";
import type { LineChoiceMark } from "@/modules/warehouse/locationChoices";
import type {
  DocumentLine,
  WarehouseDocument,
} from "@/modules/warehouse/types";

const MARK_LABEL_KEYS: Record<LineChoiceMark, string> = {
  current: "detail.lineTargetCurrent",
  planned: "detail.lineTargetPlanned",
};

/** Documents whose lines land goods somewhere: receipts. */
export const RECEIPT_TYPES: string[] = ["IN", "INTERNAL_IN"];

/** Statuses in which a line's shelf can still be named. */
const OPEN_STATUSES: string[] = ["DRAFT", "CONFIRMED"];

/**
 * The picker that says "this line goes to A-13". Empty means the line follows
 * the live plan (rule, document, record), which the sentence beside it spells
 * out; choosing a shelf saves the line's own target and the plan recomputes
 * around it. Empty is the default on purpose: freezing every line's plan at
 * pick time would make it stale.
 */
export function LineTargetPicker({
  document,
  line,
  disabled,
  onChange,
  labelled = false,
}: {
  document: Pick<WarehouseDocument, "type" | "status">;
  line: DocumentLine;
  disabled?: boolean;
  onChange: (lineId: string, target: string | null) => void;
  /** Says above the field what it names, where no column heading does. */
  labelled?: boolean;
}) {
  const { t } = useTranslation("warehouse");
  const canWrite = useCanWrite("warehouse");
  const canPick =
    canWrite &&
    RECEIPT_TYPES.includes(document.type) &&
    OPEN_STATUSES.includes(document.status) &&
    !line.executed_location_id;
  if (!canPick) return null;

  return (
    <ShelfSelect
      value={line.target_location_id ?? null}
      plannedId={line.planned_location_id}
      disabled={disabled}
      onChange={(target) => onChange(line.id, target)}
      wrapperClassName="mt-1 max-w-72"
      label={labelled ? t("detail.lineTargetLabel") : undefined}
    />
  );
}

/**
 * The control itself, without a rule on when a line may be re-aimed: the office
 * page asks about the document (an open receipt), the floor screen about the
 * row in hand (still pending), so each caller keeps its own guard. The empty
 * option is shared too, as "follow the plan" has to mean the same in both.
 *
 * Shelves are searched on the server as the reader types; a warehouse may have
 * thousands. While nothing is typed, the line's own shelf and the one its plan
 * names lead the list, marked, and are named even when they are not on the
 * first page.
 */
export function ShelfSelect({
  value,
  plannedId,
  disabled,
  onChange,
  wrapperClassName,
  placeholder,
  except,
  label,
}: {
  value: string | null;
  /**
   * The shelf this line's plan sends its goods to, listed at the top beside the
   * shelf the line already names.
   */
  plannedId?: string | null;
  disabled?: boolean;
  onChange: (target: string | null) => void;
  wrapperClassName?: string;
  /**
   * Replaces "Automatic" with a prompt that cannot be picked: the phone's card
   * names its shelf itself, so a default is no choice there.
   */
  placeholder?: string;
  except?: ReadonlyArray<string>;
  /** A visible label; without one the field is named for screen readers. */
  label?: string;
}) {
  const { t } = useTranslation(["warehouse", "locations"]);
  const [typed, setTyped] = useState("");
  const picker = useLocationPicker({ purpose: "stock" }, value);
  const { startCreate, sheet: createSheet } = useNewLocationSheet((storage) =>
    onChange(storage.id),
  );
  const atPartner = useAtPartnerName();
  const planned = useLocationsById(
    plannedId && plannedId !== value ? [plannedId] : [],
  );

  const marked = (mark: LineChoiceMark, option: LocationOption) => ({
    id: option.id,
    name: option.name,
    path: option.path,
    icon: option.icon,
    badge: t(MARK_LABEL_KEYS[mark]),
  });
  const plannedLocation = plannedId ? planned.byId.get(plannedId) : undefined;
  // The unset control names where the plan sends the goods, so it reads as an
  // answer, not as a setting kept elsewhere.
  const followPlan =
    placeholder ??
    (plannedLocation
      ? t("detail.lineTargetFollowPlanNamed", {
          location: locationOption(plannedLocation, atPartner).name,
        })
      : t("detail.lineTargetFollowPlan"));
  const offered = picker.options;
  const named = (id: string | null | undefined) =>
    id
      ? (offered.find((option) => option.id === id) ??
        (plannedLocation?.id === id
          ? locationOption(plannedLocation, atPartner)
          : undefined))
      : undefined;
  // While nothing is typed the line's own two shelves lead, marked, with the
  // rest in the server's order. Under a query they stay where the search puts
  // them.
  const lead: Array<ReturnType<typeof marked>> = [];
  if (!typed.trim()) {
    const current = value ? named(value) : undefined;
    if (current) lead.push(marked("current", current));
    const plan =
      plannedId && plannedId !== value ? named(plannedId) : undefined;
    if (plan) lead.push(marked("planned", plan));
  }
  const leadIds = new Set(lead.map((option) => option.id));
  const rows = [
    ...lead,
    ...offered.filter((option) => !leadIds.has(option.id)),
  ].filter((option) => !except?.includes(option.id));

  return (
    <>
      <SearchableCombobox
        label={label}
        aria-label={label ? undefined : t("detail.lineTargetLabel")}
        disabled={disabled}
        title={followPlan}
        options={rows}
        value={value ?? ""}
        onChange={(id) => onChange(id || null)}
        placeholder={followPlan}
        searchPlaceholder={t("receive.searchWarehouse")}
        loading={picker.loading}
        onSearchChange={(query) => {
          setTyped(query);
          picker.setSearch(query);
        }}
        clearable={placeholder === undefined}
        clearLabel={followPlan}
        wrapperClassName={wrapperClassName}
        onCreateNew={startCreate}
        createLabel={startCreate ? t("locations:addNew.title") : undefined}
        alwaysOfferCreate={Boolean(startCreate)}
      />
      {picker.error && (
        <InlineQueryError error={picker.error} onRetry={picker.retry} />
      )}
      {createSheet}
    </>
  );
}
