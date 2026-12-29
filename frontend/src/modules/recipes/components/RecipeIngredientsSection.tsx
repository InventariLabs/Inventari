import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { resolveLang } from "@/i18n/languages";
import RecipeIngredientRow from "./RecipeIngredientRow";
import type { IngredientDraft } from "./RecipeIngredientRow";
import { useIngredientStockUnits } from "@/modules/recipes/hooks/useIngredientStockUnits";
import { useUnitConversions } from "@/modules/recipes/hooks/useUnitConversions";
import type { SectionDraft } from "@/modules/recipes/hooks/useIngredientRows";

export type { IngredientDraft } from "./RecipeIngredientRow";

interface Props {
  /** The lines in the order they are shown: ungrouped first, then by group. */
  ingredients: IngredientDraft[];
  sections: SectionDraft[];
  errors: Record<string, string>;
  onUpdate: (
    key: number,
    field: keyof IngredientDraft,
    value: IngredientDraft[keyof IngredientDraft],
  ) => void;
  onRemove: (key: number) => void;
  onAdd: (section?: number) => void;
  onAddSection: () => void;
  onRenameSection: (key: number, name: string) => void;
  onRemoveSection: (key: number) => void;
  onNameBlur: (ing: IngredientDraft) => void;
}

/** A group's name over its lines, with the way to take the heading away. */
function SectionHeader({
  section,
  onRename,
  onRemove,
}: {
  section: SectionDraft;
  onRename: (key: number, name: string) => void;
  onRemove: (key: number) => void;
}) {
  const { t } = useTranslation("recipes");
  // A group just added has no name yet; typing one is the next step.
  const nameRef = useRef<HTMLInputElement>(null);
  const [added] = useState(section.name === "");
  useEffect(() => {
    if (added) nameRef.current?.focus();
  }, [added]);
  const removeLabel = t("form.remove_ingredient_group", {
    group: section.name || t("form.ingredient_group_unnamed"),
  });
  return (
    <div className="flex items-end gap-2 pt-2">
      <Input
        ref={nameRef}
        label={t("form.ingredient_group_name")}
        value={section.name}
        maxLength={100}
        placeholder={t("form.ingredient_group_placeholder")}
        onChange={(e) => onRename(section.key, e.target.value)}
        wrapperClassName="min-w-0 flex-1"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => onRemove(section.key)}
        className="shrink-0 text-on-muted"
        aria-label={removeLabel}
        title={removeLabel}
      >
        <X size={16} />
      </Button>
    </div>
  );
}

/** Adds a line, at the end of a group when the list has groups. */
function AddIngredientButton({
  group,
  onClick,
}: {
  group?: string;
  onClick: () => void;
}) {
  const { t } = useTranslation("recipes");
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={onClick}
      className="gap-1"
      aria-label={group ? t("form.add_ingredient_to", { group }) : undefined}
    >
      <Plus size={16} />
      {t("form.add_ingredient")}
    </Button>
  );
}

export default function RecipeIngredientsSection({
  ingredients,
  sections,
  errors,
  onUpdate,
  onRemove,
  onAdd,
  onAddSection,
  onRenameSection,
  onRemoveSection,
  onNameBlur,
}: Props) {
  const { t, i18n } = useTranslation(["recipes", "common"]);
  const lang = resolveLang(i18n.language);
  // The conversion table, read once for the whole sheet: which household
  // measures each line may be written in, and what they amount to. A failed
  // read is said, with its own retry, or the sheet would look like a table that
  // holds none.
  const {
    data: conversions = [],
    isError: conversionsFailed,
    error: conversionsError,
    refetch: refetchConversions,
  } = useUnitConversions(lang);
  // Each linked ingredient's stock unit, so a row offers only the units the
  // maker can convert into it. One query for the whole sheet.
  const {
    stockUnits,
    isError: stockUnitsFailed,
    error: stockUnitsError,
    refetch: refetchStockUnits,
  } = useIngredientStockUnits(
    ingredients.map((ing) => ing.template_id ?? null),
  );

  const rowsIn = (section: number | null) =>
    ingredients.flatMap((ing, idx) =>
      (ing._section ?? null) !== section
        ? []
        : [
            <RecipeIngredientRow
              key={ing._key}
              ing={ing}
              idx={idx}
              errors={errors}
              onUpdate={onUpdate}
              onRemove={onRemove}
              onNameBlur={onNameBlur}
              stockUnit={
                ing.template_id ? stockUnits[ing.template_id] : undefined
              }
              conversions={conversions}
              sections={sections}
            />,
          ],
    );

  return (
    <div>
      {/* h3: the sheet's own SheetTitle is the h2 above it (§2.11). */}
      <h3 className="text-sm font-semibold text-on-secondary mb-2">
        {t("form.ingredients_section")}
      </h3>
      {(stockUnitsFailed || conversionsFailed) && (
        <div className="mb-2">
          <InlineQueryError
            error={stockUnitsFailed ? stockUnitsError : conversionsError}
            onRetry={stockUnitsFailed ? refetchStockUnits : refetchConversions}
          />
        </div>
      )}
      {/* One flat list of keyed siblings, so a row keeps its open options
          when it moves to another group. */}
      <div className="space-y-2">
        {[
          ...rowsIn(null),
          ...sections.flatMap((section) => [
            <SectionHeader
              key={`section-${section.key}`}
              section={section}
              onRename={onRenameSection}
              onRemove={onRemoveSection}
            />,
            ...rowsIn(section.key),
            <AddIngredientButton
              key={`add-${section.key}`}
              group={section.name}
              onClick={() => onAdd(section.key)}
            />,
          ]),
        ]}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {sections.length === 0 && (
          <AddIngredientButton onClick={() => onAdd()} />
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onAddSection}
          className="gap-1"
        >
          <Plus size={16} />
          {t("form.add_ingredient_group")}
        </Button>
      </div>
    </div>
  );
}
