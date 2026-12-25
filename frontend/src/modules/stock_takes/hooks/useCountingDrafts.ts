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
 * What the reader has typed, and how it is kept in step with the server.
 *
 * The boxes on a counting card are draft state: a number, a note and a
 * reason that have not reached the stock take yet. Everything that counts,
 * filters or summarises reads the stock take's own rows instead — this hook
 * owns only the other half.
 *
 * Seeding runs once per stock take. A background refetch must not overwrite
 * an edit in progress, so it only updates fields the reader has not touched:
 * the alternative is a count typed on a slow connection disappearing under
 * the answer to a request made before it. Fields nobody edited follow the
 * server, so a row another counter changed does not keep a stale number on
 * screen.
 *
 * A field counts as unsaved only when it was edited here. A row nobody
 * touched whose server value changed behind this screen is not this
 * person's pending save, and must not be written back over the other
 * counter's number.
 *
 * A count is kept as the text somebody typed, not as a number. Half of "2.1"
 * is "2.", and a box that reads itself back through a number puts "2" where
 * the dot was — which is how a weighed row lost its decimals before anything
 * was sent. Everything that adds, compares or posts reads the number out of
 * the text with `countedAmount`; an empty box is no count at all, which is a
 * different answer from a count of none.
 *
 * With `keepInTab` the unsaved fields also outlive a reload of the page. They
 * are dropped when the screen is left, where its guard has asked about them.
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
  // Which rows have had a save attempted — the reason field says what is
  // missing only once somebody has tried, the way every form here does.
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

  /** A successful save acknowledges the fields whose draft still holds what
   * was sent; a change made while the request was out stays dirty. */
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
        // A field the server already holds as it was typed was saved before
        // the page went away: kept as an edit, it would later be written back
        // over another counter's number.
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

  /** What the box now holds, exactly as it was typed. A scan is answered
   * after a round trip, and the render its handler was made in may already be
   * a count behind; the ref updates with the box, not only on re-render, so
   * two scans answered back to back each add to what the previous one left. */
  const handleQuantityChange = (itemId: string, text: string) => {
    setCountedQuantities((prev) => ({ ...prev, [itemId]: text }));
  };

  /** One more, or one fewer — never below nothing on the shelf. */
  const handleQuantityStep = (itemId: string, delta: number) => {
    // Through the same formatter the box uses everywhere else: 4.35 less
    // one step is 3.3499999999999996 in binary floating point, and the
    // number a person reads back off the shelf must not say that.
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
    setCountedQuantities,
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
