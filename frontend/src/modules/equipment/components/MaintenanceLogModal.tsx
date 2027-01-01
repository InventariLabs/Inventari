import { useEffect, useId, useRef, useState } from "react";
import { SheetActions, SheetFooter } from "@/components/ui/Sheet";
import { useTranslation } from "react-i18next";
import { Loader2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import { DateInput } from "@/components/ui/DateInput";
import { Textarea } from "@/components/ui/Textarea";
import { DiscardDraftDialog, useDiscardGuard } from "@/module-sdk";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import {
  useCreateMaintenanceLog,
  useUpdateMaintenanceLog,
} from "@/modules/equipment/hooks/useEquipment";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useOrganizationTimezone } from "@/hooks/useOrganizationTimezone";
import { todayInZone } from "@/utils/zonedDay";
import { formatNumberLocale } from "@/utils/formatters";
import type {
  MaintenanceLog,
  MaintenanceLogCreate,
} from "@/modules/equipment/api/equipment";

interface MaintenanceLogModalProps {
  itemId: string;
  itemName: string;
  /** The entry being corrected; absent, the dialog files a new one. */
  log?: MaintenanceLog;
  /** The asset's current status; only an available one can be taken in. */
  status?: string | null;
  /** Moves the asset to Maintenance (the page's own status change). */
  onMarkInService?: () => void;
  onClose: () => void;
}

type MaintenanceType =
  "REPAIR" | "CLEANING" | "UPGRADE" | "INSPECTION" | "OTHER";

const TYPES: MaintenanceType[] = [
  "REPAIR",
  "CLEANING",
  "UPGRADE",
  "INSPECTION",
  "OTHER",
];

/** The fields as the dialog opens: the entry's own, or an empty one dated today. */
function initialForm(log: MaintenanceLog | undefined, today: string) {
  return {
    // No preselection, so the type is chosen rather than accepted from a default.
    maintenance_type: (log?.maintenance_type ?? "") as MaintenanceType | "",
    title: log?.title ?? "",
    description: log?.description ?? "",
    cost: log?.cost != null ? String(Number(log.cost)) : "",
    performed_at: log?.performed_at ?? today,
    performed_by: log?.performed_by ?? "",
    next_maintenance_at: log?.next_maintenance_at ?? "",
  };
}

const TYPE_KEYS: Record<MaintenanceType, string> = {
  REPAIR: "maintenance.type_repair",
  CLEANING: "maintenance.type_cleaning",
  UPGRADE: "maintenance.type_upgrade",
  INSPECTION: "maintenance.type_inspection",
  OTHER: "maintenance.type_other",
};

