import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Minus, PackageMinus } from "lucide-react";
import type { Item } from "@/types";
import { useSwipeExit, type SwipeExit } from "./useSwipeExit";

/** Once per app session the first row peeks sideways — see the effect below. */
let swipeHintShown = false;

interface CardSwipeOptions {
  /** Selection mode, where a drag must scroll, or an account that may not write. */
  locked: boolean;
  onConsume: (itemId: string) => void;
  onSwipeExit?: SwipeExit;
  /** First row of the list: play the one-time swipe affordance. */
  swipeHint: boolean;
}

/**
 * A record's two swipes on a phone, for the card and the list row alike: right
 * takes some off, left asks whether it was used up or thrown away.
 */
export function useCardSwipe(
  item: Item,
  { locked, onConsume, onSwipeExit, swipeHint }: CardSwipeOptions,
) {
  const [swipeX, setSwipeX] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const [hinting, setHinting] = useState(false);
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const swipeExit = useSwipeExit(item, onSwipeExit);

  // Swipe affordance: gestures are shortcuts for the experienced,
  // never the only path — but a gesture nobody discovers is as good as none.
  // The first row of the list peeks 12px right and slides back, exactly once
  // per app session; users asking for reduced motion get no theatrics.
  useEffect(() => {
    if (!swipeHint || swipeHintShown || locked) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    swipeHintShown = true;
    setHinting(true);
    const out = setTimeout(() => setSwipeX(12), 250);
    const back = setTimeout(() => {
      setSwipeX(0);
      setHinting(false);
    }, 450);
    return () => {
      clearTimeout(out);
      clearTimeout(back);
    };
  }, [swipeHint, locked]);

  const onTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  };

  const onTouchMove = (e: React.TouchEvent) => {
    // Swipe is the selection mode's enemy: while checkboxes are up, a drag
    // must scroll, never take stock off. Nor does a reader's drag — both ends
    // of the gesture are writes.
    if (locked) return;
    const deltaX = e.touches[0].clientX - touchStartX.current;
    const deltaY = Math.abs(e.touches[0].clientY - touchStartY.current);

    // Activate swipe only when horizontal movement is stronger than vertical.
    if (Math.abs(deltaX) > deltaY && Math.abs(deltaX) > 10) {
      setIsSwiping(true);
      setSwipeX(deltaX);
    }
  };

  const onTouchEnd = () => {
    if (locked) return;
    if (!isSwiping) {
      setSwipeX(0);
      return;
    }

    const threshold = 100;
    const travelled = swipeX;
    setSwipeX(0);
    setIsSwiping(false);
    if (travelled > threshold) {
      // Swipe right -> consume
      onConsume(item.id);
    } else if (travelled < -threshold && swipeExit.ask) {
      // Swipe left -> ask whether it was used up or thrown away.
      swipeExit.ask();
    }
  };

  const swipeProgress = Math.min(Math.abs(swipeX) / 100, 1);
  const backgroundColor =
    swipeX > 0
      ? `rgba(16, 185, 129, ${swipeProgress * 0.2})` // green for consume
      : swipeX < 0
        ? `rgba(239, 68, 68, ${swipeProgress * 0.2})` // red for taking it off
        : "transparent";

  return {
    handlers: { onTouchStart, onTouchMove, onTouchEnd },
    /** How the swiped surface stands over what it uncovers. */
    style: {
      transform: `translateX(${swipeX}px)`,
      transition: isSwiping
        ? "none"
        : `transform ${hinting ? "0.2s" : "0.3s"} ease-out`,
      backgroundColor: isSwiping ? backgroundColor : undefined,
    } satisfies React.CSSProperties,
    underlay: (
      <SwipeUnderlay swipeX={swipeX} canExit={Boolean(swipeExit.ask)} />
    ),
    /** Render beside the swiped row, not inside it: the row's touch handlers
     *  would read a tap on the sheet as the start of a swipe. */
    question: swipeExit.question,
  };
}

/** What shows from behind a row as it is dragged. */
function SwipeUnderlay({
  swipeX,
  canExit,
}: {
  swipeX: number;
  canExit: boolean;
}) {
  const { t } = useTranslation("items");
  return (
    <div className="absolute inset-0 flex items-center justify-between px-6">
      <div
        className={`flex items-center gap-2 transition-opacity ${swipeX > 50 ? "opacity-100" : "opacity-0"}`}
      >
        <Minus size={24} className="text-accent-600" />
        <span className="text-sm font-semibold text-accent-600">
          {t("items:actions.consume")}
        </span>
      </div>
      <div
        className={`flex items-center gap-2 transition-opacity ${canExit && swipeX < -50 ? "opacity-100" : "opacity-0"}`}
      >
        <span className="text-sm font-semibold text-red-600">
          {t("items:swipeExit.hint")}
        </span>
        <PackageMinus size={24} className="text-red-600" />
      </div>
    </div>
  );
}
