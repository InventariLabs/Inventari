import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { TypedSlot } from "@/components/Slot";
import type {
  DocumentMetaData,
  RegisterBeforeSubmit,
  SetMetaData,
} from "@/lib/moduleRegistry";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useFormGuard } from "@/hooks/useFormGuard";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useReturnTarget } from "@/hooks/useReturnTarget";
import { useModules } from "@/contexts/ModulesContext";
import { usePartnerPicker } from "@/hooks/usePartnerPicker";
import { partnerRoleOfType, type PartnerRole } from "@/hooks/partnerRoles";
import {
  useOpenPurchaseOrders,
  useOrderSupplier,
  type OpenPurchaseOrderLine,
} from "@/hooks/useOpenPurchaseOrders";
import { useLocationOffer, lazyPart } from "@/module-sdk";
import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";
import { ReceiptHomeShelves } from "@/modules/warehouse/components/todo/ReceiptHomeShelves";
import { useShowDocumentValue } from "@/modules/warehouse/hooks/useShowDocumentValue";
import { useDocumentCurrency } from "@/hooks/useDocumentCurrency";
import {
  useCreateDocument,
  usePostNewDocument,
} from "@/modules/warehouse/hooks/useDocuments";
import { useDocumentMetaData } from "@/modules/warehouse/hooks/useDocumentMetaData";
import { useDraftExtensions } from "@/modules/warehouse/hooks/useDraftExtensions";
import { useReceiptPlan } from "@/modules/warehouse/hooks/useReceiptPlan";
import {
  useRowRefusals,
  type RowValue,
} from "@/modules/warehouse/hooks/useRowRefusals";
import type { ImportResult } from "@/modules/warehouse/components/ImportPreviewSections";
import { useReceivingModes } from "@/modules/warehouse/hooks/usePutawayRules";
import { waitingInReceiving } from "@/modules/warehouse/components/receive/waitingInReceiving";
import { PostedActionResult } from "@/modules/warehouse/components/actions/PostedActionResult";
import { useSurplusQuestion } from "@/modules/warehouse/components/SurplusQuestion";
import WmsReceivingPending from "@/modules/warehouse/components/receiving/WmsReceivingPending";
import { ReceiveFooter } from "@/modules/warehouse/components/receive/ReceiveFooter";
import { ReceiveHeaderFields } from "@/modules/warehouse/components/receive/ReceiveHeaderFields";
import { ReceiveLinesCard } from "@/modules/warehouse/components/receive/ReceiveLinesCard";
import { OrderOpenReceipts } from "@/modules/warehouse/components/receive/OrderOpenReceipts";
import {
  ReceivePhoneStart,
  type PhoneDoor,
} from "@/modules/warehouse/components/receive/ReceivePhoneStart";
import type { PhoneGoods } from "@/modules/warehouse/components/receive/useScannedGoods";
import {
  draftLineView,
  draftProblems,
  draftTotals,
  partnerTypesFor,
  RECEIVE_SOURCE_TYPE,
  shortDelivery,
  toDocumentCreate,
  undatedRows,
  withImportedLines,
  withOrderLines,
  withoutOrderLines,
  withScannedProduct,
  type DraftProblem,
  type ImportedLine,
  type ReceiveDraftLine,
  type ReceiveSource,
  type RowPatch,
  type ScannedLot,
  withAnotherLot,
  withChosenDates,
  type ChosenLotDate,
} from "@/modules/warehouse/components/receive/receiveDraft";
import LotDateQuestion from "@/modules/shared/components/LotDateQuestion";
import {
  lotDateConflictsFrom,
  type LotDateConflict,
} from "@/modules/shared/lib/lotDateConflicts";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import type {
  DocumentCreate,
  DocumentType,
  WarehouseDocument,
} from "@/modules/warehouse/types";
import { formatQuantityLocale } from "@/utils/formatters";
import { unitLabel } from "@/lib/i18nHelpers";
import { sendOnePress, type Press } from "@/modules/warehouse/lib/sendOnePress";
import {
  extractApiError,
  extractApiErrorCode,
  extractApiErrorRows,
} from "@/lib/errors";

// Pasting rows is a desk task: a lazy chunk keeps the import dialog out of
// what a phone downloads to receive goods.
const DocumentImportModal = lazyPart(() =>
  import("@/modules/warehouse/components/DocumentImportModal").then(
    (module) => ({ default: module.DocumentImportModal }),
  ),
);

const TARGET_FIELD_ID = "receive-target-warehouse";
const PARTNER_FIELD_ID = "receive-partner";

/** Below `sm` the delivery is received one item at a time. */
const PHONE_QUERY = "(max-width: 639px)";

/** What a form problem is called in the catalogues. */
const PROBLEM_KEYS = {
  noLines: "receive.errors.noLines",
  noProduct: "receive.errors.noProduct",
  noQuantity: "receive.errors.noQuantity",
  heldAboveReceived: "receive.errors.heldAboveReceived",
  noWarehouse: "receive.errors.noWarehouse",
  noPartner: "receive.errors.noPartner",
} as const satisfies Record<DraftProblem | "noPartner", string>;

/** The vocabulary the helper and the sheet share, plus the partner. */
type ProblemKey = DraftProblem | "noPartner";

/** What stops the sheet, and the row whose own value is the cause. */
interface Refusal {
  problem: ProblemKey;
  lineKey?: string;
}

/** The button says what the press does for this source. */
function postLabel(t: TFunction, source: ReceiveSource): string {
  switch (source) {
    case "return":
      return t("receive.post.return");
    case "internal":
      return t("receive.post.internal");
    default:
      return t("receive.post.supplier");
  }
}

/** What an empty sheet can do: only a delivery may wait on an order. */
function emptyHint(t: TFunction, source: ReceiveSource): string {
  return source === "supplier"
    ? t("receive.emptyHint")
    : t("receive.emptyHintAny");
}

/** What stops the sheet, in the words of the source that was chosen. */
function problemMessage(
  t: TFunction,
  problem: ProblemKey,
  source: ReceiveSource,
): string {
  if (problem === "noPartner") {
    return source === "return"
      ? t("receive.errors.noCustomer")
      : t(PROBLEM_KEYS.noPartner);
  }
  return t(PROBLEM_KEYS[problem]);
}

/** Refusals a field shows itself, so nothing repeats them. */
const FIELD_PROBLEMS: ReadonlySet<ProblemKey> = new Set([
  "noWarehouse",
  "noPartner",
]);

