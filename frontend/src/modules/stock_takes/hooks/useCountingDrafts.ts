import { useCallback, useEffect, useRef, useState } from "react";
import type { SetStateAction } from "react";
import type { StockTake } from "@/modules/stock_takes/types/stock-takes";
import type { StockTakeDiscrepancyCode } from "@/modules/stock_takes/discrepancyCodes";
import {
  countedAmount,
  countedText,
} from "@/modules/stock_takes/countingQuantity";
import {
  dropKeptDrafts,
  keepDrafts,
  readKeptDrafts,
  type KeptDraft,
} from "@/modules/stock_takes/keptDrafts";

/** What one row holds in its boxes: a code from the list and the note. */
export interface DraftReason {
  code: StockTakeDiscrepancyCode | "";
  note: string;
}

/** Which fields of a row were edited on this screen and not yet acknowledged. */
export interface DirtyFields {
  quantity?: boolean;
  note?: boolean;
  reason?: boolean;
}

/** Values a successful write gave the server, for one or more fields. */
export interface SavedDraftFields {
  quantity?: number;
  notes?: string;
  reason?: DraftReason;
}

function useRecordState<T>(
  initial: T,
): [T, (action: SetStateAction<T>) => void, { current: T }] {
  const [value, setValue] = useState(initial);
  const ref = useRef(value);
  const set = useCallback((action: SetStateAction<T>) => {
    const next =
      typeof action === "function"
        ? (action as (prev: T) => T)(ref.current)
        : action;
    ref.current = next;
    setValue(next);
  }, []);
  return [value, set, ref];
}

function changedKeys<T>(prev: Record<string, T>, next: Record<string, T>) {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  return [...keys].filter((key) => prev[key] !== next[key]);
}

/** Whether two boxes say the same count, however it is written. */
function sameCount(a: string, b = ""): boolean {
  const amount = countedAmount(a);
  return amount === null ? a.trim() === b.trim() : amount === countedAmount(b);
}

const sameReason = (a: DraftReason, b?: DraftReason): boolean =>
  a.code === (b?.code ?? "") && a.note.trim() === (b?.note ?? "").trim();

/**
 * The counting boxes' drafts; counts and summaries read the server rows. A
 * refetch updates only untouched fields, and only edited fields are unsaved, so
 * another counter's numbers are not overwritten. Counts are kept as text
 * (half-typed "2."); an empty box is no count, not zero. `keepInTab` keeps
 * drafts across a reload; leaving the screen drops them.
 */
