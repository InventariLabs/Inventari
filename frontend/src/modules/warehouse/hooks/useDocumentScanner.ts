import { extractApiError } from "@/lib/errors";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import { useScanCamera } from "@/hooks/useScanCamera";
import { useScanResolver } from "@/hooks/useScanResolver";
import { placesInsideSource } from "@/modules/warehouse/hooks/useShelvesOffSource";
import {
  onHandDrawn,
  onHandOfRecord,
  type OnHand,
} from "@/modules/shared/components/OnHandNote";
import { documentsApi } from "@/modules/warehouse/api/documents";
import { formatQuantityLocale } from "@/utils/formatters";
import { scanSubjectKind } from "@/lib/scan/scanSubject";
import { lookupProductByBarcode } from "@/modules/shared/lib/productLookup";
import { itemSku, productCode, type Item, type LabelScanView } from "@/types";
import {
  SCANNED_PRODUCT_MARKER,
  withStockMarkers,
  type ReceiptDraftLine,
  type QuickAddLineDraft,
} from "../components/documentFormShared";

interface UseDocumentScannerOptions {
  onAddOrIncrementLine: (line: ReceiptDraftLine) => void;
  onOpenQuickAdd: (prefill?: Partial<QuickAddLineDraft>) => void;
  /**
   * Where the document's lines take their stock record from. `locationId` is
   * set when the lines name a record, so a scan has to pick one: the shelf it
   * takes goods from, or null while none is chosen. When the source is a
   * zone, a dispatch takes from the shelves under it, so a record standing on
   * one of them is in the source too — asked of the server for the shelves
   * the scanned product stands on, not read from a list of the zone.
   */
  stock?: {
    locationId?: string | null;
    /** A line draws on every record of the product on its shelf. */
    merge?: boolean;
    /** The goods are written off: see onHandDrawn. */
    writeOff?: boolean;
  };
  /**
   * Say "added" once the scan became a line. Off where a scan only proposes
   * the line and the person confirms the count first (the phone's one by one).
   */
  announceAdded?: boolean;
  /**
   * A location's label scanned into the line list. Where the screen asks for
   * a place (an issue's source, a move's two ends) the same scan answers it;
   * elsewhere a location is not a line and the scan is left unhandled.
   */
  onLocationScanned?: (locationId: string, name: string) => void;
}

type ScannedRecord = NonNullable<
  LabelScanView["stock_summary"]
>["items"][number];

/** One key per place: two records on a shelf share it. */
const placeOf = (r: ScannedRecord) => r.location_id ?? r.location;

/**
 * What a scanned product line may draw on, as a picked search row says it:
 * the shelf's stock of the product where the line draws across records, else
 * the one record it names. Nothing for a line that takes nothing off a shelf.
 */
function onHandForScan(
  summary: NonNullable<LabelScanView["stock_summary"]>,
  record: ScannedRecord,
  stockLocationId: string | null | undefined,
  merge: boolean,
): OnHand | undefined {
  if (stockLocationId === undefined) return undefined;
  const drawn = merge
    ? summary.items.filter((r) => placeOf(r) === placeOf(record))
    : [record];
  return {
    quantity: drawn.reduce(
      (sum, r) => sum + (r.available_quantity ?? r.quantity),
      0,
    ),
    uom_id: summary.template?.uom_id ?? null,
    uom_symbol: summary.unit ?? null,
    ...(record.location ? { location_name: record.location } : {}),
    ...(record.location_id ? { location_id: record.location_id } : {}),
  };
}

/**
 * What a record label scanned onto a line that pulls across records may draw
 * on, as picking its row says it: the label names one record, not the rest.
 */
async function onHandOfLabel(
  item: NonNullable<LabelScanView["item"]>,
  writeOff: boolean,
): Promise<OnHand | undefined> {
  try {
    // One row per record, so the scanned one is among them.
    const rows = await documentsApi.stockSearch(
      item.name,
      item.location_id,
      50,
    );
    const row = rows.find((r) => r.item_id === item.id);
    return row && onHandDrawn(row, { named: true, writeOff });
  } catch {
    // No figure beats one that reads as all there is; posting still checks.
    return undefined;
  }
}

/** Earliest first; a record with nothing to compare goes last. */
function byRemovalOrder(strategy: "FIFO" | "FEFO" | undefined) {
  const age = (r: ScannedRecord) => r.created_at ?? "";
  return (a: ScannedRecord, b: ScannedRecord) => {
    // An opened pack goes first under either strategy: it keeps worse than a
    // sealed one, so the sealed pack beside it stays sealed. This is the
    // core draw's order, which the scan must name.
    const opened = Number(Boolean(b.opened_at)) - Number(Boolean(a.opened_at));
    if (opened !== 0) return opened;
    if (strategy === "FEFO") {
      const byExpiry = (a.expiry_date ?? "9999").localeCompare(
        b.expiry_date ?? "9999",
      );
      if (byExpiry !== 0) return byExpiry;
    }
    return age(a).localeCompare(age(b));
  };
}

