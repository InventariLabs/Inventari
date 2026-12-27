import { useState } from "react";
import { toast } from "sonner";
import { SheetActions } from "@/components/ui/Sheet";
import { useTranslation } from "react-i18next";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { Textarea } from "@/components/ui/Textarea";
import { DiscardDraftDialog, useDiscardGuard } from "@/module-sdk";
import {
  checkinConditionOptions,
  statusAfterCheckin,
  type CheckinCondition,
} from "@/modules/equipment/components/checkinConditions";
import { ReturnLocationField } from "@/modules/equipment/components/ReturnLocationField";
import { useCheckin } from "@/modules/equipment/hooks/useEquipment";
import { useHoldsAssignment } from "@/modules/equipment/hooks/useHoldsAssignment";

/**
 * Narrower than `EquipmentAssignment`, which stays assignable to it: the
 * holder's list (`MyAsset`) lacks fields the wide type requires.
 */
export interface CheckinTarget {
  id: string;
  item_name: string;
  assigned_to_name?: string | null;
  assigned_to_email?: string | null;
  partner_name?: string | null;
  /** The holder, person or place, resolved by the backend. */
  holder_name?: string | null;
  holder_kind?: "person" | "location" | null;
  /** The server's answer to whether the viewer holds it. */
  held_by_viewer?: boolean | null;
  /** The asset's status now: one out of use stays so when it comes back. */
  equipment_status?: string | null;
}

interface CheckinModalProps {
  assignment: CheckinTarget;
  /** The asset's own location — where the return puts it unless told otherwise. */
  homeLocationId?: string | null;
  /**
   * The holder is handing it back, so the dialog uses the holder's verb. A viewer
   * the assignment names counts as the holder without this (`useHoldsAssignment`).
   */
  byHolder?: boolean;
  onClose: () => void;
}

export function CheckinModal({
  assignment,
  homeLocationId,
  byHolder: handedBack = false,
  onClose,
}: CheckinModalProps) {
  const { t } = useTranslation("equipment");
  const checkinMutation = useCheckin();
  const byHolder = useHoldsAssignment(assignment) || handedBack;

  const title = byHolder
    ? t("assignments.checkin_modal.title_holder")
    : t("assignments.checkin_modal.title");
  const submitLabel = byHolder
    ? t("assignments.checkin_modal.submit_holder")
    : t("assignments.checkin_modal.submit");
  const [condition, setCondition] = useState<CheckinCondition>("GOOD");
  const [notes, setNotes] = useState("");
  const [returnTo, setReturnTo] = useState(homeLocationId ?? "");

  // A non-default condition, a note or another place is input: every exit asks
  // before dropping it.
  const discard = useDiscardGuard(
    condition !== "GOOD" ||
      notes.trim() !== "" ||
      returnTo !== (homeLocationId ?? ""),
    onClose,
    title,
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    checkinMutation.mutate(
      {
        assignmentId: assignment.id,
        data: {
          checkin_condition: condition,
          checkin_notes: notes || undefined,
          return_location_id: returnTo || undefined,
        },
      },
      {
        onSuccess: () => {
          // A return that sends the asset to the workshop says so.
          const status = statusAfterCheckin(
            condition,
            assignment.equipment_status,
          );
          toast.success(
            status === "AVAILABLE"
              ? t("assignments.checkin_done", { asset: assignment.item_name })
              : t("assignments.checkin_done_status", {
                  asset: assignment.item_name,
                  status: t(`status.${status.toLowerCase()}`),
                }),
          );
          onClose();
        },
      },
    );
  };

  // The form body scrolls (min-h-0 flex-1), so the buttons stay in the viewport.
  return (
    <Dialog open onOpenChange={(o) => !o && discard.requestClose()}>
      <DialogContent
        className="w-full max-w-md gap-0 p-0 rounded-t-3xl sm:rounded-2xl max-h-[90dvh] flex flex-col overflow-hidden"
        data-testid="checkin-modal-card"
      >
        <DialogHeader className="flex flex-row items-center gap-3 border-b border-border px-5 py-4">
          <RotateCcw size={18} className="text-primary-500" />
          <DialogTitle className="font-semibold text-on">{title}</DialogTitle>
          <DialogDescription className="sr-only">{title}</DialogDescription>
        </DialogHeader>

        <div className="px-5 pt-3 pb-1">
          <p className="text-sm font-medium text-on">{assignment.item_name}</p>
          {/* No line at all rather than "Assigned to:" naming nobody; the holder
          is not told their own name. */}
          {!byHolder &&
            (assignment.holder_name ||
              assignment.partner_name ||
              assignment.assigned_to_name) && (
              <p className="text-xs text-on-muted">
                {assignment.holder_kind === "location"
                  ? `${t("assignments.standing_in")}: ${assignment.holder_name}`
                  : `${t("assignments.held_by")}: ${
                      assignment.holder_name ??
                      assignment.partner_name ??
                      assignment.assigned_to_name
                    }`}
              </p>
            )}
        </div>

        <form
          onSubmit={handleSubmit}
          className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 space-y-4 pt-3"
          data-testid="checkin-modal-body"
        >
          <ChoiceGroup
            label={t("assignments.checkin_modal.condition")}
            layout="grid"
            value={condition}
            onChange={(id) => setCondition(id as CheckinCondition)}
            options={checkinConditionOptions(t, assignment.equipment_status)}
          />

          {/* Offered only where the home is known (the asset page); a holder
          returning from My Assets is not asked. */}
          {homeLocationId !== undefined && (
            <ReturnLocationField value={returnTo} onChange={setReturnTo} />
          )}

          <Textarea
            label={t("assignments.checkin_modal.notes")}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            aria-label={t("assignments.checkin_modal.notes")}
            className="w-full rounded-lg border border-border bg-surface-card text-on px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent-500 resize-none placeholder:text-on-muted"
          />

          <SheetActions className="pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={discard.requestClose}
              disabled={checkinMutation.isPending}
            >
              {t("common:actions.cancel", "Cancel")}
            </Button>
            <Button type="submit" disabled={checkinMutation.isPending}>
              {checkinMutation.isPending && (
                <Loader2 size={14} className="animate-spin mr-2" />
              )}
              {submitLabel}
            </Button>
          </SheetActions>
        </form>
        <DiscardDraftDialog {...discard.dialogProps} />
      </DialogContent>
    </Dialog>
  );
}
