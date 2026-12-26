import { useNavigate } from "react-router-dom";
import { ShoppingCart, Trash2 } from "lucide-react";
import type { TFunction } from "i18next";
import { Badge } from "@/components/ui/Badge";
import { ActionMenu, PhoneListRow, type ActionMenuAction } from "@/module-sdk";
import { formatDateRange } from "@/utils/helpers";
import type { MealPlanListItem } from "@/modules/recipes/types/mealplans";

interface MealPlanPhoneRowProps {
  plan: MealPlanListItem;
  onDelete: () => void;
  onGenerateShoppingList: () => void;
  /** A list is made and opened only where the shopping lists are on. */
  shoppingListsEnabled: boolean;
  canWrite: boolean;
  t: TFunction;
}

/** One meal plan in a phone's list. */
export function MealPlanPhoneRow({
  plan,
  onDelete,
  onGenerateShoppingList,
  shoppingListsEnabled,
  canWrite,
  t,
}: MealPlanPhoneRowProps) {
  const navigate = useNavigate();
  const name = plan.name ?? t("recipes:meal_planner.unnamed_plan");
  const listId = plan.shopping_list_id;
  const isEmpty = plan.entry_count === 0;
  const actions: ActionMenuAction[] = [];
  if (shoppingListsEnabled && listId) {
    actions.push({
      id: "view-list",
      label: t("recipes:meal_planner.view_shopping_list"),
      icon: <ShoppingCart size={16} />,
      onSelect: () => navigate(`/shopping-lists/${listId}`),
    });
  } else if (shoppingListsEnabled && canWrite) {
    actions.push({
      id: "generate-list",
      label: t("recipes:meal_planner.generate_list"),
      icon: <ShoppingCart size={16} />,
      disabled: isEmpty,
      description: isEmpty
        ? t("recipes:meal_planner.generate_list_disabled_tooltip")
        : undefined,
      onSelect: onGenerateShoppingList,
    });
  }
  if (canWrite) {
    actions.push({
      id: "delete",
      label: t("recipes:meal_planner.delete_plan"),
      icon: <Trash2 size={16} />,
      destructive: true,
      onSelect: onDelete,
    });
  }
  return (
    <PhoneListRow
      title={name}
      to={`/recipes/meal-planner/${plan.id}`}
      badges={
        listId ? (
          <Badge variant="success">
            {t("recipes:meal_planner.list_generated")}
          </Badge>
        ) : undefined
      }
      action={
        actions.length > 0 ? (
          <ActionMenu
            label={t("common:a11y.actionsNamed", { name })}
            actions={actions}
          />
        ) : undefined
      }
    >
      <p className="mt-0.5 text-xs text-on-muted">
        {formatDateRange(plan.start_date, plan.end_date)}
        {" · "}
        {t("recipes:meal_planner.entry_count", { count: plan.entry_count })}
      </p>
    </PhoneListRow>
  );
}
