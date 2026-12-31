import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Input } from "@/components/ui/Input";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityLocale, typedDecimal } from "@/utils/formatters";
import type { BatchGrams } from "@/modules/maker/lib/draftIngredient";

interface NewRecipeYieldProps {
  /** A weighed batch is asked what it loses; any other, what it makes. */
  asksLoss: boolean;
  loss: string;
  onLoss: (value: string) => void;
  made: string;
  onMade: (value: string) => void;
  error?: string;
  unitSymbol: string;
  batch: BatchGrams;
}

function weight(t: TFunction<"maker">, grams: number): string {
  const [amount, symbol] = grams >= 1000 ? [grams / 1000, "kg"] : [grams, "g"];
  // A figure and its unit stay on one line.
  return `${formatQuantityLocale(amount, 2)}\u00a0${unitLabel(t, symbol)}`;
}

/** What goes in and, at the typed loss, what comes out of it. */
function outcome(
  t: TFunction<"maker">,
  loss: string,
  { grams, unweighed }: BatchGrams,
): string | null {
  const share = 1 - Number(typedDecimal(loss)) / 100;
  if (loss.trim() === "" || !grams || !(share > 0 && share <= 1)) return null;
  const sentence = t("newRecipe.lossOutOf", {
    in: weight(t, grams),
    out: weight(t, grams * share),
  });
  if (unweighed.length === 0) return sentence;
  const names = unweighed.join(", ");
  return `${sentence} ${t("expectedLoss.leavesOut", { names })}`;
}

/**
 * The last line of the card: the optional processing loss of a weighed batch,
 * or how much one batch makes, asked outright.
 */
export function NewRecipeYield({
  asksLoss,
  loss,
  onLoss,
  made,
  onMade,
  error,
  unitSymbol,
  batch,
}: NewRecipeYieldProps) {
  const { t } = useTranslation("maker");
  const id = useId();
  const errorId = `${id}-error`;
  const label = asksLoss
    ? t("processingLoss.label")
    : t("newRecipe.piecesLabel");
  const result = asksLoss ? outcome(t, loss, batch) : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 lg:justify-start">
      <label htmlFor={id} className="block text-sm text-on">
        {label}
      </label>
      <Input
        id={id}
        inputMode="decimal"
        value={asksLoss ? loss : made}
        onChange={(e) => (asksLoss ? onLoss : onMade)(e.target.value)}
        suffix={asksLoss ? "%" : unitLabel(t, unitSymbol)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        wrapperClassName="w-40 shrink-0"
        data-testid={
          asksLoss ? "maker-new-recipe-loss" : "maker-new-recipe-pieces"
        }
      />
      {error && (
        <p id={errorId} role="alert" className="w-full text-xs text-red-600">
          {error}
        </p>
      )}
      <p className="w-full text-sm text-on-muted lg:w-auto">
        {result && (
          <span
            className="block text-on lg:mr-4 lg:inline"
            data-testid="maker-new-recipe-outcome"
          >
            {result}
          </span>
        )}
        {asksLoss ? t("newRecipe.lossLater") : t("newRecipe.piecesHint")}
      </p>
    </div>
  );
}
