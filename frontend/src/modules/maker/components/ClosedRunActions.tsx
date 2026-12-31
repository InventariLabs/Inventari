import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  ArrowUpDown,
  BookOpen,
  ClipboardList,
  Copy,
  Package,
  Pause,
  Play,
  Printer,
  Repeat,
  Star,
  Undo2,
} from "lucide-react";
import {
  PageActions,
  PHONE_QUERY,
  useCanWrite,
  useMediaQuery,
  type PageAction,
} from "@/module-sdk";
import { useCanManage } from "@/hooks/useCanWrite";
import { useDuplicateOrderNavigation } from "@/modules/maker/hooks/useDuplicateOrderNavigation";
import { runBatches } from "@/modules/maker/lib/runBatches";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** The pages a closed run leads to: its record, its recipe and what it made. */
function recordLinks(
  order: ProductionOrder,
  hasBatches: boolean,
  t: TFunction<"maker">,
): (PageAction | false)[] {
  return [
    hasBatches && {
      id: "record",
      label: t("batches.card.record"),
      icon: <ClipboardList size={16} aria-hidden="true" />,
      to: `/maker/production/${order.id}/record`,
      testId: "maker-open-batch-record",
    },
    // A run from before recipes had identities has no recipe_id.
    Boolean(order.recipe_id) && {
      id: "recipe",
      label: t("productionList.viewRecipe"),
      icon: <BookOpen size={16} aria-hidden="true" />,
      to: `/maker/recipes/${order.recipe_id}`,
      testId: "maker-detail-view-recipe",
    },
    Boolean(order.produced_item_id) && {
      id: "produced-item",
      label: t("detail.producedItem"),
      icon: <Package size={16} aria-hidden="true" />,
      to: `/inventory/items/${encodeURIComponent(order.produced_item_id ?? "")}`,
      testId: "maker-detail-produced-item-link",
    },
  ];
}

export interface ClosedRunSteps {
  onPrint: (lotIds: string[]) => void;
  onMakeAgain: () => void;
  onToggleGood: () => void;
  onShowMoves: () => void;
  onHold: () => void;
  onRelease: () => void;
  onReverse: () => void;
}

/**
 * The header of a closed run: printing its labels and making it again, the rest
 * behind the three dots. The page holds what these open.
 */
export function ClosedRunActions({
  order,
  canHold,
  canRelease,
  onPrint,
  onMakeAgain,
  onToggleGood,
  onShowMoves,
  onHold,
  onRelease,
  onReverse,
}: ClosedRunSteps & {
  order: ProductionOrder;
  canHold: boolean;
  canRelease: boolean;
}) {
  const { t } = useTranslation("maker");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const canManage = useCanManage("maker");
  const canWrite = useCanWrite("maker");
  // Undoing posts stock back, so the endpoint asks for items:write as well.
  const canMoveStock = useCanWrite("items");
  const { duplicate, isDuplicating } = useDuplicateOrderNavigation();
  const lotIds = runBatches(order).map((batch) => batch.lot_id);
  const completed = order.status === "COMPLETED";
  const good = order.good_batch ?? false;
  const size = 16;

  const inMenu: (PageAction | false)[] = [
    completed &&
      canWrite && {
        id: "good-batch",
        label: good ? t("goodBatch.unmark") : t("goodBatch.mark"),
        icon: (
          <Star
            size={size}
            aria-hidden="true"
            className={good ? "fill-current text-on-warning" : undefined}
          />
        ),
        testId: "maker-detail-good-batch",
        onSelect: onToggleGood,
      },
    ...recordLinks(order, lotIds.length > 0, t),
    {
      id: "stock-moves",
      label: t("detail.stockMoves"),
      icon: <ArrowUpDown size={size} aria-hidden="true" />,
      testId: "maker-detail-stock-moves",
      onSelect: onShowMoves,
    },
    canWrite && {
      id: "duplicate",
      label: t("detail.duplicate"),
      icon: <Copy size={size} aria-hidden="true" />,
      disabled: isDuplicating,
      testId: "maker-detail-duplicate-button",
      onSelect: () => duplicate(order.id),
    },
    canHold && {
      id: "hold",
      label: t("batches.card.hold"),
      icon: <Pause size={size} aria-hidden="true" />,
      testId: "maker-hold-batch",
      onSelect: onHold,
    },
    canRelease && {
      id: "release",
      label: t("batches.card.release"),
      icon: <Play size={size} aria-hidden="true" />,
      testId: "maker-release-batch",
      onSelect: onRelease,
    },
    // A writer who may not undo is told why.
    completed &&
      canMoveStock &&
      (canManage || canWrite) && {
        id: "reverse",
        label: t("detail.reverse"),
        icon: <Undo2 size={size} aria-hidden="true" />,
        destructive: true,
        disabled: !canManage,
        description: canManage ? undefined : t("detail.reverseNeedsManager"),
        testId: "maker-detail-reverse-button",
        onSelect: onReverse,
      },
  ];

  const buttons: (PageAction | false)[] = [
    lotIds.length > 0 && {
      id: "print",
      label: isPhone
        ? t("finished.printLabelsShort")
        : t("finished.printLabels"),
      icon: <Printer size={size} aria-hidden="true" />,
      role: "second",
      variant: "outline",
      testId: "maker-print-batch-labels",
      onSelect: () => onPrint(lotIds),
    },
    canWrite && {
      id: "make-again",
      label: isPhone ? t("finished.makeAgainShort") : t("goodBatch.makeAgain"),
      icon: <Repeat size={size} aria-hidden="true" />,
      role: "next",
      testId: "maker-detail-make-again",
      onSelect: onMakeAgain,
    },
  ];

  return (
    <PageActions
      actions={[
        ...inMenu.map((action) => action && { ...action, folded: true }),
        ...buttons,
      ].filter((action): action is PageAction => action !== false)}
    />
  );
}
