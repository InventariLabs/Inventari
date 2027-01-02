import { keepPreviousData } from "@tanstack/react-query";

import { useModuleQuery } from "@/module-sdk";

import { salesApi, type LineInput } from "../api/sales";
import {
  lineTouched,
  payloadOf,
  quotedLine,
  type LineDraft,
} from "../lib/lines";
import { queryKeys } from "../queryKeys";

interface SentLine {
  key: number;
  line: LineInput;
}

/** The lines as a save would send them, less the promises, which price nothing. */
function sentLines(lines: LineDraft[], currency?: string): SentLine[] {
  return lines.flatMap((draft) => {
    const line = payloadOf({ ...draft, promise: undefined }, currency);
    return line ? [{ key: draft.key, line }] : [];
  });
}

/** What the server would save those lines with; no order is stored. */
function useOrderPreview(
  partnerId: string,
  currency: string | undefined,
  sent: SentLine[],
) {
  return useModuleQuery("sales", {
    queryKey: queryKeys.sales.preview(partnerId, currency ?? "", sent),
    queryFn: async () => ({
      partnerId,
      currency,
      sent,
      answer: await salesApi.previewOrder({
        partner_id: partnerId || null,
        currency: currency ?? null,
        lines: sent.map((entry) => entry.line),
      }),
    }),
    placeholderData: keepPreviousData,
    extraEnabled: sent.length > 0,
  });
}

/**
 * The lines with each product priced for its own quantity. The picker names the price of
 * one piece, which is not what a price list's step gives for more.
 */
export function usePricedLines(
  lines: LineDraft[],
  partnerId: string,
  currency?: string,
): { lines: LineDraft[]; failed: boolean } {
  const untyped = lines
    .filter((line) => line.kind === "product")
    .map((line) => ({ ...line, unitPrice: "" }));
  const preview = useOrderPreview(
    partnerId,
    currency,
    sentLines(untyped, currency),
  );
  const { data } = preview;
  // While a new quantity is being priced the line keeps its last answer; another
  // customer's, currency's or product's is never shown.
  const current =
    data && data.partnerId === partnerId && data.currency === currency
      ? data
      : null;
  return {
    lines: lines.map((line) => {
      const at = current
        ? current.sent.findIndex(
            (entry) =>
              entry.key === line.key &&
              entry.line.product_template_id === line.product?.id,
          )
        : -1;
      return current && at >= 0
        ? quotedLine(line, current.answer.lines[at], currency)
        : line;
    }),
    failed: preview.isError,
  };
}

/**
 * What the order would come to. No total while a line lacks a product, a quantity or a
 * price: a part of it would be quoted as the whole.
 */
export function useOrderTotals(
  lines: LineDraft[],
  partnerId: string,
  currency?: string,
) {
  const sent = sentLines(lines, currency);
  const preview = useOrderPreview(partnerId, currency, sent);
  const answer = preview.isPlaceholderData ? undefined : preview.data?.answer;
  const whole =
    sent.length > 0 &&
    sent.length === lines.filter(lineTouched).length &&
    answer?.lines.every((line) => line.line_gross !== null);
  return { data: whole ? answer : undefined, failed: preview.isError };
}
