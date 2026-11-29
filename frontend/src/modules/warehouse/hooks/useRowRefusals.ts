import { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { parseApiValidationErrors } from "@/lib/validationErrors";
import type { ReceiveDraftLine } from "@/modules/warehouse/components/receive/receiveDraft";

/** A typed value of a row, by the name a refusal of it carries. */
const ROW_VALUES = {
  quantity: "quantity",
  held_quantity: "heldQuantity",
  unit_price: "unitPrice",
  tax_rate: "taxRate",
  batch_number: "batchNumber",
} as const;

export type RowValue = (typeof ROW_VALUES)[keyof typeof ROW_VALUES];

/** What the server said about a row's values, and the row as it was sent. */
export interface RowRefusal {
  sent: ReceiveDraftLine;
  messages: Partial<Record<RowValue, string>>;
}

/**
 * What each field of a row wears for the server's refusal: the sentence, and
 * the mark the focus looks for. A field wears both only while it holds the
 * value that was refused.
 */
export function refusedFields(
  refusal: RowRefusal | undefined,
  line: ReceiveDraftLine,
): Record<RowValue, { error?: string; "data-refused"?: string }> {
  const field = (value: RowValue) => {
    const error =
      refusal?.sent[value] === line[value]
        ? refusal?.messages[value]
        : undefined;
    return { error, "data-refused": error };
  };
  return {
    quantity: field("quantity"),
    heldQuantity: field("heldQuantity"),
    unitPrice: field("unitPrice"),
    taxRate: field("taxRate"),
    batchNumber: field("batchNumber"),
  };
}

/**
 * The values of the rows a request was refused for, so each field says its own
 * refusal. `onRefused` answers whether every sentence found a field the sheet
 * shows; otherwise the caller still has to say the refusal itself. The first
 * marked field takes the focus.
 */
export function useRowRefusals(
  lines: ReceiveDraftLine[],
  shows: (value: RowValue) => boolean,
) {
  const [rows, setRows] = useState<ReadonlyMap<string, RowRefusal>>(new Map());
  const clear = useCallback(() => setRows(new Map()), []);

  const onRefused = useCallback(
    (error: unknown) => {
      const detail = axios.isAxiosError(error)
        ? error.response?.data?.detail
        : undefined;
      if (!Array.isArray(detail)) return false;
      const errors = Object.entries(
        parseApiValidationErrors(detail, (index) => lines[index]?.key),
      );
      const marked = new Map<string, RowRefusal>();
      let unmarked = errors.length === 0;
      for (const [path, message] of errors) {
        const [, key, field] = path.split(".");
        const line = lines.find((row) => row.key === key);
        const value = ROW_VALUES[field as keyof typeof ROW_VALUES];
        if (!line || !value || !shows(value)) {
          unmarked = true;
          continue;
        }
        const row = marked.get(line.key) ?? { sent: line, messages: {} };
        row.messages[value] = message;
        marked.set(line.key, row);
      }
      setRows(marked);
      return !unmarked;
    },
    [lines, shows],
  );

  useEffect(() => {
    if (rows.size === 0) return;
    const field = document.querySelector<HTMLElement>("[data-refused]");
    field?.focus();
    field?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [rows]);

  return useMemo(() => ({ rows, clear, onRefused }), [rows, clear, onRefused]);
}
