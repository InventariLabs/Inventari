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
import { weight } from "@/modules/maker/lib/weight";
import { lossFigure } from "@/modules/maker/lib/lossFigure";
import {
  decimalForInput,
  formatDecimalQty,
  formatQuantityValue,
  typedDecimal,
} from "@/utils/formatters";
import type { MakerRecipe } from "@/modules/maker/types/maker";

/**
 * The weight a batch of the recipe is expected to lose in curing, smoking or
 * cooking. Stated, it sets what a batch makes from what it weighs; not
 * stated, the page says the loss the yield implies. "Use the average" on the
 * recipe's runs moves the yield, and the loss with it. A line nothing weighs
 * (a casing by the metre) is left out of that weight, and named; a recipe
 * none of whose lines can be weighed has no loss to state and shows none. A
 * new loss moves what a batch makes; an open draft keeps the amount it was
 * planned at and reads the recipe's ingredients when it closes, so the person
 * is asked first when there are any — as for the yield itself.
 */
export function ExpectedLossEditor({ recipe }: { recipe: MakerRecipe }) {
  const { t } = useTranslation("maker");
  const update = useUpdateMakerRecipe();
  const [draft, setDraft] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null | undefined>(undefined);
  const openDrafts = useOpenDraftsOfRecipe(recipe, draft !== null);
  if (recipe.batch_weight_g == null) return null;

  const stated = recipe.expected_loss_pct;
  const leavesOut = recipe.loss_leaves_out ?? [];
  const shown = stated ?? recipe.implied_loss_pct;
  const percent = (value: string) =>
    formatQuantityValue(formatDecimalQty(value, 1));

  async function save(value: string | null) {
    setAsking(undefined);
    try {
      await update.mutateAsync({
        recipeId: recipe.id,
        data: { expected_loss_pct: value },
      });
      setDraft(null);
      toast.success(t("expectedLoss.saved"));
    } catch (err) {
      toast.error(extractApiError(err, t("expectedLoss.saveFailed")));
    }
  }

  function submit() {
    if (draft === null) return;
    const value = draft.trim() === "" ? null : typedDecimal(draft);
    const number = Number(value);
    if (
      value !== null &&
      (!Number.isFinite(number) || number < 0 || number >= 100)
    ) {
      toast.error(t("expectedLoss.invalid"));
      return;
    }
    if (openDrafts !== 0) setAsking(value);
    else void save(value);
  }

  if (draft === null) {
    let text = t("expectedLoss.none");
    if (stated != null) {
      text = t("expectedLoss.stated", { percent: percent(stated) });
    } else if (shown != null) {
      const figure = lossFigure(shown);
      text = figure.gain
        ? t("expectedLoss.impliedGain", { percent: figure.percent })
        : t("expectedLoss.implied", { percent: figure.percent });
    }
    return (
      <Button
        size="contentSm"
        variant="ghost"
        className="h-7 min-h-touch md:min-h-0 shrink-0"
        onClick={() => setDraft(decimalForInput(stated))}
        aria-label={t("expectedLoss.edit")}
        data-testid="maker-expected-loss-edit"
      >
        <span className="text-xs text-on-muted">{text}</span>
        <Pencil size={12} />
      </Button>
    );
  }

  return (
    <div
      className="flex max-w-full flex-col items-start gap-1"
      data-holds-input
    >
      <div className="flex max-w-full flex-wrap items-center gap-1.5">
        <span className="text-xs text-on-muted">
          {t("processingLoss.label")}
        </span>
        <Input
          wrapperClassName="w-20"
          inputMode="decimal"
          suffix="%"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label={t("processingLoss.label")}
          data-testid="maker-expected-loss-input"
        />
        <Button
          size="icon"
          variant="ghost"
          onClick={submit}
          disabled={update.isPending}
          aria-label={t("common:actions.save")}
          data-testid="maker-expected-loss-save"
        >
          <Check size={16} className="text-accent-600" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          onClick={() => setDraft(null)}
          aria-label={t("common:actions.cancel")}
        >
          <X size={16} />
        </Button>
      </div>
      <p className="text-xs text-on-muted max-w-xs">
        {t("expectedLoss.hint", { weight: weight(t, recipe.batch_weight_g) })}
        {leavesOut.length > 0 &&
          ` ${t("expectedLoss.leavesOut", { names: leavesOut.join(", ") })}`}
      </p>
      <ConfirmDialog
        open={asking !== undefined}
        title={t("composition.yieldConfirm.title")}
        message={openDraftsSentence(t, openDrafts, "keep-plan") ?? ""}
        confirmLabel={t("common:actions.save")}
        onConfirm={() => void save(asking ?? null)}
        onCancel={() => setAsking(undefined)}
      />
    </div>
  );
}
