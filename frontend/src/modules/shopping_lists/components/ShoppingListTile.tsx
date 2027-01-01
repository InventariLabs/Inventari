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
 * The list of the shopping tile on a home's start page: the active list, and the
 * replenish button, which that page draws nowhere else.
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
      {isError ? (
        <QueryFailure error={error} onRetry={() => void refetch()} />
      ) : (
        <Card className="px-3 py-1" aria-busy={data === undefined || undefined}>
          {data === undefined ? (
            <div className="flex min-h-record-row items-center">
              <span className="h-4 w-2/3 animate-pulse rounded bg-surface-inset" />
            </div>
          ) : (
            <ActiveListProgress activeShoppingList={data} t={t} />
          )}
        </Card>
      )}
      <div className="flex justify-end">
        <ReplenishActionSlot
          data={{ onOpen: () => setIsReplenishOpen(true) }}
        />
      </div>
      {/* Opening the preview creates no list; only deciding to buy does. */}
      <ReplenishSuggestionsModal
        isOpen={isReplenishOpen}
        onClose={() => setIsReplenishOpen(false)}
      />
    </section>
  );
}