function fieldProblem(
  t: TFunction,
  refusals: readonly Refusal[],
  source: ReceiveSource,
  field: "noWarehouse" | "noPartner",
): string | undefined {
  return refusals.some((refusal) => refusal.problem === field)
    ? problemMessage(t, field, source)
    : undefined;
}

/** The refusal that no field wears, for the footer or the phone panel. */
function looseProblem(
  t: TFunction,
  refusals: readonly Refusal[],
  source: ReceiveSource,
): string | null {
  const loose = refusals.find(
    (refusal) => !FIELD_PROBLEMS.has(refusal.problem),
  );
  return loose ? problemMessage(t, loose.problem, source) : null;
}

/** The line under the result: the count, and what the order still expects. */
function successDetails(
  t: TFunction,
  args: {
    pending: boolean;
    quantity: string | null;
    unit: string | null;
    orderNumber: string | null;
    shortCount: number;
  },
): string {
  const parts: string[] = [];
  if (!args.pending && args.quantity && args.unit) {
    parts.push(
      t("receive.success.quantity", {
        quantity: formatQuantityLocale(args.quantity),
        unit: unitLabel(t, args.unit),
      }),
    );
  }
  if (args.orderNumber === null) {
    parts.push(t("receive.success.documentSaved"));
  } else if (args.shortCount > 0) {
    parts.push(
      t("receive.success.orderRemains", {
        number: args.orderNumber,
        count: args.shortCount,
      }),
    );
  } else {
    parts.push(
      t("receive.success.orderComplete", { number: args.orderNumber }),
    );
  }
  return parts.join(" ");
}

/** Two sheets that hold the same rows, whatever keys React gave them. */
function sameRows(a: ReceiveDraftLine[], b: ReceiveDraftLine[]): boolean {
  const rows = (lines: ReceiveDraftLine[]) =>
    JSON.stringify(lines.map(({ key: _key, ...row }) => row));
  return rows(a) === rows(b);
}

/**
 * Whether leaving would lose work. What an order link loaded (its supplier and
 * unchanged lines) is still on the order; anything changed or typed is work.
 */
function sheetHasWork(args: {
  lines: ReceiveDraftLine[];
  externalReference: string;
  partnerId: string;
  linkedPartnerId: string | null;
  orderLines: OpenPurchaseOrderLine[];
}): boolean {
  const asLoaded =
    args.lines.length === 0 ||
    sameRows(args.lines, withOrderLines([], args.orderLines));
  return (
    !asLoaded ||
    args.externalReference.trim().length > 0 ||
    (args.partnerId.length > 0 && args.partnerId !== args.linkedPartnerId)
  );
}

/** Asks before leaving an unsaved sheet; returns whether it holds any work. */
function useSheetGuard(args: {
  lines: ReceiveDraftLine[];
  externalReference: string;
  partnerId: string;
  delivery: {
    linkedPartnerId: string | null;
    chosenOrder: { lines: OpenPurchaseOrderLine[] } | null;
  };
  /** The posted receipt: the sheet behind the answer holds nothing to lose. */
  result: object | null;
}) {
  const { t } = useTranslation("warehouse");
  const { delivery, result, ...sheet } = args;
  const holdsWork =
    sheetHasWork({
      ...sheet,
      linkedPartnerId: delivery.linkedPartnerId,
      orderLines: delivery.chosenOrder?.lines ?? [],
    }) && !result;
  useFormGuard(holdsWork, t("receive.guardName"));
  return holdsWork;
}

/**
 * Taken as the answer comes back: posting refreshes the supplier's open orders,
 * and one received in full drops out of them.
 */
interface PostedReceipt {
  document: WarehouseDocument;
  quantity: string | null;
  unit: string | null;
  order: { id: string; number: string } | null;
  shortCount: number;
}

function postedReceipt(
  document: WarehouseDocument,
  totals: { quantity: string | null; unit: string | null },
  order: { id: string; number: string } | null,
  shortCount: number,
): PostedReceipt {
  return {
    document,
    quantity: totals.quantity,
    unit: totals.unit,
    order: order && { id: order.id, number: order.number },
    shortCount,
  };
}

/**
 * The order named by `?order=`, whose supplier opens the sheet on its lines.
 * Applied once: a supplier chosen afterwards wins over the link.
 */
function useLinkedOrder(
  setPartnerId: (id: string) => void,
  /** The supplier source is chosen: only its sheet starts from an order. */
  offer: boolean,
) {
  const [searchParams] = useSearchParams();
  const orderId = searchParams.get("order");
  const { partnerId } = useOrderSupplier(offer ? orderId : null);
  const applied = useRef(false);
  useEffect(() => {
    if (!offer || applied.current || !partnerId) return;
    applied.current = true;
    setPartnerId(partnerId);
  }, [offer, partnerId, setPartnerId]);
  return { orderId, partnerId };
}

/**
 * The order the sheet is filled from: the linked one, else the chosen one,
 * else the supplier's first. Hand-typed lines stay when it changes; the
 * previous order's lines go.
 */
function useDeliveryOrder(
  partnerId: string,
  setPartnerId: (id: string) => void,
  setLines: Dispatch<SetStateAction<ReceiveDraftLine[]>>,
  setFocusLineKey: (key: string | null) => void,
  supplierSource: boolean,
) {
  const linked = useLinkedOrder(setPartnerId, supplierSource);
  const orders = useOpenPurchaseOrders(partnerId || null);
  const [chosenOrderId, setChosenOrderId] = useState(linked.orderId);
  const chosenOrder = useMemo(
    () => chosenOf(orders.orders, chosenOrderId),
    [orders.orders, chosenOrderId],
  );
  const loadedOrder = useRef<string | null>(null);

  // The cache may be a delivery behind, and lines taken from it would not be
  // replaced when the fresh answer arrives: wait for the read under way.
  const reading = orders.isFetching;

  useEffect(() => {
    if (reading || !chosenOrder || loadedOrder.current === chosenOrder.id) {
      return;
    }
    loadedOrder.current = chosenOrder.id;
    setLines((current) =>
      withOrderLines(withoutOrderLines(current), chosenOrder.lines),
    );
    setFocusLineKey(null);
  }, [chosenOrder, reading, setFocusLineKey, setLines]);

  /** Another supplier or another delivery: no order is chosen or loaded. */
  const forgetOrder = useCallback(() => {
    setChosenOrderId(null);
    loadedOrder.current = null;
  }, []);

  return {
    orders,
    chosenOrder,
    setChosenOrderId,
    forgetOrder,
    linkedPartnerId: linked.partnerId,
  };
}

