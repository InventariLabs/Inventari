import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FlaskConical, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useCanManage } from "@/hooks/useCanWrite";
import { PHONE_QUERY, useMediaQuery } from "@/module-sdk";
import {
  LineEditFields,
  type LineEdit,
} from "@/modules/maker/components/LineEditFields";
import { PhoneIngredients } from "@/modules/maker/components/PhoneIngredients";
import {
  useDeleteBomLine,
  useUpdateBomLine,
} from "@/modules/maker/hooks/useRecipes";
import { RemoveIngredientDialog } from "@/modules/maker/components/RemoveIngredientDialog";
import { MoreRecipeSettings } from "@/modules/maker/components/MoreRecipeSettings";
import { RecipeIngredientForm } from "@/modules/maker/components/RecipeIngredientForm";
import { IngredientName } from "@/modules/maker/components/IngredientName";
import { IngredientPriceEditor } from "@/modules/maker/components/IngredientPriceEditor";
import { UnitMismatchNote } from "@/modules/maker/components/UnitMismatchNote";
import { YieldLossNote } from "@/modules/maker/components/YieldLossNote";
import { LineClassNote } from "@/modules/maker/components/LineClassNote";
import { RecipeProcessSteps } from "@/modules/maker/components/RecipeProcessSteps";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { decimalForInput, typedDecimal } from "@/utils/formatters";
import type { BomLine, MakerRecipe } from "@/modules/maker/types/maker";

interface CompositionTabProps {
  recipe: MakerRecipe;
}

