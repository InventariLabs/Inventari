import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useCanWrite } from "@/hooks/useCanWrite";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import {
  useActiveShoppingList,
  useShoppingSuggestionsPreview,
} from "../../hooks/useShoppingLists";
import { REPLENISH_SUGGESTION_SOURCES } from "../../constants/replenishSources";

type Props = { data: SlotDataMap["dashboard_replenish_action"] };

/**
 * The dashboard's "replenish" button. It asks the engine with the same hook, sources
 * and cache entry as the modal it opens, so the two cannot disagree; the tile counting
 * shortages runs a different query.
 *
 * An account that may not write a list is asked and offered nothing. When the active
 * list already holds every proposal, the card says so. A product withheld for stock in
 * use elsewhere raises no proposal, so the card does not blame that rule.
 */
export default function ReplenishActionSlot({ data }: Props) {
  const { t } = useTranslation("common");
  const canWrite = useCanWrite("shopping_lists");
  const activeList = useActiveShoppingList();
  const {
    data: preview,
    error,
    refetch,
  } = useShoppingSuggestionsPreview(canWrite, REPLENISH_SUGGESTION_SOURCES);

  // A failed preview is not "nothing to replenish", so show the error.
  if (!canWrite) return null;
  if (error) {
    return <InlineQueryError error={error} onRetry={() => void refetch()} />;
  }
  if (!preview) return null;
  if (preview.suggestions.length === 0) {
    if (preview.already_listed_count === 0) return null;
    const list = activeList.data;
    return (
      <p className="text-xs text-on-secondary">
        {t("common:dashboard.replenishAlreadyListed")}{" "}
        <Link
          to={list ? `/shopping-lists/${list.id}` : "/shopping-lists"}
          className="text-on-primary hover:underline"
        >
          {list?.name ?? t("common:dashboard.shoppingList")}
        </Link>
      </p>
    );
  }
  return (
    <Button
      variant="outline"
      size="sm"
      leftIcon={<Sparkles size={16} />}
      onClick={data.onOpen}
    >
      {t("common:dashboard.replenishAll")}
    </Button>
  );
}
