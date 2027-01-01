import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Plus,
  Minus,
  X,
  MapPin,
  Calendar,
  ShoppingCart,
  PackageX,
} from "lucide-react";
import type { LabelScanView } from "@/types";
import { Slot } from "@/components/Slot";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime } from "@/utils/helpers";
import { formatQuantityValue } from "@/utils/formatters";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import {
  usePartialPackage,
  usePartlyUsable,
} from "@/modules/shared/hooks/usePartialPackage";
import { keepsUntil, StatFigure } from "@/module-sdk";
import PartlyUsedSheet, { type LeftAmount } from "./PartlyUsedSheet";
import { asksForRemoveAmount } from "../lib/removeAmount";
import {
  firstToUse,
  freeOf,
  inUseOrder,
  type ScannedRecord,
} from "../lib/scannedStock";
import {
  partialPackageSentence,
  type PartialPackage,
  type PieceMeasure,
} from "@/utils/partialPackage";

/**
 * Whether the remove dialog opens empty for this unit, so its button names no amount. A
 * scan answer carries the unit as a symbol.
 */
const asksAmountIn = (unit: string) =>
  asksForRemoveAmount({ uom: { symbol: unit } });

/** The words of the button under the list, which takes from `first`. */
function takeFirstLabel(
  t: TFunction<["labels", "common", "items"]>,
  unit: string,
  first: ScannedRecord,
) {
  if (!first.opened_at) {
    return asksAmountIn(unit)
      ? t("items:actions.consume")
      : t("items:actions.consume1unit", {
          amount: formatQuantityLocalized(t, 1, unit),
        });
  }
  return asksAmountIn(unit)
    ? t("labels:stockActions.consumeAsk")
    : t("labels:stockActions.consume", {
        amount: formatQuantityLocalized(t, 1, unit),
      });
}

/** The lot and date the scanned code states, apart from those in stock. */
function ScannedPackLine({ data }: { data: LabelScanView }) {
  const { t } = useTranslation("labels");
  const details = [
    data.lot_name && t("stockActions.lotLabel", { lot: data.lot_name }),
    data.expiry_date &&
      t("stockActions.scannedExpiry", { date: formatDate(data.expiry_date) }),
  ].filter(Boolean);
  return (
    <>
      {details.length > 0 && (
        <p className="text-on-secondary text-xs mt-1 break-words">
          {t("stockActions.scannedPack", { details: details.join(", ") })}
        </p>
      )}
      {data.lot_unclear && (
        <p className="text-on-secondary text-xs mt-1">
          {t("stockActions.scannedLotUnclear")}
        </p>
      )}
    </>
  );
}

interface Props {
  data: LabelScanView;
  onClose: () => void;
  onConsume: (itemId?: string) => void;
  onAddOne: (itemId: string) => void;
  onAdd: () => void;
  /**
   * Adding asks for a pack's amount and date alone, as on a home's product
   * card, and is the main action here as it is there.
   */
  addsPack?: boolean;
  /** Open the card of a record the window lists. */
  onOpenRecord: (itemId: string) => void;
  /** Open the product itself, where it has no record to show. */
  onOpenProduct?: (templateId: string) => void;
  onAddToShoppingList?: () => void;
  /** Open a package, or say how much of an open one is left. */
  onUsePartially?: (itemId: string, amount: LeftAmount) => Promise<void>;
  /**
   * Offer stock-changing actions. Defaults to true: the scanner's callers have already
   * asked.
   */
  canWrite?: boolean;
  /** Whether to offer adding the product; the same as `canWrite` by default. */
  canAddProduct?: boolean;
}

interface StockItemRowProps {
  item: ScannedRecord;
  partial: PartialPackage | null;
  /** The unit the stock is counted in, so no figure reads as a bare number. */
  unit: string;
  canWrite: boolean;
  /** Present when part of this record's package can be used. */
  partlyUse: {
    productName: string;
    measure: PieceMeasure | null;
    packCounted: boolean;
    /** The use-by the card's days after opening propose, or "". */
    proposedUseBy: string;
    submit: (amount: LeftAmount) => Promise<void>;
  } | null;
  onConsume: (itemId?: string) => void;
  onAddOne: (itemId: string) => void;
  /** Open the record's card. */
  onOpen: (itemId: string) => void;
}

