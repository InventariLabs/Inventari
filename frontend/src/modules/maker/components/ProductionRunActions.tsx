import { useTranslation } from "react-i18next";
import { CheckCircle2, Copy, Pencil } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useCanWrite } from "@/hooks/useCanWrite";
import { CancelRunButton } from "@/modules/maker/components/CancelRunButton";
import { ReverseRunAction } from "@/modules/maker/components/ReverseRunAction";
import { ProductionStatusBadge } from "@/modules/maker/components/ProductionStatusBadge";
import { FinishRunAction } from "@/modules/maker/components/FinishRunAction";
import { GoodBatchActions } from "@/modules/maker/components/GoodBatchActions";
import { StartRunAction } from "@/modules/maker/components/StartRunAction";
import type { RunHandles } from "@/modules/maker/lib/runActionHandle";
import type {
  ProductionOrder,
  ShortageEntry,
} from "@/modules/maker/types/maker";

interface Props {
  order: ProductionOrder;
  canManage: boolean;
  canWrite: boolean;
  isDuplicating: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onComplete: () => void;
  onDuplicate: () => void;
  onShortage: (shortages: ShortageEntry[], shortAtCreate: boolean) => void;
  handles: RunHandles;
  /** A phone's header draws the status and the actions; the dialogs stay. */
  headless: boolean;
}

/**
 * The status and the actions of a run from `md` up. A phone has the same
 * actions in its header (`PhoneRunActions`), which opens the dialogs held here,
 * so they stay mounted across a change of width.
 *
 * Cancel and undo are the manager's; the other actions are for an account that
 * may write, and a reader sees the status alone. Starting, completing,
 * finishing, cancelling a run in progress and undoing one move stock: their
 * endpoints ask for items:write on top of the module's own key, and so do the
 * buttons.
 */
export function ProductionRunActions({
  order,
  canManage,
  canWrite,
  isDuplicating,
  onEdit,
  onCancel,
  onComplete,
  onDuplicate,
  onShortage,
  handles,
  headless,
}: Props) {
  const { t } = useTranslation("maker");
  const isDraft = order.status === "DRAFT";
  const isInProgress = order.status === "IN_PROGRESS";
  const canMoveStock = useCanWrite("items");
  const drawn = !headless;

  return (
    <div
      className={headless ? "contents" : "flex flex-wrap items-center gap-3"}
    >
      {drawn && <ProductionStatusBadge status={order.status} />}
      {drawn && isDraft && canWrite && (
        <Button
          variant="outline"
          onClick={onEdit}
          leftIcon={<Pencil size={16} />}
          data-testid="maker-detail-edit-button"
        >
          {t("detail.edit", { defaultValue: "Edit" })}
        </Button>
      )}
      {drawn && (isDraft || (isInProgress && canMoveStock)) && (
        <CancelRunButton
          canManage={canManage}
          canWrite={canWrite}
          onCancel={onCancel}
        />
      )}
      {isDraft && canWrite && canMoveStock && (
        <>
          <StartRunAction
            order={order}
            onShortage={onShortage}
            handle={handles.start}
            headless={headless}
          />
          {drawn && (
            <Button
              onClick={onComplete}
              leftIcon={<CheckCircle2 size={16} />}
              data-testid="maker-detail-complete-button"
            >
              {t("detail.complete", { defaultValue: "Finish batch" })}
            </Button>
          )}
        </>
      )}
      {isInProgress && canWrite && canMoveStock && (
        <FinishRunAction
          order={order}
          handle={handles.finish}
          headless={headless}
        />
      )}
      <ReverseRunAction
        order={order}
        handle={handles.reverse}
        headless={headless}
      />
      {order.status === "COMPLETED" && canWrite && (
        <GoodBatchActions
          order={order}
          handle={handles.goodBatch}
          headless={headless}
        />
      )}
      {drawn && canWrite && (
        <Button
          variant="outline"
          onClick={onDuplicate}
          disabled={isDuplicating}
          leftIcon={<Copy size={16} />}
          data-testid="maker-detail-duplicate-button"
        >
          {t("detail.duplicate", { defaultValue: "Duplicate" })}
        </Button>
      )}
    </div>
  );
}
