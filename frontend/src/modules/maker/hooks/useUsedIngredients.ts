import { useState } from "react";
import { textInUnit, type TypedQty } from "@/modules/maker/lib/typedQty";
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
 * What each ingredient of a closing run really used. Every field starts at what
 * the run takes, and only a field that ends up different is sent. What was typed
 * stands until it is taken back, whatever the run comes to take. The recipe's
 * rule decides what a difference does: `ALLOW` takes it, `WARN` holds the
 * confirm button until the person ticks the box for those very differences
 * (another number, or a run of another size, asks again), `BLOCK` offers no field.
 */
export function useUsedIngredients(
  rows: UsedRow[],
  rule: ConsumptionRule | null | undefined,
) {
  const [typed, setTyped] = useState<Record<string, TypedQty>>({});
  const [acknowledged, setAcknowledged] = useState("");
  // A row counts in grams or in kilograms by its size, so what was typed is
  // read in the unit the row has now.
  const values: UsedValues = {};
  for (const row of rows) {
    const entry = typed[row.templateId];
    const text = entry ? textInUnit(entry, row.unit) : null;
    if (text !== null) values[row.templateId] = text;
  }

  const effectiveRule: ConsumptionRule = rule ?? "WARN";
  const editable = effectiveRule !== "BLOCK";
  const differences = editable ? usedDifferences(rows, values) : [];
  const differencesKey = differences
    .map(({ row, used }) => `${row.templateId}:${used}:${row.taken}`)
    .join("|");
  const warns = effectiveRule === "WARN" && differences.length > 0;
  const confirmed = warns && acknowledged === differencesKey;

  return {
    rows,
    rule: effectiveRule,
    values,
    setValue(templateId: string, text: string) {
      const row = rows.find((each) => each.templateId === templateId);
      setTyped((now) => ({
        ...now,
        [templateId]: { text, unit: row?.unit ?? null },
      }));
    },
    /** What was typed, by ingredient, in the unit it was typed in. */
    typed,
    /** Take over quantities typed elsewhere; null lets a line follow the run. */
    carry(lines: Record<string, TypedQty | null>) {
      setTyped((now) => {
        const next = { ...now };
        for (const [templateId, entry] of Object.entries(lines)) {
          if (entry) next[templateId] = entry;
          else delete next[templateId];
        }
        return next;
      });
    },
    /** Every field back at what the run takes, for a dialog opened afresh. */
    reset() {
      setTyped({});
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
