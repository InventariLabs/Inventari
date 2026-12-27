import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import {
  openDraftsSentence,
  useOpenDraftsOfRecipe,
} from "@/modules/maker/hooks/useOpenDraftsOfRecipe";
import { useUpdateMakerRecipe } from "@/modules/maker/hooks/useRecipes";
import { decimalForInput, typedDecimal } from "@/utils/formatters";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { ExpectedLossEditor } from "@/modules/maker/components/ExpectedLossEditor";
import { plannedYieldQty } from "@/modules/maker/lib/plannedYield";
import type { MakerRecipe } from "@/modules/maker/types/maker";

interface BatchYieldEditorProps {
  recipe: MakerRecipe;
}

// The yield read-out with its inline editor, and the loss that goes with it.
export function BatchYieldEditor({ recipe }: BatchYieldEditorProps) {
  const { t } = useTranslation("maker");
  const updateRecipe = useUpdateMakerRecipe();
  // null = not editing; otherwise the draft yield value.
  const [yieldDraft, setYieldDraft] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // A new yield leaves an open draft's planned amount where it is, while the
  // ingredients it takes are read from the BOM when it closes. The person is
  // asked first, with the count, and told which of the two moves.
  const openDrafts = useOpenDraftsOfRecipe(recipe, yieldDraft !== null);

  // The server names the unit: the BOM's own, or its product's when the BOM
  // stores none — looking up batch_yield_uom_id alone left the second case,
  // the common one, as a bare number. The figure is the one a run plans at.
  const yieldText = formatQuantityLocalized(
    t,
    plannedYieldQty(recipe.batch_yield_qty),
    recipe.batch_yield_uom_symbol,
  );

  function askOrSaveYield() {
    if (yieldDraft === null) return;
    const value = typedDecimal(yieldDraft);
    if (value === "" || Number.isNaN(Number(value)) || Number(value) <= 0) {
      // Closing the field on an invalid value looked exactly like a save: the
      // old number came back and nothing said why. Keep the field open and say it.
      toast.error(t("composition.errors.yieldInvalid"));
      return;
    }
    if (openDrafts !== 0) setConfirming(true);
    else void saveYield();
  }

  async function saveYield() {
    if (yieldDraft === null) return;
    const value = typedDecimal(yieldDraft);
    setConfirming(false);
    try {
      await updateRecipe.mutateAsync({
        recipeId: recipe.id,
        data: { batch_yield_qty: value },
      });
      setYieldDraft(null);
      toast.success(t("detail.yieldSaved"));
    } catch (err) {
      toast.error(extractApiError(err, t("detail.yieldSaveFailed")));
    }
  }

  const field =
    yieldDraft === null ? (
      <div className="flex flex-col items-start gap-1">
        <Button
          size="contentSm"
          variant="ghost"
          className="h-7 min-h-touch md:min-h-0 shrink-0"
          onClick={() =>
            setYieldDraft(decimalForInput(recipe.batch_yield_qty, 4))
          }
          aria-label={t("composition.batchYieldEdit")}
          data-testid="maker-yield-edit"
        >
          <span className="text-xs text-on-muted">
            {t("composition.batchYield", { qty: yieldText })}
          </span>
          <Pencil size={12} />
        </Button>
      </div>
    ) : (
      <div
        className="flex max-w-full flex-col items-start gap-1"
        data-holds-input
      >
        <div className="flex max-w-full flex-wrap items-center gap-1.5">
          <span className="text-xs text-on-muted">
            {t("composition.batchYieldLabel")}
          </span>
          <Input
            wrapperClassName="w-20"
            inputMode="decimal"
            value={yieldDraft}
            onChange={(e) => setYieldDraft(e.target.value)}
            aria-label={t("composition.batchYieldLabel")}
            data-testid="maker-yield-input"
          />
          <Button
            size="icon"
            variant="ghost"
            onClick={askOrSaveYield}
            disabled={updateRecipe.isPending}
            aria-label={t("common:actions.save")}
            data-testid="maker-yield-save"
          >
            <Check size={16} className="text-accent-600" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            onClick={() => setYieldDraft(null)}
            aria-label={t("common:actions.cancel")}
          >
            <X size={16} />
          </Button>
        </div>
        <p className="text-xs text-on-muted max-w-xs">
          {t("composition.batchYieldHint")}
        </p>
      </div>
    );

  return (
    <>
      <div className="flex max-w-full flex-col items-start gap-1">
        {field}
        {yieldDraft === null && <ExpectedLossEditor recipe={recipe} />}
      </div>
      <ConfirmDialog
        open={confirming}
        title={t("composition.yieldConfirm.title")}
        message={openDraftsSentence(t, openDrafts, "keep-plan") ?? ""}
        confirmLabel={t("common:actions.save")}
        onConfirm={() => void saveYield()}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