/** A line for a stock record named by its label: the product's own code. */
function lineFromItem(item: Item): ReceiptDraftLine {
  return {
    _key: crypto.randomUUID(),
    item_id: item.id,
    name: item.name,
    brand: item.brand ?? undefined,
    barcode: productCode(item) ?? "",
    sku: itemSku(item) ?? undefined,
    image_url: item.image_url ?? undefined,
    quantity: 1,
    uom_id: item.uom_id ?? null,
    batch_number: item.lot_name ?? "",
    serial_number: item.serial_number ?? undefined,
    expiry_date: item.expiry_date ?? item.effective_expiry_date ?? "",
    notes: "",
    unit_price: "",
    tax_rate: "",
  };
}

/**
 * The record a scan lands on. A line that takes goods off a shelf names one
 * record, and the person is standing at the source shelf: the non-empty
 * records there, in the order the product leaves in — not the newest record
 * anywhere, empty ones included. With none, `places` names where the stock
 * stands instead (empty when it stands nowhere). While no shelf is chosen
 * there is no record to name. A zone's source counts the shelves below it.
 */
function recordForLine(
  summary: LabelScanView["stock_summary"],
  stockLocationId: string | null | undefined,
  shelvesBelowSource: ReadonlySet<string> | undefined,
) {
  const items = summary?.items ?? [];
  if (stockLocationId === undefined) return { record: items[0], places: "" };
  const stocked = items
    .filter((r) => r.quantity > 0)
    .sort(byRemovalOrder(summary?.removal_strategy));
  // One entry per place: a shelf holding three records is one place.
  const perPlace = new Map<string, { name: string; quantity: number }>();
  for (const r of stocked) {
    const place = perPlace.get(placeOf(r));
    if (place) place.quantity += r.quantity;
    else perPlace.set(placeOf(r), { name: r.location, quantity: r.quantity });
  }
  return {
    record: stockLocationId
      ? stocked.find(
          (r) =>
            r.location_id === stockLocationId ||
            (!!r.location_id && !!shelvesBelowSource?.has(r.location_id)),
        )
      : undefined,
    places: [...perPlace.values()]
      .map((p) => `${p.name} (${formatQuantityLocale(p.quantity)})`)
      .join(", "),
  };
}

/** Why a scan into a dispatch found no record to name. */
function noRecordMessage(
  t: TFunction,
  name: string,
  stockLocationId: string | null | undefined,
  places: string,
) {
  if (stockLocationId === null) return t("warehouse:scan.chooseSource");
  if (!places) return t("warehouse:scan.notAnywhere", { name });
  return t("warehouse:scan.notInSource", { name, places });
}