/** One record on the shelf: where it stands, what is left of it, and the ± buttons. */
function StockItemRow({
  item,
  partial,
  unit,
  canWrite,
  partlyUse,
  onConsume,
  onAddOne,
  onOpen,
}: StockItemRowProps) {
  const { t } = useTranslation(["labels", "common", "items"]);
  const [asking, setAsking] = useState(false);
  // Every figure names its unit, or a bare "5" leaves open whether the step is a
  // kilogram or a piece.
  const amount = (value: number | string | null | undefined) =>
    formatQuantityLocalized(t, value, unit);
  // Same-shelf records of a product differ by batch and expiry, so button names end
  // with them after the location.
  const where = item.location_path || item.location;
  const apart = [
    item.lot && t("stockActions.lotLabel", { lot: item.lot }),
    item.expiry_date && formatDate(item.expiry_date),
  ].filter(Boolean);
  const place = apart.length ? `${where} (${apart.join(", ")})` : where;
  const consumeName = asksAmountIn(unit)
    ? t("stockActions.consumeNamed", { location: place })
    : t("stockActions.consume1Named", { amount: amount(1), location: place });
  return (
    <div className="bg-surface-card px-3 py-2.5 rounded-xl border border-border shadow-sm flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-[12rem] flex-1">
        <Button
          type="button"
          variant="ghost"
          size="row"
          aria-haspopup="dialog"
          onClick={() => onOpen(item.id)}
          className="min-h-touch flex-col items-stretch gap-0 px-0 py-1 font-normal"
        >
          <span className="flex items-start gap-1.5 text-xs font-medium text-on-secondary">
            <MapPin
              size={11}
              className="text-primary-400 flex-shrink-0 mt-0.5"
            />
            <span className="min-w-0 break-words">
              {item.location_path || item.location}
            </span>
            {item.location_code && (
              <span className="font-mono text-on-muted flex-shrink-0">
                {item.location_code}
              </span>
            )}
          </span>
          {item.lot && (
            <span className="block text-xs text-on-muted font-medium mt-0.5">
              {t("stockActions.lotLabel", { lot: item.lot })}
            </span>
          )}
          {item.expiry_date && (
            <span className="block text-xs text-on-muted font-medium mt-0.5">
              {formatDate(item.expiry_date)}
            </span>
          )}
          {item.opened_at && (
            <span className="block text-xs text-on-secondary font-medium mt-0.5">
              {t("items:history.actions.OPENED")}{" "}
              {formatDateTime(item.opened_at)}
            </span>
          )}
          {!!item.reserved_quantity && (
            <span className="block text-xs text-amber-700 font-medium mt-0.5">
              {t("stockActions.reservedAvailable", {
                reserved: amount(item.reserved_quantity),
                available: amount(item.available_quantity ?? 0),
              })}
            </span>
          )}
          {partial && (
            <span className="block text-xs text-on-secondary font-medium mt-0.5">
              {partialPackageSentence(t, partial)}
            </span>
          )}
        </Button>
        {partlyUse && (
          <Button
            type="button"
            variant="link"
            size="inline"
            className="mt-1 text-xs"
            onClick={() => setAsking(true)}
          >
            {t("stockActions.usePartially")}
          </Button>
        )}
        {partlyUse && asking && (
          <PartlyUsedSheet
            itemName={partlyUse.productName}
            measure={partlyUse.measure}
            packCounted={partlyUse.packCounted}
            proposedUseBy={partlyUse.proposedUseBy}
            onSubmit={partlyUse.submit}
            onClose={() => setAsking(false)}
          />
        )}
      </div>
      <div className="ml-auto flex items-center gap-1.5 bg-surface p-1 rounded-lg border border-border">
        {canWrite && (
          <Button
            type="button"
            onClick={() => onConsume(item.id)}
            aria-label={consumeName}
            disabled={freeOf(item) <= 0}
            variant="ghost"
            size="icon"
            className="rounded-md text-on-muted hover:bg-red-50 hover:text-red-500"
          >
            <Minus size={15} />
          </Button>
        )}
        <span className="min-w-[1.75rem] text-center font-semibold text-on text-sm">
          {amount(item.quantity)}
        </span>
        {canWrite && (
          <Button
            type="button"
            onClick={() => onAddOne(item.id)}
            aria-label={t("stockActions.add1Named", {
              amount: amount(1),
              location: place,
            })}
            variant="ghost"
            size="icon"
            className="rounded-md text-on-muted hover:bg-primary-50 hover:text-primary-600"
          >
            <Plus size={15} />
          </Button>
        )}
      </div>
    </div>
  );
}

/** What is left in the shelf's total when it is a fraction of a piece. */
function TotalPartialNote({ pack }: { pack: PartialPackage | null }) {
  const { t } = useTranslation(["labels", "common"]);
  if (!pack) return null;
  return (
    <p className="-mt-2 mb-3 text-right text-xs font-medium text-on-secondary">
      {partialPackageSentence(t, pack)}
    </p>
  );
}