export function CompositionTab({ recipe }: CompositionTabProps) {
  const { t } = useTranslation("maker");
  const { data: uoms = [], isError: unitsFailed } = useFlatUoms();
  // Lines, yield and process steps decide what a production run consumes —
  // the purpose card gives that decision to the manager. The floor reads
  // the composition and runs the orders.
  const canManage = useCanManage("maker");
  const { mutateAsync: updateLine, isPending } = useUpdateBomLine();
  const deleteLine = useDeleteBomLine();
  const [editing, setEditing] = useState<LineEdit | null>(null);
  const [pendingDelete, setPendingDelete] = useState<BomLine | null>(null);
  const isPhone = useMediaQuery(PHONE_QUERY);

  // Per-recipe lines come from the recipe detail payload — correct for
  // products that share one template across multiple formulas.
  const lines = recipe.lines ?? [];
  // A legacy line names its unit as text only.
  const lineUomId = (line: BomLine) =>
    line.uom_id || uoms.find((u) => u.symbol === line.unit)?.id || null;

  const startEdit = (line: BomLine) => {
    // A legacy line carries a unit as free text and no id. Reading
    // the id back off the symbol lets the picker show what the line
    // already says instead of an em dash; an unrecognised symbol
    // keeps the line as it was.
    // Without the catalogue that read comes back empty for every legacy line,
    // and the editor would open on a unit that looks unset.
    if (!line.uom_id && unitsFailed) {
      toast.error(t("common:messages.error"));
      return;
    }
    // The numbers open as this reader writes them, not at the column's scale.
    setEditing({
      lineId: line.id,
      qty: decimalForInput(line.qty_per_batch, 4),
      yieldLoss: decimalForInput(line.yield_loss_pct, 2),
      uomId: lineUomId(line) ?? "",
      group: line.group_name ?? "",
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    try {
      await updateLine({
        recipeId: recipe.id,
        lineId: editing.lineId,
        data: {
          qty_per_batch: typedDecimal(editing.qty),
          yield_loss_pct: typedDecimal(editing.yieldLoss),
          uom_id: editing.uomId === "" ? null : editing.uomId,
          group_name: editing.group.trim(),
        },
      });
      setEditing(null);
      toast.success(t("detail.line.saved"));
    } catch (error) {
      toast.error(extractApiError(error, t("detail.line.saveFailed")));
    }
  };

  async function confirmDelete() {
    if (!pendingDelete) return;
    try {
      await deleteLine.mutateAsync({
        recipeId: recipe.id,
        lineId: pendingDelete.id,
      });
      toast.success(t("composition.ingredientRemoved"));
    } catch (err) {
      toast.error(
        extractApiError(err, t("composition.errors.removeIngredient")),
      );
    } finally {
      setPendingDelete(null);
    }
  }

  const editorOf = (line: BomLine) =>
    editing?.lineId === line.id ? (
      <LineEditFields
        value={editing}
        onChange={setEditing}
        onSave={() => void saveEdit()}
        onCancel={() => setEditing(null)}
        saving={isPending}
      />
    ) : null;

  /* The empty tab is where the question "what is this screen for?" gets
     asked, and it was the one screen with no answer on it. One paragraph, and
     only while there is nothing else to read. */
  const intro = (
    <div
      className="py-6 text-center text-sm text-on-muted space-y-2"
      data-testid="maker-composition-intro"
    >
      <p>
        {canManage
          ? t("composition.emptyLines")
          : t("composition.emptyLinesReadOnly")}
      </p>
      <p className="mx-auto max-w-prose">{t("composition.introduction")}</p>
    </div>
  );

  const ingredients = isPhone ? (
    <PhoneIngredients
      recipe={recipe}
      canManage={canManage}
      lineUomId={lineUomId}
      editorOf={editorOf}
      onEdit={startEdit}
      onDelete={setPendingDelete}
      intro={intro}
    />
  ) : (
    <Card className="p-4 space-y-3">
      <div>
        <h3 className="text-xs uppercase tracking-widest text-on-muted font-medium">
          {t("composition.ingredientsTitle")}
        </h3>
        <p className="text-xs text-on-muted mt-0.5">
          {t("composition.perBatchHint")}
        </p>
      </div>

      {lines.length === 0 ? (
        intro
      ) : (
        <div className="space-y-2">
          {lines.map((line) => {
            const isEditing = editing?.lineId === line.id;
            const thumbnail = line.child_template_image_url ? (
              <img
                src={line.child_template_image_url}
                alt=""
                className="shrink-0 w-8 h-8 rounded object-cover"
              />
            ) : (
              <span className="shrink-0 w-8 h-8 rounded bg-accent/10 flex items-center justify-center">
                <FlaskConical size={16} className="text-accent" />
              </span>
            );
            return (
              <div
                key={line.id}
                className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2 rounded-lg bg-surface-raised/40 border border-border/60"
              >
                {isEditing ? (
                  <>
                    {thumbnail}
                    <span className="flex-1 min-w-[7rem] break-words text-sm text-on">
                      {line.child_template_name ?? line.child_template_id}
                    </span>
                    {editorOf(line)}
                  </>
                ) : (
                  <>
                    {thumbnail}
                    <IngredientName
                      templateId={line.child_template_id}
                      name={line.child_template_name ?? line.child_template_id}
                    />
                    <LineClassNote line={line} lines={lines} />
                    {/* The figures and actions travel as one group: on a
                          320px row they drop under the name together rather
                          than leaving it a few pixels wide. */}
                    <div className="ml-auto flex items-center gap-2">
                      <span className="text-sm font-medium text-on">
                        {formatQuantityLocalized(
                          t,
                          line.qty_per_batch,
                          line.unit,
                        )}
                      </span>
                      <YieldLossNote pct={line.yield_loss_pct} />
                      {canManage && (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => startEdit(line)}
                            aria-label={t("detail.edit")}
                            className="min-w-11 md:min-w-0"
                          >
                            <Pencil size={14} />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setPendingDelete(line)}
                            aria-label={t("composition.removeIngredient")}
                            data-testid="maker-composition-delete-line"
                            className="min-w-11 md:min-w-0"
                          >
                            <Trash2 size={14} className="text-red-500" />
                          </Button>
                        </>
                      )}
                    </div>
                    {line.unit_mismatch && <UnitMismatchNote />}
                    {/* What prices the ingredient, or the way to type a
                          price where nothing does. Kept on its own line so
                          a long product name still reads. */}
                    <div className="basis-full flex justify-end">
                      <IngredientPriceEditor
                        templateId={line.child_template_id}
                        stockUomId={line.stock_uom_id ?? null}
                        lineUomId={lineUomId(line)}
                        price={line.typed_unit_price ?? null}
                        source={line.price_source}
                        usedPrice={line.used_unit_price ?? null}
                        canManage={canManage}
                      />
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {canManage && (
        <RecipeIngredientForm
          recipeId={recipe.id}
          outputTemplateId={recipe.output_template_id}
        />
      )}
    </Card>
  );

  return (
    <div className="space-y-4">
      {ingredients}

      <RecipeProcessSteps recipe={recipe} />

      <MoreRecipeSettings recipe={recipe} canManage={canManage} />

      <RemoveIngredientDialog
        recipe={recipe}
        line={pendingDelete}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
