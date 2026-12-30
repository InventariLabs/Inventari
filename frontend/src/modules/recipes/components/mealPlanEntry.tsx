import { ChefHat, FileText, Package } from "lucide-react";
import { unitLabel } from "@/lib/i18nHelpers";
import type { MealPlanEntry } from "@/modules/recipes/types/mealplans";
import { formatQuantityValue } from "@/utils/formatters";

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** What a planned entry is called: its recipe, its product or its own words. */
export function entryName(entry: MealPlanEntry): string {
  if (entry.kind === "product") return entry.product_name;
  if (entry.kind === "note") return entry.notes ?? "";
  return entry.recipe_name;
}

/** How much of it is planned. A note has no amount. */
export function entryAmount(entry: MealPlanEntry, t: Translate): string | null {
  if (entry.kind === "note") return null;
  if (entry.kind === "product") {
    const unit = unitLabel(t, entry.uom_symbol, Number(entry.quantity));
    return `${formatQuantityValue(entry.quantity)} ${unit}`.trim();
  }
  return t("recipes:meal_planner.servings", { count: entry.servings });
}

const KIND_ICONS = { recipe: ChefHat, product: Package, note: FileText };

/** The three things a slot can hold, in words and in the order offered. */
export function kindLabels(t: Translate) {
  return {
    recipe: t("recipes:meal_planner.kind.recipe"),
    product: t("recipes:meal_planner.kind.product"),
    note: t("recipes:meal_planner.kind.note"),
  };
}

/** Tells a recipe, a product and a note apart, by shape and in words. */
export function EntryKindIcon({
  entry,
  t,
}: {
  entry: MealPlanEntry;
  t: Translate;
}) {
  const kind = entry.kind ?? "recipe";
  const Icon = KIND_ICONS[kind];
  return (
    <span className="shrink-0 text-on-muted">
      <Icon size={16} aria-hidden="true" />
      <span className="sr-only">{kindLabels(t)[kind]} </span>
    </span>
  );
}
