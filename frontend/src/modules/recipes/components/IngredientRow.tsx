import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { MapPin, GitMerge, Home } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { LineRow } from "@/module-sdk";
import { useCanWrite } from "@/hooks/useCanWrite";
import type { IngredientAvailability } from "@/modules/recipes/types/core";
import type { UomCategory } from "@/types";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import IngredientLinkButton from "./IngredientLinkButton";
import { ExclusionGate } from "./ExclusionGate";
import { fmtQty, isFractionalCountable } from "../utils";
import {
  useShoppingExclusions,
  useCreateShoppingExclusion,
  useDeleteShoppingExclusion,
} from "../hooks/useMealPlans";

import { formatDate } from "@/utils/helpers";
import { extractApiError } from "@/lib/errors";

interface Props {
  ingredient: IngredientAvailability;
  recipeId?: string;
  /** Drawn as a phone's line: the quiet words and the controls behind a press. */
  asLine?: boolean;
}

// A dot rather than a <StatusBadge>: this row is one line in a dense ingredient
// list, where a text pill per row would outweigh the ingredient itself. The
// trade-off is that the dot carries its meaning in colour alone, so it is
// labelled for assistive technology instead of relying on `title`. Settled as
// the module's answer, not an oversight; `gray-300` is the neutral
// ramp step, remapped per theme like every other one here.
export const statusDot: Record<string, string> = {
  available: "bg-success-400",
  available_approx: "bg-amber-400",
  // Lighter than "missing": the goods are on the shelf, there is just
  // not enough of them — and the row now says how much.
  insufficient: "bg-red-300",
  missing: "bg-red-400",
  unknown: "bg-gray-300",
  // Stock whose measure cannot meet the recipe's is not a green dot: the two
  // numbers beside it are not on one scale, and nothing on the row said so.
  not_comparable: "bg-amber-400",
  // The availability status of the same condition, which the legend counts.
  incomparable: "bg-amber-400",
};

const statusLabel: Record<string, string> = {
  available: "availability.available",
  available_approx: "availability.available_approx",
  insufficient: "availability.insufficient",
  missing: "availability.missing",
  unknown: "availability.unknown",
  not_comparable: "availability.not_comparable_status",
};

/**
 * The category the shelf's unit belongs to.
 *
 * Availability names a record's unit by symbol (`available_uom`), as the
 * whole warehouse surface does, and the symbol is not a key: the first unit
 * answering to it wins. Only the category is asked for, and units of one
 * category share their scale.
 */
function uomCategoryOfSymbol(
  categories: UomCategory[] | undefined,
  symbol: string | null | undefined,
): string | null {
  if (!symbol) return null;
  for (const group of categories ?? []) {
    if (group.uoms?.some((unit) => unit.symbol === symbol)) {
      return group.name;
    }
  }
  return null;
}

/**
 * The linked product whose stock answers for a line renamed over it.
 *
 * Cost and availability keep reading that product whatever the line is
 * called, so it is named beside the typed name; a line still carrying the
 * product's own name has nothing to add.
 */
function renamedOverLink(ingredient: IngredientAvailability): string | null {
  if (!ingredient.is_linked || !ingredient.template_name) return null;
  return ingredient.template_name.trim() === ingredient.name.trim()
    ? null
    : ingredient.template_name;
}

/** Whether the row has a second line to show under the ingredient's name. */
function showsIngredientMeta(
  ingredient: IngredientAvailability,
  roundedFrom: string | null,
  linkedProduct: string | null,
  showsBothReadings: boolean,
  isShort: boolean,
): boolean {
  return (
    roundedFrom != null ||
    linkedProduct != null ||
    Boolean(ingredient.best_item?.location) ||
    ingredient.match_type === "fuzzy" ||
    showsBothReadings ||
    isShort ||
    ingredient.best_item?.fefo_days_left != null
  );
}

