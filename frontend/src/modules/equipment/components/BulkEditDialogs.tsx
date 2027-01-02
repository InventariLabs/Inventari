import { useRef, useState } from "react";
import { LocationCombobox } from "@/module-sdk";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { SheetActions } from "@/components/ui/Sheet";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { instantInsideDay, todayInZone } from "@/utils/zonedDay";
import { useOrganizationTimezone } from "@/hooks/useOrganizationTimezone";
import {
  EmployeeAutocomplete,
  type CheckoutPerson,
} from "@/modules/equipment/components/EmployeeAutocomplete";
import { SELECTABLE_STATUSES } from "@/modules/equipment/components/AssetStatusBadge";

interface BulkEditDialogsProps {
  action: "change_status" | "change_location" | "assign_to";
  /** Named in the dialog too: the bar that shows it can scroll away. */
  selectedCount: number;
  onConfirm: (action: string, data: Record<string, unknown>) => void;
  onCancel: () => void;
  isPending: boolean;
}

export function BulkEditDialogs({
  action,
  selectedCount,
  onConfirm,
  onCancel,
  isPending,
}: BulkEditDialogsProps) {
  const { t } = useTranslation("equipment");
  const [status, setStatus] = useState("");
  const [locationId, setLocationId] = useState("");
  const [selectedPerson, setSelectedPerson] = useState<CheckoutPerson | null>(
    null,
  );
  // As the single check-out: a pick fills the name, a typed name stands alone.
  const [name, setName] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const orgTimezone = useOrganizationTimezone();
  const orgToday = todayInZone(orgTimezone);
  const returnDatePast = Boolean(returnDate) && returnDate < orgToday;
  const contentRef = useRef<HTMLDivElement>(null);

  const handleSubmit = () => {
    if (action === "change_status") {
      onConfirm("change_status", { status });
    } else if (action === "change_location") {
      onConfirm("change_location", { location_id: locationId });
    } else if (action === "assign_to") {
      // As in the single checkout: a partner pick sends its id, an account pick the
      // email. "My assets" matches by email, so it must be sent.
      onConfirm("assign_to", {
        partner_id: selectedPerson?.partner?.id ?? null,
        assigned_to_name: name.trim(),
        assigned_to_email: selectedPerson?.email || null,
        expected_return_at: returnDate
          ? instantInsideDay(returnDate, orgTimezone).toISOString()
          : undefined,
      });
    }
  };

  const titles: Record<string, string> = {
    change_status: t(
      "bulk_edit.change_status_title",
      "Change status of {{count}} assets",
      { count: selectedCount },
    ),
    change_location: t(
      "bulk_edit.change_location_title",
      "Move {{count}} assets to a location",
      { count: selectedCount },
    ),
    assign_to: t(
      "bulk_edit.assign_to_title",
      "Assign {{count}} assets to a person",
      { count: selectedCount },
    ),
  };

  return (
    <Dialog open onOpenChange={() => !isPending && onCancel()}>
      <DialogContent
        onOpenAutoFocus={(event) => {
          // The person field would open its suggestions on focus, over the name field:
          // the dialog takes focus instead.
          if (action !== "assign_to") return;
          event.preventDefault();
          contentRef.current?.focus();
        }}
        ref={contentRef}
      >
        {/* Left-aligned like the module's other dialogs; the padding clears the
        close button. */}
        <DialogHeader className="pr-8 text-left">
          <DialogTitle>{titles[action]}</DialogTitle>
        </DialogHeader>

        {action === "change_status" && (
          <div className="space-y-3 py-4">
            {/* DEPLOYED and RETIRED are consequences, not choices; the backend rejects
            them too. */}
            <Select
              label={t("bulk_edit.new_status", "New Status")}
              value={status}
              onChange={setStatus}
              options={SELECTABLE_STATUSES.map((s) => ({
                id: s,
                name: t(`status.${s.toLowerCase()}` as const),
              }))}
            />
          </div>
        )}

        {action === "change_location" && (
          <div className="space-y-3 py-4">
            {/* Equipment and shared warehouse places, with their path: two rooms can
            each have a "Shelf A". */}
            <LocationCombobox
              label={t("bulk_edit.target_location", "Target Location")}
              scope={{ moduleScope: "equipment", includeUniversal: true }}
              creatable
              value={locationId}
              onChange={setLocationId}
              placeholder={t(
                "bulk_edit.select_location",
                "Select location\u2026",
              )}
              title={t("bulk_edit.target_location", "Target Location")}
            />
          </div>
        )}

        {action === "assign_to" && (
          <div className="space-y-3 py-4">
            {/* Partners and the organization's accounts, as in the single checkout; a
            member has no partner row, the email links the asset to them. */}
            <EmployeeAutocomplete
              label={t("assignments.checkout_modal.employee_label")}
              selected={selectedPerson}
              onSelect={(person) => {
                setSelectedPerson(person);
                setName(person.name);
              }}
              onClear={() => {
                setSelectedPerson(null);
                setName("");
              }}
              includeAccounts
            />
            <p className="text-xs text-on-muted">
              {t("assignments.checkout_modal.employee_hint")}
            </p>
            <Input
              label={t("assignments.checkout_modal.assigned_to_name")}
              value={name}
              onChange={(e) => {
                setSelectedPerson(null);
                setName(e.target.value);
              }}
              placeholder={t("assignments.checkout_modal.placeholders.name")}
              required
            />
            {name.trim() && !selectedPerson?.email?.trim() && (
              // "My assets" matches by email, so a holder without one never sees these
              // assets there. A warning, not a veto.
              <p className="text-xs text-on-warning">
                {t("bulk_edit.no_email_warning")}
              </p>
            )}
            <DateInput
              label={t("assignments.checkout_modal.expected_return")}
              value={returnDate}
              onChange={setReturnDate}
              min={orgToday}
              error={
                returnDatePast
                  ? t("assignments.checkout_modal.return_date_past_error")
                  : undefined
              }
            />
            {!returnDate && (
              <p className="text-xs text-on-muted">
                {t("bulk_edit.return_date_consequence")}
              </p>
            )}
          </div>
        )}

        <SheetActions>
          <Button variant="outline" onClick={onCancel} disabled={isPending}>
            {t("common:actions.cancel", "Cancel")}
          </Button>
          <Button
            saves
            onClick={handleSubmit}
            disabled={
              isPending ||
              (action === "change_status" && !status) ||
              (action === "change_location" && !locationId) ||
              (action === "assign_to" && (!name.trim() || returnDatePast))
            }
          >
            {isPending && <Loader2 size={14} className="animate-spin mr-1" />}
            {action === "assign_to"
              ? t("assignments.checkout_modal.submit", "Check Out")
              : t("common:actions.apply", "Apply")}
          </Button>
        </SheetActions>
      </DialogContent>
    </Dialog>
  );
}
