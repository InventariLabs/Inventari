import { useRef } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  CheckCircle2,
  Copy,
  Pencil,
  Play,
  Repeat,
  Star,
  Undo2,
  XCircle,
} from "lucide-react";
import { PageActions, type PageAction } from "@/module-sdk";
import { useCanWrite } from "@/hooks/useCanWrite";
import { FinishRunAction } from "@/modules/maker/components/FinishRunAction";
import {
  GoodBatchActions,
  type GoodBatchHandle,
} from "@/modules/maker/components/GoodBatchActions";
import { ReverseRunAction } from "@/modules/maker/components/ReverseRunAction";
import { StartRunAction } from "@/modules/maker/components/StartRunAction";
import { useDuplicateOrderNavigation } from "@/modules/maker/hooks/useDuplicateOrderNavigation";
import type { RunActionHandle } from "@/modules/maker/lib/runActionHandle";
import type {
  ProductionOrder,
  ShortageEntry,
} from "@/modules/maker/types/maker";

type Translate = TFunction<"maker">;

const listed = (actions: (PageAction | false)[]): PageAction[] =>
  actions.filter((action) => action !== false);

/** The steps that move a run on. */
function stepActions(
  t: Translate,
  run: {
    startsOrFinishes: boolean;
    finishes: boolean;
    onStart: () => void;
    onComplete: () => void;
    onFinish: () => void;
  },
): PageAction[] {
  return listed([
    run.startsOrFinishes && {
      id: "start",
      label: t("progress.start"),
      icon: <Play size={16} aria-hidden="true" />,
      role: "second",
      testId: "maker-detail-start-button",
      onSelect: run.onStart,
    },
    run.startsOrFinishes && {
      id: "complete",
      label: t("detail.complete"),
      icon: <CheckCircle2 size={16} aria-hidden="true" />,
      role: "next",
      testId: "maker-detail-complete-button",
      onSelect: run.onComplete,
    },
    run.finishes && {
      id: "finish",
      label: t("progress.finish"),
      icon: <CheckCircle2 size={16} aria-hidden="true" />,
      role: "next",
      testId: "maker-detail-finish-button",
      onSelect: run.onFinish,
    },
  ]);
}

/** What may be done with the run as a record. */
function recordActions(
  t: Translate,
  run: {
    order: ProductionOrder;
    canWrite: boolean;
    isDuplicating: boolean;
    onEdit: () => void;
    onToggleGood: () => void;
    onMakeAgain: () => void;
    onDuplicate: () => void;
  },
): PageAction[] {
  if (!run.canWrite) return [];
  const completed = run.order.status === "COMPLETED";
  return listed([
    run.order.status === "DRAFT" && {
      id: "edit",
      label: t("detail.edit"),
      icon: <Pencil size={16} aria-hidden="true" />,
      testId: "maker-detail-edit-button",
      onSelect: run.onEdit,
    },
    completed && {
      id: "good-batch",
      label: t("goodBatch.mark"),
      icon: (
        <Star
          size={16}
          aria-hidden="true"
          className={
            run.order.good_batch ? "fill-current text-on-warning" : undefined
          }
        />
      ),
      testId: "maker-detail-good-batch",
      onSelect: run.onToggleGood,
    },
    completed && {
      id: "make-again",
      label: t("goodBatch.makeAgain"),
      icon: <Repeat size={16} aria-hidden="true" />,
      testId: "maker-detail-make-again",
      onSelect: run.onMakeAgain,
    },
    {
      id: "duplicate",
      label: t("detail.duplicate"),
      icon: <Copy size={16} aria-hidden="true" />,
      disabled: run.isDuplicating,
      testId: "maker-detail-duplicate-button",
      onSelect: run.onDuplicate,
    },
  ]);
}

/** Cancelling and taking back, which only a manager may carry out. */
function undoActions(
  t: Translate,
  run: {
    order: ProductionOrder;
    canManage: boolean;
    canMoveStock: boolean;
    takesBack: boolean;
    onCancel: () => void;
    onReverse: () => void;
  },
): PageAction[] {
  const { status } = run.order;
  const cancels =
    status === "DRAFT" || (status === "IN_PROGRESS" && run.canMoveStock);
  const reverses = status === "COMPLETED" && run.canMoveStock;
  if (!run.takesBack) return [];
  return listed([
    cancels && {
      id: "cancel",
      label: t("detail.cancel"),
      icon: <XCircle size={16} aria-hidden="true" />,
      destructive: true,
      disabled: !run.canManage,
      description: run.canManage ? undefined : t("detail.cancelNeedsManager"),
      testId: "maker-detail-cancel-button",
      onSelect: run.onCancel,
    },
    reverses && {
      id: "reverse",
      label: t("detail.reverse"),
      icon: <Undo2 size={16} aria-hidden="true" />,
      destructive: true,
      disabled: !run.canManage,
      description: run.canManage ? undefined : t("detail.reverseNeedsManager"),
      testId: "maker-detail-reverse-button",
      onSelect: run.onReverse,
    },
  ]);
}

/**
 * The actions of a run in a phone's header: the step that finishes it in the
 * bar, the rest behind the three dots. Who may do what is as in
 * `ProductionRunActions`, which draws the same run from `md` up.
 */
export function PhoneRunActions({
  order,
  canManage,
  canWrite,
  onEdit,
  onCancel,
  onComplete,
  onShortage,
}: {
  order: ProductionOrder;
  canManage: boolean;
  canWrite: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onComplete: () => void;
  onShortage: (shortages: ShortageEntry[], shortAtCreate: boolean) => void;
}) {
  const { t } = useTranslation("maker");
  const canMoveStock = useCanWrite("items");
  const { duplicate, isDuplicating } = useDuplicateOrderNavigation();
  const start = useRef<RunActionHandle>(null);
  const finish = useRef<RunActionHandle>(null);
  const reverse = useRef<RunActionHandle>(null);
  const goodBatch = useRef<GoodBatchHandle>(null);

  const isDraft = order.status === "DRAFT";
  const underWay = order.status === "IN_PROGRESS";
  const completed = order.status === "COMPLETED";
  const startsOrFinishes = isDraft && canWrite && canMoveStock;
  const finishes = underWay && canWrite && canMoveStock;
  // A run that may not be taken back by this account says why.
  const takesBack = canManage || canWrite;

  const offered = [
    ...stepActions(t, {
      startsOrFinishes,
      finishes,
      onStart: () => start.current?.open(),
      onComplete,
      onFinish: () => finish.current?.open(),
    }),
    ...recordActions(t, {
      order,
      canWrite,
      isDuplicating,
      onEdit,
      onToggleGood: () => goodBatch.current?.toggleGood(),
      onMakeAgain: () => goodBatch.current?.open(),
      onDuplicate: () => duplicate(order.id),
    }),
    ...undoActions(t, {
      order,
      canManage,
      canMoveStock,
      takesBack,
      onCancel,
      onReverse: () => reverse.current?.open(),
    }),
  ];

  return (
    <>
      <PageActions actions={offered} />
      {canWrite && canMoveStock && (
        <>
          {isDraft && (
            <StartRunAction
              order={order}
              onShortage={onShortage}
              handle={start}
            />
          )}
          {underWay && <FinishRunAction order={order} handle={finish} />}
        </>
      )}
      {canManage && <ReverseRunAction order={order} handle={reverse} />}
      {completed && canWrite && (
        <GoodBatchActions order={order} handle={goodBatch} />
      )}
    </>
  );
}