export function MaintenanceLogModal({
  itemId,
  itemName,
  log,
  status,
  onMarkInService,
  onClose,
}: MaintenanceLogModalProps) {
  const { t } = useTranslation("equipment");
  const createMutation = useCreateMaintenanceLog();
  const updateMutation = useUpdateMaintenanceLog();
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const heading = t(log ? "maintenance.edit_log" : "maintenance.add_log");
  const formId = useId();
  const orgCurrency = useOrganizationCurrency();

  // The entry's own currency, else the organization's.
  const currency = log?.currency ?? orgCurrency;

  const timezone = useOrganizationTimezone();
  // A saved entry keeps its own day; only a new one follows today.
  const dateTouched = useRef(Boolean(log));

  const [form, setForm] = useState(() =>
    initialForm(log, todayInZone(timezone)),
  );

  useEffect(() => {
    if (!dateTouched.current) {
      setForm((current) => ({
        ...current,
        performed_at: todayInZone(timezone),
      }));
    }
  }, [timezone]);

  // Filled fields are work: every exit asks before dropping them. A new entry's
  // date opens on today, so it counts only once changed.
  const opened = initialForm(log, todayInZone(timezone));
  const discard = useDiscardGuard(
    (Object.keys(opened) as (keyof typeof opened)[]).some(
      (field) => form[field].trim() !== opened[field].trim(),
    ),
    onClose,
    heading,
  );

  // The button stays live; on press a missing answer gets a toast, text at the
  // field and `aria-invalid`. Taking an available asset out of hand-out is
  // offered, on by default, only for a repair happening now, not a past one.
  const [takeIn, setTakeIn] = useState(true);
  const offerTakeIn =
    !log &&
    Boolean(onMarkInService) &&
    status === "AVAILABLE" &&
    form.maintenance_type === "REPAIR" &&
    form.performed_at === todayInZone(timezone);

  const [missing, setMissing] = useState<Record<string, boolean>>({});

  const set = (field: keyof typeof form, value: string) => {
    if (field === "performed_at") dateTouched.current = true;
    setForm((prev) => ({ ...prev, [field]: value }));
    setMissing((prev) => (prev[field] ? { ...prev, [field]: false } : prev));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const gaps = {
      maintenance_type: !form.maintenance_type,
      title: !form.title.trim(),
      performed_at: !form.performed_at,
    };
    if (gaps.maintenance_type || gaps.title || gaps.performed_at) {
      setMissing(gaps);
      return;
    }
    setMissing({});

    if (log) {
      // Every field the dialog shows is sent, so an emptied one is cleared.
      updateMutation.mutate(
        {
          logId: log.id,
          data: {
            maintenance_type: form.maintenance_type as MaintenanceType,
            title: form.title.trim(),
            description: form.description || null,
            cost: form.cost ? Number(form.cost) : null,
            currency,
            performed_at: form.performed_at,
            performed_by: form.performed_by || null,
            next_maintenance_at: form.next_maintenance_at || null,
          },
        },
        { onSuccess: onClose },
      );
      return;
    }

    const payload: MaintenanceLogCreate = {
      item_id: itemId,
      maintenance_type: form.maintenance_type as MaintenanceType,
      title: form.title.trim(),
      description: form.description || undefined,
      cost: form.cost ? Number(form.cost) : undefined,
      currency: orgCurrency,
      performed_at: form.performed_at,
      performed_by: form.performed_by || undefined,
      next_maintenance_at: form.next_maintenance_at || undefined,
    };

    createMutation.mutate(payload, {
      onSuccess: () => {
        if (offerTakeIn && takeIn) onMarkInService?.();
        onClose();
      },
    });
  };

  // The form body scrolls (min-h-0 flex-1), so the buttons stay in the viewport.
  // Radix focuses the Title input, so no autoFocus.
  return (
    <Dialog open onOpenChange={(o) => !o && discard.requestClose()}>
      <DialogContent
        className="w-full max-w-md sm:max-w-lg lg:max-w-xl gap-0 p-0 rounded-t-3xl sm:rounded-2xl max-h-[90dvh] flex flex-col overflow-hidden"
        data-testid="maintenance-modal-card"
      >
        <DialogHeader className="flex flex-row items-center gap-3 border-b border-border px-5 py-4">
          <Wrench size={18} className="text-amber-500" />
          <DialogTitle className="font-semibold text-on">{heading}</DialogTitle>
          <DialogDescription className="sr-only">{heading}</DialogDescription>
        </DialogHeader>

        <div className="px-5 pt-3 pb-1">
          <p className="text-sm text-on-muted">{itemName}</p>
        </div>

        {/* noValidate: the browser's check would report only the title, in the
        browser's language, and our per-field messages would never run. */}
        <form
          id={formId}
          data-testid="maintenance-modal-body"
          noValidate
          onSubmit={handleSubmit}
          className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 space-y-4 pt-3"
        >
          <ChoiceGroup
            label={t("maintenance.type_label", "Type")}
            required
            error={
              missing.maintenance_type
                ? t("maintenance.type_required")
                : undefined
            }
            value={form.maintenance_type}
            onChange={(id) => set("maintenance_type", id)}
            options={TYPES.map((type) => ({
              id: type,
              label: t(TYPE_KEYS[type]),
            }))}
          />

          <div>
            <Input
              label={t("maintenance.title_label", "Title")}
              value={form.title}
              onChange={(e) => set("title", e.target.value)}
              placeholder={t(
                "maintenance.title_placeholder",
                "e.g. Replaced thermal paste",
              )}
              required
              error={
                missing.title ? t("maintenance.title_required") : undefined
              }
            />
          </div>

          <div className="field-row grid grid-cols-2 gap-3">
            <div>
              <DateInput
                label={t("maintenance.performed_at")}
                value={form.performed_at}
                onChange={(e) => set("performed_at", e)}
                required
                error={
                  missing.performed_at
                    ? t("maintenance.performed_at_required")
                    : undefined
                }
              />
            </div>
            <div>
              <Input
                label={t("maintenance.cost")}
                type="number"
                min="0"
                step="0.01"
                value={form.cost}
                onChange={(e) => set("cost", e.target.value)}
                placeholder={formatNumberLocale(0, 2)}
                rightIcon={
                  currency ? (
                    <span className="text-on-muted text-xs">{currency}</span>
                  ) : undefined
                }
              />
            </div>
          </div>

          <div>
            <Input
              label={t("maintenance.performed_by")}
              value={form.performed_by}
              onChange={(e) => set("performed_by", e.target.value)}
              placeholder={t(
                "maintenance.technician_placeholder",
                "Technician name",
              )}
            />
          </div>

          {/* An inspection's next date comes from its plan. */}
          {!log?.inspection_result && (
            <div>
              <DateInput
                label={t("maintenance.next_maintenance")}
                value={form.next_maintenance_at}
                onChange={(e) => set("next_maintenance_at", e)}
              />
            </div>
          )}

          <Textarea
            label={t("maintenance.description_label", "Description")}
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
            rows={2}
            className="w-full rounded-lg border border-border bg-surface-card text-on px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none placeholder:text-on-muted"
          />
        </form>
        {/* Outside the scroll layer, so the sheet edge cannot cut the buttons.
        The status change sits here because Save performs it. */}
        <SheetFooter className="space-y-3">
          {offerTakeIn && (
            <Checkbox
              id="maintenance-take-in"
              checked={takeIn}
              onChange={(e) => setTakeIn(e.target.checked)}
              label={t("maintenance.take_in_service")}
            />
          )}
          <SheetActions>
            <Button
              type="button"
              variant="outline"
              onClick={discard.requestClose}
              disabled={isSaving}
            >
              {t("common:actions.cancel", "Cancel")}
            </Button>
            <Button saves type="submit" form={formId} disabled={isSaving}>
              {isSaving && <Loader2 size={14} className="animate-spin mr-2" />}
              {t("common:actions.save", "Save")}
            </Button>
          </SheetActions>
        </SheetFooter>
        <DiscardDraftDialog {...discard.dialogProps} />
      </DialogContent>
    </Dialog>
  );
}
