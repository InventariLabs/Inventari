import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { extractApiError } from "@/lib/errors";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useModules } from "@/contexts/ModulesContext";
import { readJson, useLocalStorage } from "@/module-sdk";
import { onOtherListsMessage } from "@/modules/shared/lib/shoppingOverlap";
import {
  shoppingWriteCounts,
  shoppingWriteMessage,
} from "@/modules/shared/lib/shoppingWriteToast";
import type { IngredientAvailability } from "@/modules/recipes/types/core";
import {
  useAddToShoppingList,
  useOpenShoppingLists,
  useRecipeAvailability,
} from "./useRecipes";

/** The shopping list the reader last picked on a recipe card. */
const PICKED_LIST_STORAGE_KEY = "recipes:shopping-list-target";

/**
 * Whether the list behind the button buys this ingredient for this recipe
 * alone. The button and the list read one set of statuses: the backend adds a
 * line exactly when the recipe asks for more than the shelf covers, and skips
 * the "Always at home" lines.
 *
 * "Not enough" counts, since it still has to be topped up. "Similar" does not:
 * goods found by the ingredient's name cover it, as the meal plan counts them.
 * Nor does "cannot compare": the goods are on the shelf and nothing says they
 * fall short.
 */
export function needsBuying({
  status,
  excluded,
}: IngredientAvailability): boolean {
  return (
    !excluded &&
    (status === "missing" || status === "insufficient" || status === "unknown")
  );
}

type OpenList = { id: string; name?: string | null };

/** The newest open list is the default, and stands in once the picked one is
 * not open any more. */
function targetOf(
  lists: OpenList[],
  picked: string | null,
): string | undefined {
  return lists.find((list) => list.id === picked)?.id ?? lists[0]?.id;
}

/** The open shopping lists, and the one the missing ingredients go to. */
export function useTargetList() {
  const { data: lists = [], isError, isLoading } = useOpenShoppingLists();
  // A list the reader picks is remembered in this browser.
  const [picked, pick] = useLocalStorage<string | null>(
    PICKED_LIST_STORAGE_KEY,
    null,
  );
  return {
    lists,
    failed: isError,
    loading: isLoading,
    targetId: targetOf(lists, picked),
    pick,
  };
}

/** Puts what the recipe lacks on a shopping list, or one ingredient of it. */
export function useAddMissing(recipeId: string, activeServings: number) {
  const { t } = useTranslation("recipes");
  const mutation = useAddToShoppingList(recipeId);
  const availability = useRecipeAvailability(recipeId, activeServings);
  const { lists, loading } = useTargetList();
  // Only with the shopping lists on: the API accepts the write with the module
  // off, so the button would confirm data the user could never reach.
  const { isModuleEnabled } = useModules();
  // Adding to a shopping list writes through `recipes:write`.
  const canWrite = useCanWrite("recipes");
  const count = availability.data?.ingredients.filter(needsBuying).length ?? 0;

  const add = async (ingredientId?: string, substituteId?: string) => {
    // Read at the press: the list may have been picked elsewhere on the page.
    const targetId = targetOf(
      lists,
      readJson<string | null>(PICKED_LIST_STORAGE_KEY, null),
    );
    try {
      const result = await mutation.mutateAsync({
        servings: activeServings,
        // Without an id the backend makes a new list, which is wanted only when
        // none is open.
        ...(targetId ? { shopping_list_id: targetId } : {}),
        ...(ingredientId ? { ingredient_id: ingredientId } : {}),
        ...(substituteId ? { substitute_template_id: substituteId } : {}),
      });
      // Nothing written because it is all on the list already: "Added 0 items"
      // would read as "nothing was missing" or as a failure.
      const counts = shoppingWriteCounts(result);
      if (counts.written === 0 && counts.listed > 0) {
        toast.info(
          t("shopping.already_listed_toast", {
            count: counts.listed,
            list: result.list_name ?? "",
          }),
        );
        return;
      }
      if (counts.changed === 0 && counts.removed === 0) {
        toast.success(
          result.list_name
            ? t("shopping.added_toast", {
                count: counts.added,
                list: result.list_name,
              })
            : t("shopping.added_toast_no_list", { count: counts.added }),
        );
      } else {
        const message = shoppingWriteMessage(t, counts, result.list_name);
        if (message) toast.success(message);
      }
      // The same goods may already stand on another open list.
      const overlap = onOtherListsMessage(t, result.on_other_lists);
      if (overlap) toast.warning(overlap);
    } catch (error) {
      toast.error(extractApiError(error, t("errors.shopping_failed")));
    }
  };

  // Until the open lists are known, a press would omit the list id and start a
  // new list.
  const busy = mutation.isPending || loading;
  return {
    offered: isModuleEnabled("shopping_lists") && canWrite,
    count,
    pending: mutation.isPending,
    /** Closed for a moment, whatever there is to buy. */
    busy,
    disabled: count === 0 || busy,
    add,
  };
}
