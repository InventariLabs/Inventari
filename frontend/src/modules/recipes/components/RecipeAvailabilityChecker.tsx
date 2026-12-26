import { extractApiError } from "@/lib/errors";
import { useState, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw, ShoppingCart, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import {
  useRecipeAvailability,
  useAddToShoppingList,
  useOpenShoppingLists,
} from "../hooks/useRecipes";
import IngredientRow, { statusDot } from "./IngredientRow";
import { Button } from "@/components/ui/Button";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { useCanWrite } from "@/hooks/useCanWrite";
import {
  FoldRow,
  RecordFrame,
  useLocalStorage,
  useRecordOnPhone,
} from "@/module-sdk";
import ServingsSelector from "./ServingsSelector";
import { Card } from "@/components/ui/Card";
import { useModules } from "@/contexts/ModulesContext";
import type { IngredientAvailability } from "@/modules/recipes/types/core";
import { unitLabel } from "@/lib/i18nHelpers";
import type { TranslateFn } from "@/types/i18n";
import { fmtQty, isSpiceQuantity } from "../utils";
import { onOtherListsMessage } from "@/modules/shared/lib/shoppingOverlap";
import {
  shoppingWriteCounts,
  shoppingWriteMessage,
} from "@/modules/shared/lib/shoppingWriteToast";

/**
 * Whether the list behind the button buys this ingredient for this recipe
 * alone: the backend adds a line exactly when the recipe asks for more than
 * the shelf covers, and these are the statuses that say so.
 *
 * The button and the list behind it answer one question, so they read one
 * set of statuses. "Not enough" belongs on this side of the line: a short
 * ingredient still has to be topped up. "Similar" does not — goods found by
 * the ingredient's name cover it as the meal plan counts them, so the
 * button adds what the legend's buy counts say, never "Missing 1" over a
 * click that also lists the similar ones. Neither does "cannot compare":
 * the goods are on the shelf and nothing says they fall short, so the list
 * does not send the reader to buy them.
 */
function needsBuying(status: IngredientAvailability["status"]): boolean {
  return (
    status === "missing" || status === "insufficient" || status === "unknown"
  );
}

/**
 * What is short, by name and how much: "Missing 1" beside an ingredient in
 * grams read as one gram, or one of something unsaid. One list holds every
 * ingredient the shelf cannot cover, the part-covered ones with what is still
 * lacking, so the line and the list behind the button name the same goods in
 * the same amounts — and leave out what the list leaves out, the "Always at
 * home" ones.
 */
function shortageLines(
  ingredients: IngredientAvailability[] | undefined,
  t: TranslateFn,
): string[] {
  return (ingredients ?? [])
    .filter(
      (i) =>
        !i.excluded && (i.status === "missing" || i.status === "insufficient"),
    )
    .map((i) => {
      const amount = `${fmtQty(i.short_quantity ?? i.required_quantity)} ${unitLabel(t, i.required_uom)}`;
      return `${i.name} (${amount.trim()})`;
    });
}

type LegendStatus =
  "available" | "available_approx" | "incomparable" | "shortage" | "unknown";

interface LegendEntryData {
  status: LegendStatus;
  count: number;
  /** What the shortage line says: every ingredient short, with its amount. */
  shortages: string[];
}

/** The statuses present on the list, in the order the legend reads them. */
function legendEntries(
  ingredients: IngredientAvailability[],
  shortages: string[],
): LegendEntryData[] {
  const statuses: LegendStatus[] = [
    "available",
    "available_approx",
    "incomparable",
    "shortage",
    "unknown",
  ];
  return statuses
    .map((status) => ({
      status,
      shortages,
      count:
        status === "shortage"
          ? shortages.length
          : ingredients.filter((i) => i.status === status).length,
    }))
    .filter(({ count }) => count > 0);
}

function LegendEntry({
  entry: { status, count, shortages },
  t,
}: {
  entry: LegendEntryData;
  t: TranslateFn;
}) {
  const tooltip =
    status === "unknown"
      ? t("availability.unknown_tooltip")
      : status === "incomparable"
        ? t("availability.incomparable_tooltip")
        : undefined;
  // "Unknown 3" alone does not say what it means — unlinked ingredients get a
  // self-explanatory label, and a shortage names what is short and how much.
  const label =
    status === "unknown"
      ? t("availability.unknown_inline", { count })
      : status === "shortage"
        ? `${t("availability.missing")}: ${shortages.join(", ")}`
        : `${t(`availability.${status}`)} ${count}`;
  return (
    <span
      className="flex min-w-0 items-center gap-1 [overflow-wrap:anywhere]"
      title={tooltip}
    >
      <span
        className={`inline-block size-1.5 shrink-0 rounded-full ${
          statusDot[status === "shortage" ? "missing" : status] ??
          statusDot.unknown
        }`}
      ></span>
      {label}
    </span>
  );
}

/** The shopping list the reader last picked on a recipe card. */
const PICKED_LIST_STORAGE_KEY = "recipes:shopping-list-target";

/** Puts what the recipe lacks on a shopping list, the chosen one if several. */
function AddMissingToList({
  recipeId,
  activeServings,
  hasMissing,
}: {
  recipeId: string;
  activeServings: number;
  hasMissing: boolean;
}) {
  const { t } = useTranslation("recipes");
  const addToShoppingListMutation = useAddToShoppingList(recipeId);
  const {
    data: openLists = [],
    isError: listsFailed,
    isLoading: listsLoading,
  } = useOpenShoppingLists();
  // The newest open list is the default; with several, the reader can name
  // another, and that choice is remembered for the next recipe opened in this
  // browser. A choice that has since left the open lists falls back to it.
  const [pickedListId, setPickedListId] = useLocalStorage<string | null>(
    PICKED_LIST_STORAGE_KEY,
    null,
  );
  const targetListId =
    openLists.find((list) => list.id === pickedListId)?.id ?? openLists[0]?.id;
  // writing to a disabled module succeeded silently — the button
  // confirmed data the user could never reach. Gate the action on the
  // target module being enabled (the API write itself stays permissive so
  // existing integrations keep working).
  const { isModuleEnabled } = useModules();
  const shoppingListsEnabled = isModuleEnabled("shopping_lists");
  // Adding to a shopping list writes through `recipes:write`; the button was
  // offered to every reader whose installation has the module.
  const canWrite = useCanWrite("recipes");

  const handleAddToShoppingList = async () => {
    try {
      const result = await addToShoppingListMutation.mutateAsync({
        servings: activeServings,
        // reuse the chosen (by default the newest) open list instead of
        // letting the backend create a new one on every click; when there is
        // no open list the id is omitted and the backend creates the first one.
        ...(targetListId ? { shopping_list_id: targetListId } : {}),
      });
      // Nothing written because it is all on the list already: "Added 0
      // items" read as "nothing was missing" or as a failure.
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
            : t("shopping.added_toast_no_list", {
                count: counts.added,
              }),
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

  if (!shoppingListsEnabled || !canWrite) return null;

  return (
    <div className="flex flex-wrap items-end gap-2 max-md:w-full">
      {openLists.length > 1 && (
        <NativeSelect
          label={t("shopping.target_list_label")}
          value={targetListId}
          onChange={(event) => setPickedListId(event.target.value)}
          wrapperClassName="min-w-0 sm:max-w-56"
        >
          {openLists.map((list) => (
            <option key={list.id} value={list.id}>
              {list.name}
            </option>
          ))}
        </NativeSelect>
      )}
      {listsFailed && (
        <p role="alert" className="text-xs text-on-muted">
          {t("shopping.lists_unavailable")}
        </p>
      )}
      <Button
        variant="secondary"
        size="sm"
        // As tall as the list select beside it.
        className="shrink-0 max-md:min-w-full md:h-10"
        onClick={handleAddToShoppingList}
        // Until the open lists are known the target is unknown: a click
        // now would omit the list id and start a new list.
        disabled={
          !hasMissing || addToShoppingListMutation.isPending || listsLoading
        }
        title={
          !hasMissing
            ? t("availability.add_missing_disabled_tooltip")
            : undefined
        }
      >
        {addToShoppingListMutation.isPending ? (
          <Loader2 size={16} className="animate-spin" />
        ) : (
          <ShoppingCart size={16} />
        )}
        {t("shopping.add_missing_button")}
      </Button>
    </div>
  );
}

/** The ingredients on a phone: a frame with a line each. */
function IngredientFrame({
  recipeId,
  loading,
  empty,
  main,
  spices,
  servings,
  footer,
}: {
  recipeId: string;
  loading: boolean;
  empty: boolean;
  main: IngredientAvailability[];
  spices: IngredientAvailability[];
  servings: ReactNode;
  footer: ReactNode;
}) {
  const { t } = useTranslation("recipes");
  const lineOf = (ing: IngredientAvailability) => (
    <IngredientRow
      key={ing.ingredient_id}
      ingredient={ing}
      recipeId={recipeId}
      asLine
    />
  );
  return (
    <RecordFrame title={t("recipe.ingredients")} aside={servings}>
      {loading && (
        <div className="flex justify-center py-4">
          <Loader2 size={18} className="animate-spin text-on-muted" />
        </div>
      )}
      {empty && (
        <p className="py-3 text-sm text-on-muted">
          {t("recipe.no_ingredients")}
        </p>
      )}
      {main.map(lineOf)}
      {spices.length > 0 && (
        <FoldRow
          title={`${t("recipe.spices_section")} (${spices.length})`}
          data-testid="recipe-spices"
        >
          <div className="divide-y divide-border">{spices.map(lineOf)}</div>
        </FoldRow>
      )}
      {footer}
    </RecordFrame>
  );
}

interface RecipeAvailabilityCheckerProps {
  recipeId: string;
  activeServings: number;
  onServingsChange: (n: number) => void;
}

export default function RecipeAvailabilityChecker({
  recipeId,
  activeServings,
  onServingsChange,
}: RecipeAvailabilityCheckerProps) {
  const { t } = useTranslation("recipes");
  const isPhone = useRecordOnPhone();

  const availabilityQuery = useRecipeAvailability(recipeId, activeServings);
  const avail = availabilityQuery.data;

  // Live exactly when the backend would put a line on the list: the same
  // statuses, and the "Always at home" flag closes the last gap — the backend
  // skips those lines after the predicate, and with it the door stayed open
  // over a click that added zero lines.
  const hasMissing = avail?.ingredients.some(
    (i) => !i.excluded && needsBuying(i.status),
  );

  const [spicesExpanded, setSpicesExpanded] = useState(false);

  const shortages = shortageLines(avail?.ingredients, t);

  const { mainIngredients, spiceIngredients } = useMemo(() => {
    if (!avail?.ingredients)
      return { mainIngredients: [], spiceIngredients: [] };
    const main: IngredientAvailability[] = [];
    const spices: IngredientAvailability[] = [];
    for (const ing of avail.ingredients) {
      // The fold is by portion size, not by need: a seasoning that is not on
      // the shelf stays in view, or the footer says "Missing 1" about a name
      // that is only found behind a section labelled for its size.
      const short =
        !ing.excluded &&
        (ing.status === "missing" || ing.status === "insufficient");
      if (
        !short &&
        (ing.is_spice ||
          isSpiceQuantity(ing.required_quantity, ing.required_uom))
      )
        spices.push(ing);
      else main.push(ing);
    }
    return { mainIngredients: main, spiceIngredients: spices };
  }, [avail?.ingredients]);

  const servings = (
    <ServingsSelector
      value={activeServings}
      onChange={onServingsChange}
      unit={t("recipe.servings_unit", { count: activeServings })}
      size="lg"
    >
      <Button
        size="icon"
        variant="ghost"
        onClick={() => availabilityQuery.refetch()}
        disabled={availabilityQuery.isFetching}
        className="ml-1"
        aria-label={t("a11y.refresh_availability")}
        title={t("a11y.refresh_availability")}
      >
        <RefreshCw
          size={16}
          className={availabilityQuery.isFetching ? "animate-spin" : ""}
        />
      </Button>
    </ServingsSelector>
  );
  const footer = avail && avail.ingredients.length > 0 && (
    <div className="flex flex-wrap items-center justify-between gap-2 max-md:py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-muted">
        {legendEntries(avail.ingredients, shortages).map((entry) => (
          <LegendEntry key={entry.status} entry={entry} t={t} />
        ))}
      </div>
      <AddMissingToList
        recipeId={recipeId}
        activeServings={activeServings}
        hasMissing={hasMissing ?? false}
      />
    </div>
  );

  if (isPhone) {
    return (
      <IngredientFrame
        recipeId={recipeId}
        loading={availabilityQuery.isLoading}
        empty={avail?.ingredients.length === 0}
        main={mainIngredients}
        spices={spiceIngredients}
        servings={servings}
        footer={footer}
      />
    );
  }

  return (
    <Card className="p-0 shadow-sm">
      {/* Header: title + serving adjuster */}
      <div className="px-5 py-3 border-b border-border flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-on-secondary">
          {t("recipe.ingredients")}
        </h2>
        {servings}
      </div>

      {/* Ingredient rows */}
      <div className="px-5 py-1">
        {availabilityQuery.isLoading && (
          <div className="py-4 flex justify-center">
            <Loader2 size={18} className="animate-spin text-on-muted" />
          </div>
        )}
        {avail?.ingredients.length === 0 && (
          <p className="text-sm text-on-muted py-3">
            {t("recipe.no_ingredients")}
          </p>
        )}
        {mainIngredients.map((ing) => (
          <IngredientRow
            key={ing.ingredient_id}
            ingredient={ing}
            recipeId={recipeId}
          />
        ))}

        {/* Spices / seasonings — collapsible section */}
        {spiceIngredients.length > 0 && (
          <div className="mt-1">
            <Button
              size="content"
              variant="ghost"
              onClick={() => setSpicesExpanded((v) => !v)}
              aria-expanded={spicesExpanded}
              className="w-full justify-start px-0 py-2 min-h-touch md:min-h-10 text-xs text-on-muted"
            >
              <ChevronDown
                size={16}
                className={`transition-transform ${spicesExpanded ? "rotate-180" : ""}`}
              />
              {t("recipe.spices_section")} ({spiceIngredients.length})
            </Button>
            {spicesExpanded && (
              <div>
                {spiceIngredients.map((ing) => (
                  <IngredientRow
                    key={ing.ingredient_id}
                    ingredient={ing}
                    recipeId={recipeId}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Legend + shopping list */}
      {footer && (
        <div className="px-5 pb-3 pt-1 flex flex-col gap-2">
          {/* Subtle stock legend (only statuses present on the list) + compact CTA */}
          {footer}
        </div>
      )}
    </Card>
  );
}