/** Adds another record of the product. */
function AddStockButton({
  main,
  addsPack,
  onAdd,
}: {
  main: boolean;
  addsPack: boolean;
  onAdd: () => void;
}) {
  const { t } = useTranslation(["labels", "items"]);
  return (
    <Button
      onClick={onAdd}
      variant={main ? "primary" : "outline"}
      size="lg"
      className={cn(
        "w-full rounded-2xl font-semibold border",
        main
          ? ""
          : "bg-surface-card text-on-secondary hover:border-primary-300 hover:text-primary-700",
      )}
      leftIcon={<Plus size={20} />}
    >
      {addsPack
        ? t("items:packs.add")
        : t("labels:stockActions.addToWarehouse")}
    </Button>
  );
}

/** Taking stock and adding it, the main one of the two first. */
function StockButtons({
  unit,
  first,
  addsPack,
  onConsume,
  onAdd,
}: {
  unit: string;
  /** The record taking starts from; none where nothing is free. */
  first: ScannedRecord | undefined;
  addsPack: boolean;
  /** Left out where the reader has no right to. */
  onConsume?: () => void;
  onAdd?: () => void;
}) {
  const { t } = useTranslation(["labels", "common", "items"]);
  const takes = first && onConsume;
  const addsFirst = !!onAdd && (addsPack || !takes);
  const add = onAdd && (
    <AddStockButton main={addsFirst} addsPack={addsPack} onAdd={onAdd} />
  );
  return (
    <>
      {addsFirst && add}
      {takes && (
        <Button
          onClick={() => takes()}
          variant={addsFirst ? "outline" : "primary"}
          size="lg"
          className="w-full rounded-2xl font-semibold"
          leftIcon={<Minus size={20} />}
        >
          {takeFirstLabel(t, unit, first)}
        </Button>
      )}
      {!addsFirst && add}
    </>
  );
}

/**
 * The way to everything about the product: its records, or the product itself where it
 * never had one. A used-up product still has the page of its last record; a definition
 * is a form, offered to those who may change products.
 */
function ViewDetails({
  data,
  records,
  canWrite,
  onOpenProduct,
  onClose,
}: Pick<Props, "data" | "onOpenProduct" | "onClose"> & {
  /** The records standing on a shelf. */
  records: ScannedRecord[];
  canWrite: boolean;
}) {
  const { t } = useTranslation("labels");
  const navigate = useNavigate();
  const goTo = (path: string) => {
    navigate(path);
    onClose();
  };
  const record = records[0] ?? data.stock_summary?.items?.[0];
  const templateId = data.stock_summary?.template?.id;
  let open: (() => void) | undefined;
  if (records.length > 1) {
    open = () =>
      goTo(`/inventory/items?search=${encodeURIComponent(data.label_code)}`);
  } else if (record) {
    open = () => goTo(`/inventory/items/${encodeURIComponent(record.id)}`);
  } else if (templateId && canWrite && onOpenProduct) {
    open = () => onOpenProduct(templateId);
  }
  if (!open) return null;
  return (
    <Button onClick={open} variant="link" className="w-full">
      {t("stockActions.viewDetails")}
    </Button>
  );
}

