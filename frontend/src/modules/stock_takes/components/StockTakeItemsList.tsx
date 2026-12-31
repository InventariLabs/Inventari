import {
  Fragment,
  useCallback,
  useRef,
  useState,
  type FocusEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Package } from "lucide-react";
import { toAmount } from "@/utils/formatters";
import type { StockTakeDiscrepancyCode } from "@/modules/stock_takes/discrepancyCodes";
import type { CountedRows } from "@/modules/stock_takes/countRows";
import type { PhoneCounting } from "@/modules/stock_takes/hooks/usePhoneCounting";
import type {
  StockTakeCount,
  StockTakeItem,
} from "@/modules/stock_takes/types/stock-takes";
import type { Item } from "@/types";
import { PhoneList } from "@/module-sdk";
import { useWindowedRows } from "@/modules/shared/hooks/useWindowedRows";
import StockTakeItemCard, { type StockTakeRowProps } from "./StockTakeItemCard";
import StockTakePhoneRow from "./StockTakePhoneRow";

/** A row's height before it is measured. */
const CARD_HEIGHT = 140;
const PHONE_ROW_HEIGHT = 64;

const NO_COUNTS: StockTakeCount[] = [];

type Handlers = Record<string, (...args: never[]) => void>;

/**
 * The same functions on every render, each calling the newest one, so that a
 * memoised row is drawn again only when what it shows changes.
 */
function useStableHandlers<T extends Handlers>(handlers: T): T {
  const latest = useRef(handlers);
  latest.current = handlers;
  const [stable] = useState(
    () =>
      Object.fromEntries(
        Object.keys(handlers).map((name) => [
          name,
          (...args: never[]) => latest.current[name](...args),
        ]),
      ) as T,
  );
  return stable;
}

interface Props {
  /** The rows the filters leave, ordered, and which of them are twins. */
  rows: CountedRows;
  /** A row a scan or a search went to: drawn even out of view. */
  soughtId?: string;
  shelfId: string | null;
  getItemById: (id: string) => Item | undefined;
  getStockTakeItem: (id: string) => StockTakeItem | undefined;
  countedPlace?: string;
  countedQuantities: Record<string, string>;
  notes: Record<string, string>;
  reasons: Record<
    string,
    { code: StockTakeDiscrepancyCode | ""; note: string }
  >;
  saveErrors?: Record<string, string>;
  triedToSave: Record<string, boolean>;
  reasonRequired: boolean;
  stockTakeStatus: string;
  blindMode: boolean;
  getDiscrepancyType: (id: string) => "missing" | "surplus" | null;
  isUnsaved: (id: string) => boolean;
  onNoteChange: (itemId: string, value: string) => void;
  onReasonChange: (
    itemId: string,
    reason: { code: StockTakeDiscrepancyCode | ""; note: string },
  ) => void;
  onQuantityChange: (itemId: string, text: string) => void;
  onQuantityStep: (itemId: string, delta: number) => void;
  onSave: (itemId: string) => void;
  onAnswerHeld: (itemId: string, heldCounted: boolean) => void;
  onRequestRecount: (itemId: string) => void;
  /** On a phone the rows are closed but one, and this is which. */
  phone?: Pick<PhoneCounting, "openId" | "onToggle" | "onSaveAndNext">;
}

