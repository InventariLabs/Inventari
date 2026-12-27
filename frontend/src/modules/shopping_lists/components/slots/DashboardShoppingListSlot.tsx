import { useTranslation } from "react-i18next";
import { useActiveShoppingList } from "../../hooks/useShoppingLists";
import DashboardShoppingList from "../DashboardShoppingList";

/**
 * The active list's progress on the dashboard. Renders nothing until the list is read,
 * so no empty state flashes first.
 */
export default function DashboardShoppingListSlot() {
  const { t } = useTranslation("common");
  const { data: activeShoppingList } = useActiveShoppingList();
  if (activeShoppingList === undefined) return null;
  return (
    <DashboardShoppingList activeShoppingList={activeShoppingList} t={t} />
  );
}
