import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Trash2,
  Flame,
  Pencil,
  Check,
  Link2,
  ChevronDown,
  ChevronUp,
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
      wrapperClassName="w-40 ml-auto"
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
  const [kcalEditing, setKcalEditing] = useState<Set<number>>(new Set());
  const [moreOptions, setMoreOptions] = useState<Set<number>>(new Set());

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

  const startKcalEdit = (key: number) =>
    setKcalEditing((prev) => new Set(prev).add(key));

  const stopKcalEdit = (key: number) =>
    setKcalEditing((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });

  return (
    <div className="rounded-xl border border-border bg-surface-card overflow-hidden">
      {/* A grid, so the actions never drop to a line of their own, however long
          the linked product's name is. On a phone the name has the whole first
          line and the chip and the actions the second: in one line they leave
          the name 72px at 390. */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-3 pt-2.5 pb-1.5 border-b border-border sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
        <span className="w-5 h-5 rounded-full bg-surface-raised text-on-secondary text-xs font-medium flex items-center justify-center shrink-0">
          {idx + 1}
        </span>
        <IngredientTemplateCombobox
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
          className="col-span-2 min-w-0 sm:col-span-1"
        />
        {ing.template_id ? (
          <span
            className="col-start-2 inline-flex items-center gap-1 justify-self-start text-xs text-on-success bg-success-50 rounded-xl px-2 py-0.5 sm:col-start-3 sm:max-w-[16rem]"
            title={t("form.ingredient_linked_tooltip")}
          >
            <Link2 size={10} className="shrink-0" />
            {ing.template_name
              ? t("availability.linked_product", { name: ing.template_name })
              : t("form.ingredient_linked")}
          </span>
        ) : (
          <span
            className="col-start-2 inline-flex items-center gap-1 justify-self-start text-xs text-on-secondary bg-surface-raised rounded-full px-2 py-0.5 whitespace-nowrap sm:col-start-3"
            title={t("form.ingredient_unlinked_tooltip")}
          >
            <Link2 size={10} className="opacity-50" />
            {t("form.ingredient_unlinked")}
          </span>
        )}
        <div className="col-start-3 flex items-center gap-2 sm:col-start-4">
          <Button
            size="content"
            type="button"
            variant="ghost"
            onClick={() => toggleMoreOptions(ing._key)}
            // 44x44 below `md`: a thumb landing next to a 16px chevron would
            // open the row instead. Above `md` the height is the content's own
            // and the width goes to the label beside the glyph.
            className="p-1 min-h-touch md:min-h-0 min-w-touch md:min-w-0 rounded-md text-xs gap-1 shrink-0 text-on-muted hover:text-on-secondary"
            aria-expanded={moreOptions.has(ing._key)}
            aria-label={t("form.ingredient_more_options")}
          >
            {moreOptions.has(ing._key) ? (
              <ChevronUp size={16} />
            ) : (
              <ChevronDown size={16} />
            )}
            <span className="hidden sm:inline">
              {t("form.ingredient_more_options")}
            </span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            onClick={() => onRemove(ing._key)}
            // 44x44 below `md`, like the chevron beside it.
            className="rounded-md text-on-muted hover:text-red-500 shrink-0 min-h-touch min-w-touch md:min-h-0 md:min-w-0"
            aria-label={t("form.remove_ingredient")}
          >
            <Trash2 size={16} />
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-2 px-3 py-2 flex-wrap">
        <Input
          type="number"
          min={0.01}
          step={0.01}
          // No visible label in the row: the column position tells the eye, the
          // aria-label tells the tree.
          aria-label={t("form.ingredient_quantity")}
          value={ing.quantity}
          onChange={(e) => onUpdate(ing._key, "quantity", e.target.value)}
          // The shared Input's wrapper is w-full by default; without pinning
          // it, not just the inner field, the flex row wraps each control onto
          // its own line.
          wrapperClassName="w-16 shrink-0"
          className={`w-full text-center py-1.5 px-1 ${errors[`ing_qty_${idx}`] ? "border-red-400 bg-red-50 text-on-danger" : ""}`}
        />
        <div className="w-28">
          <UomSelect
            compact
            inline
            amount={ing.quantity}
            value={ing.uom_id ?? null}
            onChange={(id, uom) => {
              onUpdate(ing._key, "uom_id", id);
              onUpdate(ing._key, "uom_symbol", uom.symbol);
            }}
            error={errors[`ing_uom_${idx}`]}
            convertibleTo={pickerUnitIds(stockUnit, uomCategories)}
            convertibleHint={convertibleHint}
            alsoOffer={householdIds}
          />
        </div>
        {/* The household measure restated in the ingredient's own unit: "2
            łyżki" beside "≈ 19 g". The quantity field keeps what the cook
            wrote. */}
        {convertedText && (
          <span
            className="text-xs text-on-muted whitespace-nowrap tabular-nums"
            data-testid="line-conversion"
            title={t("form.household_conversion_hint")}
          >
            {convertedText}
          </span>
        )}
        <SectionSelect
          value={ing._section}
          sections={sections}
          onChange={(section) => onUpdate(ing._key, "_section", section)}
        />
      </div>

      {moreOptions.has(ing._key) && (
        <div className="flex items-center gap-3 px-3 pb-2.5 flex-wrap border-t border-border pt-2 mt-0">
          <Checkbox
            checked={ing.is_optional}
            onChange={(e) =>
              onUpdate(ing._key, "is_optional", e.target.checked)
            }
            label={
              <span className="text-xs text-on-secondary">
                {t("form.ingredient_optional")}
              </span>
            }
          />

          <div className="flex items-center gap-1 shrink-0">
            <Flame size={11} className="text-amber-500 shrink-0" />
            {ing.calories_kcal_per_100g !== "" && !kcalEditing.has(ing._key) ? (
              <>
                <span className="text-xs text-on-secondary tabular-nums">
                  {formatQuantityLocale(ing.calories_kcal_per_100g)}{" "}
                  {t("form.kcal_per_100g")}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="inline"
                  onClick={() => startKcalEdit(ing._key)}
                  className="p-0.5 rounded text-on-muted hover:text-primary-500"
                  aria-label={t("form.edit_kcal")}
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
                  autoFocus={kcalEditing.has(ing._key)}
                  aria-label={t("form.kcal_per_100g")}
                  value={ing.calories_kcal_per_100g}
                  onFocus={() => startKcalEdit(ing._key)}
                  onChange={(e) =>
                    onUpdate(ing._key, "calories_kcal_per_100g", e.target.value)
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "Escape")
                      stopKcalEdit(ing._key);
                  }}
                  placeholder={t("form.kcal_placeholder")}
                  wrapperClassName="w-24 shrink-0"
                  className="w-full px-2 py-1.5 text-xs"
                />
                <span className="text-xs text-on-muted shrink-0">
                  {t("form.kcal_per_100g")}
                </span>
                {kcalEditing.has(ing._key) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => stopKcalEdit(ing._key)}
                    leftIcon={<Check size={16} />}
                    aria-label={t("form.confirm_named", { name: ing.name })}
                  >
                    {t("common:actions.confirm")}
                  </Button>
                )}
              </div>
            )}
          </div>

          <RecipeIngredientPrice
            ing={ing}
            onUpdate={onUpdate}
            measureUomId={householdMeasureUomId}
          />

          <span className="ml-auto">
            <ExclusionToggle name={ing.name} templateId={ing.template_id} />
          </span>

          <AllergenPicker
            value={ing.allergens ?? []}
            onChange={(allergens) => onUpdate(ing._key, "allergens", allergens)}
          />
        </div>
      )}

      {errors[`ing_name_${idx}`] && (
        <p className="text-xs text-red-500 px-3 pb-2">
          {errors[`ing_name_${idx}`]}
        </p>
      )}
    </div>
  );
}