/** What the row says about its ingredient, settled once for every part of it. */
function useIngredientReading(ingredient: IngredientAvailability) {
  const { t } = useTranslation("recipes");
  // The shelf's own unit decides which correction exists. A record kept in a
  // weight or volume unit carries that measure in its quantity, so the
  // product form hides the per-piece weight (computeFieldDefinitions) — there
  // is nothing left for it to hold. The bridge recipes convert through is a
  // counted product's field, and a weighed product's form never draws it, so
  // sending the reader there named a field they could not reach.
  const { data: uomCategories } = useUoms();
  const stockedCategory = uomCategoryOfSymbol(
    uomCategories,
    ingredient.available_uom,
  );
  const stockedByMeasure =
    stockedCategory === "Weight" || stockedCategory === "Volume";
  const showsBothReadings =
    !ingredient.quantities_comparable && ingredient.available_quantity != null;
  // What the dot stands for. "Found, but the measures cannot meet" is its own
  // answer, separate from "found, and enough of it".
  const dotStatus = showsBothReadings ? "not_comparable" : ingredient.status;
  const dot = statusDot[dotStatus] ?? statusDot.unknown;
  const dotLabel = t(statusLabel[dotStatus] ?? statusLabel.unknown);
  // The backend rounds the requirement up to its unit's step, so a recipe
  // that asks for ½ pcs arrives as 1 pcs. Reading the raw number here keeps
  // the fractional hint alive for step-one units — with the rounded number
  // only, the piece branch of the check could never fire.
  const fractional = isFractionalCountable(
    ingredient.required_quantity_unrounded ?? ingredient.required_quantity,
    ingredient.required_uom,
  );
  // The step rounding is deliberate — part of a carton is a carton — but the
  // row showed only its result: the half the person had typed was nowhere on
  // the card, and 1 pcs looked like the save had changed the number. Say the
  // rounding, and only where the reader can see it: a scaled third keeps
  // formatting as ⅓ either way, so there is nothing to explain.
  const roundedFrom =
    ingredient.required_quantity_unrounded != null &&
    fmtQty(ingredient.required_quantity_unrounded) !==
      fmtQty(ingredient.required_quantity)
      ? ingredient.required_quantity_unrounded
      : null;
  const unitLabel = (uom: string | null | undefined) =>
    uom ? ` ${t(`common:units.${uom}`, { defaultValue: uom })}` : "";
  const measure = `${fmtQty(ingredient.required_quantity)}${unitLabel(
    ingredient.required_uom,
  )}`;
  const isShort =
    ingredient.status === "insufficient" &&
    ingredient.available_quantity != null;
  const linkedProduct = renamedOverLink(ingredient);

  // Both readings, settled once — the wire keeps the available side
  // optional-nullable and the row says it twice at most.
  const availableReading = `${fmtQty(ingredient.available_quantity ?? 0)}${unitLabel(ingredient.available_uom)}`;
  const requiredReading = `${fmtQty(ingredient.required_quantity)}${unitLabel(ingredient.required_uom)}`;
  const stockedUnit = ingredient.available_uom
    ? t(`common:units.${ingredient.available_uom}`, {
        defaultValue: ingredient.available_uom,
      })
    : "";

  return {
    status: { dot, label: dotLabel },
    fractional,
    measure,
    isShort,
    linkedProduct,
    showsBothReadings,
    available: availableReading,
    required: requiredReading,
    roundedFrom:
      roundedFrom != null
        ? `${fmtQty(roundedFrom)}${unitLabel(ingredient.required_uom)}`
        : null,
    /** The product whose form can bridge the two measures. */
    fixableItemId:
      showsBothReadings && !stockedByMeasure
        ? ingredient.best_item?.item_id
        : undefined,
    stockedUnit,
  };
}

type IngredientReading = ReturnType<typeof useIngredientReading>;

function normalize(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/\s+/)
    .sort()
    .join(" ");
}

