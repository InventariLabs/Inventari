import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { FoldRow, PHONE_QUERY, RecordFrame, useMediaQuery } from "@/module-sdk";
import { useRecipeYields } from "@/modules/maker/hooks/useEstimate";
import { useUpdateMakerRecipe } from "@/modules/maker/hooks/useRecipes";
import { formatDecimalQty } from "@/utils/formatters";
import { formatDate } from "@/utils/helpers";
import type { RunIngredient } from "@/modules/maker/types/maker";

/**
 * What the recipe's recent runs from ingredients actually gave, their average,
 * and the way to make that average the recipe's yield. Absent until a run of
 * this recipe was started from its ingredients and closed.
 */
export function RecipeYieldsCard({
  recipeId,
  canManage,
}: {
  recipeId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation("maker");
  const { data, isError, error, refetch } = useRecipeYields(recipeId);
  const update = useUpdateMakerRecipe();
  const [asking, setAsking] = useState(false);
  const isPhone = useMediaQuery(PHONE_QUERY);
  if (isError) {
    return <InlineQueryError error={error} onRetry={() => void refetch()} />;
  }
  const average = data?.average_yield_qty;
  if (!data || average == null) return null;

  const unit = data.output_uom_symbol;
  // Two places say a measured yield; the recipe keeps four.
  const quantity = (qty: string) =>
    formatQuantityLocalized(t, formatDecimalQty(qty, 2), unit);
  const wentIn = (ingredients: RunIngredient[]) =>
    ingredients
      .map(
        (each) =>
          `${each.name ?? t("create.needs.unnamed")} ${formatQuantityLocalized(t, each.qty, each.uom_symbol)}`,
      )
      .join(", ");
  const differs = Number(average) !== Number(data.batch_yield_qty);

  async function adopt() {
    await update.mutateAsync({
      recipeId,
      data: { batch_yield_qty: average },
    });
    setAsking(false);
    toast.success(t("detail.yieldSaved"));
  }

  const summary = t("yields.average", {
    qty: quantity(average),
    current: quantity(data.batch_yield_qty),
  });
  const adoptButton = canManage && differs && (
    <Button
      variant="outline"
      size="sm"
      onClick={() => setAsking(true)}
      data-testid="maker-yields-adopt"
    >
      {t("yields.adopt")}
    </Button>
  );
  const runs = (
    <ul className="divide-y divide-border">
      {(data.runs ?? []).map((run) => (
        <li
          key={run.order_id}
          className="py-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-1 text-sm"
        >
          <div className="min-w-0 flex-1">
            <Link
              to={`/maker/production/${run.order_id}`}
              className="text-on underline-offset-2 hover:underline"
            >
              {run.day ? formatDate(run.day) : (run.number ?? "—")}
            </Link>
            <p className="text-xs text-on-secondary break-words">
              {t("yields.wentIn", {
                ingredients: wentIn(run.ingredients ?? []),
              })}
            </p>
          </div>
          <div className="text-right">
            <p className="text-on">
              {t("yields.cameOut", { qty: quantity(run.actual_qty) })}
            </p>
            <p className="text-xs text-on-secondary">
              {t("fromIngredients.perBatch", {
                qty: quantity(run.yield_qty),
              })}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
  const confirm = (
    <ConfirmDialog
      open={asking}
      title={t("yields.confirmTitle")}
      message={t("yields.confirmMessage", {
        from: quantity(data.batch_yield_qty),
        to: quantity(average),
      })}
      confirmLabel={t("yields.adopt")}
      cancelLabel={t("create.cancel")}
      variant="default"
      errorFallback={t("detail.yieldSaveFailed")}
      onConfirm={adopt}
      onCancel={() => setAsking(false)}
    />
  );

  if (isPhone) {
    return (
      <RecordFrame data-testid="maker-recipe-yields">
        <FoldRow title={t("yields.title")} hint={summary}>
          {adoptButton}
          {runs}
        </FoldRow>
        {confirm}
      </RecordFrame>
    );
  }

  return (
    <Card className="p-4 space-y-3" data-testid="maker-recipe-yields">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-on">{t("yields.title")}</h2>
          <p className="text-sm text-on-secondary">{summary}</p>
        </div>
        {adoptButton}
      </div>
      {runs}
      {confirm}
    </Card>
  );
}