export default function StockActionSheet({
  data,
  onClose,
  onConsume,
  onAddOne,
  onAdd,
  addsPack = false,
  onOpenRecord,
  onOpenProduct,
  onAddToShoppingList,
  onUsePartially,
  canWrite = true,
  canAddProduct = canWrite,
}: Props) {
  const { t } = useTranslation(["labels", "common"]);
  const partialOf = usePartialPackage();
  const partlyUsableOf = usePartlyUsable();

  if (!data.stock_summary) return null;

  const { unit, items, template } = data.stock_summary;
  const partlyUsable =
    canWrite && onUsePartially ? partlyUsableOf(template) : null;
  const partlyUseFor = (itemId: string) =>
    partlyUsable && onUsePartially
      ? {
          productName: template?.name ?? "",
          measure: partlyUsable.measure,
          packCounted: partlyUsable.packCounted,
          proposedUseBy: keepsUntil(template?.opened_shelf_life_days),
          submit: (amount: LeftAmount) => onUsePartially(itemId, amount),
        }
      : null;
  // The card's per-piece weight or volume lets a partly used package read in kilograms,
  // not
  // 0.75 pcs.
  const partialFor = (quantity: number) =>
    partialOf({ quantity, uomId: template?.uom_id, template });

  const realItems = inUseOrder(items ?? []);
  const realTotal = realItems.reduce((acc, it) => acc + it.quantity, 0);
  const isEmpty = realTotal === 0;
  const totalPartial = partialFor(realTotal);

  // An opened pack leads the list whatever its date, so the badge looks for its own.
  const firstExpiry = realItems
    .flatMap((it) => it.expiry_date ?? [])
    .reduce<string | null>(
      (least, day) => (least === null || day < least ? day : least),
      null,
    );

  // The template's name when the scan matched a product, else the server's message
  // param.
  const heading =
    data.stock_summary.template?.name ?? data.message_params?.product ?? "";

  return (
    <Sheet open onClose={onClose} backdropOpacity={60} aria-label={heading}>
      <div className="w-12 h-1.5 bg-surface-inset rounded-full mx-auto mt-3 mb-1 sm:hidden" />

      <div className="p-6 flex-1 overflow-y-auto">
        <div className="flex justify-between items-start mb-3.5 md:mb-5">
          <div className="flex items-start gap-3 flex-1 min-w-0 pr-3">
            {data.stock_summary.template?.image_url && (
              <img
                src={data.stock_summary.template.image_url}
                alt={data.stock_summary.template?.name ?? ""}
                loading="lazy"
                className="w-14 h-14 rounded-xl object-cover shrink-0 border border-border bg-surface-raised"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
            )}
            <div className="min-w-0">
              <h3 className="font-semibold text-base md:text-xl text-on leading-tight md:leading-tight">
                {heading}
              </h3>
              {data.stock_summary.template?.brand && (
                <span className="inline-block text-[10px] font-medium text-on-secondary uppercase tracking-tight bg-surface-raised px-1.5 py-0.5 rounded mt-1">
                  {data.stock_summary.template.brand}
                </span>
              )}
              <p className="text-on-muted text-xs mt-1 font-mono">
                {data.label_code}
              </p>
              <ScannedPackLine data={data} />
            </div>
          </div>
          <Button
            variant="ghost"
            onClick={onClose}
            aria-label={t("common:a11y.close")}
            className="rounded-full shrink-0"
          >
            <X size={22} />
          </Button>
        </div>

        {isEmpty ? (
          <div className="flex flex-col items-center text-center py-4 mb-3.5 md:mb-5">
            <div className="w-16 h-16 bg-surface-raised rounded-2xl flex items-center justify-center mb-3">
              <PackageX size={28} className="text-on-muted" />
            </div>
            <p className="font-semibold text-on-secondary text-sm md:text-base mb-1">
              {t("stockActions.outOfStock")}
            </p>
            <p className="text-sm text-on-muted">{t("stockActions.allUsed")}</p>
          </div>
        ) : (
          <div className="bg-surface rounded-2xl p-4 mb-3.5 md:mb-5 border border-border">
            <div className="flex justify-between items-center mb-3">
              <span className="text-xs font-medium text-on-muted uppercase tracking-widest">
                {t("stockActions.inStock")}
              </span>
              <StatFigure>
                {formatQuantityValue(realTotal)}{" "}
                <span className="text-sm font-medium text-on-muted">
                  {unitLabel(t, unit, realTotal)}
                </span>
              </StatFigure>
            </div>
            <TotalPartialNote pack={totalPartial} />

            {firstExpiry && (
              <div className="flex items-center gap-2 text-[10px] text-amber-700 bg-amber-50 px-2 py-1 rounded-lg border border-amber-100 w-fit mb-3">
                <Calendar size={12} />
                <span className="font-medium uppercase tracking-tight">
                  {t("stockActions.firstExpiry", {
                    date: formatDate(firstExpiry),
                  })}
                </span>
              </div>
            )}

            <div className="space-y-2 max-h-[40vh] overflow-y-auto pr-1">
              {realItems.map((item) => (
                <StockItemRow
                  key={item.id}
                  item={item}
                  partial={partialFor(item.quantity)}
                  unit={unit}
                  canWrite={canWrite}
                  partlyUse={partlyUseFor(item.id)}
                  onConsume={onConsume}
                  onAddOne={onAddOne}
                  onOpen={onOpenRecord}
                />
              ))}
            </div>
          </div>
        )}

        <Slot
          name="stock_action_extra"
          data={{
            barcode: data.label_code,
            template: data.stock_summary.template,
          }}
          className="mb-4"
        />

        <div className="space-y-2.5">
          <StockButtons
            unit={unit}
            addsPack={addsPack}
            first={firstToUse(realItems)}
            onConsume={canWrite ? onConsume : undefined}
            onAdd={canAddProduct ? onAdd : undefined}
          />

          {onAddToShoppingList && (
            <Button
              onClick={onAddToShoppingList}
              variant="outline"
              size="lg"
              className="w-full rounded-2xl font-semibold border bg-surface-card text-on-secondary hover:border-primary-300 hover:text-primary-700"
              leftIcon={<ShoppingCart size={16} />}
            >
              {t("stockActions.addToShoppingList")}
            </Button>
          )}

          <ViewDetails
            data={data}
            records={realItems}
            canWrite={canWrite}
            onOpenProduct={onOpenProduct}
            onClose={onClose}
          />
        </div>
      </div>
    </Sheet>
  );
}
