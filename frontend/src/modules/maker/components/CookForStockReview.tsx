import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { useFormGuard, useHasPermission } from "@/module-sdk";
import { MissingIngredientList } from "@/modules/maker/components/MissingIngredients";
import { newProductOf, stageProduct } from "@/modules/maker/lib/stagedProduct";
import type { MissingAnswer } from "@/modules/maker/api/recipeBridge";
import type { MissingIngredient } from "@/modules/maker/types/maker";

interface CookForStockReviewProps {
  missing: MissingIngredient[];
  /** What the batch makes, which may be a product saved with it. */
  output: { product_template_id: string; name: string; uom_id: string | null };
  /** Some were answered, which leaving the page would lose. */
  answered: boolean;
  submitting: boolean;
  /** Checks an answer with the server and keeps it for the batch. */
  onAnswer: (answer: MissingAnswer) => Promise<void>;
  onCancel: () => void;
  onContinue: () => void;
}

/**
 * What the new production recipe could not carry, shown before a batch is
 * planned from it. Neither exists yet, so the answers are saved with them.
 */
export function CookForStockReview({
  missing,
  output,
  answered,
  submitting,
  onAnswer,
  onCancel,
  onContinue,
}: CookForStockReviewProps) {
  // The sheet speaks in the recipe page's words (see CookForStockModal).
  const { t } = useTranslation("recipes");
  const answer = useMutation({ mutationFn: onAnswer });
  const mayCreateProduct = useHasPermission("items:write");
  useFormGuard(answered, t("cookForStock.title"));
  return (
    <div className="space-y-4" data-testid="cook-for-stock-review">
      <p className="text-sm text-on-secondary">
        {t("cookForStock.missingIntro")}
      </p>
      <MissingIngredientList
        missing={missing}
        outputTemplateId={
          newProductOf(output) ? null : output.product_template_id
        }
        canManage
        stacked
        answers={{
          saving: answer.isPending || submitting,
          link: (missingId, line, product, outcome) => {
            const created = newProductOf(product);
            answer.mutate(
              {
                missing_id: missingId,
                line: created
                  ? { ...line, child_template_id: null, new_product: created }
                  : line,
              },
              outcome,
            );
          },
          remove: (missingId, outcome) =>
            answer.mutate({ missing_id: missingId, line: null }, outcome),
          createProduct: mayCreateProduct ? stageProduct : null,
        }}
      />
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="ghost" onClick={onCancel}>
          {t("common:actions.cancel")}
        </Button>
        <Button
          onClick={onContinue}
          disabled={answer.isPending || submitting}
          data-testid="cook-for-stock-continue"
        >
          {submitting ? t("cookForStock.submitting") : t("cookForStock.submit")}
        </Button>
      </div>
    </div>
  );
}
