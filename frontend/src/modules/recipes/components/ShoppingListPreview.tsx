import type { ReactNode } from "react";
import { format, parseISO } from "date-fns";
import {
  ShoppingCart,
  ExternalLink,
  Clock,
  Package,
  RefreshCw,
} from "lucide-react";
import { Link } from "react-router-dom";
import { Button, buttonVariants } from "@/components/ui/Button";
import { useModules } from "@/contexts/ModulesContext";
import type {
  GeneratedItem,
  ShoppingListGenerationResult,
} from "@/modules/recipes/types/mealplans";
import { dateFnsLocale } from "@/modules/recipes/dateFnsLocale";
import { formatQuantityValue } from "@/utils/formatters";
import { unitLabel } from "@/lib/i18nHelpers";
import { onOtherListsMessage } from "@/modules/shared/lib/shoppingOverlap";
import { ActionBar, PHONE_QUERY, useMediaQuery } from "@/module-sdk";

interface ShoppingListPreviewProps {
  planId: string;
  hasMeals: boolean;
  existingListId?: string | null;
  /** A meal was planned after the list was made, so the list lacks it. */
  mealsAddedSinceList?: boolean;
  generationResult?: ShoppingListGenerationResult;
  isGenerating: boolean;
  onGenerate: () => void;
  /**
   * Whether to offer generating one. The links to an existing list are reads.
   */
  canWrite?: boolean;
  t: (key: string, opts?: Record<string, unknown>) => string;
}

function groupByBuyTiming(items: GeneratedItem[]) {
  const planStart = items.reduce<string | null>((earliest, item) => {
    if (!item.needed_by) return earliest;
    if (!earliest || item.needed_by < earliest) return item.needed_by;
    return earliest;
  }, null);

  if (!planStart) return { buyNow: items, buyLater: [] };

  const startDay = parseISO(planStart);
  const buyNow: GeneratedItem[] = [];
  const buyLater: GeneratedItem[] = [];

  for (const item of items) {
    if (!item.needed_by) {
      buyNow.push(item);
      continue;
    }
    const diff = parseISO(item.needed_by).getTime() - startDay.getTime();
    const daysDiff = Math.round(diff / 86400000);
    if (daysDiff <= 2) {
      buyNow.push(item);
    } else {
      buyLater.push(item);
    }
  }

  return { buyNow, buyLater };
}

