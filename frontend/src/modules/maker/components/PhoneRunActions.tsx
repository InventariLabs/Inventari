import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  BookOpen,
  CheckCircle2,
  Copy,
  Pencil,
  Play,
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
    onDuplicate: () => void;
  },
): PageAction[] {
  if (!run.canWrite) return [];
  return listed([
    run.order.status === "DRAFT" && {
      id: "edit",
      label: t("detail.edit"),
      icon: <Pencil size={16} aria-hidden="true" />,
      testId: "maker-detail-edit-button",
      onSelect: run.onEdit,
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

/** Cancelling an open run, for a manager only. */
function cancelActions(
  t: Translate,
  run: {
    order: ProductionOrder;
    canManage: boolean;
    canWrite: boolean;
    canMoveStock: boolean;
    onCancel: () => void;
  },
): PageAction[] {
  const { status } = run.order;
  const cancels =
    status === "DRAFT" || (status === "IN_PROGRESS" && run.canMoveStock);
  // A writer who may not cancel is told why.
  if (!cancels || !(run.canManage || run.canWrite)) return [];
  return [
    {
      id: "cancel",
      label: t("detail.cancel"),
      icon: <XCircle size={16} aria-hidden="true" />,
      destructive: true,
      disabled: !run.canManage,
      description: run.canManage ? undefined : t("detail.cancelNeedsManager"),
      testId: "maker-detail-cancel-button",
      onSelect: run.onCancel,
    },
  ];
}

/**
 * The actions of an open run in a phone's header: the step that finishes it in the
 * bar, the rest behind the three dots. The same rights as
 * `ProductionRunActions`, which draws the run from `md` up and holds the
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
      onDuplicate: () => duplicate(order.id),
    }),
    // A run from before recipes had identities has no recipe_id.
    ...listed([
      Boolean(order.recipe_id) && {
        id: "recipe",
        label: t("productionList.viewRecipe"),
        icon: <BookOpen size={16} aria-hidden="true" />,
        to: `/maker/recipes/${order.recipe_id}`,
        testId: "maker-detail-view-recipe",
      },
    ]),
    ...cancelActions(t, {
      order,
      canManage,
      canWrite,
      canMoveStock,
      onCancel,
    }),
  ];

  return <PageActions actions={offered} />;
}
