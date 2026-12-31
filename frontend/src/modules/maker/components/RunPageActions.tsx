import { useTranslation } from "react-i18next";
import { BookOpen, CheckCircle2, Copy, XCircle } from "lucide-react";
import {
  PageActions,
  PHONE_QUERY,
  useMediaQuery,
  type PageAction,
} from "@/module-sdk";
import { useCanWrite } from "@/hooks/useCanWrite";
import { CancelRunButton } from "@/modules/maker/components/CancelRunButton";
import { useDuplicateOrderNavigation } from "@/modules/maker/hooks/useDuplicateOrderNavigation";
import type { RunHandles } from "@/modules/maker/lib/runActionHandle";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * The actions of an open run's header: stop it and finish it, with the rest in
 * a menu. Cancelling is the manager's, and a writer who may not is told why.
 * Cancelling and finishing a run in progress move stock, which takes
 * items:write on top of the module's own key.
 */
export function RunPageActions({
  order,
  canManage,
  canWrite,
  onCancel,
  handles,
}: {
  order: ProductionOrder;
  canManage: boolean;
  canWrite: boolean;
  onCancel: () => void;
  handles: RunHandles;
}) {
  const { t } = useTranslation("maker");
  const canMoveStock = useCanWrite("items");
  const isPhone = useMediaQuery(PHONE_QUERY);
  const { duplicate, isDuplicating } = useDuplicateOrderNavigation();
  const underWay = order.status === "IN_PROGRESS";
  const cancels = (canManage || canWrite) && (!underWay || canMoveStock);

  const stop = underWay ? t("making.stop") : t("detail.cancel");

  const actions: (PageAction | false)[] = [
    underWay &&
      canWrite &&
      canMoveStock && {
        id: "finish",
        label: t("making.finish"),
        icon: <CheckCircle2 size={16} aria-hidden="true" />,
        variant: "outline",
        testId: "maker-detail-finish-button",
        onSelect: () => handles.finish.current?.open(),
      },
    canWrite && {
      id: "duplicate",
      label: t("detail.duplicate"),
      icon: <Copy size={16} aria-hidden="true" />,
      folded: true,
      disabled: isDuplicating,
      testId: "maker-detail-duplicate-button",
      onSelect: () => duplicate(order.id),
    },
    // A run from before recipes had identities has no recipe_id.
    Boolean(order.recipe_id) && {
      id: "recipe",
      label: t("productionList.viewRecipe"),
      icon: <BookOpen size={16} aria-hidden="true" />,
      folded: true,
      to: `/maker/recipes/${order.recipe_id}`,
      testId: "maker-detail-view-recipe",
    },
    // In a phone's menu the stop comes last, with its reason under it.
    isPhone &&
      cancels && {
        id: "cancel",
        label: stop,
        icon: <XCircle size={16} aria-hidden="true" />,
        destructive: true,
        disabled: !canManage,
        description: canManage ? undefined : t("detail.cancelNeedsManager"),
        testId: "maker-detail-cancel-button",
        onSelect: onCancel,
      },
  ];
  const offered = (
    <PageActions actions={actions.filter((action) => action !== false)} />
  );

  if (isPhone) return offered;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {cancels && (
        <CancelRunButton
          canManage={canManage}
          canWrite={canWrite}
          onCancel={onCancel}
          label={stop}
        />
      )}
      {offered}
    </div>
  );
}
