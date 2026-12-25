import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { AddRow, LineRow, RecordFrame } from "@/module-sdk";
import { useCanWrite } from "@/hooks/useCanWrite";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { ProductDefinitionSheet } from "@/modules/shared/components/ProductDefinitionSheet";
import { IngredientPriceEditor } from "@/modules/maker/components/IngredientPriceEditor";
import { LineClassNote } from "@/modules/maker/components/LineClassNote";
import { RecipeIngredientForm } from "@/modules/maker/components/RecipeIngredientForm";
import { UnitMismatchNote } from "@/modules/maker/components/UnitMismatchNote";
import { YieldLossNote } from "@/modules/maker/components/YieldLossNote";
import type { BomLine, MakerRecipe } from "@/modules/maker/types/maker";

interface PhoneIngredientsProps {
  recipe: MakerRecipe;
  canManage: boolean;
  /** The unit the line is written in, for a price per that unit. */
  lineUomId: (line: BomLine) => string | null;
  /** The editor of the line being edited, or null for every other line. */
  editorOf: (line: BomLine) => ReactNode;
  onEdit: (line: BomLine) => void;
  onDelete: (line: BomLine) => void;
  /** What an empty recipe says in place of its lines. */
  intro: ReactNode;
}

/**
 * The ingredients on a phone: a row each, opened for its edit and remove, and
 * the way to add one as the last row.
 */
export function PhoneIngredients({
  recipe,
  canManage,
  lineUomId,
  editorOf,
  onEdit,
  onDelete,
  intro,
}: PhoneIngredientsProps) {
  const { t } = useTranslation("maker");
  const lines = recipe.lines ?? [];
  // An empty recipe arrives with the form open: there is nothing else to do.
  const [adding, setAdding] = useState(lines.length === 0);

  return (
    <RecordFrame
      title={t("composition.ingredientsTitle")}
      aside={t("composition.perBatchShort")}
    >
      {lines.length === 0
        ? intro
        : lines.map((line) => (
            <IngredientRow
              key={line.id}
              line={line}
              lines={lines}
              canManage={canManage}
              lineUomId={lineUomId(line)}
              editor={editorOf(line)}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          ))}
      {canManage &&
        (adding ? (
          <div className="py-3">
            <RecipeIngredientForm
              recipeId={recipe.id}
              outputTemplateId={recipe.output_template_id}
              className="border-t-0 pt-0"
            />
          </div>
        ) : (
          <AddRow
            label={t("composition.addIngredient")}
            onClick={() => setAdding(true)}
            testId="maker-composition-add-row"
          />
        ))}
    </RecordFrame>
  );
}

function IngredientRow({
  line,
  lines,
  canManage,
  lineUomId,
  editor,
  onEdit,
  onDelete,
}: {
  line: BomLine;
  lines: BomLine[];
  canManage: boolean;
  lineUomId: string | null;
  editor: ReactNode;
  onEdit: (line: BomLine) => void;
  onDelete: (line: BomLine) => void;
}) {
  const { t } = useTranslation("maker");
  const canEditProduct = useCanWrite("items");
  const [productOpen, setProductOpen] = useState(false);
  const name = line.child_template_name ?? line.child_template_id;
  const price = {
    templateId: line.child_template_id,
    stockUomId: line.stock_uom_id ?? null,
    lineUomId,
    price: line.typed_unit_price ?? null,
    source: line.price_source,
    usedPrice: line.used_unit_price ?? null,
    canManage,
  };
  const unpriced =
    price.price === null &&
    (!line.price_source || line.price_source === "unknown");

  return (
    <>
      <LineRow
        testId="maker-ingredient-row"
        name={name}
        lead={
          line.child_template_image_url && (
            <img
              src={line.child_template_image_url}
              alt=""
              className="h-8 w-8 shrink-0 rounded object-cover"
            />
          )
        }
        detail={
          <span className="flex flex-col items-start gap-1">
            {unpriced ? (
              <span>{t("composition.noPrice")}</span>
            ) : (
              <IngredientPriceEditor {...price} part="figures" />
            )}
            <LineClassNote line={line} lines={lines} />
            {line.unit_mismatch && <UnitMismatchNote />}
          </span>
        }
        amount={formatQuantityLocalized(t, line.qty_per_batch, line.unit)}
        amountDetail={
          Number(line.yield_loss_pct) ? (
            <YieldLossNote pct={line.yield_loss_pct} />
          ) : null
        }
      >
        {(canManage || canEditProduct) && (
          <>
            {editor ?? (
              <div className="flex flex-wrap items-center gap-2">
                {canManage && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onEdit(line)}
                    leftIcon={<Pencil size={14} />}
                  >
                    {t("detail.edit")}
                  </Button>
                )}
                {canEditProduct && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setProductOpen(true)}
                    aria-label={t("common:productDefinition.edit", { name })}
                  >
                    {t("common:productDefinition.title")}
                  </Button>
                )}
                <IngredientPriceEditor {...price} part="edit" />
                {canManage && (
                  <Button
                    size="sm"
                    variant="ghostDanger"
                    onClick={() => onDelete(line)}
                    leftIcon={<Trash2 size={14} />}
                    data-testid="maker-composition-delete-line"
                    className="ml-auto"
                  >
                    {t("composition.removeIngredient")}
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </LineRow>
      {productOpen && (
        <ProductDefinitionSheet
          templateId={line.child_template_id}
          onClose={() => setProductOpen(false)}
        />
      )}
    </>
  );
}
