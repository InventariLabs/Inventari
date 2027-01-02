import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMakerSettings } from "@/modules/maker/hooks/useRecipes";

/**
 * Which cost the result is taken from: what the batch came to, what the latest
 * batch came to (a recipe's row), or what today's prices plan.
 */
type ResultBasis = "made" | "lastBatch" | "planned";

export interface ResultTerms {
  label: string;
  definition: string;
  /** The definition of a whole batch's result, at the price of one unit. */
  ofBatch: (price: string) => string;
}

/**
 * The name of production's result and the line that says what it is. The number
 * is always the reference price minus the cost to make; the organization's
 * reference direction decides whether that price is a sale price (margin) or a
 * shop price (savings).
 */
export function resultTerms(
  t: TFunction<"maker">,
  direction: string | null | undefined,
  basis: ResultBasis = "made",
): ResultTerms {
  // Margin is a new organization's direction, so it is also the word shown
  // before the server has answered.
  return direction === "SAVINGS"
    ? {
        label: t("result.savings.label"),
        definition: {
          made: t("result.savings.definition"),
          lastBatch: t("result.savings.definitionLastBatch"),
          planned: t("result.savings.definitionPlanned"),
        }[basis],
        ofBatch: (price) => t("result.savings.definitionOfBatch", { price }),
      }
    : {
        label: t("result.margin.label"),
        definition: {
          made: t("result.margin.definition"),
          lastBatch: t("result.margin.definitionLastBatch"),
          planned: t("result.margin.definitionPlanned"),
        }[basis],
        ofBatch: (price) => t("result.margin.definitionOfBatch", { price }),
      };
}

/** `resultTerms` for screens whose rows do not carry the direction. */
export function useResultTerms(): ResultTerms {
  const { t } = useTranslation("maker");
  const { data: settings } = useMakerSettings();
  return resultTerms(t, settings?.reference_direction);
}
