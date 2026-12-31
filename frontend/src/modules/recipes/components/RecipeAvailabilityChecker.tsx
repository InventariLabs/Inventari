import { Fragment, useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw, ChevronDown } from "lucide-react";
import { useRecipeAvailability } from "../hooks/useRecipes";
import { cookbookRows, type CookbookRow } from "../instructionLayout";
import { IngredientDetailsPopover } from "./IngredientDetailsPopover";
import { IngredientDetailsSheet } from "./IngredientDetailsSheet";
import IngredientRow from "./IngredientRow";
import { AddMissingToList } from "./AddMissingToList";
import { InstructionsView } from "./InstructionsView";
import { hasMarkdown } from "@/modules/shared/components/MarkdownView";
import { Button } from "@/components/ui/Button";
import { FoldRow, RecordFrame, useRecordOnPhone } from "@/module-sdk";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import ServingsSelector from "./ServingsSelector";
import { Card } from "@/components/ui/Card";
import type { IngredientAvailability } from "@/modules/recipes/types/core";
import {
  groupBySection,
  ingredientStanding,
  isSpiceQuantity,
  offersSubstitute,
  SECTION_HEADING_CLASS,
} from "../utils";

/**
 * A seasoning folded away. The fold is by portion size, not by need: one that is
 * not at home stays in view, or the summary counts something found only behind a
 * section labelled for its size. A line of a named group stays under its heading,
 * and one cooked with a substitute stays where its note is read.
 */
function isFolded(ing: IngredientAvailability): boolean {
  return (
    !ing.section_name &&
    !ing.substitute &&
    ingredientStanding(ing) === "have" &&
    (ing.is_spice || isSpiceQuantity(ing.required_quantity, ing.required_uom))
  );
}

/** How many ingredients are at home and how many need a look, on one line. */
function Summary({ ingredients }: { ingredients: IngredientAvailability[] }) {
  const { t } = useTranslation("recipes");
  const standings = ingredients.map(ingredientStanding);
  const have = standings.filter((standing) => standing === "have").length;
  const check = standings.filter((standing) => standing === "check").length;
  const substitutable = ingredients.filter(offersSubstitute).length;
  return (
    <p className="text-xs text-on-muted" data-testid="have-of">
      {t("availability.have_of", { have, total: ingredients.length })}
      {check > 0 && (
        <>
          {" · "}
          <span className="font-semibold text-on-warning">
            {t("availability.to_check", { number: check })}
          </span>
        </>
      )}
      {substitutable > 0 && (
        <>
          {" · "}
          <span className="font-semibold text-on-warning">
            {t("substitutes.count", { count: substitutable })}
          </span>
        </>
      )}
    </p>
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

/** The press that opens a line, and the line whose details stand beside it. */
interface LineActions {
  onOpen: (ingredientId: string, line: HTMLElement) => void;
  openId?: string;
}

/** One row's ingredients under their group headings. */
function RowIngredients({
  onOpen,
  openId,
  sections,
}: LineActions & {
  sections: CookbookRow<IngredientAvailability>["sections"];
}) {
  const line = (ing: IngredientAvailability) => (
    <IngredientRow
      key={ing.ingredient_id}
      ingredient={ing}
      onOpen={onOpen}
      open={ing.ingredient_id === openId}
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

interface CookbookProps extends LineActions {
  rows: CookbookRow<IngredientAvailability>[];
  /** What stands for the ingredients while there are none to list. */
  placeholder: ReactNode;
  /** Whether the instructions are Markdown, which each row's piece then is. */
  markdown: boolean;
}

/** A card for each row: the ingredients, and their steps under them. */
function PhoneRows({ onOpen, rows, placeholder, markdown }: CookbookProps) {
  const { t } = useTranslation("recipes");
  return (
    <>
      <h2 className="sr-only">{t("recipe.ingredients")}</h2>
      {rows.map((row, index) => (
        <RecordFrame key={index} data-testid="cookbook-row">
          {(row.sections.length > 0 || (index === 0 && placeholder)) && (
            <div className="py-1">
              {index === 0 && placeholder}
              <RowIngredients onOpen={onOpen} sections={row.sections} />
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
  onOpen,
  openId,
  rows,
  placeholder,
  markdown,
  summary,
  servings,
}: CookbookProps & { summary: ReactNode; servings: ReactNode }) {
  const { t } = useTranslation("recipes");
  const hasSteps = rows.some((row) => row.steps.trim());
  const columns = hasSteps
    ? "xl:grid xl:grid-cols-[27.5rem_minmax(0,1fr)]"
    : "";
  return (
    <>
      <div className={`border-b border-border ${columns}`}>
        <div className="flex items-center justify-between gap-3 px-5 py-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-on-secondary">
              {t("recipe.ingredients")}
            </h2>
            {summary}
          </div>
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
            <RowIngredients
              onOpen={onOpen}
              openId={openId}
              sections={row.sections}
            />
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

/** The width from which the ingredients and their steps make two columns. */
const TWO_COLUMNS = "(min-width: 1280px)";

/** The line whose details are open; a second press on it closes them. */
function useOpenLine() {
  const [open, setOpen] = useState<{ id: string; line: HTMLElement } | null>(
    null,
  );
  const openLine = useCallback((id: string, line: HTMLElement) => {
    setOpen((shown) => (shown?.id === id ? null : { id, line }));
  }, []);
  const close = useCallback(() => setOpen(null), []);
  return { open, openLine, close };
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
  const { open, openLine, close } = useOpenLine();
  // Read from the list on every render, so the open details follow a new link.
  const opened = ingredients.find((i) => i.ingredient_id === open?.id);
  // Beside the line only where the steps stand beside the list.
  const twoColumns = useMediaQuery(TWO_COLUMNS);
  const beside = !isPhone && twoColumns && rows.some((row) => row.steps.trim());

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
      <p className="py-3 text-sm text-on-secondary">
        {t("recipe.no_ingredients")}
      </p>
    )
  );
  const summary = ingredients.length > 0 && (
    <Summary ingredients={ingredients} />
  );
  const shown = opened && {
    ingredient: opened,
    recipeId,
    activeServings,
    onClose: close,
  };
  const details =
    shown &&
    (beside && open ? (
      <IngredientDetailsPopover
        key={shown.ingredient.ingredient_id}
        anchor={open.line}
        {...shown}
      />
    ) : (
      <IngredientDetailsSheet key={shown.ingredient.ingredient_id} {...shown} />
    ));

  if (isPhone) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {servings}
          {summary}
        </div>
        <PhoneRows
          onOpen={openLine}
          rows={rows}
          placeholder={placeholder}
          markdown={markdown}
        />
        <AddMissingToList
          recipeId={recipeId}
          activeServings={activeServings}
          pickOnly
        />
        {details}
      </div>
    );
  }

  return (
    <>
      <Card className="p-0 overflow-hidden shadow-sm">
        <WideRows
          onOpen={openLine}
          openId={beside ? open?.id : undefined}
          rows={rows}
          placeholder={placeholder}
          markdown={markdown}
          summary={summary}
          servings={servings}
        />
      </Card>
      {details}
    </>
  );
}