/** The "always at home" mark of an ingredient, and the way to change it. */
function useAlwaysAtHome(name: string) {
  const { t } = useTranslation("recipes");
  const {
    data: exclusions = [],
    isError: exclusionsFailed,
    error: exclusionsError,
    refetch: refetchExclusions,
  } = useShoppingExclusions();
  const createExclusion = useCreateShoppingExclusion();
  const deleteExclusion = useDeleteShoppingExclusion();

  const normalizedName = normalize(name);
  const matching = exclusions.find((e) => e.name_normalized === normalizedName);
  const isExcluded = !!matching;

  function handleToggleExclusion() {
    if (isExcluded && matching) {
      deleteExclusion.mutate(matching.id, {
        onSuccess: () => toast.success(t("meal_planner.exclusions_removed")),
        onError: (err) =>
          toast.error(extractApiError(err, t("meal_planner.exclusions_error"))),
      });
    } else {
      createExclusion.mutate(
        { name: name },
        {
          onSuccess: () => toast.success(t("meal_planner.exclusions_added")),
          onError: (err: unknown) => {
            const status = (err as Error & { response?: { status?: number } })
              ?.response?.status;
            if (status === 409) {
              toast.info(t("meal_planner.exclusions_already_exists"));
            } else {
              toast.error(
                extractApiError(err, t("meal_planner.exclusions_error")),
              );
            }
          },
        },
      );
    }
  }

  const exclusionLabel = isExcluded
    ? t("meal_planner.exclusions_toggle_tooltip_remove")
    : t("meal_planner.exclusions_toggle_tooltip");

  return {
    isExcluded,
    label: exclusionLabel,
    toggle: handleToggleExclusion,
    gate: {
      failed: exclusionsFailed,
      error: exclusionsError,
      onRetry: () => void refetchExclusions(),
    },
  };
}

/** Leads to the product's form, where the per-piece measure is written. */
function MeasureFixLink({ name, itemId }: { name: string; itemId: string }) {
  const { t } = useTranslation("recipes");
  return (
    <Link
      to={`/inventory/items/${itemId}`}
      className="underline underline-offset-2"
      aria-label={t("availability.not_comparable_fix_named", { name })}
    >
      {t("availability.not_comparable_fix")}
    </Link>
  );
}

