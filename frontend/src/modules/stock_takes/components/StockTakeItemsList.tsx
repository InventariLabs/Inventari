import { useTranslation } from "react-i18next";
import { Package } from "lucide-react";
import { toAmount } from "@/utils/formatters";
import type { StockTakeDiscrepancyCode } from "@/modules/stock_takes/discrepancyCodes";
import {
  countRows,
  type CountRowsQuery,
} from "@/modules/stock_takes/countRows";
import type { PhoneCounting } from "@/modules/stock_takes/hooks/usePhoneCounting";
import { PhoneList } from "@/module-sdk";
import StockTakeItemCard, { type StockTakeRowProps } from "./StockTakeItemCard";
import StockTakePhoneRow from "./StockTakePhoneRow";

interface Props extends CountRowsQuery {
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
  isUpdatePending: boolean;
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
  allItemIds,
  showDiscrepancies,
  countedQuantities,
  notes,
  reasons,
  saveErrors = {},
  triedToSave,
  reasonRequired,
  stockTakeStatus,
  blindMode,
  isUpdatePending,
  locationLevelFilter,
  shelfId,
  countedPlace,
  getItemById,
  getStockTakeItem,
  hasDiscrepancy,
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
  const { visibleIds, twinOf, shelfHasRows } = countRows(t, {
    allItemIds,
    showDiscrepancies,
    locationLevelFilter,
    shelfId,
    getItemById,
    getStockTakeItem,
    hasDiscrepancy,
  });

  if (visibleIds.length === 0) {
    // "Nothing was expected here" is a statement about the shelf, so it is
    // made only when the shelf has no row at all — not when a filter hides them.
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
    // an uncounted line is not "saved" — only an explicit
    // count equal to the server value disables the save button.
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
      counts: stockTakeItem?.counts ?? [],
      onRequestRecount,
      isUpdatePending,
      isInProgress: stockTakeStatus === "in_progress",
      blindMode,
      saveError: saveErrors[itemId] ?? null,
      note: notes[itemId] || "",
      reasonCode: reasons[itemId]?.code ?? "",
      reasonNote: reasons[itemId]?.note ?? "",
      showReasonErrors: Boolean(triedToSave[itemId]),
      reasonRequired,
      onReasonChange,
      onNoteChange,
      onQuantityChange,
      onQuantityStep,
      onSave,
      onAnswerHeld,
    };
  };

  if (phone) {
    return (
      <PhoneList>
        {visibleIds.map((itemId) => (
          <StockTakePhoneRow
            key={itemId}
            {...rowProps(itemId)}
            open={phone.openId === itemId}
            onToggle={phone.onToggle}
            onSaveAndNext={phone.onSaveAndNext}
          />
        ))}
      </PhoneList>
    );
  }

  return (
    <div className="space-y-2">
      {visibleIds.map((itemId) => (
        <StockTakeItemCard key={itemId} {...rowProps(itemId)} />
      ))}
    </div>
  );
}
