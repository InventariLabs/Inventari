import { lazy, Suspense, useEffect, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Camera, ScanLine, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import { unitLabel } from "@/lib/i18nHelpers";
import { LineQuantityStepper } from "@/modules/warehouse/components/LineQuantityStepper";
import { ReceiveScanField } from "./ReceiveScanField";
import {
  lineForProduct,
  typedAmount,
  type ReceiveDraftLine,
  type ScannedLot,
  type RowPatch,
} from "./receiveDraft";
import { CartonNotice, useCartonCode } from "./cartonCode";
import type { ScannedProduct } from "./findScannedProduct";
import { LotUnclearNote } from "./LotUnclearNote";

/** The phone's one door into the receiving session. */
export interface PhoneDoor {
  canWrite: boolean;
  starting: boolean;
  onStart: () => void;
}

/** The goods on the sheet: the order's rows, and what came beside them. */
export interface PhoneGoods {
  lines: ReceiveDraftLine[];
  scanRef: RefObject<HTMLInputElement>;
  onSelect: (product: ProductSearchResult, lot?: ScannedLot) => void;
  onUpdate: (key: string, patch: RowPatch) => void;
  onRemove: (key: string) => void;
}

interface Props {
  door: PhoneDoor;
  /** A waiting order is chosen: the delivery has lines to walk. */
  hasOrder: boolean;
  ordersLoading: boolean;
  goods: PhoneGoods;
  /** What stops the start: a missing field, or the save the server refused. */
  error: string | null;
}

/** The camera's own chunk, fetched the first time the worker opens it. */
const ReceiveCamera = lazy(() => import("./ReceiveCamera"));

/** The camera beside the scan field, opened and closed by one button. */
function CameraScan({
  disabled,
  onSelect,
  onCarton,
}: {
  disabled: boolean;
  onSelect: (product: ProductSearchResult, lot?: ScannedLot) => void;
  onCarton: (scanned: ScannedProduct) => void;
}) {
  const { t } = useTranslation("warehouse");
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full"
        leftIcon={<Camera size={16} />}
        aria-pressed={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {open ? t("scan.close") : t("scan.open")}
      </Button>
      {open && (
        <Suspense fallback={null}>
          <ReceiveCamera
            onSelect={onSelect}
            onCarton={onCarton}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}

/**
 * The lot and date a scanned code put on a row, for the worker to check
 * against the pack. Once shown they stay, so clearing one can be followed by
 * typing it again.
 */
function PhoneLineLot({
  line,
  disabled,
  onUpdate,
}: {
  line: ReceiveDraftLine;
  disabled: boolean;
  onUpdate: PhoneGoods["onUpdate"];
}) {
  const { t } = useTranslation("warehouse");
  const filled = Boolean(
    line.batchNumber || line.expiryDate || line.lotUnclear,
  );
  const [shown, setShown] = useState(filled);
  useEffect(() => {
    if (filled) setShown(true);
  }, [filled]);
  if (!shown) return null;
  return (
    <div className="field-row grid grid-cols-2 gap-2">
      <LotUnclearNote line={line} className="col-span-2" />
      <Input
        label={t("receive.lot")}
        value={line.batchNumber}
        maxLength={100}
        disabled={disabled}
        onChange={(event) =>
          onUpdate(line.key, { batchNumber: event.target.value })
        }
      />
      <DateInput
        label={t("receive.expiry")}
        value={line.expiryDate}
        disabled={disabled}
        onChange={(expiryDate) => onUpdate(line.key, { expiryDate })}
      />
    </div>
  );
}

/**
 * What arrived that no order lists: scanned in, each with how many came.
 *
 * The order's own rows are counted on the session and are not listed here;
 * a product one of them already carries is named as such rather than added
 * a second time, which the session would then expect twice.
 */
function PhoneGoodsEntry({
  goods,
  hasOrder,
  disabled,
}: {
  goods: PhoneGoods;
  hasOrder: boolean;
  disabled: boolean;
}) {
  const { t } = useTranslation("warehouse");
  const [onOrder, setOnOrder] = useState<string | null>(null);
  const extra = goods.lines.filter((line) => line.sourcePoLineId === null);
  const select = (product: ProductSearchResult, lot?: ScannedLot) => {
    const ordered = goods.lines.filter((line) => line.sourcePoLineId !== null);
    const row = lineForProduct(ordered, product);
    setOnOrder(row ? row.name : null);
    if (!row) goods.onSelect(product, lot);
  };
  const { carton, keepCarton, dropCarton, selectProduct } =
    useCartonCode(select);
  return (
    <>
      {hasOrder && (
        <p className="text-sm text-on-secondary">{t("receive.phone.extra")}</p>
      )}
      <ReceiveScanField
        ref={goods.scanRef}
        disabled={disabled}
        onSelect={selectProduct}
        onCarton={keepCarton}
      />
      <CameraScan
        disabled={disabled}
        onSelect={selectProduct}
        onCarton={keepCarton}
      />
      {/* Below the tools: above them it pushes the search field, where the
          work starts, under the phone's tab bar as the screen opens. */}
      {!hasOrder && (
        <p className="text-sm text-on-secondary">
          {t("receive.phone.noOrder")}
        </p>
      )}
      {carton && <CartonNotice code={carton.code} onDismiss={dropCarton} />}
      {onOrder && (
        <p role="status" className="text-sm text-on-secondary">
          {t("receive.phone.onOrder", { product: onOrder })}
        </p>
      )}
      {extra.length > 0 && (
        <ul className="divide-y divide-border">
          {extra.map((line) => (
            <li key={line.key} className="space-y-2 py-3">
              <div className="flex items-center justify-between gap-3">
                <p className="row-name text-sm font-medium text-on">
                  {line.name}
                </p>
                <Button
                  type="button"
                  variant="ghostDanger"
                  size="icon"
                  aria-label={t("receive.removeLine", { product: line.name })}
                  title={t("receive.removeLine", { product: line.name })}
                  disabled={disabled}
                  onClick={() => goods.onRemove(line.key)}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </Button>
              </div>
              <PhoneLineLot
                line={line}
                disabled={disabled}
                onUpdate={goods.onUpdate}
              />
              <LineQuantityStepper
                value={typedAmount(line.quantity) || 0}
                min={0}
                uomId={line.uomId}
                label={t("receive.quantityLabel", { product: line.name })}
                unit={unitLabel(t, line.uomSymbol)}
                onChange={(next) =>
                  goods.onUpdate(line.key, { quantity: String(next ?? 0) })
                }
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * The phone's door into receiving: the delivery is chosen above, and the
 * goods are then counted one at a time on the session a receipt document
 * opens — the camera, the count and the suggested location live there, and
 * a phone has one way of receiving rather than a second, smaller sheet.
 *
 * A waiting order already lists the goods. For goods nobody ordered — the
 * whole delivery, or what a supplier brought beside its order — the phone
 * first takes in what arrived, scanned, with how many, since the session
 * walks the receipt's lines and cannot name a product of its own; the same
 * door then opens the session on them.
 */
export function ReceivePhoneStart({
  door,
  hasOrder,
  ordersLoading,
  goods,
  error,
}: Props) {
  const { t } = useTranslation("warehouse");

  if (!hasOrder && ordersLoading) return null;

  return (
    <Card className="space-y-3 p-4">
      {hasOrder && (
        <p className="text-sm text-on-secondary">{t("receive.phone.hint")}</p>
      )}
      <PhoneGoodsEntry
        goods={goods}
        hasOrder={hasOrder}
        disabled={!door.canWrite}
      />
      {error && (
        <p role="alert" className="text-sm text-on-danger">
          {error}
        </p>
      )}
      <Button
        type="button"
        size="lg"
        className="w-full"
        leftIcon={<ScanLine size={20} />}
        disabled={!door.canWrite || door.starting}
        isLoading={door.starting}
        onClick={door.onStart}
      >
        {door.starting ? t("receive.phone.starting") : t("receive.phone.start")}
      </Button>
    </Card>
  );
}