/** The quiet words under the ingredient's name. */
function IngredientMeta({
  ingredient,
  reading,
  inButton = false,
}: {
  ingredient: IngredientAvailability;
  reading: IngredientReading;
  /** A link inside a button is not one: the line offers it when opened. */
  inButton?: boolean;
}) {
  const { t } = useTranslation("recipes");
  const { roundedFrom, linkedProduct, showsBothReadings, isShort } = reading;
  if (
    !showsIngredientMeta(
      ingredient,
      roundedFrom,
      linkedProduct,
      showsBothReadings,
      isShort,
    )
  )
    return null;
  return (
    <span className="flex flex-wrap items-center gap-2 mt-0.5">
      {linkedProduct && (
        <span className="text-xs text-on-muted" data-testid="linked-product">
          {t("availability.linked_product", { name: linkedProduct })}
        </span>
      )}
      {roundedFrom != null && (
        <span className="text-xs text-on-muted" data-testid="rounded-up">
          {t("availability.rounded_up", {
            from: roundedFrom,
          })}
        </span>
      )}
      {isShort && (
        // How much is short, in words: the row says the amount missing as well as
        // that it is short, so 492 ml of the 500 ml wanted is not read as no milk.
        <span className="text-xs text-on-warning" data-testid="short-of">
          {t("availability.short_of", {
            available: reading.available,
            required: reading.required,
          })}
        </span>
      )}
      {showsBothReadings && (
        // Said in words, not in a colour and a `title` — a hover explanation
        // reaches nobody holding a phone in a kitchen.
        <span className="text-xs text-on-warning" data-testid="not-comparable">
          {t("availability.not_comparable", {
            available: reading.available,
            required: reading.required,
          })}{" "}
          {!ingredient.best_item
            ? t("availability.not_comparable_hint")
            : !reading.fixableItemId
              ? // Nothing on the product's form can bridge a weighed record to
                // pieces, so the link led to a field it hides. The correction
                // that does work is on the line itself: its amount, given in
                // the shelf's own measure.
                t("availability.not_comparable_measured", {
                  unit: reading.stockedUnit,
                })
              : !inButton && (
                  <MeasureFixLink
                    name={ingredient.name}
                    itemId={reading.fixableItemId}
                  />
                )}
        </span>
      )}
      {ingredient.best_item?.location && (
        <span className="row-name flex max-w-full items-center gap-0.5 text-xs text-on-muted">
          <MapPin size={9} className="shrink-0" />
          {ingredient.best_item.location}
        </span>
      )}
      {ingredient.match_type === "fuzzy" && (
        // Said in words: an icon alone left the reader unable to tell a
        // line the stock answers for by its name from one linked to a
        // product, next to a button offering the link.
        <span
          className="flex items-center gap-0.5 text-xs text-on-muted"
          data-testid="matched-by-name"
        >
          <GitMerge size={9} className="shrink-0" aria-hidden="true" />
          {t("availability.match_fuzzy")}
        </span>
      )}
      {ingredient.best_item?.expired && ingredient.best_item.expiry_date ? (
        // The pack is on the shelf and past its date. The row reads that date as
        // an expiry, not as a warning about a future the chicken does not have.
        <span className="text-xs text-on-danger" data-testid="expired">
          {t("availability.expired_since", {
            date: formatDate(ingredient.best_item.expiry_date),
          })}
        </span>
      ) : (
        ingredient.best_item?.fefo_days_left != null &&
        ingredient.best_item.expiry_date && (
          <span className="text-xs text-amber-500">
            {t("availability.fefo_expiry", {
              date: formatDate(ingredient.best_item.expiry_date),
            })}
          </span>
        )
      )}
    </span>
  );
}

function StatusMark({ status }: { status: IngredientReading["status"] }) {
  return (
    <span
      role="img"
      aria-label={status.label}
      className={`w-2 h-2 rounded-full shrink-0 ${status.dot}`}
      title={status.label}
    />
  );
}

interface IngredientPartsProps {
  ingredient: IngredientAvailability;
  recipeId?: string;
  reading: IngredientReading;
  canWrite: boolean;
  canLink: boolean;
}

/** The ingredient as a phone's line: its controls stand behind a press. */
function IngredientLine({
  ingredient,
  recipeId,
  reading,
  canWrite,
  canLink,
}: IngredientPartsProps) {
  const { t } = useTranslation("recipes");
  const home = useAlwaysAtHome(ingredient.name);
  const { fixableItemId, fractional, measure } = reading;

  return (
    <LineRow
      testId="ingredient-line"
      lead={<StatusMark status={reading.status} />}
      name={ingredient.display_text ?? ingredient.name}
      detail={
        <>
          <IngredientMeta ingredient={ingredient} reading={reading} inButton />
          {fractional && (
            <span className="block text-on-warning">
              {t("availability.fractional_hint")}
            </span>
          )}
          {home.isExcluded && (
            <span className="flex items-center gap-1">
              <Home size={12} fill="currentColor" aria-hidden="true" />
              {t("meal_planner.exclusions_toggle_label")}
            </span>
          )}
        </>
      }
      amount={ingredient.display_text ? `(${measure})` : measure}
    >
      {(canWrite || fixableItemId) && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {fixableItemId && (
            <MeasureFixLink name={ingredient.name} itemId={fixableItemId} />
          )}
          {canLink && recipeId && (
            <IngredientLinkButton
              ingredientId={ingredient.ingredient_id}
              recipeId={recipeId}
              ingredientName={ingredient.name}
              uomSymbol={ingredient.required_uom}
              primary
              labelled
            />
          )}
          {canWrite && (
            <ExclusionGate {...home.gate}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={home.toggle}
                leftIcon={
                  <Home
                    size={14}
                    fill={home.isExcluded ? "currentColor" : "none"}
                  />
                }
              >
                {home.label}
              </Button>
            </ExclusionGate>
          )}
        </div>
      )}
    </LineRow>
  );
}