/** Back goes where the reader came from, else to the warehouse start. */
function useReceiveHeader(posted: WarehouseDocument | null, canWrite: boolean) {
  const { t } = useTranslation("warehouse");
  const { setHeader } = useModulePageHeader();
  const backTo = useReturnTarget() ?? "/warehouse/todo";
  const heading = receiveHeading(t, posted);
  useEffect(() => {
    setHeader({
      title: heading,
      subtitle: posted || !canWrite ? undefined : t("receive.subtitle"),
      backTo,
    });
  }, [backTo, canWrite, heading, posted, setHeader, t]);
}

/** The result panel, fed by the sheet the reader had just filled in. */
function ReceiveResult({
  posted,
  partnerRole,
  onAnother,
}: {
  posted: PostedReceipt;
  partnerRole: PartnerRole | null;
  onAnother: () => void;
}) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const { document, order } = posted;
  const { data: receivingModes } = useReceivingModes();
  return (
    <div className="space-y-4 md:space-y-6">
      <PostedActionResult
        document={document}
        action="receive"
        partnerRole={partnerRole}
        lineCount={document.lines.length}
        waitingIn={waitingInReceiving(document, receivingModes)}
        details={successDetails(t, {
          pending: document.status === "PENDING_APPROVAL",
          quantity: posted.quantity,
          unit: posted.unit,
          orderNumber: order?.number ?? null,
          shortCount: posted.shortCount,
        })}
        extraActions={
          order && (
            <Button
              variant="outline"
              onClick={() => navigate(`/purchase-orders/${order.id}`)}
            >
              {t("receive.backToOrder", { number: order.number })}
            </Button>
          )
        }
        onAnother={onAnother}
      />
      <ReceiptHomeShelves documentId={document.id} />
    </div>
  );
}

/** What a paste could not put on the sheet, said before the reader posts. */
interface RefusedPaste {
  unmatched: ImportedLine[];
  errors: ImportResult["errors"];
}

/** What the server answers when a surplus needs the reader's yes. */
const SURPLUS_ASKED = "SURPLUS_NEEDS_CONFIRMATION";
const TAX_ID_REFUSED = "DOCUMENT_PARTNER_TAX_ID_REQUIRED";

/** The heading the sheet or its answer wears. */
function receiveHeading(
  t: TFunction,
  posted: WarehouseDocument | null,
): string {
  if (!posted) return t("receive.title");
  return posted.status === "PENDING_APPROVAL"
    ? t("posted.pendingTitle")
    : t("receive.success.heading");
}

/** Focus and scroll to the refused field: on a phone it sits above the button,
 *  and an error off-screen reads as a tap that did nothing. */
function focusProblem(issue: ProblemKey | null, scan: HTMLInputElement | null) {
  const field =
    issue === "noWarehouse"
      ? document.getElementById(TARGET_FIELD_ID)
      : issue === "noPartner"
        ? document.getElementById(PARTNER_FIELD_ID)
        : issue === "noLines" || issue === "noProduct"
          ? scan
          : null;
  if (!field) return;
  field.focus();
  field.scrollIntoView?.({ behavior: "smooth", block: "center" });
}

/**
 * A receipt posted without a price is worth nothing in the register, so the
 * sheet says so before the post, with a way to a folded price column.
 */
function unpricedCount(
  lines: ReceiveDraftLine[],
  valueNeeded: boolean,
): number {
  if (!valueNeeded) return 0;
  return lines.filter((line) => line.unitPrice.trim() === "").length;
}

function UnpricedLinesNotice({
  unpriced,
  pricesShown,
  onShowPrices,
}: {
  unpriced: number;
  pricesShown: boolean;
  onShowPrices: () => void;
}) {
  const { t } = useTranslation("warehouse");
  if (unpriced === 0) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-amber-50 px-4 py-3 text-sm text-on-warning"
    >
      <span>{t("receive.unpricedLines", { total: unpriced })}</span>
      {!pricesShown && (
        <Button type="button" variant="ghost" size="sm" onClick={onShowPrices}>
          {t("receive.addPrices")}
        </Button>
      )}
    </div>
  );
}

