import { useState } from "react";
import { useTranslation } from "react-i18next";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { RefreshCw, Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import {
  SELECTABLE_STATUSES,
  STATUS_VARIANT,
  type EquipmentStatus,
} from "@/modules/equipment/components/AssetStatusBadge";
import { cn } from "@/lib/utils";

interface AssetStatusMenuProps {
  /** Current equipment status (drives the highlighted option + button tint).
   *  Null when the asset carries none — there is nothing to highlight and
   *  nothing to list as where they stand, only the choices ahead. */
  currentStatus: EquipmentStatus | null;
  /** Called when the user picks a status. Parent runs the mutation. */
  onChangeStatus: (status: EquipmentStatus) => void;
  /** Disables interaction (e.g. while a request is in flight). */
  disabled?: boolean;
  /** An open checkout: the status waits for the return, so none is offered. */
  handedOut?: boolean;
  /** The viewer holds the checked-out asset: the hint speaks of handing it
   *  back, not of receiving it. */
  heldByViewer?: boolean;
}

/**
 * The statuses this menu may set — SELECTABLE_STATUSES from the badge.
 *
 * "Deployed" and "Retired" are consequences, not choices (see
 * CONSEQUENCE_STATUSES): offering them here produced a row that claimed to be
 * deployed with nobody holding it, and a retirement one click away with no
 * confirmation — the same operation the bulk bar guards with a dialog.
 *
 * An open checkout leaves nothing to choose. The server refuses AVAILABLE
 * until the return, and MAINTENANCE would be a status two screens believe
 * while the overview keeps counting the asset as deployed (dashboard_service
 * rewrites the count). The way into either is the checkin.
 */

const VARIANT_DOT: Record<
  "success" | "info" | "warning" | "danger" | "secondary",
  string
> = {
  success: "bg-success-500",
  info: "bg-blue-500",
  warning: "bg-amber-500",
  danger: "bg-current text-on-danger",
  secondary: "bg-gray-400",
};

/** The rows of both presentations, and what an open checkout says. */
function StatusOptions({
  currentStatus,
  onChoose,
  handedOut,
  heldByViewer,
}: {
  currentStatus: EquipmentStatus | null;
  onChoose: (status: EquipmentStatus) => void;
  handedOut?: boolean;
  heldByViewer?: boolean;
}) {
  const { t } = useTranslation("equipment");

  // A failed asset comes back by passing an inspection, not by being set.
  const outOfUse = currentStatus === "OUT_OF_USE";
  const selectable = handedOut || outOfUse ? [] : SELECTABLE_STATUSES;

  // The current status is always listed, even when it is one the menu
  // cannot set, so the reader can see where they stand — unless there is
  // none, in which case the menu is just the choices ahead.
  const options: EquipmentStatus[] =
    currentStatus == null
      ? selectable
      : selectable.includes(currentStatus)
        ? selectable
        : [currentStatus, ...selectable];
  return (
    <>
      {options.map((status) => {
        const isActive = status === currentStatus;
        const v = STATUS_VARIANT[status];
        return (
          <Button
            size="content"
            key={status}
            type="button"
            variant="ghost"
            role="menuitemradio"
            aria-checked={isActive}
            disabled={isActive}
            onClick={() => onChoose(status)}
            className={cn(
              "w-full justify-start gap-2.5 px-3 py-2 text-sm text-on outline-none",
              "focus-visible:bg-surface-raised",
              "disabled:cursor-default disabled:opacity-100 disabled:hover:bg-transparent disabled:pointer-events-auto",
            )}
          >
            <span
              className={cn("h-2 w-2 shrink-0 rounded-full", VARIANT_DOT[v])}
            />
            <span className="flex-1 text-left">
              {t(`status.${status.toLowerCase()}`, status)}
            </span>
            {isActive && (
              <Check size={14} className="shrink-0 text-on-primary" />
            )}
          </Button>
        );
      })}
      {/* The missing rows explain themselves, the way the retire action
          does: they wait on the return. */}
      {outOfUse && (
        <p className="mt-1 border-t border-border px-3 pb-1 pt-2 text-xs text-on-muted">
          {t("detail.cannot_change_status_out_of_use")}
        </p>
      )}
      {handedOut && !outOfUse && (
        <p className="mt-1 border-t border-border px-3 pb-1 pt-2 text-xs text-on-muted">
          {heldByViewer
            ? t("detail.cannot_change_status_deployed_holder")
            : t("detail.cannot_change_status_deployed")}
        </p>
      )}
    </>
  );
}

/**
 * Compact status changer rendered in the asset detail header.
 *
 * A ghost icon-button (RefreshCw, matching the list-page bulk "Status" action)
 * opens a small dropdown and passes the selected status to the parent. The
 * current status is always listed, even when it is one the menu cannot set,
 * so the reader can see where they stand. The dropdown is a popover so that
 * it stays on screen wherever the header wraps its button to. A phone has
 * `AssetStatusSheet` instead.
 */
export function AssetStatusMenu({
  currentStatus,
  onChangeStatus,
  disabled,
  handedOut,
  heldByViewer,
}: AssetStatusMenuProps) {
  const { t } = useTranslation("equipment");
  const [open, setOpen] = useState(false);

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <Button
          variant="ghost"
          size="icon"
          disabled={disabled}
          title={t("actions.change_status", "Change status")}
          aria-haspopup="menu"
          aria-label={t("actions.change_status", "Change status")}
        >
          <RefreshCw size={16} />
        </Button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          role="menu"
          aria-label={t("actions.change_status", "Change status")}
          align="end"
          sideOffset={4}
          collisionPadding={8}
          style={{ zIndex: "var(--z-popover)" }}
          className="w-44 overflow-hidden rounded-xl border border-border bg-surface-card py-1 shadow-lg"
        >
          <StatusOptions
            currentStatus={currentStatus}
            onChoose={(status) => {
              setOpen(false);
              onChangeStatus(status);
            }}
            handedOut={handedOut}
            heldByViewer={heldByViewer}
          />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/** The same choice as a sheet, opened from a phone's menu. */
export function AssetStatusSheet({
  open,
  onClose,
  currentStatus,
  onChangeStatus,
}: {
  open: boolean;
  onClose: () => void;
  currentStatus: EquipmentStatus | null;
  onChangeStatus: (status: EquipmentStatus) => void;
}) {
  const { t } = useTranslation("equipment");
  const title = t("actions.change_status", "Change status");
  return (
    <Sheet open={open} onClose={onClose} aria-label={title}>
      <SheetHeader title={title} onClose={onClose} />
      <SheetBody className="p-2">
        <div role="menu" aria-label={title} className="flex flex-col">
          <StatusOptions
            currentStatus={currentStatus}
            onChoose={(status) => {
              onClose();
              onChangeStatus(status);
            }}
          />
        </div>
      </SheetBody>
    </Sheet>
  );
}
