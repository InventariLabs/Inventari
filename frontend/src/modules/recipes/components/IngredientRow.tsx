import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronRight, CircleHelp, Contrast, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { IngredientAvailability } from "@/modules/recipes/types/core";
import {
  ingredientAmount,
  ingredientStanding,
  type IngredientStanding,
} from "../utils";

/** A shape of its own for each standing, so the mark does not rest on colour. */
const MARKS: Record<IngredientStanding, { Icon: typeof Check; tone: string }> =
  {
    have: { Icon: Check, tone: "text-on-success" },
    check: { Icon: CircleHelp, tone: "text-on-warning" },
    short: { Icon: Contrast, tone: "text-on-danger" },
    missing: { Icon: X, tone: "text-on-danger" },
  };

const STATUS_LABELS: Record<string, string> = {
  available: "availability.available",
  available_approx: "availability.available_approx",
  insufficient: "availability.insufficient",
  missing: "availability.missing",
  incomparable: "availability.not_comparable_status",
};

/** How the ingredient stands, in words. */
export function useStatusLabel({
  status,
  excluded,
}: IngredientAvailability): string {
  const { t } = useTranslation("recipes");
  return excluded
    ? t("meal_planner.exclusions_toggle_label")
    : t(STATUS_LABELS[status] ?? "availability.unknown");
}

/** The mark alone; the words beside it, or its label, come from the caller. */
export function StatusMark({
  ingredient,
  label,
}: {
  ingredient: IngredientAvailability;
  /** Read out and shown on hover, where no words stand beside the mark. */
  label?: string;
}) {
  const { Icon, tone } = MARKS[ingredientStanding(ingredient)];
  return (
    <span
      className={`flex h-5 shrink-0 items-center ${tone}`}
      title={label}
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": true })}
    >
      <Icon size={16} aria-hidden="true" />
    </span>
  );
}

/** One line of a recipe: how it stands, how much, what. A press opens the rest. */
const IngredientRow = memo(function IngredientRow({
  ingredient,
  onOpen,
}: {
  ingredient: IngredientAvailability;
  onOpen: (ingredientId: string) => void;
}) {
  const { i18n } = useTranslation("recipes");
  const label = useStatusLabel(ingredient);

  return (
    <div
      className="border-b border-border last:border-0"
      data-testid="ingredient-line"
    >
      <Button
        type="button"
        variant="ghost"
        size="row"
        aria-haspopup="dialog"
        onClick={() => onOpen(ingredient.ingredient_id)}
        className="min-h-touch items-start gap-2 rounded-none px-0 font-normal text-on"
      >
        <StatusMark ingredient={ingredient} label={label} />
        {/* The amounts make one column, read down like a cookbook's. */}
        <span className="w-20 shrink-0 text-right font-semibold tabular-nums break-words">
          {ingredientAmount(i18n, ingredient)}
        </span>
        <span className="row-name min-w-0 flex-1" data-testid="ingredient-name">
          {ingredient.name}
        </span>
        <span className="flex h-5 shrink-0 items-center text-on-muted">
          <ChevronRight size={16} aria-hidden="true" />
        </span>
      </Button>
    </div>
  );
});

export default IngredientRow;
