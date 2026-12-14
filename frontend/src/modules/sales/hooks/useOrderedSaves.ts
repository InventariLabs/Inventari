import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { extractApiError } from "@/module-sdk";

import type { Order } from "../api/sales";

/**
 * Saves of one order made field by field, one after the other.
 *
 * Each save names the version the one before it left, and what follows the last
 * one (confirming) runs only if every save before it went through: a field
 * left by pressing "confirm" is stored before the order is confirmed.
 */
export function useOrderedSaves(order: Order) {
  const { t } = useTranslation("common");
  const version = useRef(order.version);
  version.current = Math.max(version.current, order.version);
  const tail = useRef(Promise.resolve(true));

  const save = useCallback(
    (run: (version: number) => Promise<Order>) => {
      tail.current = tail.current.then(async () => {
        try {
          version.current = (await run(version.current)).version;
          return true;
        } catch (error) {
          toast.error(extractApiError(error, t("errors.actionFailed")));
          return false;
        }
      });
    },
    [t],
  );

  const after = useCallback((then: (version: number) => void) => {
    void tail.current.then((saved) => {
      if (saved) then(version.current);
      // A refused save was already said; the next press starts afresh.
      else tail.current = Promise.resolve(true);
    });
  }, []);

  return { save, after };
}
