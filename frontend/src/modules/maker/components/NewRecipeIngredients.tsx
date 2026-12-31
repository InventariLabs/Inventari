import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { unitLabel } from "@/lib/i18nHelpers";
import { decimalForInput, formatQuantityLocale } from "@/utils/formatters";
import { newUuid, WRITING_LINE } from "@/module-sdk";
import {
  IngredientLineField,
  type IngredientLineFieldProps,
  type WrittenIngredient,
} from "@/modules/maker/components/IngredientLineField";
import type { ProductOption } from "@/modules/maker/api/products";
import {
  isStaged,
  lineRefusal,
  type DraftIngredient,
} from "@/modules/maker/lib/draftIngredient";
import { buildUnitWords } from "@/modules/maker/lib/ingredientLine";
import type { Uom } from "@/types";

/** A written line under change: its row, what it read as, and as it reads now. */
export interface LineEdit {
  key: string;
  original: string;
  text: string;
}

export interface IngredientDraft {
  rows: DraftIngredient[];
  /** The line being typed to add the next ingredient. */
  line: string;
  edit: LineEdit | null;
}

interface NewRecipeIngredientsProps {
  draft: IngredientDraft;
  onChange: (patch: Partial<IngredientDraft>) => void;
  uoms: Uom[];
  output: ProductOption | null;
  /** What the last save said of a line still standing in a field. */
  error?: string;
}

/**
 * The ingredients of a recipe being written: one row for each, changed in place
 * on the same kind of line they are typed on, and that line below them.
 */
export function NewRecipeIngredients({
  draft,
  onChange,
  uoms,
  output,
  error,
}: NewRecipeIngredientsProps) {
  const { t } = useTranslation("maker");
  const words = useMemo(() => buildUnitWords(uoms, t), [uoms, t]);
  const area = useRef<HTMLDivElement>(null);
  const { rows, line, edit } = draft;

  // Looked up and focused at once, so a phone keeps its keyboard up.
  const backToLine = () =>
    area.current
      ?.querySelector<HTMLInputElement>("[data-new-line] input")
      ?.focus();

  const refusalFor = (key: string | null) => {
    const others = rows.filter((row) => row.key !== key);
    return (product: ProductOption, uomId: string) =>
      lineRefusal({ t, uoms, others, output }, product, uomId);
  };

  const field: Pick<
    IngredientLineFieldProps,
    "words" | "uoms" | "excludeTemplateId"
  > = {
    words,
    uoms,
    excludeTemplateId: output?.product_template_id ?? null,
  };

  const written = (row: DraftIngredient) => {
    const symbol = uoms.find((uom) => uom.id === row.uomId)?.symbol;
    return {
      amount: formatQuantityLocale(row.qty),
      unit: unitLabel(t, symbol, Number(row.qty)),
    };
  };

  const startEdit = (row: DraftIngredient) => {
    // The amount first: a name may itself end in a number.
    const text = `${decimalForInput(row.qty)} ${written(row).unit} ${row.product.name}`;
    onChange({ edit: { key: row.key, original: text, text } });
  };

  const change = (key: string, next: WrittenIngredient) => {
    onChange({
      rows: rows.map((row) => (row.key === key ? { key, ...next } : row)),
      edit: null,
    });
    backToLine();
  };

  const remove = (key: string) => {
    onChange({ rows: rows.filter((row) => row.key !== key), edit: null });
    backToLine();
  };

  return (
    <div className="space-y-3" ref={area}>
      {rows.length > 0 && (
        <ul className="space-y-1">
          {rows.map((row) => {
            const { amount, unit } = written(row);
            const name = row.product.name;
            if (edit?.key === row.key) {
              return (
                <li key={row.key} className="flex items-start gap-2">
                  <IngredientLineField
                    {...field}
                    text={edit.text}
                    onText={(text) => onChange({ edit: { ...edit, text } })}
                    known={row.product}
                    refusal={refusalFor(row.key)}
                    onWritten={(next) => change(row.key, next)}
                    onEmpty={() => remove(row.key)}
                    onCancel={() => {
                      onChange({ edit: null });
                      backToLine();
                    }}
                    label={t("newRecipe.changeLine", {
                      line: `${amount} ${unit} ${name}`,
                    })}
                    error={error}
                    takesFocus
                    testId="maker-new-recipe-edit-line"
                  />
                  {/* ui-pattern: destructive-as-neutral — the row lives in the
                      unsaved form */}
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => remove(row.key)}
                    aria-label={t("newRecipe.removeIngredient", { name })}
                  >
                    <Trash2 size={16} className="text-red-500" />
                  </Button>
                </li>
              );
            }
            const refused = refusalFor(row.key)(row.product, row.uomId);
            return (
              <li key={row.key} data-testid="maker-new-recipe-ingredient">
                <Button
                  variant="ghost"
                  size="row"
                  onClick={() => startEdit(row)}
                  aria-label={t("newRecipe.changeLine", {
                    line: `${amount} ${unit} ${name}`,
                  })}
                >
                  <span className="min-w-20 shrink-0 whitespace-nowrap text-right">
                    <span
                      className={`${WRITING_LINE} font-semibold tabular-nums text-on`}
                    >
                      {amount} {unit}
                    </span>
                  </span>
                  {/* The tag moves under a long name rather than narrowing it. */}
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 break-words font-normal text-on">
                      <span className={WRITING_LINE}>{name}</span>
                    </span>
                    {isStaged(row.product) && (
                      <Badge variant="outline">
                        {t("newRecipe.newIngredient")}
                      </Badge>
                    )}
                  </span>
                </Button>
                {refused && (
                  <p role="alert" className="px-3 text-xs text-red-600">
                    {refused}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div data-new-line>
        <IngredientLineField
          {...field}
          text={line}
          onText={(text) => onChange({ line: text })}
          refusal={refusalFor(null)}
          onWritten={(next) =>
            onChange({
              rows: [...rows, { key: newUuid(), ...next }],
              line: "",
            })
          }
          label={t("newRecipe.lineLabel")}
          error={edit ? undefined : error}
          testId="maker-new-recipe-line"
        />
      </div>
    </div>
  );
}
