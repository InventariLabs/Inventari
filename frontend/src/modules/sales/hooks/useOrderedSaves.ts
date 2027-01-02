import { useCallback, useReducer, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { extractApiError } from "@/module-sdk";

import type { LineUpdate, Order, OrderUpdate } from "../api/sales";
import { queryKeys } from "../queryKeys";
import { useUpdateLine, useUpdateOrder } from "./useSales";

/** One field being stored: of the order itself, or of one of its lines. */
export type OrderChange =
  | { header: Omit<OrderUpdate, "version"> }
  | { lineId: string; line: Omit<LineUpdate, "version"> };

interface BoxSave {
  change: OrderChange;
  state: "sending" | "failed" | "saved";
  /** The order's version once stored; the order read since then shows the value. */
  version?: number;
}

const sameChange = (a: OrderChange, b: OrderChange) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Saves of one order made field by field, one after the other. Each names the version
 * the one before it left. A box keeps what was typed until the order shows it, and what
 * follows the last save (confirming) first sends again what was refused, so an order is
 * never confirmed on a figure other than the one in the box. A box whose text cannot be
 * read is never stored, so it holds what follows until it is corrected.
 */
export function useOrderedSaves(order: Order) {
  const { t } = useTranslation("common");
  const queryClient = useQueryClient();
  const { mutateAsync: updateOrder } = useUpdateOrder();
  const { mutateAsync: updateLine } = useUpdateLine();
  const id = order.id;
  const latest = useRef(order);
  latest.current = order;
  const version = useRef(order.version);
  version.current = Math.max(version.current, order.version);
  const tail = useRef(Promise.resolve());
  const boxes = useRef(new Map<string, BoxSave>());
  const [, redraw] = useReducer((count: number) => count + 1, 0);

  /** What a box was last asked to hold, while the order does not show it yet. */
  const pending = useCallback((box: string): BoxSave | undefined => {
    const entry = boxes.current.get(box);
    const shown =
      entry?.state === "saved" &&
      latest.current.version >= (entry.version ?? 0);
    return shown ? undefined : entry;
  }, []);

  const send = useCallback(
    async (entry: BoxSave) => {
      const { change } = entry;
      try {
        const saved =
          "lineId" in change
            ? await updateLine({
                id,
                lineId: change.lineId,
                data: { version: version.current, ...change.line },
              })
            : await updateOrder({
                id,
                data: { version: version.current, ...change.header },
              });
        version.current = saved.version;
        entry.version = saved.version;
        entry.state = "saved";
      } catch (error) {
        entry.state = "failed";
        toast.error(extractApiError(error, t("errors.actionFailed")));
        // A lost answer may hide a save that was stored: read the order again.
        void queryClient.invalidateQueries({ queryKey: queryKeys.sales.all });
      }
      redraw();
    },
    [id, queryClient, t, updateLine, updateOrder],
  );

  /** `stored` says the order already holds this value, so it may need no save. */
  const save = useCallback(
    (box: string, change: OrderChange, stored = false) => {
      const last = pending(box);
      if (stored && (!last || last.state === "failed")) {
        boxes.current.delete(box);
        redraw();
        return;
      }
      if (last && last.state !== "failed" && sameChange(last.change, change)) {
        return;
      }
      const entry: BoxSave = { change, state: "sending" };
      boxes.current.set(box, entry);
      redraw();
      tail.current = tail.current.then(() => send(entry));
    },
    [pending, send],
  );

  const unread = useRef(new Map<string, string>());
  /** Says why a box cannot be read, or nothing once it can. */
  const holdFor = useCallback((box: string, reason: string | undefined) => {
    if (reason) unread.current.set(box, reason);
    else unread.current.delete(box);
  }, []);

  const [settling, setSettling] = useState(false);
  const busy = useRef(false);
  const after = useCallback(
    async (then: (version: number) => void) => {
      if (busy.current) return;
      const [reason] = unread.current.values();
      if (reason) {
        toast.error(reason);
        return;
      }
      for (const [box, { change, state }] of [...boxes.current]) {
        const gone =
          "lineId" in change &&
          !latest.current.lines.some((line) => line.id === change.lineId);
        if (gone) boxes.current.delete(box);
        else if (state === "failed") save(box, change);
      }
      busy.current = true;
      setSettling(true);
      let awaited;
      do {
        awaited = tail.current;
        await awaited;
      } while (awaited !== tail.current);
      busy.current = false;
      setSettling(false);
      // A refused save was already said, and stands by its box.
      const refused = [...boxes.current.values()].some(
        (entry) => entry.state === "failed",
      );
      if (!refused) then(version.current);
    },
    [save],
  );

  const unsaved = [...boxes.current.values()].some(
    (entry) => entry.state === "failed",
  );

  return { save, after, holdFor, pending, settling, unsaved };
}
