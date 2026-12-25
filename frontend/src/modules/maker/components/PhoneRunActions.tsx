import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  BookOpen,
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
import { useDuplicateOrderNavigation } from "@/modules/maker/hooks/useDuplicateOrderNavigation";
import type { RunHandles } from "@/modules/maker/lib/runActionHandle";
import type { ProductionOrder } from "@/modules/maker/types/maker";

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
 * `ProductionRunActions`, which draws the same run from `md` up and holds the
 * dialogs opened here through `handles`.
 */
export function PhoneRunActions({
  order,
  canManage,
  canWrite,
  onEdit,
  onCancel,
  onComplete,
  handles,
}: {
  order: ProductionOrder;
  canManage: boolean;
  canWrite: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onComplete: () => void;
  handles: RunHandles;
}) {
  const { t } = useTranslation("maker");
  const canMoveStock = useCanWrite("items");
  const { duplicate, isDuplicating } = useDuplicateOrderNavigation();

  const isDraft = order.status === "DRAFT";
  const underWay = order.status === "IN_PROGRESS";
  const startsOrFinishes = isDraft && canWrite && canMoveStock;
  const finishes = underWay && canWrite && canMoveStock;
  // A run that may not be taken back by this account says why.
  const takesBack = canManage || canWrite;

  const offered = [
    ...stepActions(t, {
      startsOrFinishes,
      finishes,
      onStart: () => handles.start.current?.open(),
      onComplete,
      onFinish: () => handles.finish.current?.open(),
    }),
    ...recordActions(t, {
      order,
      canWrite,
      isDuplicating,
      onEdit,
      onToggleGood: () => handles.goodBatch.current?.toggleGood(),
      onMakeAgain: () => handles.goodBatch.current?.open(),
      onDuplicate: () => duplicate(order.id),
    }),
    // A run from before recipes had identities names none.
    ...listed([
      Boolean(order.recipe_id) && {
        id: "recipe",
        label: t("productionList.viewRecipe"),
        icon: <BookOpen size={16} aria-hidden="true" />,
        to: `/maker/recipes/${order.recipe_id}`,
        testId: "maker-detail-view-recipe",
      },
    ]),
    ...undoActions(t, {
      order,
      canManage,
      canMoveStock,
      takesBack,
      onCancel,
      onReverse: () => handles.reverse.current?.open(),
    }),
  ];

  return <PageActions actions={offered} />;
}