function PasteRefusedNotice({ refused }: { refused: RefusedPaste | null }) {
  const { t } = useTranslation("warehouse");
  if (!refused) return null;
  const { unmatched, errors } = refused;
  return (
    <div
      role="alert"
      className="space-y-2 rounded-lg bg-amber-50 px-4 py-3 text-sm text-on-warning"
    >
      {unmatched.length > 0 && (
        <div>
          <p className="font-medium">
            {t("receive.importUnmatched", { count: unmatched.length })}
          </p>
          <ul className="mt-0.5 list-disc pl-5">
            {unmatched.map((row) => (
              <li key={row.id}>
                {t("receive.importUnmatchedRow", {
                  name: row.name || "—",
                  quantity: formatQuantityLocale(row.quantity),
                })}
              </li>
            ))}
          </ul>
          <p className="mt-1">{t("receive.importUnmatchedHint")}</p>
        </div>
      )}
      {errors.length > 0 && (
        <div>
          <p className="font-medium">
            {t("import.errorCount", { count: errors.length })}
          </p>
          <ul className="mt-0.5 list-disc pl-5">
            {errors.map((error) => (
              <li key={`${error.row}-${error.error}`}>
                {t("import.row")} {error.row}: {error.error}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The order's currency for a sheet holding its lines, else the warehouse's. */
function useSheetCurrency(
  lines: ReceiveDraftLine[],
  order: { currency: string | null } | null,
) {
  const { data: profile } = useDocumentProfile();
  const fromOrder = lines.some((line) => line.sourcePoLineId !== null);
  return useDocumentCurrency(
    (fromOrder && order?.currency) || profile?.default_currency,
  );
}

/** The orders a supplier still owes, as the order picker lists them. */
function orderOptions(
  orders: { id: string; number: string; lines: unknown[] }[],
) {
  return orders.map((order) => ({
    id: order.id,
    number: order.number,
    lineCount: order.lines.length,
  }));
}

/** The footer's count, when every row is in one unit. */
function totalQuantity(totals: {
  quantity: string | null;
  unit: string | null;
}) {
  return totals.quantity && totals.unit
    ? { value: totals.quantity, unit: totals.unit }
    : null;
}

function patchRow(lines: ReceiveDraftLine[], key: string, patch: RowPatch) {
  return lines.map((row) => {
    if (row.key !== key) return row;
    const change = typeof patch === "function" ? patch(row) : patch;
    // The answer about a lot's date holds only for that lot and that date.
    const restated = "batchNumber" in change || "expiryDate" in change;
    return {
      ...row,
      ...(restated && { rejectedExpiryDate: undefined }),
      ...change,
    };
  });
}

function dropRow(lines: ReceiveDraftLine[], key: string) {
  return lines.filter((row) => row.key !== key);
}

/** The sheet after a paste, and what the paste could not put on it. */
function importOutcome(lines: ReceiveDraftLine[], result: ImportResult) {
  const applied = withImportedLines(lines, result.lines);
  const refused: RefusedPaste | null =
    applied.unmatched.length > 0 || result.errors.length > 0
      ? { unmatched: applied.unmatched, errors: result.errors }
      : null;
  return { lines: applied.lines, refused };
}

/** Rows read from a file or the clipboard, put on the sheet when it closes. */
function ImportSheet(props: {
  open: boolean;
  target: { documentType: string; holdsUnsavedWork: boolean };
  lines: ReceiveDraftLine[];
  setLines: (lines: ReceiveDraftLine[]) => void;
  setRefused: (refused: RefusedPaste | null) => void;
  onClose: () => void;
}) {
  const { open, target, lines, setLines, setRefused, onClose } = props;
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <DocumentImportModal
        {...target}
        initialSource="paste"
        onClose={onClose}
        onImported={(result) => {
          const applied = importOutcome(lines, result);
          setLines(applied.lines);
          setRefused(applied.refused);
          onClose();
        }}
      />
    </Suspense>
  );
}

/** With a single internal location there is nothing to choose: it is preset. */
function useOnlyWarehouse(
  total: number | undefined,
  first: { id: string }[],
  targetLocationId: string,
  setTargetLocationId: (id: string) => void,
) {
  const defaulted = useRef(false);
  useEffect(() => {
    if (defaulted.current || targetLocationId || total !== 1) return;
    defaulted.current = true;
    setTargetLocationId(first[0].id);
  }, [total, first, targetLocationId, setTargetLocationId]);
}

/** Ctrl/Cmd+Enter posts from anywhere, listening on the window so the page's
 *  markup stays non-interactive. Off on the result screen and during import,
 *  where Enter belongs to the paste. */
function usePostShortcut(
  post: () => void,
  result: object | null,
  importing: boolean,
) {
  useEffect(() => {
    if (result || importing) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      // A held shortcut is one press, not one per repeat.
      if (event.repeat) return;
      if (!(event.ctrlKey || event.metaKey) || event.key !== "Enter") return;
      event.preventDefault();
      post();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [importing, post, result]);
}

/** What opens once the sheet is saved as a draft, given the draft's id. */
type AfterSave = (id: string) => Promise<void>;

/**
 * On a phone the delivery is counted on the receiving session, which creates
 * the receipt only when the first count is confirmed; leaving before that
 * leaves none. `null` on a wider screen.
 */
function usePhoneDoor(open: () => Promise<void>): PhoneDoor | null {
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [starting, setStarting] = useState(false);

  if (!isPhone) return null;
  return {
    starting,
    onStart: () => {
      setStarting(true);
      void open().finally(() => setStarting(false));
    },
  };
}

/** The supplier named on the phone's first card before its receipt exists. */
function phonePartnerName(
  options: { id: string; name: string }[],
  partnerId: string,
): string | null {
  return options.find((option) => option.id === partnerId)?.name ?? null;
}

/** The partner field the phone's card carries, only for an outside delivery. */
function phonePartnerId(
  partnersEnabled: boolean,
  source: ReceiveSource,
  partnerId: string,
): string | null {
  return partnersEnabled && source !== "internal" ? partnerId || null : null;
}

/** The order whose open-receipts warning the phone's own start hides. */
function orderForReceiptWarning<T>(
  phoneDoor: PhoneDoor | null,
  phoneSheet: boolean,
  order: T | null,
): T | null {
  return phoneDoor?.starting || phoneSheet ? null : order;
}

/** The receipt payload with any shelf the worker named on the phone's card. */
function withLineTargets(
  lines: ReceiveDraftLine[],
  targets: Record<string, string | null>,
): ReceiveDraftLine[] {
  return lines.map((line) =>
    line.key in targets
      ? { ...line, targetLocationId: targets[line.key] }
      : line,
  );
}

/** The phone's line-by-line card while the receipt does not exist yet. */
function PhoneReceivingSheet(props: {
  open: boolean;
  enabled: boolean;
  lines: ReceiveDraftLine[];
  partnerId: string | null;
  partnerName: string | null;
  targetLocationId: string;
  buildPayload: (targets: Record<string, string | null>) => DocumentCreate;
  onClose: () => void;
}) {
  if (!props.open || !props.enabled) return null;
  return (
    <WmsReceivingPending
      lines={props.lines}
      partnerId={props.partnerId}
      partnerName={props.partnerName}
      targetLocationId={props.targetLocationId}
      buildPayload={props.buildPayload}
      onClose={props.onClose}
    />
  );
}

/**
 * The phone's line-by-line card over the sheet. Nothing is saved until its
 * first scan or count makes the receipt.
 */
function usePhoneSheetStart(args: {
  canWrite: boolean;
  submitting: { current: boolean };
  budgetProblems: () => Refusal[];
  showProblems: (refusals: Refusal[]) => void;
  clearRefusals: () => void;
  runBeforeSubmit: () => Promise<void>;
  onRefused: (error: unknown) => boolean;
  onError: (message: string | null, code?: string | null) => void;
  t: TFunction;
}) {
  const [phoneSheet, setPhoneSheet] = useState(false);
  const start = async () => {
    if (!args.canWrite || args.submitting.current) return;
    const refusals = args.budgetProblems();
    if (refusals.length > 0) {
      args.showProblems(refusals);
      return;
    }
    args.clearRefusals();
    args.submitting.current = true;
    try {
      await args.runBeforeSubmit();
      setPhoneSheet(true);
    } catch (failure) {
      if (!args.onRefused(failure)) {
        args.onError(
          extractApiError(failure, args.t("receive.errors.saveFailed")),
        );
      }
    } finally {
      args.submitting.current = false;
    }
  };
  return { phoneSheet, setPhoneSheet, start };
}

/**
 * The post and the save-for-later: both check the sheet the same way and run a
 * module's fields before anything is sent.
 */
function useSheetPresses(args: {
  canWrite: boolean;
  result: PostedReceipt | null;
  submitting: { current: boolean };
  press: { current: Press | null };
  budgetProblems: () => Refusal[];
  showProblems: (refusals: Refusal[]) => void;
  /** The previous refusal belongs to the previous press. */
  clearRefusals: () => void;
  runBeforeSubmit: () => Promise<void>;
  /** The sheet as it is sent, with the dates chosen for lots asked about. */
  payload: (dates?: ChosenLotDate[]) => DocumentCreate;
  /** Put the server's question about a lot's date to the reader, if the
   *  refusal asks one; false otherwise. */
  askLotDates: (
    error: unknown,
    resend: (dates: ChosenLotDate[]) => void,
  ) => boolean;
  save: (input: {
    data: DocumentCreate;
    key: string;
  }) => Promise<WarehouseDocument>;
  send: (input: {
    data: DocumentCreate;
    key: string;
    confirmSurplus: boolean;
  }) => Promise<WarehouseDocument>;
  /** Put the server's question about a surplus to the reader; yes resends. */
  askSurplus: (message: string, resend: () => unknown) => void;
  navigate: (to: string) => void;
  t: TFunction;
  totals: { quantity: string | null; unit: string | null };
  order: { id: string; number: string } | null;
  shortCount: number;
  onPosted: (receipt: PostedReceipt) => void;
  onPostError: (message: string, code?: string | null) => void;
  /** Take a refusal the rows answer themselves; false if the sheet has to. */
  onRowRefusal: (error: unknown) => boolean;
}) {
  const {
    canWrite,
    result,
    submitting,
    press,
    budgetProblems,
    showProblems,
    clearRefusals,
    runBeforeSubmit,
    payload,
    askLotDates,
    save,
    send,
    askSurplus,
    navigate,
    t,
    totals,
    order,
    shortCount,
    onPosted,
    onPostError,
    onRowRefusal,
  } = args;
  // Its own key: the server answers a seen key with the document made under it.
  const draftPress = useRef<Press | null>(null);

  const post = useCallback(
    async (confirmSurplus = false, dates: ChosenLotDate[] = []) => {
      if (!canWrite || result || submitting.current) return;
      const refusals = budgetProblems();
      if (refusals.length > 0) {
        showProblems(refusals);
        return;
      }
      clearRefusals();
      submitting.current = true;
      try {
        await runBeforeSubmit();
        const data = payload(dates);
        // A surplus question wrote nothing, so the confirmed resend keeps the
        // same key.
        const document = await sendOnePress(press, data, (key) =>
          send({ data, key, confirmSurplus }),
        );
        onPosted(postedReceipt(document, totals, order, shortCount));
      } catch (error) {
        if (extractApiErrorCode(error) === SURPLUS_ASKED) {
          askSurplus(extractApiError(error, ""), () => post(true, dates));
          return;
        }
        const resend = (more: ChosenLotDate[]) =>
          void post(confirmSurplus, [...dates, ...more]);
        if (askLotDates(error, resend)) return;
        if (onRowRefusal(error)) return;
        onPostError(
          extractApiError(error, t("receive.errors.postFailed")),
          extractApiErrorCode(error),
        );
      } finally {
        submitting.current = false;
      }
    },
    [
      askLotDates,
      askSurplus,
      budgetProblems,
      canWrite,
      clearRefusals,
      onPostError,
      onPosted,
      onRowRefusal,
      order,
      payload,
      press,
      result,
      runBeforeSubmit,
      send,
      shortCount,
      showProblems,
      submitting,
      t,
      totals,
    ],
  );

  // The draft's page follows the save, or on a phone its receiving session.
  const finishLater = useCallback(
    async (then?: AfterSave) => {
      if (!canWrite || submitting.current) return;
      const refusals = budgetProblems();
      if (refusals.length > 0) {
        showProblems(refusals);
        return;
      }
      clearRefusals();
      submitting.current = true;
      try {
        await runBeforeSubmit();
        const data = payload();
        // Its own press: a key shared with the post would be answered with the
        // posted receipt, and the other way round.
        const draft = await sendOnePress(draftPress, data, (key) =>
          save({ data, key }),
        );
        if (then) {
          await then(draft.id);
          return;
        }
        toast.success(t("receive.draftSaved"));
        navigate(`/warehouse/documents/${draft.id}`);
      } catch (error) {
        if (onRowRefusal(error)) return;
        onPostError(extractApiError(error, t("receive.errors.saveFailed")));
      } finally {
        submitting.current = false;
      }
    },
    [
      budgetProblems,
      canWrite,
      clearRefusals,
      navigate,
      onPostError,
      onRowRefusal,
      payload,
      runBeforeSubmit,
      save,
      showProblems,
      submitting,
      t,
    ],
  );

  return { post, finishLater };
}

/** What other modules may add among the sheet's document-level fields. */
function ReceiveDraftSlot({
  partnerId,
  partnersEnabled,
  docType,
  lines,
  meta,
  registerBeforeSubmit,
}: {
  partnerId: string;
  partnersEnabled: boolean;
  docType: DocumentType;
  lines: ReceiveDraftLine[];
  meta: { metaData: DocumentMetaData; setMetaData: SetMetaData };
  registerBeforeSubmit: RegisterBeforeSubmit;
}) {
  return (
    <TypedSlot
      name="document_form_extra"
      data={{
        action: "receive",
        documentType: docType,
        partnerId: (partnersEnabled && partnerId) || null,
        lines: lines.map(draftLineView),
        metaData: meta.metaData,
        setMetaData: meta.setMetaData,
        registerBeforeSubmit,
      }}
    />
  );
}

/**
 * The keyboard walk: Enter on a count goes to the next row's, past the last to
 * the scan field; a scan focuses its row's count. The phone's list of goods
 * with no order uses it too.
 */
function useLineEntry(args: {
  lines: ReceiveDraftLine[];
  setLines: Dispatch<SetStateAction<ReceiveDraftLine[]>>;
  setFocusLineKey: (key: string | null) => void;
  scanRef: RefObject<HTMLInputElement>;
}) {
  const { lines, setLines, setFocusLineKey, scanRef } = args;
  const quantityEnter = useCallback(
    (index: number) => {
      const next = lines[index + 1];
      if (next) setFocusLineKey(next.key);
      else scanRef.current?.focus();
    },
    [lines, scanRef, setFocusLineKey],
  );

  // A slow scan answer is laid over the latest rows, which may have changed
  // during the lookup.
  const latestLines = useRef(lines);
  latestLines.current = lines;
  const addProduct = useCallback(
    (product: ProductSearchResult, lot?: ScannedLot, oneMore?: boolean) => {
      const result = withScannedProduct(
        latestLines.current,
        product,
        lot,
        oneMore,
      );
      latestLines.current = result.lines;
      setLines(result.lines);
      setFocusLineKey(result.focusKey);
      return result;
    },
    [setFocusLineKey, setLines],
  );

  const goods: PhoneGoods = {
    lines,
    scanRef,
    onSelect: addProduct,
    onUpdate: (key, patch) =>
      setLines((current) => patchRow(current, key, patch)),
    onRemove: (key) => setLines((current) => dropRow(current, key)),
  };

  return { quantityEnter, addProduct, goods };
}

/**
 * The post's refusal, and the way out when there is one: a missing supplier
 * tax ID names the partner, which a first-day reader cannot find.
 */
function usePostError(partnerId: string, t: TFunction) {
  const [postError, setPostErrorText] = useState<string | null>(null);
  const [taxIdRefused, setTaxIdRefused] = useState(false);
  const setPostError = useCallback(
    (message: string | null, code?: string | null) => {
      setPostErrorText(message);
      setTaxIdRefused(code === TAX_ID_REFUSED);
    },
    [],
  );
  const postErrorFix =
    taxIdRefused && partnerId
      ? {
          to: `/partners?edit=${partnerId}`,
          label: t("receive.errors.openPartner"),
        }
      : null;
  return { postError, setPostError, postErrorFix };
}

/**
 * A product picked by earliest expiry may not arrive undated: the sheet opens
 * the date fields of the rows the server names.
 */
function useUndatedRows(
  lines: ReceiveDraftLine[],
  setPostError: (message: string | null) => void,
  t: TFunction,
) {
  const [undatedKeys, setUndatedKeys] = useState<Set<string>>(new Set());
  const clearUndated = useCallback(() => setUndatedKeys(new Set()), []);
  const onUndated = useCallback(
    (error: unknown) => {
      if (extractApiErrorCode(error) !== "RECEIPT_EXPIRY_REQUIRED")
        return false;
      const rows = undatedRows(extractApiErrorRows(error, "lines"), lines);
      if (rows.length === 0) return false;
      setUndatedKeys(new Set(rows.map((row) => row.key)));
      setPostError(
        t("receive.errors.needsExpiry", {
          products: rows.map((row) => row.name).join(", "),
        }),
      );
      return true;
    },
    [lines, setPostError, t],
  );
  return useMemo(
    () => ({ keys: undatedKeys, clear: clearUndated, onUndated }),
    [undatedKeys, clearUndated, onUndated],
  );
}

/**
 * Refusals the sheet answers on its rows: the undated ones, and those of a
 * typed value, whose field wears the sentence. A phone shows no such fields.
 */
function useRowAnswers(
  lines: ReceiveDraftLine[],
  setPostError: (message: string | null) => void,
  showPrices: boolean,
) {
  const { t } = useTranslation("warehouse");
  const { data: profile } = useDocumentProfile();
  const showTax = (profile?.tax_handling ?? "NONE") !== "NONE";
  const isPhone = useMediaQuery(PHONE_QUERY);
  const shows = useCallback(
    (value: RowValue) => {
      if (isPhone) return false;
      if (value === "unitPrice") return showPrices;
      if (value === "taxRate") return showPrices && showTax;
      return true;
    },
    [isPhone, showPrices, showTax],
  );
  const undated = useUndatedRows(lines, setPostError, t);
  const values = useRowRefusals(lines, shows);
  return useMemo(
    () => ({
      cardProps: { undatedKeys: undated.keys, refusals: values.rows },
      onRefused: (error: unknown) =>
        undated.onUndated(error) || values.onRefused(error),
      clear: () => {
        undated.clear();
        values.clear();
      },
    }),
    [undated, values],
  );
}

/**
 * Lots on record with another expiry date are asked about one by one; the last
 * answer puts the dates on the rows and resends.
 */
function useLotDates(setLines: Dispatch<SetStateAction<ReceiveDraftLine[]>>) {
  const [asked, setAsked] = useState<{
    conflicts: LotDateConflict[];
    dates: ChosenLotDate[];
    resend: (dates: ChosenLotDate[]) => void;
  } | null>(null);

  const ask = useCallback(
    (error: unknown, resend: (dates: ChosenLotDate[]) => void) => {
      const conflicts = lotDateConflictsFrom(error);
      if (conflicts.length === 0) return false;
      setAsked({ conflicts, dates: [], resend });
      return true;
    },
    [],
  );

  const current = asked?.conflicts[asked.dates.length];
  const choose = (chosen: string, rejected: string) => {
    if (!asked || !current) return;
    const dates = [
      ...asked.dates,
      { lineNumber: current.lineNumber, chosen, rejected },
    ];
    if (dates.length < asked.conflicts.length) {
      setAsked({ ...asked, dates });
      return;
    }
    setAsked(null);
    setLines((lines) => withChosenDates(lines, dates));
    asked.resend(dates);
  };

  const dialog = current ? (
    <LotDateQuestion
      key={current.lineId}
      product={current.product}
      lotName={current.lotName}
      known={current.known}
      stated={current.stated}
      zIndex="modal"
      onChoose={choose}
      onCancel={() => setAsked(null)}
    />
  ) : null;

  return { ask, dialog };
}

/** The order the reader chose, or the first one the supplier has open. */
function chosenOf<T extends { id: string }>(orders: T[], id: string | null) {
  return orders.find((order) => order.id === id) ?? orders[0] ?? null;
}

export default function ReceiveGoodsPage() {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const canWrite = useCanWrite("warehouse");
  const partnersEnabled = useModules().isModuleEnabled("partners");

  // Offer only what may hold stock, never a place another module claims.
  const {
    total: locationCount,
    first: firstLocations,
    isError: locationsFailed,
    emptyReason,
  } = useLocationOffer({ purpose: "stock" });
  const { data: profile } = useDocumentProfile();
  const [source, setSource] = useState<ReceiveSource>("supplier");
  const docType = RECEIVE_SOURCE_TYPE[source];
  const valueNeeded = useShowDocumentValue(docType);
  const [pricesChoice, setPricesChoice] = useState<boolean | null>(null);
  const showPrices = pricesChoice ?? valueNeeded;

  const [partnerId, setPartnerId] = useState("");
  // Hidden for an internal receipt, where the picker keeps the supplier list
  // rather than reading another.
  const partnerPicker = usePartnerPicker(
    partnerTypesFor(source),
    partnerId || undefined,
  );
  const [targetLocationId, setTargetLocationId] = useState("");
  const [externalReference, setExternalReference] = useState("");
  const [lines, setLines] = useState<ReceiveDraftLine[]>([]);
  const [focusLineKey, setFocusLineKey] = useState<string | null>(null);
  // Checked once the reader asks to post, then follows the sheet, so fixing a
  // problem clears its refusal without a second press.
  const [attempted, setAttempted] = useState(false);
  const { postError, setPostError, postErrorFix } = usePostError(partnerId, t);
  const answers = useRowAnswers(lines, setPostError, showPrices);
  const [importOpen, setImportOpen] = useState(false);
  const [result, setResult] = useState<PostedReceipt | null>(null);
  // Kept until the next paste, so the reader sees the refused rows.
  const [refused, setRefused] = useState<RefusedPaste | null>(null);
  // The server's question about a surplus past the tolerance; yes resends.
  const { ask: askSurplus, dialog: surplusDialog } = useSurplusQuestion();
  const lotDates = useLotDates(setLines);
  const scanRef = useRef<HTMLInputElement>(null);
  // Both doors build the same receipt; a held key repeats before React re-renders.
  const submitting = useRef(false);
  // The server remembers a press's key: resent after a lost answer it returns
  // the first document, not a second receipt. A changed line gets a new key.
  const press = useRef<{ key: string; body: string } | null>(null);
  // What other modules' fields on this sheet save before it is sent, and
  // what they put on the document itself.
  const extensions = useDraftExtensions();
  const documentMeta = useDocumentMetaData();

  // Only a supplier's delivery brings a purchase order.
  const delivery = useDeliveryOrder(
    source === "supplier" ? partnerId : "",
    setPartnerId,
    setLines,
    setFocusLineKey,
    source === "supplier",
  );
  const { orders, chosenOrder, setChosenOrderId, forgetOrder } = delivery;
  const unconfirmedOrders = orders.unconfirmedOrders ?? [];
  // The note and the phone's door wait for the drafts too, so "nothing is
  // waiting" is never said before they answered.
  const ordersLoading = orders.isLoading || Boolean(orders.unconfirmedLoading);
  const holdsWork = useSheetGuard({
    lines,
    externalReference,
    partnerId,
    delivery,
    result,
  });

  useOnlyWarehouse(
    locationCount,
    firstLocations,
    targetLocationId,
    setTargetLocationId,
  );

  // preventScroll: a phone would otherwise open with the title and the source
  // choice above the screen.
  useEffect(() => {
    if (!result) scanRef.current?.focus({ preventScroll: true });
  }, [result]);

  const plan = useReceiptPlan(lines, targetLocationId || null);
  const totals = useMemo(() => draftTotals(lines), [lines]);
  // Order lines this delivery does not mention count too: a removed line did
  // not arrive.
  const short = shortDelivery(lines, chosenOrder?.lines ?? []);
  const currency = useSheetCurrency(lines, chosenOrder);
  const postNew = usePostNewDocument();
  const createDraft = useCreateDocument();
  const changeTarget = useCallback((next: string) => {
    setTargetLocationId(next);
  }, []);

  const changePartner = useCallback(
    (next: string) => {
      // The supplier already chosen is not another supplier: its order and
      // the lines taken from it stay, as they do for a source pressed twice.
      if (next === partnerId) return;
      setPartnerId(next);
      forgetOrder();
      setPostError(null);
      setLines(withoutOrderLines);
    },
    [forgetOrder, partnerId, setPostError],
  );

  // Partner, order and the order's rows belonged to the previous source (only a
  // delivery may credit an order); typed rows stay. Re-pressing the chosen
  // source changes nothing, or it would lose the counted receipt.
  const changeSource = useCallback(
    (next: ReceiveSource) => {
      if (next === source) return;
      setSource(next);
      setPartnerId("");
      forgetOrder();
      setPostError(null);
      setLines(withoutOrderLines);
      // The document number belonged to the previous source's paperwork.
      setExternalReference("");
    },
    [forgetOrder, setPostError, source],
  );

  const budgetProblems = useCallback((): Refusal[] => {
    const refusals: Refusal[] = [];
    // An internal receipt names nobody outside the company.
    if (source !== "internal" && partnersEnabled && !partnerId) {
      refusals.push({ problem: "noPartner" });
    }
    refusals.push(...draftProblems(lines, targetLocationId));
    return refusals;
  }, [lines, partnerId, partnersEnabled, source, targetLocationId]);

  // All missing fields show at once, so fixing one does not hide the next
  // behind another press.
  const refusals = useMemo(
    () => (attempted ? budgetProblems() : []),
    [attempted, budgetProblems],
  );

  const clearRefusals = useCallback(() => {
    setPostError(null);
    setAttempted(false);
    answers.clear();
  }, [setPostError, answers]);

  const showProblems = useCallback((refusals: Refusal[]) => {
    setAttempted(true);
    // A row's own count takes the focus; anything else points at its field.
    const first = refusals[0];
    if (first.lineKey) setFocusLineKey(first.lineKey);
    else focusProblem(first.problem, scanRef.current);
  }, []);

  const payload = useCallback(
    (
      dates: ChosenLotDate[] = [],
      targets: Record<string, string | null> = {},
    ) =>
      toDocumentCreate({
        docType,
        partnerId: partnersEnabled && source !== "internal" ? partnerId : null,
        targetLocationId,
        externalReference,
        lines: withLineTargets(withChosenDates(lines, dates), targets),
        includePrices: showPrices,
        metaData: documentMeta.metaData,
      }),
    [
      docType,
      documentMeta.metaData,
      externalReference,
      lines,
      partnerId,
      partnersEnabled,
      showPrices,
      source,
      targetLocationId,
    ],
  );

  const { post, finishLater } = useSheetPresses({
    canWrite,
    result,
    submitting,
    press,
    budgetProblems,
    showProblems,
    clearRefusals,
    runBeforeSubmit: extensions.runBeforeSubmit,
    payload,
    askLotDates: lotDates.ask,
    save: createDraft.mutateAsync,
    send: postNew.mutateAsync,
    askSurplus,
    navigate,
    t,
    totals,
    order: chosenOrder,
    shortCount: short.count,
    onPosted: setResult,
    onPostError: setPostError,
    onRowRefusal: answers.onRefused,
  });

  const { quantityEnter, addProduct, goods } = useLineEntry({
    lines,
    setLines,
    setFocusLineKey,
    scanRef,
  });

  // The phone's line-by-line card, open over the sheet until its first count
  // makes the receipt. Nothing is saved before that count.
  const {
    phoneSheet,
    setPhoneSheet,
    start: startPhoneSheet,
  } = usePhoneSheetStart({
    canWrite,
    submitting,
    budgetProblems,
    showProblems,
    clearRefusals,
    runBeforeSubmit: extensions.runBeforeSubmit,
    onRefused: answers.onRefused,
    onError: setPostError,
    t,
  });
  const phoneDoor = usePhoneDoor(startPhoneSheet);

  useReceiveHeader(result?.document ?? null, canWrite);

  usePostShortcut(post, result, importOpen);

  const addLot = (key: string) => {
    const added = withAnotherLot(lines, key);
    setLines(added.lines);
    setFocusLineKey(added.focusKey);
  };

  if (result) {
    return (
      <ReceiveResult
        posted={result}
        partnerRole={partnerRoleOfType(partnerPicker.selectedType)}
        onAnother={() => {
          setResult(null);
          setLines([]);
          setExternalReference("");
          setPartnerId("");
          forgetOrder();
          setRefused(null);
          documentMeta.resetMetaData();
        }}
      />
    );
  }

  // Said before any field is filled: an account that cannot post sees no
  // pickers.
  if (!canWrite) {
    return (
      <ReadOnlyNotice
        module="warehouse"
        instead={{
          to: "/warehouse/history",
          label: t("navigation.history"),
        }}
      />
    );
  }

  // The delivery's own fields, under the scanned goods on a phone.
  const delivered = (
    <>
      <Card className="p-4">
        <ReceiveHeaderFields
          source={source}
          docType={docType}
          onSourceChange={changeSource}
          partnersEnabled={partnersEnabled}
          partnerId={partnerId}
          partnerOptions={partnerPicker.options}
          onPartnerSearch={partnerPicker.setSearch}
          partnersLoading={partnerPicker.loading}
          partnersError={partnerPicker.error}
          onRetryPartners={partnerPicker.retry}
          onPartnerChange={changePartner}
          targetLocationId={targetLocationId}
          onTargetChange={changeTarget}
          targetError={fieldProblem(t, refusals, source, "noWarehouse")}
          partnerError={fieldProblem(t, refusals, source, "noPartner")}
          locationsEmptyReason={emptyReason}
          locationsFailed={locationsFailed}
          externalReference={externalReference}
          onExternalReferenceChange={setExternalReference}
          ordersLoading={ordersLoading}
          ordersError={orders.error}
          onRetryOrders={() => void orders.refetch()}
          orderCount={orders.orders.length}
          chosenOrderId={chosenOrder?.id ?? null}
          chosenOrderNumber={chosenOrder?.number ?? null}
          chosenLineCount={chosenOrder?.lines.length ?? 0}
          orderOptions={orderOptions(orders.orders)}
          onOrderChange={setChosenOrderId}
          unconfirmedOrders={unconfirmedOrders}
        />
      </Card>

      <OrderOpenReceipts
        order={orderForReceiptWarning(phoneDoor, phoneSheet, chosenOrder)}
      />

      <ReceiveDraftSlot
        partnerId={partnerId}
        partnersEnabled={partnersEnabled}
        docType={docType}
        lines={lines}
        meta={documentMeta}
        registerBeforeSubmit={extensions.registerBeforeSubmit}
      />
    </>
  );

  return (
    <div className="space-y-4">
      {phoneDoor ? (
        <ReceivePhoneStart
          door={phoneDoor}
          counting={phoneSheet}
          hasOrder={chosenOrder !== null}
          ordersLoading={ordersLoading}
          goods={goods}
          error={looseProblem(t, refusals, source) ?? postError}
        >
          {delivered}
        </ReceivePhoneStart>
      ) : (
        <>
          {delivered}

          <ReceiveLinesCard
            registerBeforeSubmit={extensions.registerBeforeSubmit}
            lines={lines}
            emptyHint={emptyHint(t, source)}
            plans={plan.plansByKey}
            planFetching={plan.isFetching}
            showPrices={showPrices}
            currency={currency}
            taxHandling={profile?.tax_handling ?? "NONE"}
            canWrite={canWrite}
            focusLineKey={focusLineKey}
            shortKeys={short.rowKeys}
            {...answers.cardProps}
            scanRef={scanRef}
            onSelectProduct={addProduct}
            onFocusHandled={() => setFocusLineKey(null)}
            onUpdate={goods.onUpdate}
            onRemove={goods.onRemove}
            onAddLot={addLot}
            onQuantityEnter={quantityEnter}
            onOpenImport={() => setImportOpen(true)}
            onTogglePrices={() => setPricesChoice(!showPrices)}
          />

          {refused && <PasteRefusedNotice refused={refused} />}

          <UnpricedLinesNotice
            unpriced={unpricedCount(lines, valueNeeded)}
            pricesShown={showPrices}
            onShowPrices={() => setPricesChoice(true)}
          />

          {plan.error != null && (
            <p role="alert" className="text-sm text-on-warning">
              {t("receive.errors.previewFailed")}
            </p>
          )}

          <ReceiveFooter
            lineCount={totals.count}
            quantity={totalQuantity(totals)}
            shortCount={short.count}
            fromOrder={chosenOrder !== null}
            problemText={looseProblem(t, refusals, source)}
            postLabel={postLabel(t, source)}
            postError={postError}
            postErrorFix={postErrorFix}
            canWrite={canWrite}
            savingDraft={createDraft.isPending}
            posting={postNew.isPending}
            onFinishLater={() => void finishLater()}
            onPost={() => void post()}
          />
        </>
      )}

      {surplusDialog}
      {lotDates.dialog}

      <PhoneReceivingSheet
        open={phoneSheet}
        enabled={phoneDoor !== null}
        lines={lines}
        partnerId={phonePartnerId(partnersEnabled, source, partnerId)}
        partnerName={phonePartnerName(partnerPicker.options, partnerId)}
        targetLocationId={targetLocationId}
        buildPayload={(targets) => payload([], targets)}
        onClose={() => setPhoneSheet(false)}
      />

      <ImportSheet
        open={importOpen}
        target={{ documentType: docType, holdsUnsavedWork: holdsWork }}
        lines={lines}
        setLines={setLines}
        setRefused={setRefused}
        onClose={() => setImportOpen(false)}
      />
    </div>
  );
}
