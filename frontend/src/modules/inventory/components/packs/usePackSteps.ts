import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { extractApiError } from "@/lib/errors";
import { useOpenPackage } from "@/modules/inventory/hooks/useItemMutations";
import { useStockExit } from "@/modules/inventory/hooks/useStockExit";
import type { Item } from "@/types";
import { toAmount } from "@/utils/formatters";

import type { PackStep } from "./PackSheet";

/** What stands over the card: a pack's sheet, one of its forms, or Add pack. */
export type Over =
  | { kind: "add" }
  | { kind: "pack" | "consume" | "move" | "correct"; packId: string }
  | null;

/** The steps taken on one pack, and what each of them opens. */
export function usePackSteps(onDone: () => void) {
  const { t } = useTranslation("items");
  const [over, setOver] = useState<Over>(null);
  const stockExit = useStockExit();
  const openPackage = useOpenPackage();
  const close = () => setOver(null);

  const take = async (pack: Item, step: PackStep) => {
    if (step === "consume" || step === "move" || step === "correct") {
      setOver({ kind: step, packId: pack.id });
      return;
    }
    close();
    if (step === "open") {
      openPackage.mutate(pack.id, {
        onSuccess: () => toast.success(t("packs.opened")),
      });
      return;
    }
    // Thrown away whole, with no question first: the message offers Undo.
    try {
      await stockExit.mutateAsync(
        pack.id,
        toAmount(pack.quantity) ?? 0,
        "DISPOSED",
      );
    } catch (error: unknown) {
      toast.error(extractApiError(error, t("quickActions.consumeFailed")));
    }
  };

  /** Awaited by the amount dialog, which stays open on a refusal. */
  const consume = async (
    packId: string,
    quantity: number,
    reason: string,
    notes?: string,
  ) => {
    await stockExit.mutateAsync(packId, quantity, reason, notes);
    close();
    onDone();
  };

  return { over, setOver, close, take, consume };
}
