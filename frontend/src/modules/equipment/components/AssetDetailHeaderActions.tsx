import { useHoldsAssignment } from "@/modules/equipment/hooks/useHoldsAssignment";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Edit2,
  Archive,
  PowerOff,
  Trash2,
  RotateCcw,
  ShieldCheck,
  LogOut,
  LogIn,
  ClipboardCheck,
  RefreshCw,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  AssetStatusMenu,
  AssetStatusSheet,
} from "@/modules/equipment/components/AssetStatusMenu";
import {
  PHONE_QUERY,
  PageActions,
  type PageAction,
  useMediaQuery,
} from "@/module-sdk";
import type { EquipmentStatus } from "@/modules/equipment/components/AssetStatusBadge";
import { checkoutOfferable } from "@/modules/equipment/components/assetUtils";
import type { EquipmentAssignment } from "@/modules/equipment/api/equipment";

/**
 * The one sentence shown under the removal icons: both blocked reads
 * as one reason, not two lines saying the same thing twice.
 */
function removalReason(
  cannotRetire: boolean,
  cannotArchive: boolean,
  retireReason: string,
  archiveReason: string,
  bothReason: string,
): string {
  if (cannotRetire && cannotArchive) return bothReason;
  return cannotRetire ? retireReason : archiveReason;
}

/** Whether a held asset cannot be archived: the register keeps it until the
 *  return, and the server refuses the soft delete. */
function archiveBlocked(
  activeAssignment: EquipmentAssignment | null,
  status: string | null,
): boolean {
  return Boolean(activeAssignment) || status === "DEPLOYED";
}

interface AssetDetailHeaderActionsProps {
  itemId: string;
  /** Null when the asset carries no status — the badge says unknown; the
   *  actions ask what can happen, not what the row claims to be. */
  status: string | null;
  /** No stock left: nothing to hand out or to ask approval for. */
  gone?: boolean;
  isArchived: boolean;
  activeAssignment: EquipmentAssignment | null;
  approvalStatus:
    | { has_workflow: boolean; status?: string | null; consumed?: boolean }
    | undefined;
  /** Opens the dialog that asks for the approval of one checkout. */
  onRequestApproval: () => void;
  onChangeStatus: (status: EquipmentStatus) => void;
  bulkEditPending: boolean;
  onCheckout: () => void;
  onCheckin: (assignment: EquipmentAssignment) => void;
  /** Given while a failed inspection holds the asset out of use. */
  onRecordInspection?: () => void;
  onRestore: () => void;
  onPurge: () => void;
  /** False hides Delete Permanently: the organization or the account does not allow it. */
  canPurge: boolean;
  onRetire: () => void;
  onArchive: () => void;
}

export function AssetDetailHeaderActions(props: AssetDetailHeaderActionsProps) {
  const { status, onChangeStatus } = props;
  const isPhone = useMediaQuery(PHONE_QUERY);
  // The status sheet and the confirm stand beside both layouts: a window that
  // changes width keeps the open one.
  const [choosing, setChoosing] = useState(false);
  const [returnStatus, setReturnStatus] = useState<EquipmentStatus | null>(
    null,
  );
  // A retired asset asks before it returns to service.
  const chooseStatus = (next: EquipmentStatus) => {
    if (status === "RETIRED") setReturnStatus(next);
    else onChangeStatus(next);
  };

  return (
    <>
      {isPhone ? (
        <PhoneAssetActions {...props} onOpenStatus={() => setChoosing(true)} />
      ) : (
        <WideAssetActions {...props} onChooseStatus={chooseStatus} />
      )}
      <AssetStatusSheet
        open={choosing}
        onClose={() => setChoosing(false)}
        currentStatus={status as EquipmentStatus | null}
        onChangeStatus={chooseStatus}
      />
      <UnretireDialog
        returnStatus={returnStatus}
        onConfirm={onChangeStatus}
        onCancel={() => setReturnStatus(null)}
      />
    </>
  );
}

/** Why retiring and archiving are off, where they are. */
function useRemovalRules(
  status: string | null,
  activeAssignment: EquipmentAssignment | null,
) {
  const { t } = useTranslation("equipment");
  const holdsIt = useHoldsAssignment(activeAssignment);
  const cannotRetire = status === "DEPLOYED" || status === "RETIRED";
  const retireReason =
    status === "RETIRED"
      ? t("detail.cannot_retire_retired")
      : holdsIt
        ? t("detail.cannot_retire_deployed_holder")
        : t("detail.cannot_retire_deployed");
  // Archiving is a removal, and the register keeps a held asset until it
  // comes back: the server refuses it, so the button says so before the
  // confirm instead of letting the reader answer a question that cannot run.
  const cannotArchive = archiveBlocked(activeAssignment, status);
  const archiveReason = t("detail.cannot_archive_deployed");
  return {
    holdsIt,
    cannotRetire,
    retireReason,
    cannotArchive,
    archiveReason,
  };
}

type Approval = AssetDetailHeaderActionsProps["approvalStatus"];

/** An approval waiting to be used opens the next checkout. */
function approvedForNext(approval: Approval): boolean {
  return approval?.status === "APPROVED" && !approval.consumed;
}