/** On a phone the step that is due is in the bottom bar. */
function DueStepOnPhone({
  due,
  id,
  label,
  onClick,
  busy,
  children,
}: {
  due: boolean;
  id: string;
  label: string;
  onClick: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const isPhone = useMediaQuery(PHONE_QUERY);
  if (!isPhone || !due) return children;
  return (
    <ActionBar next={{ id, label, onClick, disabled: busy, isLoading: busy }} />
  );
}

export function ShoppingListPreview({
  hasMeals,
  existingListId,
  mealsAddedSinceList = false,
  generationResult,
  isGenerating,
  onGenerate,
  canWrite = true,
  t,
}: ShoppingListPreviewProps) {
  // A write to the shopping lists module while it is off "succeeds" into an
  // unreachable list, so the section goes with it.
  const { isModuleEnabled } = useModules();
  if (!isModuleEnabled("shopping_lists")) return null;

  // Generating a list also stamps `shopping_list_id` on the plan, so the fresh
  // result goes before the link, or its summary would never show. A meal
  // planned after it makes that summary out of date: the list's own row below
  // then says so and offers the update.
  if (generationResult && !mealsAddedSinceList) {
    const { buyNow, buyLater } = groupByBuyTiming(generationResult.items || []);
    // This panel stays, unlike a toast, so the overlap stays until the reader
    // has seen which list holds what.
    const overlap = onOtherListsMessage(t, generationResult.on_other_lists);

    return (
      <div className="flex flex-col gap-2 p-3 rounded-lg bg-surface-inset/50 text-sm">
        <p className="font-medium">
          {t("recipes:meal_planner.list_generated")}
        </p>
        <p className="text-on-secondary">
          {t("recipes:meal_planner.ingredients_summary", {
            total: generationResult.total_ingredients,
            available: generationResult.available_count,
            to_buy: generationResult.to_buy_count,
          })}
        </p>

        {generationResult.kept_count > 0 && (
          <p className="text-xs text-on-muted">
            {t("recipes:meal_planner.lines_kept", {
              kept: generationResult.kept_count,
            })}
          </p>
        )}

        {overlap && (
          <p
            role="status"
            className="text-xs text-on-warning bg-amber-50 rounded px-2 py-1"
            data-testid="shopping-overlap"
          >
            {overlap}
          </p>
        )}

        {(buyNow.length > 0 || buyLater.length > 0) && (
          <div className="mt-1 flex flex-col gap-2">
            {buyNow.length > 0 && (
              <div>
                <p className="text-xs font-medium flex items-center gap-1 mb-1">
                  <Package size={12} />
                  {t("recipes:meal_planner.buy_now")}
                </p>
                <div className="flex flex-wrap gap-1">
                  {/* Keyed by the backend's line key: grams are not added to
                      pieces, so one product can leave two lines and its name is
                      not unique. */}
                  {buyNow.map((item) => (
                    <span
                      key={item.key}
                      className="inline-flex items-center gap-1 text-xs bg-surface px-2 py-0.5 rounded border"
                    >
                      {item.name} ({formatQuantityValue(item.quantity)}
                      {item.uom_symbol
                        ? ` ${unitLabel(t, item.uom_symbol)}`
                        : ""}
                      )
                    </span>
                  ))}
                </div>
              </div>
            )}
            {buyLater.length > 0 && (
              <div>
                <p className="text-xs font-medium flex items-center gap-1 mb-1 text-on-muted">
                  <Clock size={12} />
                  {t("recipes:meal_planner.buy_later")}
                </p>
                <div className="flex flex-wrap gap-1">
                  {buyLater.map((item) => (
                    <span
                      key={item.key}
                      className="inline-flex items-center gap-1 text-xs bg-surface px-2 py-0.5 rounded border border-dashed"
                    >
                      {item.name} ({formatQuantityValue(item.quantity)}
                      {item.uom_symbol
                        ? ` ${unitLabel(t, item.uom_symbol)}`
                        : ""}
                      )
                      {item.needed_by && (
                        <span className="text-on-muted">
                          {format(parseISO(item.needed_by), "EEE d", {
                            locale: dateFnsLocale(),
                          })}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <Link
          to={`/shopping-lists/${generationResult.shopping_list_id}`}
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          <ExternalLink size={14} />
          {t("recipes:meal_planner.view_shopping_list")}
        </Link>
      </div>
    );
  }

  if (existingListId) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/shopping-lists/${existingListId}`}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            <ExternalLink size={14} />
            {t("recipes:meal_planner.view_shopping_list")}
          </Link>
          {canWrite && (
            <DueStepOnPhone
              due={mealsAddedSinceList && hasMeals}
              id="refresh-shopping-list"
              label={t("recipes:meal_planner.refresh_shopping_list")}
              onClick={onGenerate}
              busy={isGenerating}
            >
              <Button
                variant="outline"
                size="sm"
                onClick={onGenerate}
                disabled={!hasMeals || isGenerating}
                title={
                  !hasMeals
                    ? t("recipes:meal_planner.generate_list_disabled_tooltip")
                    : undefined
                }
              >
                {isGenerating ? (
                  <RefreshCw size={16} className="mr-1.5 animate-spin" />
                ) : (
                  <RefreshCw size={16} className="mr-1.5" />
                )}
                {t("recipes:meal_planner.refresh_shopping_list")}
              </Button>
            </DueStepOnPhone>
          )}
        </div>
        {/* Said only when a meal was planned after the list was made; a line
            under every list would not be read. */}
        {mealsAddedSinceList && (
          <p className="text-xs text-on-muted">
            {t("recipes:meal_planner.refresh_shopping_list_hint")}
          </p>
        )}
      </div>
    );
  }

  if (!canWrite) return null;

  return (
    <DueStepOnPhone
      due={hasMeals}
      id="generate-shopping-list"
      label={t("recipes:meal_planner.generate_list")}
      onClick={onGenerate}
      busy={isGenerating}
    >
      <Button
        variant="outline"
        size="sm"
        onClick={onGenerate}
        disabled={!hasMeals || isGenerating}
        title={
          !hasMeals
            ? t("recipes:meal_planner.generate_list_disabled_tooltip")
            : undefined
        }
      >
        <ShoppingCart size={16} className="mr-1.5" />
        {isGenerating
          ? t("common:messages.loading")
          : t("recipes:meal_planner.generate_list")}
      </Button>
    </DueStepOnPhone>
  );
}
