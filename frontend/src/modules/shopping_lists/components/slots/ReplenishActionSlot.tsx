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
 * The dashboard's "replenish" door.
 *
 * The door and the modal behind it ask the engine the same question, so
 * they cannot disagree: the button does not hang on the tile counting
 * shortages, a different query with different filters, and stay open
 * over an empty modal when the run's proposals are already on a list.
 * Same hook, same sources, same cache entry as the modal's.
 *
 * The suggestions become a shopping list; for an account that may not write
 * one the door would open a modal whose every answer is refused. The
 * engine's own answer decides the rest — not a condition on its way in.
 *
 * With the door shut the card says the reason that applies to this reader:
 * the account may not write a list, or the active list already holds every
 * proposal. A product withheld for stock in use elsewhere raises no
 * proposal at all, so the card never blames that rule for a different state.
 */
export default function ReplenishActionSlot({ data }: Props) {
  const { t } = useTranslation("common");
  const canWrite = useCanWrite("shopping_lists");
  const activeList = useActiveShoppingList();
  const {
    data: preview,
    error,
    refetch,
  } = useShoppingSuggestionsPreview(true, REPLENISH_SUGGESTION_SOURCES);

  // A preview that failed is not "nothing to replenish": the door would
  // vanish and the card read as if stock needed no ordering.
  if (error) {
    return <InlineQueryError error={error} onRetry={() => void refetch()} />;
  }
  if (!preview) return null;
  // Each shut door says its own reason. The purchasing rule about stock in
  // use elsewhere belongs to products that rule withheld, and the engine no
  // longer answers that question here: an empty preview over a list that
  // already holds the proposals is not a policy refusal.
  if (!canWrite) {
    return (
      <p className="text-xs text-on-secondary">
        {t("common:dashboard.replenishNeedsPermission")}
      </p>
    );
  }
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
