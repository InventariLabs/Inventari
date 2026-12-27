import { memo } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw, Save } from "lucide-react";
import type { Item } from "@/types";
import type {
  StockTakeCount,
  StockTakeItem,
} from "@/modules/stock_takes/types/stock-takes";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { unitLabel } from "@/lib/i18nHelpers";
import {
  noteNames,
  saveIsDisabled,
  showsGeneralNote,
} from "@/modules/stock_takes/countField";
import { countedAmount } from "@/modules/stock_takes/countingQuantity";
import { cn } from "@/lib/utils";
import type { StockTakeDiscrepancyCode } from "@/modules/stock_takes/discrepancyCodes";
import { recordMarks, type Twin } from "@/modules/stock_takes/recordMarks";
import {
  CountMessages,
  CountPasses,
  CountReasonField,
  CountStepper,
} from "./StockTakeCountParts";
import StockTakeAway from "./StockTakeAway";
import StockTakeItemCardHeader from "./StockTakeItemCardHeader";
import StockTakeItemFigures from "./StockTakeItemFigures";

export interface StockTakeRowProps {
  itemId: string;
  item: Item | undefined;
  stockTakeItem: StockTakeItem | undefined;
  /** The path of the place being counted, which a row does not repeat. */
  countedPlace?: string;
  /** What the box holds, as typed — see `useCountingDrafts`. */
  counted: string;
  savedCount: number | null;
  discrepancy: "missing" | "surplus" | null;
  twin?: Twin | null;
  isSaved: boolean;
  isUnsaved: boolean;
  awaitingRecount: boolean;
  counts: StockTakeCount[];
  onRequestRecount: (itemId: string) => void;
  /** Saves are queued one by one and deduplicated per row; a save on
   * another row must not hold this box's Enter or blur back. */
  isUpdatePending?: boolean;
  isInProgress: boolean;
  blindMode: boolean;
  /** Why the last save of this row was refused, shown on the row itself. */
  saveError?: string | null;
  note: string;
  reasonCode: StockTakeDiscrepancyCode | "";
  reasonNote: string;
  showReasonErrors: boolean;
  /** Whether completing refuses a difference with no reason (a tolerance is set). */
  reasonRequired?: boolean;
  onReasonChange: (
    itemId: string,
    reason: { code: StockTakeDiscrepancyCode | ""; note: string },
  ) => void;
  onNoteChange: (itemId: string, value: string) => void;
  onQuantityChange: (itemId: string, text: string) => void;
  onQuantityStep: (itemId: string, delta: number) => void;
  onSave: (itemId: string) => void;
  /** Says whether the goods held for a document were among those counted. */
  onAnswerHeld: (itemId: string, heldCounted: boolean) => void;
}

