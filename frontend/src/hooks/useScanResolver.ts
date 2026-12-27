import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { labelsApi } from "@/lib/api/labels";
import { extractApiErrorCode } from "@/lib/errors";
import { scannedCode } from "@/lib/scan/scannedCode";
import { scanLookupError } from "@/lib/scan/toastScanError";
import {
  ELSEWHERE_KEY,
  scanSubject,
  searchActionFor,
  type ScanSubject,
} from "@/lib/scan/scanSubject";
import type { LabelScanView } from "@/types";

interface UseScanResolverOptions {
  /**
   * What this screen does with a recognized code. `true`: handled (even if only
   * by saying so); `false` shows the "this is a X, open it there?" offer.
   */
  handle: (result: LabelScanView, code: string) => boolean | Promise<boolean>;
  /**
   * An unrecognized code, for a screen that legitimately takes one (recording a
   * manufacturer barcode); otherwise the reader gets SCAN_UNRECOGNIZED.
   */
  acceptUnrecognized?: (code: string, error: unknown) => boolean;
  /**
   * Each read is one piece, so the waiting code read again is answered too: the
   * camera reports a held code once, so a second report is a second showing.
   */
  everyReadCounts?: boolean;
}

/**
 * One recognition chain for every scanning screen. A code the screen cannot act
 * on is named and offered elsewhere, never "not found". Codes are looked up one
 * at a time, in order, and each is answered.
 */
export function useScanResolver({
  handle,
  acceptUnrecognized,
  everyReadCounts = false,
}: UseScanResolverOptions) {
  const { t } = useTranslation("scan");
  const navigate = useNavigate();
  const [isResolving, setIsResolving] = useState(false);
  // The codes not answered yet, the one being looked up first.
  const pending = useRef<string[]>([]);
  const lastTurn = useRef(Promise.resolve());
  const unmounted = useRef(false);
  // The screen's answers are taken when the lookup comes back, so a code
  // that waited is judged against what the one before it changed.
  const screen = useRef({ handle, acceptUnrecognized });
  screen.current = { handle, acceptUnrecognized };
  // The retry button in the toast outlives this render, so it calls the current
  // `resolve`.
  const resolveRef = useRef<(rawCode: string) => Promise<void>>(async () => {});

  const announceElsewhere = useCallback(
    (subject: ScanSubject) => {
      toast(t(ELSEWHERE_KEY[subject.kind], { name: subject.name }), {
        description: t("elsewhere.description"),
        action: {
          label: t("elsewhere.action"),
          onClick: () => navigate(subject.target),
        },
      });
    },
    [navigate, t],
  );

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  const lookup = useCallback(
    async (rawCode: string, code: string, abandoned: () => boolean) => {
      try {
        const result = await labelsApi.scan(code);
        if (abandoned()) return;
        if (await screen.current.handle(result, code)) return;
        announceElsewhere(scanSubject(result, code));
      } catch (error) {
        if (
          extractApiErrorCode(error) === "SCAN_UNRECOGNIZED" &&
          screen.current.acceptUnrecognized?.(code, error)
        ) {
          return;
        }
        // Nothing matched the code. Trying it again cannot change that; the
        // search can, because it looks wherever a record keeps a code.
        const search = searchActionFor(
          error,
          code,
          t("searchForCode"),
          navigate,
        );
        if (search) {
          toast.error(scanLookupError(error, t("errorScanning"), t), {
            action: search,
          });
          return;
        }
        // The lookup went unanswered, so offer the same code again in one press.
        const failed = toast.error(
          scanLookupError(error, t("errorScanning"), t),
          {
            action: {
              label: t("retry"),
              onClick: () => {
                // The refusal has been answered — a second attempt must not
                // leave the first one's sentence on screen beside it.
                toast.dismiss(failed);
                void resolveRef.current(rawCode);
              },
            },
          },
        );
      }
    },
    [announceElsewhere, navigate, t],
  );

  const resolve = useCallback(
    (rawCode: string): Promise<void> => {
      // A camera or a field may hand over a QR's whole address.
      const code = scannedCode(rawCode);
      // A repeat of the code still waiting is the same reading (unless
      // `everyReadCounts`).
      const repeated = !everyReadCounts && pending.current.at(-1) === code;
      if (!code || repeated) return Promise.resolve();
      // A screen that is gone asks nothing more of what was still waiting:
      // the first answer may be what took the reader elsewhere.
      const waited = pending.current.length > 0;
      const abandoned = () => waited && unmounted.current;
      pending.current.push(code);
      setIsResolving(true);
      const run = async () => {
        try {
          if (!abandoned()) await lookup(rawCode, code, abandoned);
        } finally {
          pending.current.shift();
          if (pending.current.length === 0) setIsResolving(false);
        }
      };
      // With nothing ahead of it a code is asked for at once.
      lastTurn.current = waited ? lastTurn.current.then(run, run) : run();
      return lastTurn.current;
    },
    [everyReadCounts, lookup],
  );

  useEffect(() => {
    resolveRef.current = resolve;
  }, [resolve]);

  return { resolve, isResolving };
}
