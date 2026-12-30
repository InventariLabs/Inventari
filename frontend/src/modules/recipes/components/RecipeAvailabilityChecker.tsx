import { Fragment, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw, ChevronDown } from "lucide-react";
import { useRecipeAvailability } from "../hooks/useRecipes";
import { needsBuying } from "../hooks/useAddMissing";
import { cookbookRows, type CookbookRow } from "../instructionLayout";
import IngredientRow, { statusDot } from "./IngredientRow";
import { AddMissingToList } from "./AddMissingToList";
import { InstructionsView } from "./InstructionsView";
import { hasMarkdown } from "@/modules/shared/components/MarkdownView";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { FoldRow, RecordFrame, useRecordOnPhone } from "@/module-sdk";
import ServingsSelector from "./ServingsSelector";
import { Card } from "@/components/ui/Card";
import type { IngredientAvailability } from "@/modules/recipes/types/core";
import { unitLabel } from "@/lib/i18nHelpers";
import type { TranslateFn } from "@/types/i18n";
import {
  fmtQty,
  groupBySection,
  isSpiceQuantity,
  SECTION_HEADING_CLASS,
} from "../utils";

/**
 * What is short, by name and amount ("Missing 1" beside grams reads as one
 * gram): every ingredient the shelf cannot cover, part-covered ones with what
 * is still lacking. It names what the list behind the button does, so it leaves
 * out the "Always at home" ones too.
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
  // "Unknown 3" alone does not say what it means, so unlinked ingredients get
  // their own label, and a shortage names what is short and how much.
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

/**
 * A seasoning folded away. The fold is by portion size, not by need: one that is
 * short stays in view, or the legend names something found only behind a section
 * labelled for its size. A line of a named group stays under its heading.
 */
function isFolded(ing: IngredientAvailability): boolean {
  const short =
    !ing.excluded &&
    (ing.status === "missing" || ing.status === "insufficient");
  return (
    !ing.section_name &&
    !short &&
    (ing.is_spice || isSpiceQuantity(ing.required_quantity, ing.required_uom))
  );
}

/** The seasonings of a row, behind a press. */
function SpiceFold({
  spices,
  line,
}: {
  spices: IngredientAvailability[];
  line: (ing: IngredientAvailability) => ReactNode;
}) {
  const { t } = useTranslation("recipes");
  const isPhone = useRecordOnPhone();
  const [expanded, setExpanded] = useState(false);
  const title = `${t("recipe.spices_section")} (${spices.length})`;
  if (isPhone) {
    return (
      <FoldRow title={title} data-testid="recipe-spices">
        <div className="divide-y divide-border">{spices.map(line)}</div>
      </FoldRow>
    );
  }
  return (
    <div className="mt-1">
      <Button
        size="content"
        variant="ghost"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full justify-start px-0 py-2 min-h-touch md:min-h-10 text-xs text-on-muted"
      >
        <ChevronDown
          size={16}
          className={`transition-transform ${expanded ? "rotate-180" : ""}`}
        />
        {title}
      </Button>
      {expanded && <div>{spices.map(line)}</div>}
    </div>
  );
}

/** One row's ingredients under their group headings. */
function RowIngredients({
  recipeId,
  sections,
}: {
  recipeId: string;
  sections: CookbookRow<IngredientAvailability>["sections"];
}) {
  const line = (ing: IngredientAvailability) => (
    <IngredientRow
      key={ing.ingredient_id}
      ingredient={ing}
      recipeId={recipeId}
    />
  );
  return sections.map(({ name, items }) => {
    const spices = items.filter(isFolded);
    return (
      <Fragment key={name ?? ""}>
        {name && (
          <h3 className={`${SECTION_HEADING_CLASS} pt-3 pb-1`}>{name}</h3>
        )}
        {items.filter((ing) => !isFolded(ing)).map(line)}
        {spices.length > 0 && <SpiceFold spices={spices} line={line} />}
      </Fragment>
    );
  });
}

interface CookbookProps {
  recipeId: string;
  rows: CookbookRow<IngredientAvailability>[];
  /** What stands for the ingredients while there are none to list. */
  placeholder: ReactNode;
  /** Whether the instructions are Markdown, which each row's piece then is. */
  markdown: boolean;
}

