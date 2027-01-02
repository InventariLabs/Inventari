import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { queryKeys } from "@/hooks/queries/keys";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import {
  planBatchFromCulinary,
  type BatchFromCulinary,
  type MissingAnswer,
} from "../api/recipeBridge";
import { parseShortageError } from "../lib/shortageError";
import type { MissingIngredient } from "../types/maker";

/** The batch as the sheet describes it, without what is confirmed on the way. */
export type BatchRequest = Omit<
  BatchFromCulinary,
  "missing_answers" | "confirm_missing" | "run"
> & { run: Omit<BatchFromCulinary["run"], "confirm_shortage"> };

/** The ingredients still missing, and the answers the batch is saved with. */
interface Review {
  missing: MissingIngredient[];
  answers: MissingAnswer[];
}

/** The ingredient was answered elsewhere, or the kitchen recipe was edited. */
function isStaleAnswer(err: unknown): boolean {
  return extractApiErrorCode(err) === "MAKER_MISSING_INGREDIENT_NOT_FOUND";
}

/**
 * Plans the batch "Cook for stock" describes, through what the server asks on
 * the way: the missing ingredients first, then a shortage. The answers stay
 * here and go with each request, because the server keeps nothing until the
 * batch is planned. `batch` is null while the sheet is incomplete.
 */
export function useBatchPlan(
  batch: BatchRequest | null,
  onPlanned: (orderId: string) => void,
) {
  const { t } = useTranslation("recipes");
  const queryClient = useQueryClient();
  const [submitting, setSubmitting] = useState(false);
  const [shortage, setShortage] = useState<ReturnType<
    typeof parseShortageError
  > | null>(null);
  // Set once the server names ingredients the recipe cannot carry: they are
  // read before a batch is planned without them.
  const [review, setReview] = useState<Review | null>(null);
  // Counts the sheets closed: an answer to a closed one opens no review.
  const closed = useRef(0);

  const clear = () => {
    closed.current += 1;
    setShortage(null);
    setReview(null);
  };

  const send = async (
    answers: MissingAnswer[],
    confirmed: { missing: boolean; shortage: boolean },
  ) => {
    if (!batch) return;
    const sheet = closed.current;
    const outcome = await planBatchFromCulinary({
      ...batch,
      missing_answers: answers,
      confirm_missing: confirmed.missing,
      run: { ...batch.run, confirm_shortage: confirmed.shortage },
    });
    if (outcome.orderId === null) {
      if (sheet === closed.current) {
        setReview({ missing: outcome.missing, answers });
      }
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: queryKeys.productTemplates.count,
    });
    // The pair has a BOM now, so a cached "no BOM yet" must not answer the next
    // sheet.
    void queryClient.invalidateQueries({
      queryKey: queryKeys.maker.recipesAll,
    });
    onPlanned(outcome.orderId);
  };

  const restartReview = (err: unknown) => {
    setReview(null);
    toast.error(extractApiError(err, t("cookForStock.error")));
  };

  const plan = async (confirmShortage = false) => {
    setShortage(null);
    setSubmitting(true);
    try {
      await send(review?.answers ?? [], {
        missing: review !== null,
        shortage: confirmShortage,
      });
    } catch (err) {
      const shortageError = parseShortageError(err);
      if (shortageError) setShortage(shortageError);
      else if (isStaleAnswer(err)) restartReview(err);
      else toast.error(extractApiError(err, t("cookForStock.error")));
    } finally {
      setSubmitting(false);
    }
  };

  // Not confirmed, so the server checks the answer and says what is left.
  const answer = async (given: MissingAnswer) => {
    try {
      await send([...(review?.answers ?? []), given], {
        missing: false,
        shortage: false,
      });
    } catch (err) {
      if (isStaleAnswer(err)) restartReview(err);
      throw err;
    }
  };

  return {
    ready: batch !== null && !submitting,
    submitting,
    review,
    shortage,
    plan,
    answer,
    clear,
    dismissShortage: () => setShortage(null),
  };
}
