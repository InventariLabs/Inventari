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
  // Sixty-four of these buttons on a page of thirty-two products, and every one
  // of them announced itself as nothing at all. The name has to say which shelf
  // line it belongs to, or the reader counts blind. Two records of one product
  // on one shelf are told apart by their batch and expiry, in the name too.
  const productName = [
    item?.name ?? stockTakeItem?.item_name ?? itemId,
    ...recordMarks(t, item, stockTakeItem, twin),
  ].join(", ");
  // The two step buttons say what a step is: "one more" is one kilogram on a
  // weighed row, not one banana — and in the reader's word for it ("szt."),
  // not the record's ("pcs"), which is what a screen reader would announce.
  // `unitLabel` is the one place that decides the word, as
  // `StockTakeItemFigures` beside it does for the figures.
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
          // below the xs breakpoint (475 px) the controls move to
          // their own full-width row under the product name — at 390 px the
          // previous single-row layout pushed "+" and the save button past
          // the right edge of the card with no horizontal scroll. 44 px
          // (h-11) touch targets for the main counting controls.
          <div className="flex flex-wrap items-center gap-2 w-full xs:flex-nowrap xs:w-auto">
            {discrepancy && !awaitingRecount && (
              // The first answer to a difference nobody expected is to count
              // it again, not to approve it. The row keeps its number and
              // will not post until somebody has looked a second time. It
              // stands before the stepper from xs up, so on a right-aligned
              // row the stepper and the save button end at the same edge on
              // every row. Below xs the row fills the card and is left
              // aligned: a button before the stepper pushed "−" 52px to the
              // right, so there the recount takes its own line under the
              // controls and the stepper keeps the same place on every row.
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

      {/* A line with a difference has the reason field below, with a note of
          its own; a second empty box would ask for the same remark twice. A
          note already on the line — typed before the difference showed — stays
          here to be read and changed, or the counter believes it was lost. It
          stays while the record still holds one too: emptying the box would
          otherwise unmount it on the last keystroke, and the deletion could
          never be saved. */}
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

      {/* Only where there is a difference to explain, and only once the
          count has been recorded: the flag is the server's answer, so the
          field cannot appear before the number is in and cannot tell a blind
          counter that their number was wrong before they have committed it. */}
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