/**
 * The waiting approval, on a phone's page: its header has no room for it.
 */
export function ApprovedNotice({
  approval,
  canWrite,
  archived,
  gone,
}: {
  approval: Approval;
  canWrite: boolean;
  archived: boolean;
  gone: boolean;
}) {
  const { t } = useTranslation("equipment");
  const waiting = approval?.has_workflow && approvedForNext(approval);
  if (!canWrite || archived || gone || !waiting) return null;
  return (
    <p className="m-0 md:hidden">
      <Badge variant="success" className="gap-1">
        <ShieldCheck size={14} />
        {t("approvals.approved_next_checkout")}
      </Badge>
    </p>
  );
}

/** What the request button reads: the state of a request that is open. */
function approvalLabel(t: TFunction<"equipment">, approvalStatus: Approval) {
  return approvalStatus?.status && !approvalStatus.consumed
    ? t(
        `approvals.status_${approvalStatus.status.toLowerCase()}`,
        approvalStatus.status,
      )
    : t("approvals.request", "Request Approval");
}

/** The confirm a retired asset asks before it returns to service. */
function UnretireDialog({
  returnStatus,
  onConfirm,
  onCancel,
}: {
  returnStatus: EquipmentStatus | null;
  onConfirm: (status: EquipmentStatus) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation("equipment");
  return (
    <ConfirmDialog
      open={returnStatus !== null}
      title={t("detail.confirm_unretire")}
      message={t("detail.confirm_unretire_msg", {
        status: returnStatus
          ? t(`status.${returnStatus.toLowerCase()}`, returnStatus)
          : "",
      })}
      confirmLabel={t("detail.confirm_unretire_action")}
      cancelLabel={t("common:actions.cancel", "Cancel")}
      onConfirm={() => {
        if (returnStatus) onConfirm(returnStatus);
        onCancel();
      }}
      onCancel={onCancel}
    />
  );
}

/**
 * On a phone the step that is due is the checkout, or the return of a held
 * asset; everything else is in the menu.
 */
function PhoneAssetActions({
  itemId,
  status,
  gone = false,
  isArchived,
  activeAssignment,
  approvalStatus,
  onRequestApproval,
  bulkEditPending,
  onCheckout,
  onCheckin,
  onRecordInspection,
  onRestore,
  onPurge,
  canPurge,
  onRetire,
  onArchive,
  onOpenStatus,
}: AssetDetailHeaderActionsProps & { onOpenStatus: () => void }) {
  const { t } = useTranslation("equipment");
  const rules = useRemovalRules(status, activeAssignment);

  if (isArchived) {
    const restore: PageAction = {
      id: "restore",
      label: t("actions.restore"),
      icon: <RotateCcw size={16} />,
      onSelect: onRestore,
    };
    const purge: PageAction = {
      id: "purge",
      label: t("actions.purge"),
      icon: <Trash2 size={16} />,
      destructive: true,
      onSelect: onPurge,
    };
    return <PageActions actions={canPurge ? [restore, purge] : [restore]} />;
  }

  const actions: PageAction[] = [];
  if (onRecordInspection) {
    actions.push({
      id: "record-inspection",
      label: t("inspections.record"),
      icon: <ClipboardCheck size={16} />,
      role: "next",
      onSelect: onRecordInspection,
    });
  }
  if (checkoutOfferable(status, gone) && !activeAssignment) {
    actions.push({
      id: "checkout",
      label: t("actions.checkout"),
      icon: <LogOut size={16} />,
      role: "next",
      onSelect: onCheckout,
    });
  }
  if (activeAssignment) {
    actions.push({
      id: "checkin",
      label: rules.holdsIt
        ? t("assignments.checkin_modal.submit_holder")
        : t("actions.checkin"),
      icon: <LogIn size={16} />,
      role: onRecordInspection ? "second" : "next",
      onSelect: () => onCheckin(activeAssignment),
    });
  }
  if (
    !gone &&
    approvalStatus?.has_workflow &&
    !approvedForNext(approvalStatus)
  ) {
    actions.push({
      id: "approval",
      label: approvalLabel(t, approvalStatus),
      icon: <ShieldCheck size={16} />,
      role: "second",
      onSelect: onRequestApproval,
    });
  }
  const handedOut = Boolean(activeAssignment);
  const statusBlocked =
    status === "OUT_OF_USE"
      ? t("detail.cannot_change_status_out_of_use")
      : !handedOut
        ? undefined
        : rules.holdsIt
          ? t("detail.cannot_change_status_deployed_holder")
          : t("detail.cannot_change_status_deployed");
  actions.push(
    {
      id: "status",
      label: t("actions.change_status", "Change status"),
      icon: <RefreshCw size={16} />,
      disabled: bulkEditPending || statusBlocked !== undefined,
      description: statusBlocked,
      onSelect: onOpenStatus,
    },
    {
      id: "edit",
      label: t("common:actions.edit"),
      icon: <Edit2 size={16} />,
      to: `/equipment/${itemId}/edit`,
    },
    {
      id: "retire",
      label: t("actions.retire"),
      icon: <PowerOff size={16} />,
      disabled: rules.cannotRetire,
      description: rules.cannotRetire ? rules.retireReason : undefined,
      onSelect: onRetire,
    },
    {
      id: "archive",
      label: t("actions.archive", "Archive"),
      icon: <Archive size={16} />,
      destructive: true,
      disabled: rules.cannotArchive,
      description: rules.cannotArchive ? rules.archiveReason : undefined,
      onSelect: onArchive,
    },
  );

  return <PageActions actions={actions} />;
}

function WideAssetActions({
  itemId,
  status,
  gone = false,
  isArchived,
  activeAssignment,
  approvalStatus,
  onRequestApproval,
  bulkEditPending,
  onCheckout,
  onCheckin,
  onRecordInspection,
  onRestore,
  onPurge,
  canPurge,
  onRetire,
  onArchive,
  onChooseStatus,
}: AssetDetailHeaderActionsProps & {
  onChooseStatus: (status: EquipmentStatus) => void;
}) {
  const { t } = useTranslation("equipment");
  const { holdsIt, cannotRetire, retireReason, cannotArchive, archiveReason } =
    useRemovalRules(status, activeAssignment);
  const removalText = removalReason(
    cannotRetire,
    cannotArchive,
    retireReason,
    archiveReason,
    t(
      holdsIt
        ? "detail.cannot_remove_deployed_holder"
        : "detail.cannot_remove_deployed",
    ),
  );

  if (isArchived) {
    return (
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          onClick={onRestore}
          aria-label={t("actions.restore")}
          title={t("actions.restore")}
        >
          <RotateCcw size={16} />
        </Button>
        {canPurge && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onPurge}
            className="text-red-600 hover:text-red-700 hover:bg-red-50"
            aria-label={t("actions.purge")}
            title={t("actions.purge")}
          >
            <Trash2 size={16} />
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      {onRecordInspection && (
        <Button
          leftIcon={<ClipboardCheck size={16} />}
          onClick={onRecordInspection}
        >
          {t("inspections.record")}
        </Button>
      )}
      {checkoutOfferable(status, gone) && !activeAssignment && (
        <Button leftIcon={<LogOut size={16} />} onClick={onCheckout}>
          {t("actions.checkout")}
        </Button>
      )}
      {activeAssignment && (
        <Button
          leftIcon={<LogIn size={16} />}
          onClick={() => onCheckin(activeAssignment)}
        >
          {holdsIt
            ? t("assignments.checkin_modal.submit_holder")
            : t("actions.checkin")}
        </Button>
      )}
      {!gone &&
        approvalStatus?.has_workflow &&
        (approvedForNext(approvalStatus) ? (
          // An approval waiting to be used opens the next checkout, so
          // there is nothing to ask for; a used one reads as needing a new
          // request, which is what the button below offers.
          <Badge variant="success" className="gap-1">
            <ShieldCheck size={14} />
            {t("approvals.approved_next_checkout")}
          </Badge>
        ) : (
          <Button
            variant="outline"
            leftIcon={<ShieldCheck size={16} />}
            onClick={onRequestApproval}
          >
            {approvalLabel(t, approvalStatus)}
          </Button>
        ))}
      <AssetStatusMenu
        currentStatus={status as EquipmentStatus | null}
        onChangeStatus={onChooseStatus}
        disabled={bulkEditPending}
        handedOut={Boolean(activeAssignment)}
        heldByViewer={holdsIt}
      />
      <Link
        to={`/equipment/${itemId}/edit`}
        className={buttonVariants({ variant: "ghost", size: "icon" })}
        aria-label={t("actions.edit")}
        title={t("actions.edit")}
      >
        <Edit2 size={16} />
      </Link>
      {/* ui-pattern: destructive-as-neutral — retiring is a status change,
          not a deletion: the asset stays in the register and the amber this
          button already wears at rest says so without claiming it is gone */}
      <Button
        variant="ghost"
        size="icon"
        disabled={cannotRetire}
        onClick={onRetire}
        className="text-amber-600 hover:text-amber-700 hover:bg-amber-50 disabled:text-on-muted disabled:opacity-50"
        aria-label={cannotRetire ? retireReason : t("actions.retire")}
        title={cannotRetire ? retireReason : t("actions.retire")}
      >
        <PowerOff size={16} />
      </Button>
      <Button
        variant="ghostDanger"
        size="icon"
        disabled={cannotArchive}
        onClick={onArchive}
        aria-label={
          cannotArchive ? archiveReason : t("actions.archive", "Archive")
        }
        title={cannotArchive ? archiveReason : t("actions.archive", "Archive")}
        className="disabled:text-on-muted disabled:opacity-50"
      >
        <Archive size={16} />
      </Button>
      {/* The reason stands on a line of its own below the icons: a disabled
          icon alone does not say why it is grey. The line fills the toolbar
          and asks for no width of its own, so the sentence wraps instead of
          squeezing the page title. */}
      {(cannotRetire || cannotArchive) && (
        <p className="order-last w-0 min-w-full text-xs text-on-muted sm:text-right">
          {removalText}
        </p>
      )}
    </div>
  );
}
