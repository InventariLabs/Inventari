import { useRef, useState } from "react";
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
): () => void {
  let undone = false;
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
            undone = true;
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
    if (undone) return;
    onConfirmed();
    // The booking has happened, so the toast must not keep offering to take
    // it back — sonner pauses its own countdown on hover, which would leave
    // a live Undo over a record that is already booked.
    toast.dismiss(toastId);
  }, 5000);

  // Only Undo (or a newer answer on the same card) takes the promise back.
  // Unmounting the list does not: the cancel is held by whoever scheduled the
  // booking, not by the life of the row it was answered on.
  return () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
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
  const pendingCancelRef = useRef<(() => void) | null>(null);

  const quantity = toAmount(item.quantity) ?? 0;

  const answer = (reason: SwipeExitReason) => {
    setAsking(false);
    if (!onSwipeExit) return;
    // A second answer inside the window takes the first promise back before it
    // is overwritten — a cancel nobody holds is a timer nobody owns.
    pendingCancelRef.current?.();
    pendingCancelRef.current = scheduleUndoableExit(
      reason === STOCK_REASONS.USED
        ? t("items:swipeExit.usedPending", { name: item.name })
        : t("items:swipeExit.thrownPending", { name: item.name }),
      t("common:actions.undo"),
      () => onSwipeExit(item.id, quantity, reason),
    );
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
