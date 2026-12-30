import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { extractApiError } from "@/module-sdk";

import type { LineUpdate, Order, OrderUpdate } from "../api/sales";
import { useUpdateLine, useUpdateOrder } from "./useSales";

/** One field being stored: of the order itself, or of one of its lines. */
export type OrderChange =
  | { header: Omit<OrderUpdate, "version"> }
  | { lineId: string; line: Omit<LineUpdate, "version"> };

/**
 * Saves of one order made field by field, one after the other. Each names the version
 * the one before it left, and what follows the last (confirming) runs only if every
 * save went through: a field left by pressing "confirm" is stored first. A box whose
 * text cannot be read is never stored, so it holds what follows until it is corrected.
 */
export function useOrderedSaves(order: Order) {
  const { t } = useTranslation("common");
  const { mutateAsync: updateOrder } = useUpdateOrder();
  const { mutateAsync: updateLine } = useUpdateLine();
  const id = order.id;
  const version = useRef(order.version);
  version.current = Math.max(version.current, order.version);
  const tail = useRef(Promise.resolve(true));

  const save = useCallback(
    (change: OrderChange) => {
      tail.current = tail.current.then(async () => {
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
          return true;
        } catch (error) {
          toast.error(extractApiError(error, t("errors.actionFailed")));
          return false;
        }
      });
    },
    [id, t, updateLine, updateOrder],
  );

  const unread = useRef(new Map<string, string>());
  /** Says why a box cannot be read, or nothing once it can. */
  const holdFor = useCallback((box: string, reason: string | undefined) => {
    if (reason) unread.current.set(box, reason);
    else unread.current.delete(box);
  }, []);

  const after = useCallback((then: (version: number) => void) => {
    const [reason] = unread.current.values();
    if (reason) {
      toast.error(reason);
      return;
    }
    void tail.current.then((saved) => {
      if (saved) then(version.current);
      // A refused save was already said; the next press starts afresh.
      else tail.current = Promise.resolve(true);
    });
  }, []);

  return { save, after, holdFor };
}
