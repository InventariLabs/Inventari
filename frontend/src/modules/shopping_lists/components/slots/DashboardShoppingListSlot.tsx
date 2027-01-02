import { lazy } from "react";
import { useTranslation } from "react-i18next";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import { useActiveShoppingList } from "../../hooks/useShoppingLists";
import DashboardShoppingList from "../DashboardShoppingList";

// A home's phone alone draws the tile, and it brings the replenish modal.
const ShoppingListTile = lazy(() => import("../ShoppingListTile"));

type Props = { data: SlotDataMap["dashboard_activity_aside"] };

/** The active list on the inventory dashboard: a card beside the moves, or a tile's list. */
export default function DashboardShoppingListSlot({ data }: Props) {
  return data.layout === "tile" ? <ShoppingListTile /> : <ActiveListCard />;
}

/** Renders nothing until the list is read, so no empty state flashes first. */
function ActiveListCard() {
  const { t } = useTranslation("common");
  const { data: activeShoppingList } = useActiveShoppingList();
  if (activeShoppingList === undefined) return null;
  return (
    <DashboardShoppingList activeShoppingList={activeShoppingList} t={t} />
  );
}