/** A card for each row: the ingredients, and their steps under them. */
function PhoneRows({ recipeId, rows, placeholder, markdown }: CookbookProps) {
  const { t } = useTranslation("recipes");
  return (
    <>
      <h2 className="sr-only">{t("recipe.ingredients")}</h2>
      {rows.map((row, index) => (
        <RecordFrame key={index} data-testid="cookbook-row">
          {(row.sections.length > 0 || (index === 0 && placeholder)) && (
            <div className="py-1">
              {index === 0 && placeholder}
              <RowIngredients recipeId={recipeId} sections={row.sections} />
            </div>
          )}
          {row.steps.trim() && (
            <div className="py-4">
              <InstructionsView text={row.steps} markdown={markdown} cookbook />
            </div>
          )}
        </RecordFrame>
      ))}
    </>
  );
}

/** Ingredients on the left, their steps on the right; stacked where the card is
 * too narrow for both. */
function WideRows({
  recipeId,
  rows,
  placeholder,
  markdown,
  servings,
}: CookbookProps & { servings: ReactNode }) {
  const { t } = useTranslation("recipes");
  const hasSteps = rows.some((row) => row.steps.trim());
  const columns = hasSteps
    ? "xl:grid xl:grid-cols-[27.5rem_minmax(0,1fr)]"
    : "";
  return (
    <>
      <div className={`border-b border-border ${columns}`}>
        <div className="flex items-center justify-between gap-3 px-5 py-3">
          <h2 className="text-sm font-semibold text-on-secondary">
            {t("recipe.ingredients")}
          </h2>
          {servings}
        </div>
        {hasSteps && (
          <h2 className="sr-only xl:not-sr-only xl:flex xl:items-center xl:px-5 text-sm font-semibold text-on-secondary">
            {t("recipe.instructions")}
          </h2>
        )}
      </div>
      {rows.map((row, index) => (
        <div
          key={index}
          className={`border-b border-border last:border-b-0 ${columns}`}
          data-testid="cookbook-row"
        >
          <div className="bg-surface-inset/40 px-5 py-1">
            {index === 0 && placeholder}
            <RowIngredients recipeId={recipeId} sections={row.sections} />
          </div>
          {row.steps.trim() && (
            <div className="min-w-0 px-5 py-4">
              <InstructionsView text={row.steps} markdown={markdown} cookbook />
            </div>
          )}
        </div>
      ))}
    </>
  );
}

interface RecipeAvailabilityCheckerProps {
  recipeId: string;
  activeServings: number;
  onServingsChange: (n: number) => void;
  instructions?: string | null;
}

/** The recipe as a cookbook page: each ingredient group beside its steps. */
export default function RecipeAvailabilityChecker({
  recipeId,
  activeServings,
  onServingsChange,
  instructions,
}: RecipeAvailabilityCheckerProps) {
  const { t } = useTranslation("recipes");
  const isPhone = useRecordOnPhone();

  const availabilityQuery = useRecipeAvailability(recipeId, activeServings);
  const avail = availabilityQuery.data;
  const ingredients = avail?.ingredients ?? [];

  const rows = cookbookRows(instructions ?? "", groupBySection(ingredients));
  const markdown = hasMarkdown(instructions ?? "");
  const shortages = shortageLines(avail?.ingredients, t);
  const have = ingredients.filter((i) => !needsBuying(i)).length;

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
  const placeholder = availabilityQuery.isLoading ? (
    <div className="flex justify-center py-4">
      <Loader2 size={18} className="animate-spin text-on-muted" />
    </div>
  ) : (
    avail?.ingredients.length === 0 && (
      <p className="py-3 text-sm text-on-muted">{t("recipe.no_ingredients")}</p>
    )
  );
  const legend = ingredients.length > 0 && (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-muted">
      {legendEntries(ingredients, shortages).map((entry) => (
        <LegendEntry key={entry.status} entry={entry} t={t} />
      ))}
    </div>
  );

  if (isPhone) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {servings}
          {ingredients.length > 0 && (
            <Badge
              variant={have < ingredients.length ? "warning" : "success"}
              data-testid="have-of"
            >
              {t("availability.have_of", {
                have,
                total: ingredients.length,
              })}
            </Badge>
          )}
        </div>
        <PhoneRows
          recipeId={recipeId}
          rows={rows}
          placeholder={placeholder}
          markdown={markdown}
        />
        {legend}
        <AddMissingToList
          recipeId={recipeId}
          activeServings={activeServings}
          pickOnly
        />
      </div>
    );
  }

  return (
    <Card className="p-0 overflow-hidden shadow-sm">
      <WideRows
        recipeId={recipeId}
        rows={rows}
        placeholder={placeholder}
        markdown={markdown}
        servings={servings}
      />
      {legend && (
        <div className="border-t border-border px-5 py-3">{legend}</div>
      )}
    </Card>
  );
}
