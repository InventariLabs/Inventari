import { Suspense, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { labelsApi, lazyPart } from "@/module-sdk";
import { extractApiError } from "@/lib/errors";
import { useAuthStore } from "@/store/authStore";
import { useReceiptPlan } from "@/modules/warehouse/hooks/useReceiptPlan";
import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";
import {
  useConfirmDocument,
  useCreateDocument,
} from "@/modules/warehouse/hooks/useDocuments";
import { useAssignWorkItem } from "@/modules/warehouse/hooks/useWorkItems";
import { useConfirmRefusalToast } from "@/modules/warehouse/hooks/useConfirmRefusalToast";
import type {
  WmsReceiveCountTracking,
  WmsReceiveLine,
  WmsReceiveScanResult,
  WmsReceiveSession,
  WmsReceiveTracking,
} from "@/modules/warehouse/api/documents_receiving";
import type {
  DocumentCreate,
  DocumentDiscrepancyCode,
} from "@/modules/warehouse/types";
import type { ReceiveDraftLine } from "../receive/receiveDraft";
import { isHeld, typedAmount } from "../receive/receiveDraft";
import { findScannedProduct } from "../receive/findScannedProduct";
import WmsReceivingPhone from "./WmsReceivingPhone";
import WmsShortReceiveDialog from "./WmsShortReceiveDialog";
import WmsCartonSheet from "./WmsCartonSheet";
import { announceScanResult, receivingRefusal } from "./announceScanResult";
import {
  readCardCounts,
  rememberOpenedCounts,
  rememberPendingCamera,
  rememberPendingFirstCount,
  rememberPendingScan,
} from "./pendingFirstCount";
import type { UnsavedCount, UnsavedCountState } from "./UnsavedCountNotice";
import { useLineLocations } from "./useLineLocations";
import type { LocationChoice } from "@/modules/warehouse/locationChoices";

// Lazy: opened only for goods that came in several lots.
const WmsLotPartsSheet = lazyPart(() => import("./WmsLotPartsSheet"));

interface Props {
  lines: ReceiveDraftLine[];
  partnerId: string | null;
  partnerName?: string | null;
  targetLocationId: string;
  /** The receipt as the sheet holds it, with each line's chosen shelf. */
  buildPayload: (targets: Record<string, string | null>) => DocumentCreate;
  onClose: () => void;
}

interface HeldAsk {
  line: WmsReceiveLine;
  quantity: number;
  tracking?: WmsReceiveTracking;
}

function shelfCaption(choice: LocationChoice | undefined): string {
  const code = choice?.code ?? "";
  const name = choice?.name ?? "";
  if (code && name && code !== name) return `${code} · ${name}`;
  return code || name || (choice?.path ?? "");
}

/**
 * Writes what the first count said about held goods on the receipt's line. The
 * count itself waits for the receiving session, which a receipt held for
 * approval does not open; the held part is then on the document already.
 */
function withHeldAnswer(
  payload: DocumentCreate,
  lineIndex: number,
  heldQuantity: number | undefined,
  code: string,
): DocumentCreate {
  if (heldQuantity === undefined) return payload;
  return {
    ...payload,
    lines: payload.lines.map((line, index) => {
      if (index !== lineIndex) return line;
      const { held_quantity: _held, discrepancy_code: _code, ...rest } = line;
      const held = Math.min(heldQuantity, Number(line.expected_quantity));
      return held > 0
        ? {
            ...rest,
            held_quantity: held,
            discrepancy_code: code as DocumentDiscrepancyCode,
          }
        : rest;
    }),
  };
}

/**
 * Line-by-line receiving on a phone before its receipt exists.
 *
 * Nothing is created on the server until something is counted, so leaving with
 * Back leaves no numbered receipt over an order that would read its quantity as
 * in transit. The first scan of an expected product, or the first confirmed
 * count, creates the receipt, confirms it, claims the task and opens its
 * receiving session, with the scan or the count waiting to be recorded there.
 */
export default function WmsReceivingPending({
  lines,
  partnerId,
  partnerName,
  targetLocationId,
  buildPayload,
  onClose,
}: Props) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const createDraft = useCreateDocument();
  const confirmReceipt = useConfirmDocument();
  const assign = useAssignWorkItem();
  const userId = useAuthStore((state) => state.user?.id);
  const toastConfirmRefusal = useConfirmRefusalToast(partnerId);
  const { data: profile } = useDocumentProfile();
  const shelfScanRequired = profile?.confirm_shelf_by_scan === true;
  const [targets, setTargets] = useState<Record<string, string | null>>({});
  const [confirmedShelf, setConfirmedShelf] = useState<{
    id: string;
    code: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const cameraOpen = useRef(false);
  const lastScan = useRef("");
  // The receipt being made, or made: there is only ever one.
  const receipt = useRef<Promise<string | null> | null>(null);
  // The receipt is made but takes no count yet, and its page is opening: a scan
  // still waiting for it must not make another.
  const handedOver = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [held, setHeld] = useState<HeldAsk | null>(null);
  const [splitting, setSplitting] = useState<HeldAsk | null>(null);
  const [carton, setCarton] = useState<WmsReceiveScanResult | null>(null);

  const effectiveLines = useMemo(
    () =>
      lines.map((line) =>
        line.key in targets
          ? { ...line, targetLocationId: targets[line.key] }
          : line,
      ),
    [lines, targets],
  );
  const plan = useReceiptPlan(effectiveLines, targetLocationId);

  const baseLines = useMemo<WmsReceiveLine[]>(
    () =>
      effectiveLines.map((line, index) => {
        const planned = plan.plansByKey.get(line.key);
        return {
          id: line.key,
          document_line_id: line.key,
          pick_order: index + 1,
          status: "pending",
          received_quantity: 0,
          product_name: line.name,
          // A plan answers for the card, also when the card has no code. Until
          // there is one, only a code the row took from the card will scan.
          product_code: planned
            ? (planned.product_code ?? null)
            : (!line.barcodeFromSheet && line.barcode) || line.sku,
          lot_name: line.batchNumber || null,
          batch_number: line.batchNumber || null,
          expiry_date: line.expiryDate || null,
          proposed_expiry_date: planned?.proposed_expiry_date ?? null,
          parts: [],
          expected_quantity: typedAmount(line.quantity),
          uom_symbol: line.uomSymbol,
          held_quantity: typedAmount(line.heldQuantity) || 0,
          discrepancy_code: isHeld(line) ? line.heldCode : null,
          from_order: line.sourcePoLineId !== null,
          expected_is_count: line.sourcePoLineId === null,
          ...(planned && {
            planned_location_id: planned.planned_location_id,
            planned_location_name: planned.planned_location_name,
            planned_source: planned.planned_source,
            planned_rule_match_key: planned.planned_rule_match_key,
            planned_rule_match_name: planned.planned_rule_match_name,
            planned_rule_warning: planned.planned_rule_warning,
            planned_over_capacity: planned.planned_over_capacity,
            planned_capacity_used: planned.planned_capacity_used,
            planned_capacity_max: planned.planned_capacity_max,
            planned_shelf_fill: planned.planned_shelf_fill,
          }),
          target_location_id:
            line.key in targets ? targets[line.key] : line.targetLocationId,
        };
      }),
    [effectiveLines, plan.plansByKey, targets],
  );

  const locations = useLineLocations(baseLines);
  const plannedCodes = useMemo(
    () =>
      new Map(
        locations.choices
          .filter((choice) => Boolean(choice.id && choice.code))
          .map((choice) => [choice.id, choice.code as string]),
      ),
    [locations.choices],
  );
  const provisionalLines = useMemo<WmsReceiveLine[]>(
    () =>
      baseLines.map((line) => ({
        ...line,
        planned_location_code: line.planned_location_id
          ? (plannedCodes.get(line.planned_location_id) ?? null)
          : null,
      })),
    [baseLines, plannedCodes],
  );

  const session = useMemo<WmsReceiveSession>(
    () => ({
      id: "pending",
      document_id: "",
      assigned_to: null,
      status: "active",
      started_at: null,
      completed_at: null,
      lines: [],
      total_lines: provisionalLines.length,
      received_lines: 0,
      pending_lines: provisionalLines.length,
      shelf_scan_required: shelfScanRequired,
      confirmed_shelf_id: confirmedShelf?.id ?? null,
    }),
    [confirmedShelf?.id, provisionalLines.length, shelfScanRequired],
  );

  /** The label a count or a scan on this line still waits for. */
  const awaitedShelf = (line: WmsReceiveLine) => {
    const plannedShelfId = line.planned_location_id ?? null;
    const needsShelfScan =
      shelfScanRequired &&
      Boolean(plannedShelfId) &&
      Boolean(line.planned_location_code);
    if (!needsShelfScan) return { waiting: null, confirmed: null };
    if (confirmedShelf?.id === plannedShelfId) {
      return { waiting: null, confirmed: confirmedShelf };
    }
    const choice = locations.choices.find((c) => c.id === plannedShelfId);
    return {
      waiting: shelfCaption(choice) || line.planned_location_name || "",
      confirmed: null,
    };
  };

  /** Says which shelf label a count on this line still waits for, if any. */
  const shelfMissing = (line: WmsReceiveLine): boolean => {
    const { waiting } = awaitedShelf(line);
    if (waiting === null) return false;
    toast.error(t("receiving.toast.shelf_required", { location: waiting }));
    return true;
  };

  /**
   * Opens a sheet the count is typed in, unless a shelf label comes first: with the
   * sheet open nothing can be scanned. An older refusal is not about this count.
   */
  const ask = (open: (asked: HeldAsk) => void, asked: HeldAsk) => {
    if (shelfMissing(asked.line)) return;
    setError(null);
    open(asked);
  };

  /** Opens the page of a receipt that no session can be opened on. */
  const handOver = (documentId: string, state?: UnsavedCountState) => {
    handedOver.current = true;
    setSubmitting(false);
    navigate(`/warehouse/documents/${documentId}`, { replace: true, state });
  };

  /**
   * Creates, confirms and claims the receipt; null when nothing can be counted
   * on it, because that was refused or the receipt waits for an approval.
   */
  const makeReceipt = async (
    payload: DocumentCreate,
    count: UnsavedCount,
  ): Promise<string | null> => {
    setSubmitting(true);
    setError(null);
    let document;
    try {
      document = await createDraft.mutateAsync({ data: payload });
    } catch (failure) {
      setError(extractApiError(failure, t("receive.errors.countFailed")));
      setSubmitting(false);
      return null;
    }
    let confirmed;
    try {
      confirmed = await confirmReceipt.mutateAsync(document.id);
    } catch (refused) {
      toastConfirmRefusal(refused, t("receive.errors.startFailed"));
      handOver(document.id, { unsavedCount: count });
      return null;
    }
    if (userId) {
      assign.mutate({
        sourceKind: "document",
        sourceId: document.id,
        assigneeId: userId,
        onlyIfUnassigned: true,
      });
    }
    if (confirmed.status === "PENDING_APPROVAL") {
      handOver(document.id, { unsavedCount: count });
      return null;
    }
    return document.id;
  };

  const openReceipt = async (
    count: UnsavedCount,
    remember: (documentId: string) => void,
    payload: DocumentCreate = buildPayload(targets),
  ) => {
    receipt.current = makeReceipt(payload, count);
    const documentId = await receipt.current;
    if (!documentId) {
      receipt.current = null;
      return false;
    }
    remember(documentId);
    const counts = readCardCounts(session.id);
    rememberOpenedCounts(
      documentId,
      lines.map((line) => counts[line.key] ?? null),
    );
    if (cameraOpen.current) rememberPendingCamera(documentId, lastScan.current);
    navigate(`/warehouse/documents/${documentId}#receive`, { replace: true });
    return true;
  };

  const firstCount = async (
    lineId: string,
    quantity: number,
    code: string,
    reason: string | undefined,
    replaceScans: boolean,
    heldQuantity: number | undefined,
    tracking?: WmsReceiveCountTracking,
  ) => {
    if (receipt.current) return;
    const lineIndex = lines.findIndex((line) => line.key === lineId);
    if (lineIndex < 0) return;
    const line = provisionalLines[lineIndex];
    if (shelfMissing(line)) return;
    const shelf = awaitedShelf(line);
    await openReceipt(
      {
        product: line.product_name ?? "",
        quantity,
        unit: line.uom_symbol,
      },
      (documentId) =>
        rememberPendingFirstCount(documentId, {
          lineIndex,
          quantity,
          code,
          reason,
          replaceScans,
          heldQuantity,
          tracking,
          shelfCode: shelf.confirmed?.code ?? null,
          shelfId: shelf.confirmed?.id ?? null,
        }),
      withHeldAnswer(buildPayload(targets), lineIndex, heldQuantity, code),
    );
  };

  const shelfScanAnswer = async (
    barcode: string,
  ): Promise<WmsReceiveScanResult | null> => {
    if (!shelfScanRequired) return null;
    let scanned = locations.choices.find((choice) => choice.code === barcode);
    if (!scanned) {
      try {
        const label = await labelsApi.scan(barcode);
        if (label.action === "set_storage_context" && label.location) {
          scanned = {
            id: label.location.id,
            path: label.location.name,
            name: label.location.name,
            code: barcode,
            leaf: undefined,
          };
        }
      } catch {
        // A product code is not a location label; the product lookup below
        // answers it.
      }
    }
    const expected = provisionalLines
      .filter((line) => line.status === "pending")
      .map((line) => line.planned_location_id ?? null)
      .filter((id): id is string => Boolean(id));
    const coded = expected.filter((id) => plannedCodes.has(id));
    if (scanned && expected.includes(scanned.id)) {
      setConfirmedShelf({ id: scanned.id, code: barcode });
      const result: WmsReceiveScanResult = {
        status: "shelf_confirmed",
        shelf: shelfCaption(scanned),
        shelf_id: scanned.id,
        line_id: null,
        product_name: null,
        received_quantity: 0,
        expected_quantity: 0,
        uom_symbol: null,
        message: "",
        session_complete: false,
      };
      announceScanResult(t, result, barcode);
      return result;
    }
    if (scanned && coded.length > 0) {
      const waiting = locations.choices.find(
        (choice) => choice.id === coded[0],
      );
      setConfirmedShelf(null);
      const result: WmsReceiveScanResult = {
        status: "wrong_shelf",
        shelf: shelfCaption(waiting),
        shelf_id: coded[0],
        line_id: null,
        product_name: null,
        received_quantity: 0,
        expected_quantity: 0,
        uom_symbol: null,
        message: "",
        session_complete: false,
      };
      announceScanResult(t, result, barcode);
      return result;
    }
    return null;
  };

  const identifyLine = async (
    barcode: string,
  ): Promise<WmsReceiveScanResult> => {
    const found = await findScannedProduct(barcode);
    const lotName = found.lot?.batchNumber || null;
    const expiry = found.lot?.expiryDate || null;
    const unclear = found.lot?.unclear ?? false;
    const product = found.product;
    if (!product) {
      return found.carton
        ? {
            status: "carton_code",
            code: found.code,
            lot_name: lotName,
            expiry_date: expiry,
            lot_unclear: unclear,
            line_id: null,
            product_name: null,
            received_quantity: 0,
            expected_quantity: 0,
            uom_symbol: null,
            message: "",
            session_complete: false,
          }
        : {
            status: "not_found",
            code: found.code,
            line_id: null,
            product_name: null,
            received_quantity: 0,
            expected_quantity: 0,
            uom_symbol: null,
            message: "",
            session_complete: false,
          };
    }
    const candidates = lines
      .map((line, index) => ({ line, provisional: provisionalLines[index] }))
      .filter(
        ({ line }) =>
          (line.productTemplateId !== null &&
            line.productTemplateId === product.product_template_id) ||
          (line.itemId !== null &&
            product.item_id != null &&
            line.itemId === product.item_id),
      );
    const matched =
      (lotName || expiry
        ? candidates.find(
            ({ line }) =>
              (!lotName || line.batchNumber === lotName) &&
              (!expiry || line.expiryDate === expiry),
          )
        : undefined) ?? candidates[0];
    if (!matched) {
      return {
        status: "not_in_document",
        line_id: null,
        product_name: product.name,
        received_quantity: 0,
        expected_quantity: 0,
        uom_symbol: product.uom_symbol ?? null,
        message: "",
        session_complete: false,
      };
    }
    return {
      status: "identified",
      line_id: matched.provisional.id,
      product_name: matched.provisional.product_name ?? null,
      received_quantity: 0,
      expected_quantity: matched.provisional.expected_quantity,
      uom_symbol: matched.provisional.uom_symbol ?? null,
      lot_name: lotName,
      expiry_date: expiry,
      lot_known: Boolean(lotName && found.lot?.lotKnown),
      lot_unclear: unclear,
      message: "",
      session_complete: false,
    };
  };

  /**
   * A scan of an expected product is a count: it makes the receipt, and the
   * session sends the same code once it is open, after the shelf label the
   * worker confirmed here.
   */
  const recordFirstScan = async (
    identified: WmsReceiveScanResult,
    barcode: string,
  ): Promise<WmsReceiveScanResult | null> => {
    const line = provisionalLines.find((ln) => ln.id === identified.line_id);
    if (!line) return null;
    const shelf = awaitedShelf(line);
    if (shelf.waiting !== null) {
      return { ...identified, status: "shelf_required", shelf: shelf.waiting };
    }
    const opened = await openReceipt(
      { product: line.product_name ?? "" },
      (documentId) => {
        if (shelf.confirmed) {
          rememberPendingScan(documentId, shelf.confirmed.code);
        }
        rememberPendingScan(documentId, barcode);
      },
    );
    return opened ? identified : null;
  };

  const handleScan = async (
    barcode: string,
  ): Promise<WmsReceiveScanResult | null> => {
    lastScan.current = barcode;
    // A scan read while the receipt is being made follows the one that asked
    // for it.
    const made = await receipt.current;
    if (made) {
      rememberPendingScan(made, barcode);
      if (cameraOpen.current) rememberPendingCamera(made, barcode);
      return null;
    }
    if (handedOver.current) return null;
    const shelf = await shelfScanAnswer(barcode);
    if (shelf) return shelf;
    let result: WmsReceiveScanResult;
    try {
      result = await identifyLine(barcode);
    } catch {
      return null;
    }
    if (result.status === "identified") {
      return recordFirstScan(result, barcode);
    }
    if (result.status === "carton_code") setCarton(result);
    if (receivingRefusal(t, result, barcode)) return result;
    announceScanResult(t, result, barcode);
    return result;
  };

  const targetChange = async (
    line: WmsReceiveLine,
    target: string | null,
  ): Promise<boolean> => {
    setTargets((current) => ({ ...current, [line.id]: target }));
    return true;
  };

  return (
    <div className="relative">
      {locations.tree.isError && (
        <div className="px-4 py-2">
          <InlineQueryError
            error={locations.tree.error}
            onRetry={() => void locations.tree.refetch()}
          />
        </div>
      )}
      <WmsReceivingPhone
        partnerName={partnerName}
        session={session}
        lines={provisionalLines}
        isLoading={submitting}
        error={error}
        locations={locations.choices}
        targetChangePending={false}
        onTargetChange={targetChange}
        onScan={handleScan}
        onConfirm={(line, quantity, tracking, answer) =>
          firstCount(
            line.id,
            quantity,
            answer?.code ?? "",
            answer?.reason,
            false,
            undefined,
            tracking,
          )
        }
        onFinishWithoutRest={() => {
          toast(t("receiving.toast.nothing_received"));
          onClose();
        }}
        onReportHeld={(line, quantity, tracking) =>
          ask(setHeld, { line, quantity, tracking })
        }
        onSplitLots={(line, quantity, tracking) =>
          ask(setSplitting, { line, quantity, tracking })
        }
        onComplete={() => undefined}
        onClose={onClose}
        onCameraChange={(open) => {
          cameraOpen.current = open;
        }}
      />
      {/* Both sheets stay open over their save: a failure leaves what was typed,
          and on success the receipt's page replaces this one. */}
      {held && (
        <WmsShortReceiveDialog
          line={held.line}
          initialQuantity={held.quantity}
          isLoading={submitting}
          serverError={error}
          onConfirm={(id, qty, code, reason, replaceScans, heldQty) =>
            void firstCount(
              id,
              qty,
              code,
              reason,
              replaceScans ?? false,
              heldQty,
              held.tracking,
            )
          }
          onCancel={() => setHeld(null)}
        />
      )}
      {splitting && (
        <Suspense fallback={null}>
          <WmsLotPartsSheet
            line={splitting.line}
            initialQuantity={splitting.quantity}
            initialLot={splitting.tracking}
            isLoading={submitting}
            serverError={error}
            onConfirm={(total, parts) =>
              void firstCount(
                splitting.line.id,
                total,
                "",
                undefined,
                true,
                undefined,
                { parts },
              )
            }
            onCancel={() => setSplitting(null)}
          />
        </Suspense>
      )}
      {carton && (
        <WmsCartonSheet
          key={`${carton.code}/${carton.lot_name}/${carton.expiry_date}`}
          carton={carton}
          lines={provisionalLines}
          onPick={(line, tracking) => {
            setCarton(null);
            ask(setHeld, {
              line,
              quantity: Number(line.received_quantity),
              tracking,
            });
          }}
          onCancel={() => setCarton(null)}
        />
      )}
    </div>
  );
}