function IngredientWideRow({
  ingredient,
  recipeId,
  reading,
  canWrite,
  canLink,
}: IngredientPartsProps) {
  const { t } = useTranslation("recipes");
  const home = useAlwaysAtHome(ingredient.name);
  const linkIsPrimary = ingredient.status === "unknown";
  const { fractional, measure } = reading;

  return (
    <div className="flex items-center gap-3 py-2 border-b border-border last:border-0">
      {/* Stock status dot */}
      <StatusMark status={reading.status} />

      {/* One reading for every ingredient: what it is, then how much of it.
          Hand-added and imported ingredients take the same columns, so no row in
          a list looks like a stray.

          The measure is parenthesised only for an imported line, where it is
          not the amount but a restatement of it: the recipe said "4 łyżki"
          in its own words and this is the same amount in a unit the app can
          count. Nothing restates an amount that was typed here. */}
      <div className="flex-1 min-w-0" data-testid="ingredient-name">
        <div className="flex flex-wrap items-baseline gap-x-1">
          <span className="row-name flex-1 text-sm text-on">
            {ingredient.display_text ?? ingredient.name}
          </span>
          <span
            className={`shrink-0 whitespace-nowrap text-sm tabular-nums ${
              fractional ? "text-amber-600 font-medium" : "text-on-muted"
            }`}
            title={fractional ? t("availability.fractional_hint") : undefined}
          >
            {/* A real space rather than a margin: the row is one sentence,
                and it should still be one when it is copied out of the
                page. */}
            {` ${ingredient.display_text ? `(${measure})` : measure}`}
          </span>
        </div>
        <IngredientMeta ingredient={ingredient} reading={reading} />
      </div>

      {/* Link-to-product — offered wherever the automatic answer may need
          correcting, quieter when the row already knows what to look for */}
      {canLink && recipeId && (
        <IngredientLinkButton
          ingredientId={ingredient.ingredient_id}
          recipeId={recipeId}
          ingredientName={ingredient.name}
          uomSymbol={ingredient.required_uom}
          primary={linkIsPrimary}
        />
      )}

      {/* Exclusion toggle */}
      {canWrite && (
        <ExclusionGate {...home.gate}>
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            onClick={home.toggle}
            className={`shrink-0 rounded ${
              home.isExcluded
                ? "text-on bg-primary-50 hover:bg-primary-50"
                : "text-on-muted/40 hover:text-primary-500 hover:bg-transparent"
            }`}
            aria-label={home.label}
            title={home.label}
          >
            <Home size={16} fill={home.isExcluded ? "currentColor" : "none"} />
          </Button>
        </ExclusionGate>
      )}
    </div>
  );
}

const IngredientRow = memo(function IngredientRow({
  ingredient,
  recipeId,
  asLine = false,
}: Props) {
  const reading = useIngredientReading(ingredient);
  // Both controls here write, and the API guards them with `recipes:write`:
  // linking an ingredient to a product and the "always at home" exclusion.
  // Offered to a reader, they ended in a 403 after the choice was made.
  const canWrite = useCanWrite("recipes");
  // Offered on an ingredient that points at no product, and only there: a row
  // whose product is linked and whose only trouble is that there is not quite
  // enough of it has nothing to link, so the control is not offered.
  const canLink = canWrite && !ingredient.is_linked;
  const Row = asLine ? IngredientLine : IngredientWideRow;
  return (
    <Row
      ingredient={ingredient}
      recipeId={recipeId}
      reading={reading}
      canWrite={canWrite}
      canLink={canLink}
    />
  );
});

export default IngredientRow;