export function useDocumentScanner({
  onAddOrIncrementLine,
  onOpenQuickAdd,
  stock,
  announceAdded = true,
  onLocationScanned,
}: UseDocumentScannerOptions) {
  const { t } = useTranslation("warehouse");
  const stockLocationId = stock?.locationId;
  const stockMerge = !!stock?.merge;
  const writeOff = !!stock?.writeOff;
  const [scanOpen, setScanOpen] = useState(false);
  const [scanLoading, setScanLoading] = useState(false);

  // "Added" once a scan became a line — not where it only proposes one.
  const announce = useCallback(
    (name: string) => {
      if (announceAdded) {
        toast.success(t("warehouse:lines.addedOne", { name }));
      }
    },
    [announceAdded, t],
  );

  // Recognition is shared; what a document line does with the result
  // is not. A location or a document number scanned into the line list is a
  // mistake worth naming rather than an "unknown code".
  const addScannedProduct = useCallback(
    async (result: LabelScanView, code: string) => {
      setScanLoading(true);

      try {
        const template = result.stock_summary?.template;
        const stockItems = result.stock_summary?.items;

        if (result.action === "show_stock_actions" && stockItems?.length) {
          const productName = template?.name ?? code;

          const { record, places } = recordForLine(
            result.stock_summary,
            stockLocationId,
            await placesInsideSource(
              stockItems
                .filter((r) => r.quantity > 0 && r.location_id)
                .map((r) => r.location_id as string),
              stockLocationId,
            ),
          );
          if (!record) {
            toast.warning(
              noRecordMessage(t, productName, stockLocationId, places),
            );
            return;
          }

          onAddOrIncrementLine({
            _key: crypto.randomUUID(),
            item_id: record.id,
            name: productName,
            brand: template?.brand ?? undefined,
            barcode: code,
            sku: template?.sku ?? undefined,
            image_url: template?.image_url ?? undefined,
            quantity: 1,
            uom_id: template?.uom_id,
            onHand: onHandForScan(
              result.stock_summary!,
              record,
              stockLocationId,
              stockMerge,
            ),
            // A product's barcode names no batch: the person picked none, so
            // the dispatch draws in the removal order. A printed record's
            // label, above, is the scan that names one.
            batch_number: "",
            expiry_date: "",
            notes: "",
            unit_price: "",
            tax_rate: "",
            // A product's barcode names a record nobody chose; a write-off
            // reads the marker and draws for the person.
            meta_data: withStockMarkers(undefined, {
              [SCANNED_PRODUCT_MARKER]: true,
            }),
          });
          announce(productName);
          return;
        }

        if (
          result.action === "show_quick_add" ||
          result.action === "show_stock_actions"
        ) {
          // A product added from the scan is saved with what the lookup read:
          // the GTIN of a supplier's code, not the whole of it.
          const saved = result.label_code;
          const found = template
            ? { ...template, product_template_id: template.id }
            : await lookupProductByBarcode(code);
          if (!found) {
            onOpenQuickAdd({
              name: "",
              brand: "",
              barcode: saved,
              image_url: undefined,
              uom_id: null,
            });
            return;
          }
          onOpenQuickAdd({
            name: found.name ?? "",
            brand: found.brand ?? "",
            barcode: saved,
            image_url: found.image_url ?? undefined,
            uom_id: found.uom_id ?? null,
            product_template_id: found.product_template_id,
          });
          return;
        }

        toast(t("scan.unknownCode"));
      } catch (error) {
        toast.error(extractApiError(error, t("scan.error")));
      } finally {
        setScanLoading(false);
      }
    },
    [
      onAddOrIncrementLine,
      onOpenQuickAdd,
      stockLocationId,
      stockMerge,
      announce,
      t,
    ],
  );

  // A record's label names its own shelf, which may lie outside the chosen
  // source: the line would read that shelf's stock while the movement takes
  // from the source. Refused the way a product scanned there is, naming
  // where the record stands. A shelf below a zone source is inside it.
  const standsInSource = async (
    item: NonNullable<LabelScanView["item"]>,
  ): Promise<boolean> => {
    if (!stockLocationId || !item.location_id) return true;
    if (item.location_id === stockLocationId) return true;
    setScanLoading(true);
    try {
      const inside = await placesInsideSource(
        [item.location_id],
        stockLocationId,
      );
      if (inside?.has(item.location_id)) return true;
    } catch (error) {
      toast.error(extractApiError(error, t("scan.error")));
      return false;
    } finally {
      setScanLoading(false);
    }
    toast.warning(
      t("warehouse:scan.notInSource", {
        name: item.name,
        places: `${item.location_name ?? ""} (${formatQuantityLocale(item.quantity)})`,
      }),
    );
    return false;
  };

  // A location's label answers the screen's question about a place, where it
  // asks one; elsewhere it is left unhandled.
  const takeLocation = (result: LabelScanView): boolean => {
    if (!onLocationScanned || !result.location) return false;
    onLocationScanned(result.location.id, result.location.name);
    return true;
  };

  const { resolve } = useScanResolver({
    everyReadCounts: true,
    handle: async (result, code) => {
      const kind = scanSubjectKind(result);
      if (kind === "storage") return takeLocation(result);
      // An archived place has no shelf to offer: the resolver names it and
      // opens its page, where it can be restored.
      if (kind === "archivedLocation") return false;
      if (kind === "document") return false;
      // A printed label names a stock record directly; its code is the
      // product's own, not the address the QR happened to carry.
      if (result.action === "show_quick_actions" && result.item) {
        if (!(await standsInSource(result.item))) return true;
        let onHand =
          stockLocationId === undefined
            ? undefined
            : onHandOfRecord(result.item);
        if (onHand && stockMerge)
          onHand = await onHandOfLabel(result.item, writeOff);
        onAddOrIncrementLine({ ...lineFromItem(result.item), onHand });
        announce(result.item.name);
        return true;
      }
      await addScannedProduct(result, code);
      return true;
    },
    acceptUnrecognized: () => {
      toast(t("scan.unknownCode"));
      return true;
    },
  });

  const handleCodeScanned = useCallback(
    (code: string) => void resolve(code),
    [resolve],
  );

  const {
    isCameraActive,
    scannerError,
    isTorchOn,
    toggleTorch,
    restartCamera,
  } = useScanCamera({
    open: scanOpen,
    onCodeScanned: handleCodeScanned,
  });

  return {
    handleCodeScanned,
    scanOpen,
    setScanOpen,
    scanLoading,
    isCameraActive,
    scannerError,
    isTorchOn,
    toggleTorch,
    restartCamera,
  };
}
