import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ClipboardPaste } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils";
import type { RegisterBeforeSubmit } from "@/lib/moduleRegistry";
import type { PutawayPreviewLine } from "@/modules/warehouse/api/putaway";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import type { RowRefusal } from "@/modules/warehouse/hooks/useRowRefusals";
import { CartonNotice, useCartonCode } from "./cartonCode";
import { ReceiveLineRow } from "./ReceiveLineRow";
import { ReceiveScanField } from "./ReceiveScanField";
import type { ReceiveDraftLine, RowPatch, ScannedLot } from "./receiveDraft";

interface Props {
  /** Handed to other modules' fields on each row. */
  registerBeforeSubmit: RegisterBeforeSubmit;
  lines: ReceiveDraftLine[];
  /** What the reader can do on an empty sheet: a delivery may wait on an
   *  order, a return and an internal receipt have none. */
  emptyHint: string;
  plans: Map<string, PutawayPreviewLine>;
  planFetching: boolean;
  showPrices: boolean;
  /** The money the prices are in, named beside each price box. */
  currency: string | undefined;
  /** The profile's VAT handling: "NONE" hides the rate beside the price. */
  taxHandling: string;
  canWrite: boolean;
  focusLineKey: string | null;
  /** Rows of an order line whose delivered rows together fall short. */
  shortKeys: Set<string>;
  /** Rows the server refused for want of an expiry date. */
  undatedKeys: Set<string>;
  /** Rows whose typed values the server refused, by row key. */
  refusals: ReadonlyMap<string, RowRefusal>;
  scanRef: RefObject<HTMLInputElement>;
  onSelectProduct: (
    product: ProductSearchResult,
    lot?: ScannedLot,
    oneMore?: boolean,
  ) => void;
  onFocusHandled: () => void;
  onUpdate: (key: string, patch: RowPatch) => void;
  onRemove: (key: string) => void;
  onAddLot: (key: string) => void;
  onQuantityEnter: (index: number) => void;
  onOpenImport: () => void;
  onTogglePrices: () => void;
}

/** The lines card: the scan field, the counts and the plan per row. */
export function ReceiveLinesCard({
  registerBeforeSubmit,
  lines,
  emptyHint,
  plans,
  planFetching,
  showPrices,
  currency,
  taxHandling,
  canWrite,
  focusLineKey,
  shortKeys,
  undatedKeys,
  refusals,
  scanRef,
  onSelectProduct,
  onFocusHandled,
  onUpdate,
  onRemove,
  onAddLot,
  onQuantityEnter,
  onOpenImport,
  onTogglePrices,
}: Props) {
  const { t } = useTranslation("warehouse");
  const showTax = showPrices && taxHandling !== "NONE";
  const columns = 5 + Number(showPrices) + Number(showTax);
  const { carton, keepCarton, dropCarton, selectProduct } =
    useCartonCode(onSelectProduct);

  return (
    <Card className="overflow-hidden p-0">
      {/* The buttons take the search field's height, so the row reads as one
          line of controls rather than a field with two smaller buttons. */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm md:text-base font-semibold text-on">
          {t("receive.linesTitle")}
        </h2>
        <ReceiveScanField
          ref={scanRef}
          disabled={!canWrite}
          onSelect={selectProduct}
          onCarton={keepCarton}
          hearsScanner
        />
        <Button
          type="button"
          variant="ghost"
          leftIcon={<ClipboardPaste size={16} />}
          disabled={!canWrite}
          onClick={onOpenImport}
        >
          {t("receive.pasteRows")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          aria-pressed={showPrices}
          onClick={onTogglePrices}
        >
          {showPrices ? t("receive.hidePrices") : t("receive.addPrices")}
        </Button>
      </div>

      {carton && (
        <div className="border-b border-border px-4 py-2">
          <CartonNotice code={carton.code} onDismiss={dropCarton} />
        </div>
      )}

      <div className="relative overflow-x-auto">
        {/* An empty list needs no columns' width, which would cut its
            sentence off on a tablet. */}
        <table
          className={cn(
            "w-full border-collapse",
            lines.length > 0 && "min-w-[64rem]",
          )}
        >
          <thead>
            <tr className="whitespace-nowrap text-left text-xs text-on-secondary">
              <th scope="col" className="w-full px-4 py-2 font-medium">
                {t("receive.product")}
              </th>
              <th scope="col" className="px-2 py-2 font-medium">
                {t("receive.ordered")}
              </th>
              <th scope="col" className="px-2 py-2 font-medium">
                {t("receive.received")}
              </th>
              <th scope="col" className="px-2 py-2 font-medium">
                {t("receive.putOn")}
              </th>
              {showPrices && (
                <th scope="col" className="px-2 py-2 font-medium">
                  {t("receive.unitPrice")}
                </th>
              )}
              {showTax && (
                <th scope="col" className="px-2 py-2 font-medium">
                  {t("receive.vatRate")}
                </th>
              )}
              <th scope="col" className="w-10 px-2 py-2">
                <span className="sr-only">{t("receive.remove")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 ? (
              <tr>
                <td colSpan={columns} className="px-4 py-10 text-center">
                  <p className="text-sm font-medium text-on">
                    {t("receive.emptyTitle")}
                  </p>
                  <p className="mt-1 text-sm text-on-secondary">{emptyHint}</p>
                </td>
              </tr>
            ) : (
              lines.map((line, index) => (
                <ReceiveLineRow
                  key={line.key}
                  line={line}
                  index={index}
                  registerBeforeSubmit={registerBeforeSubmit}
                  plan={plans.get(line.key)}
                  planChecking={planFetching}
                  showPrices={showPrices}
                  showTax={showTax}
                  currency={currency}
                  canWrite={canWrite}
                  focusLineKey={focusLineKey}
                  shortLine={shortKeys.has(line.key)}
                  needsExpiry={undatedKeys.has(line.key)}
                  refusal={refusals.get(line.key)}
                  onFocusHandled={onFocusHandled}
                  onUpdate={onUpdate}
                  onRemove={onRemove}
                  onAddLot={onAddLot}
                  onQuantityEnter={onQuantityEnter}
                />
              ))
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
