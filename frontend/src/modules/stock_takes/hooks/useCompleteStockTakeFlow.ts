import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useConfirm } from "@/hooks/useConfirm";
import { useHasPermission } from "@/hooks/useHasPermission";
import {
  useAddStockTakeItem,
  useCompleteStockTake,
} from "@/modules/stock_takes/hooks/useStockTakes";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import { extractApiError, extractApiErrorRows } from "@/lib/errors";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { toAmount } from "@/utils/formatters";
import { accountedCount, isOut } from "@/modules/stock_takes/countField";

/** How many offending rows the confirmation names before it summarizes. */
const ROWS_SHOWN = 3;

/** Which refusals the reader has already answered for, on this attempt. */
interface ForceFlags {
  forceOverCap: boolean;
  forceOverTolerance: boolean;
}

/**
 * Finishing a stock take, including refusals: a count far above system stock
 * gets a 409 naming rows, and the counter says whether it is real.
 */
export function useCompleteStockTakeFlow(
  id: string | undefined,
  lines: StockTakeItem[] | undefined,
  confirm: ReturnType<typeof useConfirm>["confirm"],
  unsavedCount = 0,
  requireFullCount = false,
  /** Saves pending rows first; null when a failed save blocks finishing. */
  flushPending?: () => Promise<{
    lines: StockTakeItem[];
    pending: number;
  } | null>,
) {
  const { t } = useTranslation(["stock_takes"]);
  const navigate = useNavigate();
  const completeMutation = useCompleteStockTake(id);
  const completeMutate = completeMutation.mutate;
  // A record the close names joins the count like a find: it waits for a number.
  const addItem = useAddStockTakeItem(id).mutateAsync;
  // Accepting over tolerance or over cap needs `stock_takes:approve`; asked here
  // too, so others are told rather than offered a 403.
  const mayAcceptOverrides = useHasPermission("stock_takes:approve");
  // A ref keeps `handleComplete` stable for the page header.
  const flushPendingRef = useRef(flushPending);
  flushPendingRef.current = flushPending;

  const handleComplete = useCallback(async () => {
    let activeLines = lines;
    let pendingUnsaved = unsavedCount;
    const flush = flushPendingRef.current;
    if (flush) {
      const flushed = await flush();
      if (!flushed) return;
      activeLines = flushed.lines;
      pendingUnsaved = flushed.pending;
    }
    // A unit found away from its record moves even if the number agrees, as the
    // report counts. The sentence counts products (name and brand), not records.
    const productsIn = (rows: StockTakeItem[]) =>
      new Set(
        rows.map((line) => `${line.item_name}\u0000${line.item_brand ?? ""}`),
      ).size;
    const adjustments = productsIn(
      (activeLines ?? []).filter(
        (line) =>
          line.counted_quantity != null &&
          (accountedCount(Number(line.counted_quantity), line) !==
            toAmount(line.system_quantity) ||
            line.expected_location_id != null),
      ),
    );

    // The lines with a number, reason or note not saved, in the confirmation's words.
    const unsavedSentence =
      pendingUnsaved > 0
        ? t("confirm.complete.unsaved", { count: pendingUnsaved })
        : "";

    // "Require full count" refuses uncounted lines, so say it before the dialog
    // offers Complete. Lines, not products, to match the progress count.
    const uncounted = (activeLines ?? []).filter(
      (line) => line.counted_quantity == null && !isOut(line),
    ).length;
    if (requireFullCount && uncounted > 0) {
      toast.error(
        [t("errors.uncountedRemaining", { count: uncounted }), unsavedSentence]
          .filter(Boolean)
          .join(" "),
      );
      return;
    }

    const goToReport = () => navigate(`/inventory/stock-takes/${id}/report`);
    const reportFailure = (error: Error) =>
      toast.error(extractApiError(error, t("errors.completeFailed")));

    // Names unsaved changes, which completing discards (and full count refuses).
    const outcome = () => {
      if (adjustments > 0) {
        return t("confirm.complete.message", { count: adjustments });
      }
      // An empty list asks whether the place is empty, rather than "no number
      // differs".
      return activeLines?.length === 0
        ? t("confirm.complete.nothingCounted")
        : t("confirm.complete.noDifference");
    };
    const message = [outcome(), unsavedSentence].filter(Boolean).join(" ");

    const proceed = await confirm({
      title: t("confirm.complete.title"),
      message,
      // Red only when something is overwritten or discarded.
      variant: adjustments > 0 || pendingUnsaved > 0 ? "danger" : "default",
      confirmLabel: t("confirm.complete.confirmLabel"),
    });
    if (!proceed) return;

    // Quantities name their unit (someone accepts a loss here); taken from the
    // lines on screen, as rows carry only ids.
    const lineOf = (itemId: unknown) =>
      (activeLines ?? []).find((line) => line.item_id === itemId);
    // Same formatter and rounding as the card, so the locale's decimal mark
    // matches.
    const figure = (value: unknown, itemId: unknown) => {
      const line = lineOf(itemId);
      return formatQuantityLocalized(
        t,
        Number(value ?? 0),
        line?.uom_symbol?.trim() || null,
        line?.uom_rounding,
      );
    };
    // The last row drops the unit's full stop ("szt."), since the message adds one.
    // A cut list says how much it left out.
    const namedRows = (rows: Record<string, unknown>[]) => {
      const named = rows.slice(0, ROWS_SHOWN).map((row) =>
        t("confirm.overCap.row", {
          name: String(row.item_name ?? ""),
          counted: figure(row.counted_quantity, row.item_id),
          system: figure(row.system_quantity, row.item_id),
        }),
      );
      const left = rows.length - named.length;
      if (left > 0) named.push(t("confirm.overCap.more", { total: left }));
      return named.join("; ").replace(/\.$/, "");
    };

    const askAboutOverCap = async (rows: Record<string, unknown>[]) =>
      confirm({
        title: t("confirm.overCap.title"),
        message: t("confirm.overCap.message", {
          count: rows.length,
          rows: namedRows(rows),
        }),
        variant: "danger",
        confirmLabel: t("confirm.overCap.confirmLabel"),
      });

    const askAboutOverTolerance = async (rows: Record<string, unknown>[]) =>
      confirm({
        title: t("confirm.overTolerance.title"),
        message: t("confirm.overTolerance.message", {
          count: rows.length,
          rows: namedRows(rows),
        }),
        variant: "danger",
        confirmLabel: t("confirm.overTolerance.confirmLabel"),
      });

    // Records that appeared during the count are all named, with batch and
    // quantity, before anything is written, so none is accepted unseen. Added rows
    // arrive with an empty box.
    const askAboutOutside = async (rows: Record<string, unknown>[]) => {
      const named = rows
        .map((row) =>
          t("confirm.outside.row", {
            name: String(row.item_name ?? ""),
            batch: row.batch
              ? t("confirm.outside.batch", { batch: String(row.batch) })
              : t("confirm.outside.noBatch"),
            quantity: formatQuantityLocalized(
              t,
              row.quantity as string | null | undefined,
              row.uom_symbol as string | null | undefined,
              row.uom_rounding as string | null | undefined,
            ),
          }),
        )
        .join("; ")
        .replace(/\.$/, "");
      return confirm({
        title: t("confirm.outside.title"),
        message: t("confirm.outside.message", {
          count: rows.length,
          rows: named,
        }),
        confirmLabel: t("confirm.outside.add"),
      });
    };

    const addOutsideToCount = async (rows: Record<string, unknown>[]) => {
      const itemIds = rows
        .map((row) => row.item_id)
        .filter((itemId): itemId is string => typeof itemId === "string");
      try {
        for (const itemId of itemIds) {
          await addItem({ itemId });
        }
      } catch (error) {
        toast.error(extractApiError(error, t("errors.addItemFailed")));
        return;
      }
      if (itemIds.length > 0) {
        toast.success(t("confirm.outside.added", { count: itemIds.length }));
      }
    };

    // One refusal at a time; unexplained differences cannot be overridden.
    const handleRefusal = async (error: Error, force: ForceFlags) => {
      const unexplained = extractApiErrorRows(error, "unexplained_items");
      if (unexplained && unexplained.length > 0) {
        // Our own sentence: the server's is API prose, and the counter must go and type
        // reasons.
        toast.error(
          t("errors.unexplainedDifferences", { count: unexplained.length }),
        );
        return;
      }
      const overTolerance = extractApiErrorRows(error, "over_tolerance_items");
      if (overTolerance && overTolerance.length > 0) {
        if (!mayAcceptOverrides) {
          toast.error(t("errors.overToleranceNotAllowed"));
          return;
        }
        if (await askAboutOverTolerance(overTolerance)) {
          retry({ ...force, forceOverTolerance: true });
        }
        return;
      }
      const overCap = extractApiErrorRows(error, "over_cap_items");
      if (overCap && overCap.length > 0) {
        if (!mayAcceptOverrides) {
          toast.error(t("errors.overCapNotAllowed"));
          return;
        }
        if (await askAboutOverCap(overCap)) {
          retry({ ...force, forceOverCap: true });
        }
        return;
      }
      const outside = extractApiErrorRows(error, "outside_items");
      if (outside && outside.length > 0) {
        if (await askAboutOutside(outside)) {
          await addOutsideToCount(outside);
        }
        return;
      }
      reportFailure(error);
    };

    const retry = (force: ForceFlags) =>
      completeMutate(force, {
        onSuccess: goToReport,
        onError: (error: Error) => void handleRefusal(error, force),
      });

    retry({ forceOverCap: false, forceOverTolerance: false });
  }, [
    confirm,
    completeMutate,
    addItem,
    navigate,
    id,
    t,
    lines,
    unsavedCount,
    requireFullCount,
    mayAcceptOverrides,
  ]);

  return { handleComplete, completeMutation };
}