const StockTakeItemCard = memo(function StockTakeItemCard({
  itemId,
  item,
  stockTakeItem,
  countedPlace,
  counted,
  savedCount,
  discrepancy,
  twin,
  isSaved,
  isUnsaved,
  awaitingRecount,
  counts,
  onRequestRecount,
  isInProgress,
  blindMode,
  saveError,
  note,
  reasonCode,
  reasonNote,
  showReasonErrors,
  reasonRequired = true,
  onReasonChange,
  onNoteChange,
  onQuantityChange,
  onQuantityStep,
  onSave,
  onAnswerHeld,
}: StockTakeRowProps) {
  const { t } = useTranslation(["stock_takes"]);
  // The buttons' name says which line: product plus, for two records on one
  // shelf, batch and expiry.
  const productName = [
    item?.name ?? stockTakeItem?.item_name ?? itemId,
    ...recordMarks(t, item, stockTakeItem, twin),
  ].join(", ");
  // The step is named in the row's unit, in the reader's word (`unitLabel`, as
  // StockTakeItemFigures uses).
  const unit = unitLabel(t, stockTakeItem?.uom_symbol);
  return (
    <div
      data-testid="stock-take-item-card"
      data-item-id={itemId}
      className={`bg-surface-card rounded-xl p-4 border shadow-sm ${discrepancy ? "border-amber-300" : ""}`}
    >
      <div className="flex flex-col gap-3 xs:flex-row xs:items-start xs:justify-between">
        <div className="flex-1">
          <StockTakeItemCardHeader
            itemId={itemId}
            item={item}
            stockTakeItem={stockTakeItem}
            countedPlace={countedPlace}
            savedCount={savedCount}
            discrepancy={discrepancy}
            twin={twin}
            isUnsaved={isUnsaved}
            needsCount={countedAmount(counted) === null}
            awaitingRecount={awaitingRecount}
          />
          {stockTakeItem &&
            stockTakeItem.system_quantity !== null &&
            !blindMode && (
              <StockTakeItemFigures
                stockTakeItem={stockTakeItem}
                savedCount={savedCount}
                discrepancy={discrepancy}
              />
            )}
        </div>

        {isInProgress && (
          // Below xs (475px) the controls take their own row, or "+" and save are cut off
          // at 390px.
          <div className="flex flex-wrap items-center gap-2 w-full xs:flex-nowrap xs:w-auto">
            {discrepancy && !awaitingRecount && (
              // An unexpected difference is recounted before approval: the row keeps its
              // number and does not post until a second look. From xs up it sits before the
              // stepper so steppers align; below xs it takes its own line, else it pushes "−"
              // right.
              <div className="order-last flex w-full basis-full justify-end xs:contents">
                <Button
                  size="icon"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => onRequestRecount(itemId)}
                  aria-label={t("item.countAgain", { name: productName })}
                >
                  <RotateCcw size={18} />
                </Button>
              </div>
            )}
            <CountStepper
              itemId={itemId}
              productName={productName}
              unit={unit}
              counted={counted}
              blindMode={blindMode}
              saveError={saveError}
              fieldClassName="flex-1 min-w-0 xs:flex-none xs:w-16"
              onQuantityChange={onQuantityChange}
              onQuantityStep={onQuantityStep}
              onEnter={() => {
                if (!saveIsDisabled(isSaved, counted)) onSave(itemId);
              }}
              onBlur={() => {
                if (!saveIsDisabled(isSaved, counted)) onSave(itemId);
              }}
            />
            <Button
              size="icon"
              className={cn(
                "shrink-0",
                isSaved
                  ? "bg-success-600 hover:bg-success-700 text-white"
                  : "bg-primary-700 dark:bg-primary-800 hover:bg-primary-800 dark:hover:bg-primary-900 text-white",
              )}
              onClick={() => onSave(itemId)}
              disabled={saveIsDisabled(isSaved, counted)}
              aria-label={t("item.saveCount", { name: productName })}
            >
              <Save size={18} />
            </Button>
          </div>
        )}
      </div>

      {isInProgress && (
        <CountMessages
          itemId={itemId}
          counted={counted}
          saveError={saveError}
        />
      )}

      <StockTakeAway
        line={stockTakeItem}
        productName={productName}
        onAnswer={
          isInProgress
            ? (heldCounted) => onAnswerHeld(itemId, heldCounted)
            : undefined
        }
      />

      <CountPasses counts={counts} />

      {/* On a line with a difference the reason has its own note, so this box
      shows only while it or the record holds one: otherwise an earlier note
      looks lost, or emptying it unmounts the box before the deletion
      saves. */}
      {isInProgress && showsGeneralNote(discrepancy, note, stockTakeItem) && (
        <div className="mt-3">
          <Input
            type="text"
            value={note}
            onChange={(e) => onNoteChange(itemId, e.target.value)}
            placeholder={t("item.notePlaceholder")}
            {...noteNames(t, discrepancy, productName)}
          />
        </div>
      )}

      {/* Only for a difference, and after the count is saved (the server's
      flag), so a blind counter is not told before committing. */}
      {isInProgress && discrepancy && (
        <div className="mt-3">
          <CountReasonField
            itemId={itemId}
            reasonCode={reasonCode}
            reasonNote={reasonNote}
            showErrors={showReasonErrors}
            required={reasonRequired}
            onReasonChange={onReasonChange}
          />
        </div>
      )}
    </div>
  );
});

export default StockTakeItemCard;
