import {
  forwardRef,
  memo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import type { StockTakeItem } from "@/modules/stock_takes/types/stock-takes";
import type { TranslateFn } from "@/types/i18n";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import {
  categoryLabel,
  formatQuantityLocalized,
  unitLabel,
} from "@/lib/i18nHelpers";
import { PhoneListRow, useFocusOnMount } from "@/module-sdk";
import {
  accountedCount,
  expectedOnPlace,
  noteNames,
  saveIsDisabled,
  type Discrepancy,
} from "@/modules/stock_takes/countField";
import { countedAmount } from "@/modules/stock_takes/countingQuantity";
import { recordMarks, rowPlace } from "@/modules/stock_takes/recordMarks";
import {
  CountMessages,
  CountPasses,
  CountReasonField,
  CountStepper,
} from "./StockTakeCountParts";
import StockTakeAway from "./StockTakeAway";
import type { StockTakeRowProps } from "./StockTakeItemCard";

interface Props extends StockTakeRowProps {
  open: boolean;
  onToggle: (itemId: string) => void;
  onSaveAndNext: (itemId: string) => void;
  /** Where a windowed list has the row, to measure it. */
  "data-index"?: number;
}

/** Expected and, once saved, counted; a blind count shows the counted alone. */
function rowFigures(
  t: TranslateFn,
  line: StockTakeItem | undefined,
  savedCount: number | null,
  blindMode: boolean,
) {
  const withUnit = (value: number | string | null | undefined) =>
    formatQuantityLocalized(t, value, line?.uom_symbol, line?.uom_rounding);
  const expected =
    line && line.system_quantity != null && !blindMode
      ? expectedOnPlace(line)
      : null;
  if (savedCount === null) {
    return expected === null
      ? {}
      : {
          value: withUnit(expected),
          subValue: t("stock_takes:item.expectedShort"),
        };
  }
  return {
    value: withUnit(savedCount),
    subValue:
      expected === null
        ? t("stock_takes:item.countedShort")
        : t("stock_takes:item.expectedAmount", { amount: withUnit(expected) }),
    difference:
      line && expected !== null
        ? accountedCount(savedCount, line) - Number(expected)
        : null,
    withUnit,
  };
}

/** The difference in words and, where the figures may be seen, its size. */
function DifferenceBadge({
  discrepancy,
  figures,
}: {
  discrepancy: Discrepancy;
  figures: ReturnType<typeof rowFigures>;
}) {
  const { t } = useTranslation(["stock_takes"]);
  if (!discrepancy) return null;
  const { difference, withUnit } = figures;
  return (
    <Badge variant={discrepancy === "missing" ? "danger" : "info"}>
      {discrepancy === "missing"
        ? t("discrepancyMissing")
        : t("discrepancySurplus")}
      {difference != null && withUnit && (
        <span className="ml-1 whitespace-nowrap tabular-nums">
          {difference > 0 ? "+" : ""}
          {withUnit(difference)}
        </span>
      )}
    </Badge>
  );
}

/** The note: a line to tap, and the box once there is something to write. */
function RowNote({
  itemId,
  note,
  discrepancy,
  productName,
  onNoteChange,
}: Pick<Props, "itemId" | "note" | "discrepancy" | "onNoteChange"> & {
  productName: string;
}) {
  const { t } = useTranslation(["stock_takes"]);
  const [asked, setAsked] = useState(false);
  // An emptied box stays: the note can still be saved as gone.
  const [had] = useState(note !== "");
  if (!asked && !had && note === "") {
    return (
      <Button
        type="button"
        variant="ghost"
        size="content"
        className="min-h-touch px-0 text-sm text-on-primary hover:bg-transparent"
        onClick={() => setAsked(true)}
        aria-label={t("item.addNoteFor", { name: productName })}
      >
        {t("item.addNote")}
      </Button>
    );
  }
  return (
    <NoteField
      focused={asked}
      value={note}
      onChange={(e) => onNoteChange(itemId, e.target.value)}
      placeholder={t("item.notePlaceholder")}
      {...noteNames(t, discrepancy, productName)}
    />
  );
}

function NoteField({
  focused,
  ...input
}: ComponentProps<typeof Input> & { focused: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useFocusOnMount(ref, focused);
  return (
    <div className="mt-2 w-full">
      <Input ref={ref} type="text" {...input} />
    </div>
  );
}

/** One product of a phone's count: a line, plus box and buttons for the one being counted. */
const StockTakePhoneRow = memo(
  forwardRef<HTMLLIElement, Props>(function StockTakePhoneRow(props, ref) {
    const {
      itemId,
      item,
      stockTakeItem,
      countedPlace,
      counted,
      savedCount,
      discrepancy,
      twin,
      isUnsaved,
      awaitingRecount,
      blindMode,
      saveError,
      reasonCode,
      reasonRequired = true,
      isInProgress,
      onAnswerHeld,
      open,
      onToggle,
    } = props;
    const { t } = useTranslation(["stock_takes"]);
    const name = item?.name ?? stockTakeItem?.item_name ?? itemId;
    const marks = recordMarks(t, item, stockTakeItem, twin);
    const details = [rowPlace(stockTakeItem, countedPlace), ...marks].filter(
      Boolean,
    );
    const figures = rowFigures(t, stockTakeItem, savedCount, blindMode);

    const badges: ReactNode[] = [];
    if (savedCount === 0 && !discrepancy) {
      badges.push(
        <Badge key="zero" variant="warning">
          {t("countedZero")}
        </Badge>,
      );
    }
    if (isUnsaved) {
      const needsCount = countedAmount(counted) === null;
      badges.push(
        <Badge key="unsaved">
          {t(needsCount ? "item.unsavedNeedsCount" : "item.unsaved")}
        </Badge>,
      );
    }
    if (awaitingRecount) {
      badges.push(
        <Badge key="recount" variant="info">
          {t("item.awaitingRecount")}
        </Badge>,
      );
    }
    if (discrepancy) {
      badges.push(
        <DifferenceBadge
          key="difference"
          discrepancy={discrepancy}
          figures={figures}
        />,
      );
    }
    if (discrepancy && reasonRequired && reasonCode === "") {
      badges.push(
        <Badge key="reason" variant="warning">
          {t("item.reasonNeeded")}
        </Badge>,
      );
    }

    return (
      <PhoneListRow
        ref={ref}
        data-index={props["data-index"]}
        data-testid="stock-take-item-card"
        data-item-id={itemId}
        title={
          <>
            {name}
            {/* Twin records share a name; the button says the marks too. */}
            {marks.length > 0 && (
              <span className="sr-only">, {marks.join(", ")}</span>
            )}
          </>
        }
        onOpen={() => onToggle(itemId)}
        expanded={open}
        badges={badges.length > 0 ? badges : undefined}
        value={figures.value}
        subValue={figures.subValue}
        footer={
          <>
            <StockTakeAway
              line={stockTakeItem}
              productName={[name, ...marks].join(", ")}
              onAnswer={
                isInProgress
                  ? (heldCounted) => onAnswerHeld(itemId, heldCounted)
                  : undefined
              }
            />
            {!open && saveError && (
              <p role="alert" className="text-xs font-medium text-red-600">
                {saveError}
              </p>
            )}
          </>
        }
        panel={<OpenRow {...props} productName={[name, ...marks].join(", ")} />}
      >
        {details.length > 0 && (
          <p className="break-words text-xs text-on-secondary">
            {details.join(" · ")}
          </p>
        )}
      </PhoneListRow>
    );
  }),
);

export default StockTakePhoneRow;

/** What the row being counted adds under its line. */
function OpenRow({
  itemId,
  item,
  stockTakeItem,
  counted,
  discrepancy,
  isSaved,
  awaitingRecount,
  counts,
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
  onSaveAndNext,
  onRequestRecount,
  productName,
}: Props & { productName: string }) {
  const { t } = useTranslation(["stock_takes", "common"]);
  const catalogue = [
    item?.barcode && `${t("item.barcode")}: ${item.barcode}`,
    item?.category && categoryLabel(t, item.category.code, item.category.name),
  ].filter(Boolean);
  return (
    <>
      {isInProgress && (
        <>
          <div className="flex items-center gap-1.5 pt-1">
            <CountStepper
              itemId={itemId}
              productName={productName}
              unit={unitLabel(t, stockTakeItem?.uom_symbol)}
              counted={counted}
              blindMode={blindMode}
              saveError={saveError}
              fieldClassName="min-w-0 flex-1 [&_input]:px-1 [&_input]:placeholder:text-sm"
              placeholder={t("item.countPlaceholder")}
              keepsFocus
              onQuantityChange={onQuantityChange}
              onQuantityStep={onQuantityStep}
              onEnter={() => {
                if (!saveIsDisabled(false, counted)) onSaveAndNext(itemId);
              }}
              onBlur={() => {
                if (!saveIsDisabled(isSaved, counted)) onSave(itemId);
              }}
            />
            {/* Blur saves the box, so the number may be on its way: the button then
            only moves on. */}
            <Button
              className="shrink-0 px-3"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onSaveAndNext(itemId)}
              disabled={saveIsDisabled(false, counted)}
              aria-label={t("item.saveCount", { name: productName })}
            >
              {t("common:actions.save")}
            </Button>
          </div>
          <CountMessages
            itemId={itemId}
            counted={counted}
            saveError={saveError}
          />
        </>
      )}
      <CountPasses counts={counts} />
      {catalogue.length > 0 && (
        <p className="mt-2 text-xs text-on-secondary">
          {catalogue.join(" • ")}
        </p>
      )}
      {isInProgress && (
        <div className="flex flex-wrap items-center gap-x-6">
          <RowNote
            itemId={itemId}
            note={note}
            discrepancy={discrepancy}
            productName={productName}
            onNoteChange={onNoteChange}
          />
          {discrepancy && !awaitingRecount && (
            <Button
              type="button"
              variant="ghost"
              size="content"
              className="min-h-touch px-0 text-sm text-on-primary hover:bg-transparent"
              leftIcon={<RotateCcw size={16} />}
              onClick={() => onRequestRecount(itemId)}
              aria-label={t("item.countAgainFor", { name: productName })}
            >
              {t("item.countAgainShort")}
            </Button>
          )}
        </div>
      )}
      {isInProgress && discrepancy && (
        <div className="mt-2">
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
    </>
  );
}
