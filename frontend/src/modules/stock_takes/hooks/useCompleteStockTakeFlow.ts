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
 * Finishing a stock take, including the case the server refuses.
 *
 * A counted quantity far above the system stock is held back rather than
 * trimmed: the server answers 409 and names the rows, and the person who
 * counted says whether the number is real. Lives apart from
 * `useStockTakeCounting` because two confirmations and a retry are a flow of
 * their own, not another branch of the counting screen's state.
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
  // A record the close names as standing outside the list joins the count
  // the same way a find from the counting screen does: the row carries its
  // unit, batch and what the record held, and waits for a number.
  const addItem = useAddStockTakeItem(id).mutateAsync;
  // Accepting a difference the organization's own tolerance calls too large
  // — or a count far above the system stock — is not the counter's decision.
  // One key, `stock_takes:approve`, guards both refusals on the server. Asked
  // here as well as enforced there, so somebody who cannot accept it is told
  // that instead of being offered a button that answers 403.
  const mayAcceptOverrides = useHasPermission("stock_takes:approve");
  // The flush callback reads the latest drafts and is re-made each render;
  // keeping it in a ref keeps `handleComplete` stable for the page header.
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
    // A unit counted away from where its record stands is moved there even
    // when the number agrees — the same rows the server's report counts.
    // The sentence names products, and one product can stand as several
    // records (two receipts into one place): those are one product to the
    // reader, told by the name and brand every row of the count shows.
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

    // A stock take that requires a full count refuses to close over any line
    // without a number. Said before the confirmation, because that dialog
    // offers Complete and a refusal after it takes the offer back. A number
    // still in its box has already been saved above; whatever is left open is
    // a line nobody counted. Lines, not products: the progress over the list
    // counts lines, and the two numbers have to add up.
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

    // Changes not saved (when the caller did not flush them first) are named
    // here: completing throws them away, and a stock take with "require full
    // count" refuses to close over rows holding a number still in the box.
    const outcome = () => {
      if (adjustments > 0) {
        return t("confirm.complete.message", { count: adjustments });
      }
      // "No counted number differs" would be true of a list nobody wrote on:
      // an empty one asks whether the place is.
      return activeLines?.length === 0
        ? t("confirm.complete.nothingCounted")
        : t("confirm.complete.noDifference");
    };
    const message = [outcome(), unsavedSentence].filter(Boolean).join(" ");

    const proceed = await confirm({
      title: t("confirm.complete.title"),
      message,
      // Red asks for a second look at what is overwritten or thrown away;
      // a count that agrees with the system and has nothing unsaved does
      // neither.
      variant: adjustments > 0 || pendingUnsaved > 0 ? "danger" : "default",
      confirmLabel: t("confirm.complete.confirmLabel"),
    });
    if (!proceed) return;

    // The card behind this dialog names the unit beside every quantity, and
    // this is the screen where somebody accepts a loss on stock: "counted
    // 2.15, system 7.8" says nothing about whether that is kilograms or
    // boxes. The rows come off the wire with the item id, so the symbol is
    // read from the lines already on screen rather than asked of the server.
    const lineOf = (itemId: unknown) =>
      (activeLines ?? []).find((line) => line.item_id === itemId);
    // The same formatter the card behind this dialog uses, with the unit's
    // own rounding: "2,15 kg" here and there. A plain decimal trimmer keeps
    // the database's point, and the dialog would say 2.15 beside that.
    const figure = (value: unknown, itemId: unknown) => {
      const line = lineOf(itemId);
      return formatQuantityLocalized(
        t,
        Number(value ?? 0),
        line?.uom_symbol?.trim() || null,
        line?.uom_rounding,
      );
    };
    // The rows end where the message's own sentence does. A unit written as
    // an abbreviation ends in a full stop ("pcs.", "szt."), and the message
    // adds one after the rows — "2 pcs.." — so the last row gives its dot up.
    // Presentation only: the unit dictionary the cards read stays as it is.
    // A list cut short says how much it left out: the sentence opens with the
    // full count, and three names under "6 quantities" would read as all.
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

    // A record that appeared while the count was open has no row, so it is
    // named with its batch and quantity before the close writes anything.
    // Every one is named, not a sample: the count opening the dialog is the
    // count of rows written out, so a name left off is a record the counter
    // agrees to without seeing it. Adding it to the count is the counter's
    // answer: the row arrives with an empty box, and the number on the shelf
    // is typed there like any other.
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

    // The server answers one refusal at a time, and so does this: a
    // difference nobody has explained cannot be accepted, so that message
    // stands on its own and no button offers to override it.
    const handleRefusal = async (error: Error, force: ForceFlags) => {
      const unexplained = extractApiErrorRows(error, "unexplained_items");
      if (unexplained && unexplained.length > 0) {
        // Said here rather than repeated off the wire: the server's answer is
        // written for whatever reads the API and counts in brackets, and this
        // is the screen where somebody is being asked to go back and type a
        // reason on each of those rows.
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
