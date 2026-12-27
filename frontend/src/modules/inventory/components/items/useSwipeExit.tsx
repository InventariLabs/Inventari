import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Undo2 } from "lucide-react";
import Button from "@/components/ui/Button";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { STOCK_REASONS } from "@/modules/inventory/constants/stockReasons";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { toAmount } from "@/utils/formatters";
import type { Item } from "@/types";

/** The two things a swipe can say happened to a record. */
export type SwipeExitReason =
  typeof STOCK_REASONS.USED | typeof STOCK_REASONS.DISPOSED;

export type SwipeExit = (
  itemId: string,
  quantity: number,
  reason: SwipeExitReason,
) => void;

/**
 * Pending cancels are keyed by record, not row instance: the toast is app-level and
 * outlives the card, and a rebuilt list must cancel the earlier booking or the record
 * is booked twice.
 */
const pendingExitCancels = new Map<string, () => void>();

/** Takes back the pending booking for a record, if there is one. */
function cancelPendingExit(itemId: string): void {
  pendingExitCancels.get(itemId)?.();
  pendingExitCancels.delete(itemId);
}

/**
 * Books a record off stock after an Undo window, with no second dialog. The toast is
 * app-level, so leaving the list keeps Undo in reach and the answer is not dropped.
 */
function scheduleUndoableExit(
  message: string,
  undoLabel: string,
  onConfirmed: () => void,
  onSettled: () => void,
): () => void {
  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    onSettled();
  };
  let timerId: number | null = null;
  const toastId = toast.success(
    () => (
      <div className="flex items-center justify-between gap-4 w-full">
        {/* The sentence wraps and Undo keeps one line, or it breaks mid-word on a
            phone. */}
        <span className="font-medium text-sm min-w-0">{message}</span>
        <Button
          onClick={() => {
            settle();
            toast.dismiss(toastId);
          }}
          variant="ghost"
          size="sm"
          className="shrink-0 whitespace-nowrap font-semibold text-sm text-white bg-surface-card/10 hover:bg-surface-card/20"
        >
          <Undo2 size={14} />
          {undoLabel}
        </Button>
      </div>
    ),
    {
      duration: 5000,
      style: {
        background: "#1F2937",
        color: "#fff",
        padding: "12px 16px",
        borderRadius: "12px",
        minWidth: "320px",
      },
    },
  );

  timerId = window.setTimeout(() => {
    timerId = null;
    if (settled) return;
    settle();
    onConfirmed();
    // Booked, so dismiss: sonner pauses its countdown on hover, which would leave a
    // live Undo over a booked record.
    toast.dismiss(toastId);
  }, 5000);

  // Only Undo or a newer answer for the record cancels; unmounting the list does not
  // (see pendingExitCancels).
  return () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    settle();
    toast.dismiss(toastId);
  };
}

/**
 * A card's swipe: used up or thrown away, then the whole record is booked after the
 * Undo window. `ask` is undefined with no handler or nothing to take.
 */
export function useSwipeExit(item: Item, onSwipeExit: SwipeExit | undefined) {
  const { t } = useTranslation(["items", "common"]);
  const [asking, setAsking] = useState(false);

  const quantity = toAmount(item.quantity) ?? 0;

  const answer = (reason: SwipeExitReason) => {
    setAsking(false);
    if (!onSwipeExit) return;
    // A newer answer cancels the earlier one for the same record, even from a rebuilt
    // card, so both never fire.
    cancelPendingExit(item.id);
    const cancel = scheduleUndoableExit(
      reason === STOCK_REASONS.USED
        ? t("items:swipeExit.usedPending", { name: item.name })
        : t("items:swipeExit.thrownPending", { name: item.name }),
      t("common:actions.undo"),
      () => onSwipeExit(item.id, quantity, reason),
      () => {
        if (pendingExitCancels.get(item.id) === cancel) {
          pendingExitCancels.delete(item.id);
        }
      },
    );
    pendingExitCancels.set(item.id, cancel);
  };

  const close = () => setAsking(false);

  return {
    ask: onSwipeExit && quantity > 0 ? () => setAsking(true) : undefined,
    question: (
      <Sheet
        open={asking}
        onClose={close}
        maxWidth="sm"
        aria-label={t("items:swipeExit.title")}
      >
        <SheetHeader title={t("items:swipeExit.title")} onClose={close} />
        <SheetBody className="p-5">
          <p className="text-sm text-on-secondary">
            {item.name} ·{" "}
            {formatQuantityLocalized(
              t,
              item.quantity,
              item.uom?.symbol,
              item.uom?.rounding,
            )}
          </p>
        </SheetBody>
        <SheetFooter>
          <SheetActions>
            <Button
              variant="outline"
              onClick={() => answer(STOCK_REASONS.DISPOSED)}
            >
              {t("items:swipeExit.thrown")}
            </Button>
            <Button onClick={() => answer(STOCK_REASONS.USED)}>
              {t("items:swipeExit.used")}
            </Button>
          </SheetActions>
        </SheetFooter>
      </Sheet>
    ),
  };
}
