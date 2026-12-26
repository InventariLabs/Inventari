import { useCallback, useEffect, useRef, useState } from "react";
import {
  useBlocker,
  useLocation,
  type BlockerFunction,
} from "react-router-dom";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DiscardDraftDialog } from "@/components/ui/DiscardDraftDialog";
import {
  getTopmostLayer,
  hasAlertDialogOpen,
  hasListboxOpen,
  hasOverlayOpen,
  hasPopperLayerOpen,
} from "@/components/ui/overlayStack";
import { useSheetEntry } from "@/components/shell/useSheetEntry";
import { useNavLeaveGuard } from "@/hooks/useNavLeaveGuard";
import { takeOwnPop } from "@/lib/ownPops";
import { useFormGuardStore } from "@/store/formGuardStore";

type Field = HTMLInputElement | HTMLTextAreaElement;

const isField = (target: unknown): target is Field =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

/** Escape, sent the way a keyboard would: every layer already answers to it. */
function pressEscape(): void {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
}

/** Runs `then` once the browser is back on the entry `key`. */
function onceOnEntry(key: string, then: () => void): () => void {
  if ((window.history.state?.key ?? "default") === key) {
    then();
    return () => {};
  }
  window.addEventListener("popstate", then, { once: true });
  return () => window.removeEventListener("popstate", then);
}

/**
 * The browser's back button, which is how a phone closes a sheet. With a sheet
 * or dialog open it closes the topmost one and stays on the page, asking first
 * where that would drop typed text. On a page holding unsaved work it asks
 * before leaving.
 */
export function BackButtonGuard() {
  const { guardNavigate, confirmDialogProps } = useNavLeaveGuard();
  /** Closes the layer the "discard?" question is about, while it is asked. */
  const [discard, setDiscard] = useState<(() => void) | null>(null);
  /** What each field held when it was first focused. */
  const found = useRef(new WeakMap<Field, string>());

  /** What a press does to the overlays, as of the latest render. */
  const act = useRef({ closeTopmost: () => {}, guardNavigate });
  const stepOnSheetEntry = useSheetEntry();

  useEffect(() => {
    const remember = ({ target }: FocusEvent) => {
      if (isField(target) && !found.current.has(target)) {
        found.current.set(target, target.value);
      }
    };
    document.addEventListener("focusin", remember, true);
    return () => document.removeEventListener("focusin", remember, true);
  }, []);

  const blocker = useBlocker(
    useCallback<BlockerFunction>(
      ({ currentLocation, nextLocation, historyAction }) => {
        if (historyAction !== "POP" || takeOwnPop()) return false;
        if (stepOnSheetEntry(() => act.current.closeTopmost())) return false;
        if (hasOverlayOpen()) return true;
        return (
          useFormGuardStore.getState().dirtyForm !== null &&
          currentLocation.pathname !== nextLocation.pathname
        );
      },
      [stepOnSheetEntry],
    ),
  );

  const closeTopmost = () => {
    const layer = getTopmostLayer();
    const typed = Array.from(
      layer?.panel?.querySelectorAll<Field>(
        "input:not([type=search]):not([data-search-field]), textarea",
      ) ?? [],
    ).some((field) => {
      const before = found.current.get(field);
      return before !== undefined && field.value !== before;
    });
    // A list or a question over the sheet takes the press before the sheet.
    const covered =
      hasAlertDialogOpen() || hasListboxOpen() || hasPopperLayerOpen();
    if (typed && !covered && !layer?.asks && layer?.close) {
      const { close } = layer;
      setDiscard(() => close);
    } else {
      pressEscape();
    }
  };

  useEffect(() => {
    act.current = { closeTopmost, guardNavigate };
  });
  const { key } = useLocation();
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    // The router is stepping forward again; nothing may move before it has.
    return onceOnEntry(key, () => {
      if (hasOverlayOpen()) {
        blocker.reset();
        act.current.closeTopmost();
      } else {
        act.current.guardNavigate(() => blocker.proceed());
      }
    });
  }, [blocker, key]);

  return (
    <>
      <DiscardDraftDialog
        open={discard !== null}
        onConfirm={() => {
          setDiscard(null);
          discard?.();
        }}
        onCancel={() => setDiscard(null)}
      />
      <ConfirmDialog {...confirmDialogProps} />
    </>
  );
}
