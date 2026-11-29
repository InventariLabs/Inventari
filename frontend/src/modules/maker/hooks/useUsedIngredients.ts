import { useEffect, useState } from "react";
import {
  usedAmounts,
  usedDifferences,
  usedInvalid,
  usedPayload,
  type UsedRow,
  type UsedValues,
} from "@/modules/maker/lib/usedIngredients";
import type { ConsumptionRule } from "@/modules/maker/types/maker";

/**
 * What each ingredient of a closing run really used, as the person types it.
 *
 * Every field starts at what the run takes; only a field that ends up
 * different is sent. The recipe's rule decides what a difference does:
 * `ALLOW` takes it, `WARN` holds the dialog's confirm button until the person
 * ticks the box for those very differences (typing another number asks
 * again), `BLOCK` offers no field to change.
 */
export function useUsedIngredients(
  rows: UsedRow[],
  rule: ConsumptionRule | null | undefined,
) {
  const [values, setValues] = useState<UsedValues>({});
  const [acknowledged, setAcknowledged] = useState("");
  // Another run, or the same run asked again, starts from what it takes.
  const rowsKey = rows.map((row) => `${row.templateId}:${row.taken}`).join("|");
  useEffect(() => {
    setValues({});
    setAcknowledged("");
  }, [rowsKey]);

  const effectiveRule: ConsumptionRule = rule ?? "WARN";
  const editable = effectiveRule !== "BLOCK";
  const differences = editable ? usedDifferences(rows, values) : [];
  const differencesKey = differences
    .map(({ row, used }) => `${row.templateId}:${used}`)
    .join("|");
  const warns = effectiveRule === "WARN" && differences.length > 0;
  const confirmed = warns && acknowledged === differencesKey;

  return {
    rows,
    rule: effectiveRule,
    values,
    setValue(templateId: string, value: string) {
      setValues((current) => ({ ...current, [templateId]: value }));
    },
    /** Every field back at what the run takes — a dialog opened afresh. */
    reset() {
      setValues({});
      setAcknowledged("");
    },
    differences,
    invalid: editable && usedInvalid(rows, values),
    payload: editable ? usedPayload(rows, values) : [],
    /** Ingredient → what the run takes of it, where that was changed. */
    amounts: editable ? usedAmounts(rows, values) : {},
    acknowledged: confirmed,
    acknowledge(yes: boolean) {
      setAcknowledged(yes ? differencesKey : "");
    },
    /** True while a difference waits for the person's yes. */
    blocked: warns && !confirmed,
    /** What the closing tells the server: the differences were confirmed. */
    confirmDifference: confirmed,
  };
}

export type UsedIngredients = ReturnType<typeof useUsedIngredients>;
