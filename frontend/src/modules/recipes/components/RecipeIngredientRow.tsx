import { useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Trash2,
  Flame,
  Pencil,
  Check,
  Link2,
  MoreHorizontal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import type { SectionDraft } from "@/modules/recipes/hooks/useIngredientRows";
import { UomSelect } from "@/modules/shared/components/UomSelect";
import {
  isCountedUom,
  useFlatUoms,
  useUoms,
} from "@/modules/shared/hooks/useUoms";
import type { IngredientStockUnit } from "@/modules/recipes/hooks/useIngredientStockUnits";
import { Checkbox } from "@/components/ui/Checkbox";
import { formatQuantityLocale } from "@/utils/formatters";
import { cn } from "@/lib/utils";
import { willBeSpice } from "./importReviewUtils";
import IngredientTemplateCombobox from "./IngredientTemplateCombobox";
import { AllergenPicker } from "./AllergenPicker";
import { ExclusionToggle } from "./ExclusionToggle";
import { RecipeIngredientPrice } from "./RecipeIngredientPrice";
import {
  conversionForLine,
  convertedAmount,
  householdUomIds,
  metricUomIdForRow,
} from "@/modules/recipes/householdUnits";
import type { RecipeIngredientCreate } from "@/modules/recipes/types/core";
import type { UnitConversion } from "@/modules/recipes/types/nutrition-defaults";
import type { Uom, UomCategory } from "@/types";
import type { TFunction } from "i18next";
import { unitLabel } from "@/lib/i18nHelpers";

export interface IngredientDraft extends Omit<
  RecipeIngredientCreate,
  | "quantity"
  | "calories_kcal_per_100g"
  | "price"
  | "price_uom_id"
  | "picking_skip"
> {
  _key: number;
  /** The key of the group the row stands in; null or absent when ungrouped. */
  _section?: number | null;
  quantity: string;
  calories_kcal_per_100g: string;
  /** The price as a rate per `price_uom_id`; empty when none is typed. */
  price: string;
  /** The unit the price is per. It is the price's own, so writing the line in
   * another unit never reads the same number per a different unit. */
  price_uom_id: string | null;
  /** The row's tri-state exclusion: null leaves it to the server's heuristic. */
  picking_skip: boolean | null;
  // The wire keeps the unit's symbol optional-nullable, and so does the draft.
  uom_symbol?: string | null;
  /** The linked product's name, kept beside a line the cook renamed over it. */
  template_name?: string | null;
  allergens: string[];
  /** How an imported line stood in its source; absent on any other line. */
  imported?: ImportedLine;
  /** The same figures for a saved line that keeps its source's measure. */
  measuredAs?: MeasuredAs;
}

/** The unit and amount a source's measure was read against: it follows them. */
export interface MeasuredAs {
  uomId: string | null;
  quantity: number;
  originalQuantity: number | null;
}

export interface ImportedLine extends MeasuredAs {
  /** The source's own words for the line. */
  sourceText: string | null;
  /** The source's unit, where the import matched it to none. */
  unreadUnit: string | null;
}

/**
 * The ids whose categories the narrowed unit picker keeps: the stock unit's own
 * and, for a counted stock unit (a piece or a bulk package) whose card states a
 * weight or volume per piece, that measure's too. The maker bridges through it
 * to read 100 g as a tenth of a pack; a measured stock unit has no such bridge.
 */
function pickerUnitIds(
  stockUnit: IngredientStockUnit | undefined,
  categories: UomCategory[],
): string[] | undefined {
  if (!stockUnit) return undefined;
  return isCountedUom(categories, stockUnit.uomId)
    ? [stockUnit.uomId, ...stockUnit.measureUomIds]
    : [stockUnit.uomId];
}

/**
 * What the narrowed unit picker says under itself. One narrowed to a counted
 * unit (a piece or a bulk package) names the way out: the product card's weight
 * or volume per piece or, once the card has it, that the measure's units are
 * offered too. Every other narrowed picker keeps the plain rule.
 */
function unitPickerHint(
  t: TFunction,
  stockUnit: IngredientStockUnit | undefined,
  uoms: Uom[],
  categories: UomCategory[],
  unitsFailed: boolean,
): string | undefined {
  // Without the catalogue the sentence would name the unit by its id, and the
  // picker under it already says the units did not load.
  if (!stockUnit || unitsFailed) return undefined;
  const symbol = unitLabel(
    t,
    uoms.find((u) => u.id === stockUnit.uomId)?.symbol ?? stockUnit.uomId,
  );
  if (!isCountedUom(categories, stockUnit.uomId))
    return t("form.unit_must_be_convertible", { unit: symbol });
  return stockUnit.measureUomIds.length
    ? t("form.unit_piece_with_measure", { unit: symbol })
    : t("form.unit_piece_no_measure", { unit: symbol });
}

interface RecipeIngredientRowProps {
  ing: IngredientDraft;
  idx: number;
  errors: Record<string, string>;
  onUpdate: (
    key: number,
    field: keyof IngredientDraft,
    value: IngredientDraft[keyof IngredientDraft],
  ) => void;
  onRemove: (key: number) => void;
  onNameBlur: (ing: IngredientDraft) => void;
  /**
   * The unit this linked ingredient is kept in (its product template's own),
   * with whether the card carries weight or volume per piece. The maker
   * converts the line's quantity into it, so the picker offers only units that
   * can be read as it.
   */
  stockUnit?: IngredientStockUnit;
  /** The conversion table the picker reads its household measures from. */
  conversions?: UnitConversion[];
  /** The recipe's groups; with none, the row offers no choice of group. */
  sections?: SectionDraft[];
  /** The line is waiting for its unit before the recipe can be saved. */
  missing?: boolean;
  /** What makes the line one that can be dragged to another place. */
  drag?: {
    ref: (node: HTMLElement | null) => void;
    style: CSSProperties;
    handle: ReactNode;
  };
}

/** Moves a row between the recipe's groups; a recipe without any shows nothing. */
function SectionSelect({
  value,
  sections,
  onChange,
}: {
  value: IngredientDraft["_section"];
  sections: SectionDraft[] | undefined;
  onChange: (section: number | null) => void;
}) {
  const { t } = useTranslation("recipes");
  if (!sections?.length) return null;
  return (
    <NativeSelect
      aria-label={t("form.ingredient_group")}
      value={value ?? ""}
      onChange={(e) => {
        const select = e.currentTarget;
        onChange(select.value === "" ? null : Number(select.value));
        // The row moves to its group, which drops the focus on the way.
        requestAnimationFrame(() => select.focus());
      }}
      wrapperClassName="w-40"
    >
      <option value="">{t("form.ingredient_group_none")}</option>
      {sections.map((section) => (
        <option key={section.key} value={section.key}>
          {section.name || t("form.ingredient_group_unnamed")}
        </option>
      ))}
    </NativeSelect>
  );
}

/** What stands under a line's name. */
function RowNotes({
  ing,
  converted,
  errors,
  open,
}: {
  ing: IngredientDraft;
  converted: string | null;
  /** The line's options are open, and name the linked product themselves. */
  open: boolean;
  errors: (string | undefined)[];
}) {
  const { t } = useTranslation("recipes");
  const { imported, template_id: linked, template_name: product } = ing;
  return (
    <>
      {/* The household measure restated in the ingredient's own unit: "2
          łyżki" beside "≈ 19 g". The quantity field keeps what the cook
          wrote. */}
      {converted && (
        <span
          className="block text-xs text-on-muted tabular-nums"
          data-testid="line-conversion"
          title={t("form.household_conversion_hint")}
        >
          {converted}
        </span>
      )}
      {/* A name written over the link: stock and cost still read the product. */}
      {!open && linked && product && product !== ing.name && (
        <span className="mt-0.5 flex items-center gap-1 text-xs text-on-success">
          <Link2 size={10} className="shrink-0" />
          {t("availability.linked_product", { name: product })}
        </span>
      )}
      {imported?.sourceText && (
        <span className="block break-words text-xs text-on-muted">
          {t("import_export.source_line", { text: imported.sourceText })}
        </span>
      )}
      {!ing.uom_id && imported?.unreadUnit && (
        <p
          role="alert"
          className="text-xs font-medium text-on-danger"
          data-testid="unit-unread"
        >
          {t("import_export.review_unit_unread", { unit: imported.unreadUnit })}
        </p>
      )}
      {errors.map(
        (error) =>
          error && (
            <p key={error} data-field-note className="text-xs text-on-danger">
              {error}
            </p>
          ),
      )}
    </>
  );
}

/** Which product a line reads its stock and cost from. */
function ProductLink({
  ing,
  onUpdate,
}: Pick<RecipeIngredientRowProps, "ing" | "onUpdate">) {
  const { t } = useTranslation("recipes");
  if (!ing.template_id) {
    return (
      <span
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-surface-raised px-2 py-0.5 text-xs text-on-secondary"
        title={t("form.ingredient_unlinked_tooltip")}
      >
        <Link2 size={10} className="opacity-50" />
        {t("form.ingredient_unlinked")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      <span
        className="inline-flex items-center gap-1 rounded-xl bg-success-50 px-2 py-0.5 text-xs text-on-success"
        title={t("form.ingredient_linked_tooltip")}
      >
        <Link2 size={10} className="shrink-0" />
        {ing.template_name
          ? t("availability.linked_product", { name: ing.template_name })
          : t("form.ingredient_linked")}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="iconSm"
        onClick={() => {
          onUpdate(ing._key, "template_id", null);
          onUpdate(ing._key, "template_name", null);
        }}
        className="text-on-muted"
        aria-label={t("form.ingredient_unlink")}
        title={t("form.ingredient_unlink")}
      >
        <X size={16} />
      </Button>
    </span>
  );
}

/**
 * The spice mark of an imported line. A small amount is a spice whatever the
 * stored mark says, so there the box is ticked and locked, and says why.
 */
function SpiceMark({
  ing,
  byAmount,
  onUpdate,
}: Pick<RecipeIngredientRowProps, "ing" | "onUpdate"> & { byAmount: boolean }) {
  const { t } = useTranslation("recipes");
  const hintId = `import-spice-hint-${ing._key}`;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Checkbox
        checked={byAmount || !!ing.is_spice}
        disabled={byAmount}
        aria-describedby={byAmount ? hintId : undefined}
        onChange={(e) => onUpdate(ing._key, "is_spice", e.target.checked)}
        label={
          <span className="text-xs text-on-secondary">
            {t("import_export.review_spice_label")}
          </span>
        }
      />
      {byAmount && (
        <span id={hintId} className="text-xs text-on-muted">
          {t("import_export.review_spice_hint")}
        </span>
      )}
    </span>
  );
}

/** The amount and its unit: the amounts make one column, as on the recipe page. */
function LineAmount({
  ing,
  quantityError,
  unitError,
  onUpdate,
  convertibleTo,
  convertibleHint,
  alsoOffer,
}: Pick<RecipeIngredientRowProps, "ing" | "onUpdate"> & {
  quantityError: boolean;
  unitError: boolean;
  convertibleTo: string[] | undefined;
  convertibleHint: string | undefined;
  alsoOffer: string[];
}) {
  const { t } = useTranslation("recipes");
  // A unit word too wide to stand beside the quantity wraps under it: squeezed,
  // it runs under the quantity field.
  return (
    <div className="flex w-24 shrink-0 flex-wrap items-start justify-end gap-x-0.5 md:w-28">
      <Input
        line
        type="number"
        min={0.01}
        // An imported amount has three places; a typed one is held to two.
        step={ing.imported ? "any" : 0.01}
        // No visible label in the row: the column position tells the eye, the
        // aria-label tells the tree.
        aria-label={t("form.ingredient_quantity")}
        value={ing.quantity}
        onChange={(e) => onUpdate(ing._key, "quantity", e.target.value)}
        wrapperClassName="w-10 shrink-0 md:w-12"
        className={cn(
          "text-right font-semibold tabular-nums",
          quantityError && "border-red-500 text-on-danger",
        )}
      />
      <div className="min-w-0">
        <UomSelect
          compact
          inline
          line
          amount={ing.quantity}
          value={ing.uom_id ?? null}
          onChange={(id, uom) => {
            onUpdate(ing._key, "uom_id", id);
            onUpdate(ing._key, "uom_symbol", uom.symbol);
          }}
          className={unitError ? "border-red-500" : ""}
          convertibleTo={convertibleTo}
          convertibleHint={convertibleHint}
          alsoOffer={alsoOffer}
        />
      </div>
    </div>
  );
}

/** The calories of a line: read as text until they are edited. */
function LineCalories({
  ing,
  onUpdate,
}: Pick<RecipeIngredientRowProps, "ing" | "onUpdate">) {
  const { t } = useTranslation(["recipes", "common"]);
  const [editing, setEditing] = useState(false);
  return (
    <div className="flex items-center gap-1 shrink-0">
      <Flame size={11} className="text-amber-500 shrink-0" />
      {ing.calories_kcal_per_100g !== "" && !editing ? (
        <>
          <span className="text-xs text-on-secondary tabular-nums">
            {formatQuantityLocale(ing.calories_kcal_per_100g)}{" "}
            {t("form.kcal_per_100g")}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="inline"
            onClick={() => setEditing(true)}
            className="p-0.5 rounded text-on-muted hover:text-primary-500"
            aria-label={t("form.edit_kcal", { name: ing.name })}
          >
            <Pencil size={16} />
          </Button>
        </>
      ) : (
        <div className="flex items-center gap-1">
          <Input
            type="number"
            min={0}
            step={1}
            autoFocus={editing}
            aria-label={t("form.kcal_per_100g")}
            value={ing.calories_kcal_per_100g}
            onFocus={() => setEditing(true)}
            onChange={(e) =>
              onUpdate(ing._key, "calories_kcal_per_100g", e.target.value)
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") setEditing(false);
            }}
            placeholder={t("form.kcal_placeholder")}
            wrapperClassName="w-24 shrink-0"
            className="w-full px-2 py-1.5 text-xs"
          />
          <span className="text-xs text-on-muted shrink-0">
            {t("form.kcal_per_100g")}
          </span>
          {editing && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEditing(false)}
              leftIcon={<Check size={16} />}
              aria-label={t("form.confirm_named", { name: ing.name })}
            >
              {t("common:actions.confirm")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** What the three dots of a line open. */
function LineOptions({
  ing,
  uoms,
  sections,
  onUpdate,
  measureUomId,
}: Pick<RecipeIngredientRowProps, "ing" | "onUpdate" | "sections"> & {
  uoms: Uom[];
  measureUomId: ReturnType<typeof metricUomIdForRow>;
}) {
  const { t } = useTranslation("recipes");
  return (
    <div className="flex flex-wrap items-center gap-3 py-2 pl-2">
      <SectionSelect
        value={ing._section}
        sections={sections}
        onChange={(section) => onUpdate(ing._key, "_section", section)}
      />
      <ProductLink ing={ing} onUpdate={onUpdate} />
      <Checkbox
        checked={ing.is_optional}
        onChange={(e) => onUpdate(ing._key, "is_optional", e.target.checked)}
        label={
          <span className="text-xs text-on-secondary">
            {t("form.ingredient_optional")}
          </span>
        }
      />
      {ing.imported && (
        <SpiceMark
          ing={ing}
          byAmount={willBeSpice(ing.quantity, ing.uom_id ?? null, uoms)}
          onUpdate={onUpdate}
        />
      )}

      <LineCalories ing={ing} onUpdate={onUpdate} />

      <RecipeIngredientPrice
        ing={ing}
        onUpdate={onUpdate}
        measureUomId={measureUomId}
      />

      <ExclusionToggle name={ing.name} templateId={ing.template_id} />

      <AllergenPicker
        value={ing.allergens ?? []}
        onChange={(allergens) => onUpdate(ing._key, "allergens", allergens)}
      />
      {ing.ingredient_group_name && (
        <span className="rounded-full bg-surface-raised px-2 py-0.5 text-xs text-on-secondary">
          {ing.ingredient_group_name}
        </span>
      )}
    </div>
  );
}

/** The three dots and the bin of a line, each saying which line it acts on. */
function LineActions({
  name,
  open,
  onToggle,
  onRemove,
}: {
  name: string;
  open: boolean;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation("recipes");
  const rowName = name || t("form.ingredient_name");
  const more = t("form.ingredient_more_options", { name: rowName });
  const remove = t("form.remove_ingredient", { name: rowName });
  return (
    <div className="flex shrink-0 md:gap-2">
      <Button
        type="button"
        variant="ghost"
        size="iconSm"
        onClick={onToggle}
        // 44x44 below `md`, so a thumb beside it does not open the row.
        className="min-h-touch min-w-touch shrink-0 text-on-muted md:min-h-0 md:min-w-0"
        aria-expanded={open}
        aria-label={more}
        title={more}
      >
        <MoreHorizontal size={16} />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="iconSm"
        onClick={onRemove}
        className="min-h-touch min-w-touch shrink-0 text-on-muted hover:text-on-danger md:min-h-0 md:min-w-0"
        aria-label={remove}
        title={remove}
      >
        <Trash2 size={16} />
      </Button>
    </div>
  );
}

export default function RecipeIngredientRow({
  ing,
  idx,
  errors,
  onUpdate,
  onRemove,
  onNameBlur,
  stockUnit,
  conversions = [],
  sections,
  missing,
  drag,
}: RecipeIngredientRowProps) {
  const { t } = useTranslation(["recipes", "common"]);
  const { data: uoms = [], isError: uomsFailed } = useFlatUoms();
  // The stock unit's category tells a counted unit from a kilogram, so the hint
  // names the card's per-unit measure only where it would unlock a unit.
  const { data: uomCategories = [], isError: categoriesFailed } = useUoms();
  const convertibleHint = unitPickerHint(
    t,
    stockUnit,
    uoms,
    uomCategories,
    uomsFailed || categoriesFailed,
  );
  const [moreOptions, setMoreOptions] = useState<Set<number>>(new Set());
  const open = moreOptions.has(ing._key);

  // By id: the draft's stored symbol is a convenience, the catalogue is the
  // truth.
  const lineSymbol =
    uoms.find((uom) => uom.id === ing.uom_id)?.symbol ?? ing.uom_symbol ?? null;
  // The table's row for this ingredient in the selected unit, and what the
  // amount comes to in the ingredient's own measure. A line in grams has no row
  // and shows nothing.
  const householdConversion = conversionForLine(
    conversions,
    ing.name,
    lineSymbol,
  );
  const ownSymbol = stockUnit
    ? uoms.find((uom) => uom.id === stockUnit.uomId)?.symbol
    : null;
  const converted = householdConversion
    ? convertedAmount(ing.quantity, householdConversion, uoms, ownSymbol)
    : null;
  // Every household measure the table holds for this ingredient or, when it
  // names none, the ones it holds generally, so the picker offers a tablespoon
  // beside the grams it cannot convert into.
  const householdIds = householdUomIds(conversions, ing.name, uoms);
  // The measure the table states this line's household unit in: grams for a
  // tablespoon of flour. The price is asked in it (or the thousand of it),
  // since nobody knows the price of a tablespoon.
  const householdMeasureUomId = metricUomIdForRow(householdConversion, uoms);
  // The hint as one sentence: the amount goes through the reader's number
  // format, the unit through the unit catalogue.
  const convertedText = converted
    ? `\u2248 ${formatQuantityLocale(converted.amount)} ${unitLabel(
        t,
        converted.symbol,
      )}`
    : null;

  const toggleMoreOptions = (key: number) =>
    setMoreOptions((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div
      ref={drag?.ref}
      style={drag?.style}
      data-testid="recipe-ingredient"
      // The line being written in stands out from the column around it.
      className={cn(
        "border-l-2 py-1 md:pr-1",
        missing
          ? "border-amber-500 bg-amber-50"
          : "border-transparent focus-within:border-primary-600 focus-within:bg-surface-card",
      )}
    >
      <div className="flex items-start gap-0.5 md:gap-2">
        {drag?.handle}
        <LineAmount
          ing={ing}
          quantityError={!!errors[`ing_qty_${idx}`]}
          unitError={!!errors[`ing_uom_${idx}`]}
          onUpdate={onUpdate}
          convertibleTo={pickerUnitIds(stockUnit, uomCategories)}
          convertibleHint={convertibleHint}
          alsoOffer={householdIds}
        />
        <div className="min-w-0 flex-1">
          <IngredientTemplateCombobox
            line
            query={ing.name}
            value={ing.template_id ?? null}
            onChange={(templateId, templateName) => {
              onUpdate(ing._key, "template_id", templateId);
              onUpdate(
                ing._key,
                "template_name",
                templateId ? templateName : null,
              );
              // The name is a read key downstream: nutrition defaults, the
              // shopping list and the shortage modal match on it. Linking
              // therefore takes the product's name.
              if (templateId) onUpdate(ing._key, "name", templateName);
            }}
            onQueryChange={(name) => onUpdate(ing._key, "name", name)}
            onBlur={() => onNameBlur(ing)}
            error={Boolean(errors[`ing_name_${idx}`])}
          />
          <RowNotes
            ing={ing}
            converted={convertedText}
            open={open}
            errors={[
              errors[`ing_name_${idx}`],
              errors[`ing_qty_${idx}`],
              errors[`ing_uom_${idx}`] ??
                (missing
                  ? t("form.errors.ingredient_unit_required")
                  : undefined),
            ]}
          />
        </div>
        <LineActions
          name={ing.name}
          open={open}
          onToggle={() => toggleMoreOptions(ing._key)}
          onRemove={() => onRemove(ing._key)}
        />
      </div>

      {open && (
        <LineOptions
          ing={ing}
          uoms={uoms}
          sections={sections}
          onUpdate={onUpdate}
          measureUomId={householdMeasureUomId}
        />
      )}
    </div>
  );
}
