import { memo, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { TypedSlot } from "@/components/Slot";
import type { RegisterBeforeSubmit } from "@/lib/moduleRegistry";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { SCANNER_KEEP_ATTRIBUTE } from "@/hooks/useScannerInput";
import { UnitPriceInput } from "@/modules/shared/components/UnitPrice";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityLocale } from "@/utils/formatters";
import { ShelfSelect } from "@/modules/warehouse/components/LineTargetPicker";
import type { PutawayPreviewLine } from "@/modules/warehouse/api/putaway";
import { PutawayPlanSentence } from "./PutawayPlanSentence";
import { LotUnclearNote } from "./LotUnclearNote";
import { ReceiveLineHeld } from "./ReceiveLineHeld";
import { ReceiveLineProduct } from "./ReceiveLineProduct";
import { withModuleValues } from "@/modules/warehouse/components/documentFormShared";
import {
  refusedFields,
  type RowRefusal,
} from "@/modules/warehouse/hooks/useRowRefusals";
import {
  draftLineView,
  isHeld,
  typedAmount,
  type ReceiveDraftLine,
  type RowPatch,
} from "./receiveDraft";

/** What every row of the sheet is drawn with. */
export interface RowView {
  showPrices: boolean;
  showTax: boolean;
  currency: string | undefined;
  canWrite: boolean;
}

/** What every row of the sheet can ask for. */
export interface RowActions {
  /** Handed to other modules' fields on the row. */
  registerBeforeSubmit: RegisterBeforeSubmit;
  onFocusHandled: () => void;
  onUpdate: (key: string, patch: RowPatch) => void;
  onRemove: (key: string) => void;
  /** The goods came in more than one lot: a row for the next one. */
  onAddLot: (key: string) => void;
  /** Enter in a count moves to the next row, or back to the scan field. */
  onQuantityEnter: (index: number) => void;
}

interface Props {
  line: ReceiveDraftLine;
  index: number;
  plan: PutawayPreviewLine | undefined;
  planChecking: boolean;
  /** The row a scan or paste just created: its count takes the focus. */
  focusLineKey: string | null;
  /**
   * The order line behind this row arrived short, counted over all its rows.
   */
  shortLine: boolean;
  /** The server refused the receipt until this row carries an expiry date. */
  needsExpiry: boolean;
  /** The values of this row the server refused, for their fields to show. */
  refusal?: RowRefusal;
  view: RowView;
  actions: RowActions;
}