export function useCountingDrafts(
  stockTake: StockTake | undefined,
  keepInTab = false,
) {
  const [countedQuantities, setCountedQuantitiesRaw, countedRef] =
    useRecordState<Record<string, string>>({});
  const [notes, setNotesRaw, notesRef] = useRecordState<Record<string, string>>(
    {},
  );
  const [reasons, setReasonsRaw, reasonsRef] = useRecordState<
    Record<string, DraftReason>
  >({});
  const [dirty, setDirty, dirtyRef] = useRecordState<
    Record<string, DirtyFields>
  >({});
  // Rows with an attempted save: the reason field complains only after one.
  const [triedToSave, setTriedToSave] = useRecordState<Record<string, boolean>>(
    {},
  );

  const markDirty = useCallback(
    (itemId: string, field: keyof DirtyFields) => {
      setDirty((prev) => {
        if (prev[itemId]?.[field]) return prev;
        return { ...prev, [itemId]: { ...prev[itemId], [field]: true } };
      });
    },
    [setDirty],
  );

  const setCountedQuantities = useCallback(
    (action: SetStateAction<Record<string, string>>) => {
      const prev = countedRef.current;
      const next =
        typeof action === "function"
          ? (
              action as (prev: Record<string, string>) => Record<string, string>
            )(prev)
          : action;
      const changed = changedKeys(
        Object.fromEntries(
          Object.entries(prev).map(([key, value]) => [key, value ?? ""]),
        ),
        Object.fromEntries(
          Object.entries(next).map(([key, value]) => [key, value ?? ""]),
        ),
      );
      setCountedQuantitiesRaw(next);
      for (const itemId of changed) markDirty(itemId, "quantity");
    },
    [countedRef, setCountedQuantitiesRaw, markDirty],
  );

  const setNotes = useCallback(
    (action: SetStateAction<Record<string, string>>) => {
      const prev = notesRef.current;
      const next =
        typeof action === "function"
          ? (
              action as (prev: Record<string, string>) => Record<string, string>
            )(prev)
          : action;
      const changed = changedKeys(prev, next);
      setNotesRaw(next);
      for (const itemId of changed) markDirty(itemId, "note");
    },
    [notesRef, setNotesRaw, markDirty],
  );

  const setReasons = useCallback(
    (action: SetStateAction<Record<string, DraftReason>>) => {
      const prev = reasonsRef.current;
      const next =
        typeof action === "function"
          ? (
              action as (
                prev: Record<string, DraftReason>,
              ) => Record<string, DraftReason>
            )(prev)
          : action;
      const changed = changedKeys(prev, next);
      setReasonsRaw(next);
      for (const itemId of changed) markDirty(itemId, "reason");
    },
    [reasonsRef, setReasonsRaw, markDirty],
  );

  /** Cleans only fields still holding what was sent; later edits stay dirty. */
  const markRowSaved = useCallback(
    (itemId: string, saved: SavedDraftFields) => {
      setDirty((prev) => {
        const current = prev[itemId];
        if (!current) return prev;
        const next = { ...current };
        let changed = false;
        if (
          saved.quantity !== undefined &&
          current.quantity &&
          countedAmount(countedRef.current[itemId]) === saved.quantity
        ) {
          delete next.quantity;
          changed = true;
        }
        if (
          saved.notes !== undefined &&
          current.note &&
          (notesRef.current[itemId] ?? "") === saved.notes
        ) {
          delete next.note;
          changed = true;
        }
        if (saved.reason !== undefined && current.reason) {
          const reason = reasonsRef.current[itemId] ?? {
            code: "" as const,
            note: "",
          };
          if (
            reason.code === saved.reason.code &&
            reason.note.trim() === saved.reason.note.trim()
          ) {
            delete next.reason;
            changed = true;
          }
        }
        if (!changed) return prev;
        const out = { ...prev };
        if (next.quantity || next.note || next.reason) out[itemId] = next;
        else delete out[itemId];
        return out;
      });
    },
    [countedRef, notesRef, reasonsRef, setDirty],
  );

  const seededRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!stockTake?.items) return;
    if (seededRef.current !== stockTake.id) {
      const initialQuantities: Record<string, string> = {};
      const initialNotes: Record<string, string> = {};
      const initialReasons: Record<string, DraftReason> = {};
      stockTake.items.forEach((item) => {
        if (!item.item_id) return;
        initialQuantities[item.item_id] = countedText(item.counted_quantity);
        if (item.notes) initialNotes[item.item_id] = item.notes;
        if (item.discrepancy_reason_code || item.discrepancy_reason) {
          initialReasons[item.item_id] = {
            code: item.discrepancy_reason_code ?? "",
            note: item.discrepancy_reason ?? "",
          };
        }
      });
      const initialDirty: Record<string, DirtyFields> = {};
      if (keepInTab && stockTake.status === "in_progress") {
        // A kept value the server already holds was saved: restoring it would later
        // overwrite another counter.
        for (const [itemId, kept] of readKeptDrafts(stockTake.id)) {
          const restored: DirtyFields = {};
          if (
            kept.quantity !== undefined &&
            !sameCount(kept.quantity, initialQuantities[itemId])
          ) {
            initialQuantities[itemId] = kept.quantity;
            restored.quantity = true;
          }
          if (
            kept.note !== undefined &&
            kept.note !== (initialNotes[itemId] ?? "")
          ) {
            initialNotes[itemId] = kept.note;
            restored.note = true;
          }
          if (kept.reason && !sameReason(kept.reason, initialReasons[itemId])) {
            initialReasons[itemId] = kept.reason;
            restored.reason = true;
          }
          if (Object.keys(restored).length > 0) initialDirty[itemId] = restored;
        }
      }
      setCountedQuantitiesRaw(initialQuantities);
      setNotesRaw(initialNotes);
      setReasonsRaw(initialReasons);
      setDirty(initialDirty);
      seededRef.current = stockTake.id;
      return;
    }
    setCountedQuantitiesRaw((prev) => {
      const next = { ...prev };
      let changed = false;
      stockTake.items!.forEach((item) => {
        if (!item.item_id) return;
        if (dirtyRef.current[item.item_id]?.quantity) return;
        const value = countedText(item.counted_quantity);
        if (next[item.item_id] !== value) {
          next[item.item_id] = value;
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    setNotesRaw((prev) => {
      const next = { ...prev };
      let changed = false;
      stockTake.items!.forEach((item) => {
        if (!item.item_id) return;
        if (dirtyRef.current[item.item_id]?.note) return;
        const value = item.notes ?? "";
        if ((next[item.item_id] ?? "") !== value) {
          next[item.item_id] = value;
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    setReasonsRaw((prev) => {
      const next = { ...prev };
      let changed = false;
      stockTake.items!.forEach((item) => {
        if (!item.item_id) return;
        if (dirtyRef.current[item.item_id]?.reason) return;
        const hasReason =
          Boolean(item.discrepancy_reason_code) ||
          Boolean(item.discrepancy_reason);
        const value: DraftReason = {
          code: item.discrepancy_reason_code ?? "",
          note: item.discrepancy_reason ?? "",
        };
        const current = next[item.item_id];
        if (hasReason) {
          if (current?.code !== value.code || current?.note !== value.note) {
            next[item.item_id] = value;
            changed = true;
          }
        } else if (current && (current.code || current.note)) {
          delete next[item.item_id];
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [
    stockTake,
    countedRef,
    setCountedQuantitiesRaw,
    setNotesRaw,
    setReasonsRaw,
    dirtyRef,
    setDirty,
    keepInTab,
  ]);

  // Declared after the seeding, which reads what the tab kept.
  const stockTakeId = stockTake?.id;
  useEffect(() => {
    if (!keepInTab || !stockTakeId || seededRef.current !== stockTakeId) return;
    const drafts: Record<string, KeptDraft> = {};
    for (const [itemId, fields] of Object.entries(dirtyRef.current)) {
      drafts[itemId] = {
        quantity: fields.quantity ? countedRef.current[itemId] : undefined,
        note: fields.note ? notesRef.current[itemId] : undefined,
        reason: fields.reason ? reasonsRef.current[itemId] : undefined,
      };
    }
    keepDrafts(stockTakeId, drafts);
  }, [
    keepInTab,
    stockTakeId,
    countedQuantities,
    notes,
    reasons,
    dirty,
    countedRef,
    notesRef,
    reasonsRef,
    dirtyRef,
  ]);
  useEffect(() => {
    if (!keepInTab || !stockTakeId) return;
    return () => dropKeptDrafts(stockTakeId);
  }, [keepInTab, stockTakeId]);

  /**
   * The box's text as typed. The ref updates at once, not only on re-render, so
   * scans answered back to back each add to the previous one.
   */
  const handleQuantityChange = (itemId: string, text: string) => {
    setCountedQuantities((prev) => ({ ...prev, [itemId]: text }));
  };

  /** An empty box for a find the count does not list yet. Nobody's edit. */
  const addEmptyRow = (itemId: string) => {
    setCountedQuantitiesRaw((prev) =>
      prev[itemId] === undefined ? { ...prev, [itemId]: "" } : prev,
    );
  };

  /** Takes such a row away again, unless somebody has typed into it. */
  const dropUntouchedRow = (itemId: string) => {
    if (dirtyRef.current[itemId]) return;
    setCountedQuantitiesRaw((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  /** One more, or one fewer — never below nothing on the shelf. */
  const handleQuantityStep = (itemId: string, delta: number) => {
    // The box's formatter, or binary floats show 3.3499999999999996.
    const next = countedText(
      Math.max(0, (countedAmount(countedRef.current[itemId]) ?? 0) + delta),
    );
    setCountedQuantities((prev) => ({ ...prev, [itemId]: next }));
  };

  /** What the box reads with one more in it, as of now. */
  const oneMoreThan = (itemId: string) =>
    countedText((countedAmount(countedRef.current[itemId]) ?? 0) + 1);

  return {
    countedQuantities,
    addEmptyRow,
    dropUntouchedRow,
    countedRef,
    notes,
    setNotes,
    notesRef,
    reasons,
    setReasons,
    reasonsRef,
    dirty,
    dirtyRef,
    markRowSaved,
    triedToSave,
    setTriedToSave,
    handleQuantityChange,
    handleQuantityStep,
    oneMoreThan,
  };
}