export default function StockTakeItemsList({
  rows: { visibleIds, twinOf, shelfHasRows },
  soughtId,
  countedQuantities,
  notes,
  reasons,
  saveErrors = {},
  triedToSave,
  reasonRequired,
  stockTakeStatus,
  blindMode,
  shelfId,
  countedPlace,
  getItemById,
  getStockTakeItem,
  getDiscrepancyType,
  isUnsaved,
  onNoteChange,
  onReasonChange,
  onQuantityChange,
  onQuantityStep,
  onSave,
  onAnswerHeld,
  onRequestRecount,
  phone,
}: Props) {
  const { t } = useTranslation(["stock_takes"]);
  const handlers = useStableHandlers({
    onNoteChange,
    onReasonChange,
    onQuantityChange,
    onQuantityStep,
    onSave,
    onAnswerHeld,
    onRequestRecount,
    onToggle: (itemId: string) => phone?.onToggle(itemId),
    onSaveAndNext: (itemId: string) => phone?.onSaveAndNext(itemId),
  });

  // The row with the focus stays drawn when scrolled away: its box saves on
  // blur, which a removed box never gets.
  const [focusedId, setFocusedId] = useState<string>();
  const rememberFocus = (event: FocusEvent) => {
    const row = event.target.closest<HTMLElement>("[data-item-id]");
    if (row) setFocusedId(row.dataset.itemId);
  };
  const rowKey = useCallback(
    (index: number) => visibleIds[index],
    [visibleIds],
  );
  const { listRef, drawn, paddingTop, paddingBottom } =
    useWindowedRows<HTMLDivElement>(
      visibleIds.length,
      () => (phone ? PHONE_ROW_HEIGHT : CARD_HEIGHT),
      {
        getItemKey: rowKey,
        keep: [phone?.openId, soughtId, focusedId]
          .map((id) => (id ? visibleIds.indexOf(id) : -1))
          .filter((index) => index >= 0),
      },
    );

  if (visibleIds.length === 0) {
    // "Nothing was expected here" only when the shelf has no row, not when a filter
    // hides them.
    const shelfMessage = shelfHasRows
      ? t("stock_takes:shelf.hidden")
      : t("stock_takes:shelf.empty");
    return (
      <div className="bg-surface-card rounded-xl p-8 text-center border">
        <Package className="mx-auto text-on-muted mb-3" size={48} />
        <p className="text-on-secondary">
          {shelfId ? shelfMessage : t("stock_takes:noItemsCounted")}
        </p>
        {!shelfId && (
          <p className="text-sm text-on-muted mt-1">
            {t("stock_takes:searchToCount")}
          </p>
        )}
      </div>
    );
  }

  const rowProps = (itemId: string): StockTakeRowProps => {
    const item = getItemById(itemId);
    const stockTakeItem = getStockTakeItem(itemId);
    const counted = countedQuantities[itemId] ?? "";
    const savedCount = toAmount(stockTakeItem?.counted_quantity);
    const discrepancy = getDiscrepancyType(itemId);
    // An uncounted line is not "saved".
    const isSaved = counted !== "" && !isUnsaved(itemId);

    return {
      itemId,
      item,
      stockTakeItem,
      countedPlace,
      counted,
      savedCount,
      discrepancy,
      twin: twinOf.get(itemId) ?? null,
      isSaved,
      isUnsaved: isUnsaved(itemId),
      awaitingRecount: Boolean(stockTakeItem?.recount_requested),
      counts: stockTakeItem?.counts ?? NO_COUNTS,
      onRequestRecount: handlers.onRequestRecount,
      isInProgress: stockTakeStatus === "in_progress",
      blindMode,
      saveError: saveErrors[itemId] ?? null,
      note: notes[itemId] || "",
      reasonCode: reasons[itemId]?.code ?? "",
      reasonNote: reasons[itemId]?.note ?? "",
      showReasonErrors: Boolean(triedToSave[itemId]),
      reasonRequired,
      onReasonChange: handlers.onReasonChange,
      onNoteChange: handlers.onNoteChange,
      onQuantityChange: handlers.onQuantityChange,
      onQuantityStep: handlers.onQuantityStep,
      onSave: handlers.onSave,
      onAnswerHeld: handlers.onAnswerHeld,
    };
  };

  if (phone) {
    return (
      <div ref={listRef} onFocus={rememberFocus}>
        <PhoneList>
          {paddingTop > 0 && (
            <li aria-hidden="true" style={{ height: paddingTop }} />
          )}
          {drawn.map(({ index, gapBefore, rowProps: measured }) => {
            const itemId = visibleIds[index];
            return (
              <Fragment key={itemId}>
                {gapBefore > 0 && (
                  <li aria-hidden="true" style={{ height: gapBefore }} />
                )}
                <StockTakePhoneRow
                  {...measured}
                  {...rowProps(itemId)}
                  open={phone.openId === itemId}
                  onToggle={handlers.onToggle}
                  onSaveAndNext={handlers.onSaveAndNext}
                />
              </Fragment>
            );
          })}
          {paddingBottom > 0 && (
            <li aria-hidden="true" style={{ height: paddingBottom }} />
          )}
        </PhoneList>
      </div>
    );
  }

  return (
    <div ref={listRef} onFocus={rememberFocus}>
      {paddingTop > 0 && (
        <div aria-hidden="true" style={{ height: paddingTop }} />
      )}
      {drawn.map(({ index, gapBefore, rowProps: measured }) => {
        const itemId = visibleIds[index];
        return (
          <Fragment key={itemId}>
            {gapBefore > 0 && (
              <div aria-hidden="true" style={{ height: gapBefore }} />
            )}
            {/* The space is inside, so that the measured height holds it. */}
            <div {...measured} className="pb-2 last:pb-0">
              <StockTakeItemCard {...rowProps(itemId)} />
            </div>
          </Fragment>
        );
      })}
      {paddingBottom > 0 && (
        <div aria-hidden="true" style={{ height: paddingBottom }} />
      )}
    </div>
  );
}
