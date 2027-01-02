import { useState } from "react";
import { useTranslation } from "react-i18next";
import { QueryFailure } from "@/components/ui/QueryResult";
import { useCanWrite } from "@/hooks/useCanWrite";
import { Card, ListHead } from "@/module-sdk";
import { useActiveShoppingList } from "../hooks/useShoppingLists";
import { ActiveListProgress } from "./DashboardShoppingList";
import ReplenishSuggestionsModal from "./ReplenishSuggestionsModal";
import ReplenishActionSlot from "./slots/ReplenishActionSlot";

/**
 * The list of the shopping tile on the phone's start page: one frame with the active
 * list and, under it, the replenish button, which that page draws nowhere else.
 */
export default function ShoppingListTile() {
  const { t } = useTranslation("common");
  const canWrite = useCanWrite("shopping_lists");
  const { data, isError, error, refetch } = useActiveShoppingList();
  const [isReplenishOpen, setIsReplenishOpen] = useState(false);
  return (
    <section className="space-y-2">
      <ListHead
        title={t("common:dashboard.shoppingList")}
        linkLabel={
          canWrite
            ? t("common:dashboard.manage")
            : t("common:dashboard.viewAll")
        }
        linkHref="/shopping-lists"
      />
      <Card
        className="p-4"
        aria-busy={(data === undefined && !isError) || undefined}
      >
        {isError ? (
          <QueryFailure error={error} onRetry={() => void refetch()} />
        ) : data === undefined ? (
          <div className="flex min-h-record-row items-center">
            <span className="h-4 w-2/3 animate-pulse rounded bg-surface-inset" />
          </div>
        ) : (
          <ActiveListProgress activeShoppingList={data} t={t} />
        )}
        <div className="mt-3 flex justify-end empty:hidden">
          <ReplenishActionSlot
            data={{ onOpen: () => setIsReplenishOpen(true) }}
          />
        </div>
      </Card>
      {/* Opening the preview creates no list; only deciding to buy does. */}
      <ReplenishSuggestionsModal
        isOpen={isReplenishOpen}
        onClose={() => setIsReplenishOpen(false)}
      />
    </section>
  );
}