/** Memoized: typing into one row redraws that row only. */
export const ReceiveLineRow = memo(function ReceiveLineRow({
  line,
  index,
  plan,
  planChecking,
  focusLineKey,
  shortLine,
  needsExpiry,
  refusal,
  view,
  actions,
}: Props) {
  const { showPrices, showTax, currency, canWrite } = view;
  const {
    registerBeforeSubmit,
    onFocusHandled,
    onUpdate,
    onRemove,
    onAddLot,
    onQuantityEnter,
  } = actions;
  const { t } = useTranslation("warehouse");
  const quantityRef = useRef<HTMLInputElement>(null);
  const hasDetails = Boolean(line.batchNumber || line.expiryDate);
  const [detailsOpen, setDetailsOpen] = useState(
    hasDetails || line.anotherLot === true || line.lotUnclear === true,
  );
  // The held quantity is not a detail to hide.
  const [heldOpen, setHeldOpen] = useState(isHeld(line));

  // A pasted lot or expiry lands on a row already mounted with its details
  // folded; open them so the reader sees what arrived. A row closed by hand
  // stays closed until the next arrival.
  useEffect(() => {
    if (hasDetails) setDetailsOpen(true);
  }, [hasDetails]);

  useEffect(() => {
    if (line.lotUnclear) setDetailsOpen(true);
  }, [line.lotUnclear]);

  // The refusal names this row, and its date field is where the answer goes.
  useEffect(() => {
    if (needsExpiry) setDetailsOpen(true);
  }, [needsExpiry]);

  const refused = refusedFields(refusal, line);
  const heldRefused = refused.heldQuantity.error;
  const lotRefused = refused.batchNumber.error;
  // A refused value shows in the same pass that marks it, and its panel stays
  // open while the reader corrects it.
  useEffect(() => {
    if (heldRefused) setHeldOpen(true);
    if (lotRefused) setDetailsOpen(true);
  }, [heldRefused, lotRefused]);
  const showHeld = heldOpen || Boolean(heldRefused);
  const showDetails = detailsOpen || Boolean(lotRefused);

  useEffect(() => {
    if (focusLineKey !== line.key) return;
    quantityRef.current?.focus();
    quantityRef.current?.select();
    onFocusHandled();
  }, [focusLineKey, line.key, onFocusHandled]);

  const quantity = typedAmount(line.quantity);
  const quantityInvalid = !Number.isFinite(quantity) || quantity <= 0;
  const expiryMissing = needsExpiry && !line.expiryDate;
  const columns = 5 + Number(showPrices) + Number(showTax);

  return (
    <>
      <tr className="border-t border-border align-top">
        <td className="px-4 py-2.5">
          <div className="flex flex-col gap-0.5">
            {/* As tall as the inputs beside it, so the name sits on their line. */}
            <div className="flex min-h-control md:min-h-10 flex-col justify-center">
              <span className="text-sm font-semibold text-on">{line.name}</span>
              {(line.sku || line.barcode) && (
                <span className="text-xs text-on-secondary">
                  {line.sku || line.barcode}
                </span>
              )}
            </div>
            <ReceiveLineProduct
              line={line}
              canWrite={canWrite}
              onUpdate={onUpdate}
            />
            <Button
              type="button"
              variant="ghost"
              size="inline"
              className="self-start text-xs text-on-primary hover:bg-transparent hover:underline"
              aria-expanded={showDetails}
              onClick={() => setDetailsOpen((open) => !open)}
            >
              {t("receive.lotAndExpiry")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="inline"
              className="self-start text-xs text-on-primary hover:bg-transparent hover:underline"
              aria-expanded={showHeld}
              onClick={() => setHeldOpen((open) => !open)}
            >
              {t("receive.damagedOrOnHold")}
            </Button>
          </div>
        </td>
        <td className="whitespace-nowrap px-2 py-2.5 text-xs tabular-nums text-on-secondary">
          <div className="flex min-h-control md:min-h-10 items-center">
            {line.ordered !== null
              ? `${formatQuantityLocale(line.ordered)} ${unitLabel(t, line.uomSymbol)}`.trim()
              : "—"}
          </div>
        </td>
        <td className="px-2 py-2.5">
          <div className="flex w-32 items-start gap-1.5">
            <Input
              ref={quantityRef}
              type="text"
              inputMode="decimal"
              aria-label={t("receive.quantityLabel", { product: line.name })}
              aria-invalid={
                quantityInvalid || Boolean(refused.quantity.error) || undefined
              }
              {...refused.quantity}
              value={line.quantity}
              disabled={!canWrite}
              onChange={(event) =>
                onUpdate(line.key, { quantity: event.target.value })
              }
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                onQuantityEnter(index);
              }}
              wrapperClassName="w-20"
              className="text-right tabular-nums"
              {...{ [SCANNER_KEEP_ATTRIBUTE]: "" }}
            />
            <span className="flex h-control items-center text-xs text-on-secondary md:h-10">
              {unitLabel(t, line.uomSymbol)}
            </span>
          </div>
          {shortLine && (
            <span className="mt-1 block text-xs text-on-warning">
              {t("receive.shortLine")}
            </span>
          )}
        </td>
        <td className="min-w-80 px-2 py-2.5">
          <ShelfSelect
            value={line.targetLocationId}
            plannedId={plan?.planned_location_id}
            disabled={!canWrite}
            onChange={(target) =>
              onUpdate(line.key, { targetLocationId: target })
            }
            wrapperClassName="w-80"
          />
          <div className="mt-1 max-w-80 empty:hidden">
            <PutawayPlanSentence plan={plan} checking={planChecking} />
          </div>
        </td>
        {showPrices && (
          <td className="px-2 py-2.5">
            <UnitPriceInput
              type="text"
              aria-label={t("receive.unitPriceLabel", { product: line.name })}
              value={line.unitPrice}
              uomId={line.uomId}
              uomSymbol={line.uomSymbol}
              currency={currency}
              {...refused.unitPrice}
              disabled={!canWrite}
              onChange={(unitPrice) => onUpdate(line.key, { unitPrice })}
              wrapperClassName="w-48"
              className="text-right tabular-nums"
              {...{ [SCANNER_KEEP_ATTRIBUTE]: "" }}
            />
          </td>
        )}
        {showTax && (
          <td className="px-2 py-2.5">
            <Input
              type="text"
              inputMode="decimal"
              aria-label={t("receive.vatLabel", { product: line.name })}
              value={line.taxRate}
              {...refused.taxRate}
              disabled={!canWrite}
              onChange={(event) =>
                onUpdate(line.key, { taxRate: event.target.value })
              }
              wrapperClassName="w-20"
              className="text-right tabular-nums"
              {...{ [SCANNER_KEEP_ATTRIBUTE]: "" }}
            />
          </td>
        )}
        <td className="px-2 py-2.5 text-right">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("receive.removeLine", { product: line.name })}
            disabled={!canWrite}
            onClick={() => onRemove(line.key)}
          >
            <Trash2 size={16} />
          </Button>
        </td>
      </tr>
      {showHeld && (
        <tr className="border-t border-border/60 bg-surface-inset/40">
          <td colSpan={columns} className="px-4 py-2">
            <ReceiveLineHeld
              line={line}
              canWrite={canWrite}
              refused={refused.heldQuantity}
              onUpdate={onUpdate}
            />
          </td>
        </tr>
      )}
      {showDetails && (
        <tr className="border-t border-border/60 bg-surface-inset/40">
          <td colSpan={columns} className="px-4 py-2">
            <LotUnclearNote line={line} className="mb-2" />
            <div className="flex flex-wrap items-end gap-3">
              <Input
                label={t("receive.lot")}
                value={line.batchNumber}
                {...refused.batchNumber}
                disabled={!canWrite}
                onChange={(event) =>
                  onUpdate(line.key, { batchNumber: event.target.value })
                }
                wrapperClassName="w-48"
                {...{ [SCANNER_KEEP_ATTRIBUTE]: "" }}
              />
              <DateInput
                label={t("receive.expiry")}
                value={line.expiryDate}
                disabled={!canWrite}
                error={expiryMissing ? t("receive.expiryNeeded") : undefined}
                onChange={(value) => onUpdate(line.key, { expiryDate: value })}
                wrapperClassName="w-56"
              />
              <Button
                type="button"
                variant="ghost"
                leftIcon={<Plus size={16} />}
                aria-label={t("receive.addLotFor", { product: line.name })}
                disabled={!canWrite}
                onClick={() => onAddLot(line.key)}
              >
                {t("receive.addLot")}
              </Button>
            </div>
          </td>
        </tr>
      )}
      {/* Other modules' fields for this line, in a row of their own under the
          lot panel, as such a field may be about the lot (a certificate). The
          row hides itself while the slot draws nothing; the field stays
          mounted, and so does its pre-submit check. */}
      <tr className="bg-surface-inset/40 has-[>td:empty]:hidden has-[.slot-container:empty]:hidden">
        <td colSpan={columns} className="px-4 py-2">
          <TypedSlot
            name="document_line_form_extra"
            className="max-w-md"
            data={{
              action: "receive",
              documentType: "IN",
              line: draftLineView(line),
              // Computed from the row as it stands when the write lands, so two
              // modules writing at once each keep their own key.
              setMetaData: (module, values) =>
                onUpdate(line.key, (row) => ({
                  metaData: withModuleValues(row.metaData, module, values),
                })),
              registerBeforeSubmit,
            }}
          />
        </td>
      </tr>
    </>
  );
});
