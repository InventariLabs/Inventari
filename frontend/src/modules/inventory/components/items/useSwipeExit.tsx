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
 * The promise to book a record outlives the card it was answered on: the toast
 * is app-level, so a person who leaves the list and comes back still has the
 * same Undo window. The pending cancels therefore belong to the record, not to
 * a row instance — a rebuilt list must be able to take the earlier promise
 * back, or two windows would close on one record and book it twice.
 */
const pendingExitCancels = new Map<string, () => void>();

/** Takes back the pending booking for a record, if there is one. */
function cancelPendingExit(itemId: string): void {
  pendingExitCancels.get(itemId)?.();
  pendingExitCancels.delete(itemId);
}

/**
 * Promise to take a record off stock, then keep the promise unless it is taken
 * back.
 *
 * The toast says what is pending, with Undo, and the booking then happens; no
 * second dialog asks once the reader has moved on. The window belongs to the
 * promise, not to the card that made it: the toast lives in the app-level
 * toaster, so leaving the list keeps both in reach and a confirmed answer is
 * never dropped in silence.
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
        {/* The sentence wraps and the Undo label keeps its one line: at a
            phone's width the longer message would otherwise squeeze the
            button until "Undo" broke mid-word. */}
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
    // The booking has happened, so the toast must not keep offering to take
    // it back — sonner pauses its own countdown on hover, which would leave
    // a live Undo over a record that is already booked.
    toast.dismiss(toastId);
  }, 5000);

  // Only Undo or a newer answer for the same record takes the promise back.
  // Unmounting the list does not: the cancel is held by the record's entry in
  // pendingExitCancels, not by the life of the row it was answered on.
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
 * A card's swipe off the list: one question, used up or thrown away, then the
 * whole of the record is booked that way once the Undo window closes.
 *
 * `ask` is undefined where there is nothing to take: no handler, or a record
 * that holds nothing.
 */
export function useSwipeExit(item: Item, onSwipeExit: SwipeExit | undefined) {
  const { t } = useTranslation(["items", "common"]);
  const [asking, setAsking] = useState(false);

  const quantity = toAmount(item.quantity) ?? 0;

  const answer = (reason: SwipeExitReason) => {
    setAsking(false);
    if (!onSwipeExit) return;
    // A newer answer is the one the reader last chose, even when it lands on a
    // card rebuilt after leaving the list: take the earlier promise for the
    // same record back before arming this one, so both windows never close on
    // it. The entry dies with the promise, whichever way it settles.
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
