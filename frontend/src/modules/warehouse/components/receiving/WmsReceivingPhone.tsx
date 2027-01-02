import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { QuantityInput } from "@/components/ui/QuantityInput";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
} from "@/components/ui/Sheet";
import { useCameraFillsScreen } from "@/module-sdk";
import { useScanResolver } from "@/hooks/useScanResolver";
import { useUomPrecisionBySymbol } from "@/hooks/useUomPrecision";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import { formatQuantityValue } from "@/utils/formatters";
import type {
  WmsReceiveLine,
  WmsReceiveScanResult,
  WmsReceiveSession,
  WmsReceiveTracking,
} from "@/modules/warehouse/api/documents_receiving";
import { useDocument } from "@/modules/warehouse/hooks/useDocuments";
import { floorPutaway } from "@/modules/warehouse/landedLocation";
import { ShelfSelect } from "@/modules/warehouse/components/LineTargetPicker";
import { ProductCode } from "@/modules/warehouse/components/ProductCode";
import type { LocationChoice } from "@/modules/warehouse/locationChoices";
import FloorShelf, { type FloorShelfPlace } from "../FloorShelf";
import ScanField from "../ScanField";
import { shelfConfirmationState } from "../ShelfConfirmation";
import ScanRefusal from "../ScanRefusal";
import { readSessionJson, writeSessionJson } from "@/lib/localStorage";
import { buzzRefusal } from "../refusalBuzz";
import { useScanRefusal } from "@/modules/warehouse/hooks/useScanRefusal";
import { receivingRefusal } from "./announceScanResult";
import {
  cardCountsKeyOf,
  dropOpenedCounts,
  dropPendingCamera,
  openedCounts,
  pendingCameraCode,
  readCardCounts,
  takePendingScans,
} from "./pendingFirstCount";
import {
  HeldBackNote,
  LotPartsNote,
  PlannedShelfReason,
} from "./WmsReceiveLineRow";
import ReceiveReasonFields from "./ReceiveReasonFields";
import { gapCodes } from "@/modules/warehouse/discrepancyCodes";

interface Props {
  /**
   * The receipt behind the session; undefined until the first count makes it.
   */
  documentId?: string;
  /** Names the supplier while the receipt does not exist yet. */
  partnerName?: string | null;
  session: WmsReceiveSession;
  lines: WmsReceiveLine[];
  isLoading: boolean;
  error: string | null;
  locations: LocationChoice[];
  targetChangePending: boolean;
  /** Answers whether the shelf was named. */
  onTargetChange: (
    line: WmsReceiveLine,
    target: string | null,
  ) => Promise<boolean>;
  /** One scan of the product in hand; the answer names the line it matched. */
  onScan: (barcode: string) => Promise<WmsReceiveScanResult | null | undefined>;
  /** The count on the card is what arrived of this line, in total. */
  onConfirm: (
    line: WmsReceiveLine,
    quantity: number,
    tracking?: WmsReceiveTracking,
    /** Why the count is short, when the card asked. */
    answer?: GapAnswer,
  ) => Promise<void>;
  /**
   * Close every line not yet confirmed with what arrived of it, but those in
   * `keepOpen`: their cards hold a count that is not saved yet.
   */
  onFinishWithoutRest: (keepOpen: ReadonlySet<string>) => void;
  /**
   * Part of the count on the card is damaged or on hold: opens the sheet that
   * records which part, and why, with the count already set.
   */
  onReportHeld: (
    line: WmsReceiveLine,
    quantity: number,
    tracking?: WmsReceiveTracking,
  ) => void;
  /**
   * The goods of this line are of several lots: opens the sheet that shares the
   * count between them, with the count already set.
   */
  onSplitLots: (
    line: WmsReceiveLine,
    quantity: number,
    tracking?: WmsReceiveTracking,
  ) => void;
  onComplete: () => void | Promise<void>;
  onClose: () => void;
  onCameraChange?: (open: boolean) => void;
}

interface GapAnswer {
  code: string;
  reason?: string;
}

/**
 * The reason for a count that came up short, asked on the card for each line.
 * Kept, like the counts, across Back and resume in this tab.
 *
 * A count typed on the receive sheet is not a promise, so it is not asked. A
 * line has one reason, and one that holds goods back spends it on them: the
 * missing goods beside them are a shortage, which the card says instead. As on
 * the server, a count holds back no more than arrived.
 */
function useGapReason(
  sessionId: string,
  line: WmsReceiveLine | null,
  quantity: number,
) {
  const key = `wms-receiving-reasons:${sessionId}`;
  const [reasons, setReasons] = useState<Record<string, GapAnswer>>(() =>
    readSessionJson<Record<string, GapAnswer>>(key, {}),
  );
  useEffect(() => {
    writeSessionJson(key, reasons);
  }, [key, reasons]);
  // The line whose note is still owed: "Other" names nothing on its own.
  const [noteOwedBy, setNoteOwedBy] = useState<string | null>(null);

  const short =
    line !== null &&
    !line.expected_is_count &&
    quantity < line.expected_quantity;
  const holds = Math.min(Number(line?.held_quantity ?? 0), quantity) > 0;
  const asked = short && !holds;
  const gap = asked ? (reasons[line.id] ?? { code: "SHORTAGE" }) : null;
  const noteMissing = gap?.code === "OTHER" && !gap.reason?.trim();

  return {
    gap,
    /** Goods are missing beside the ones held back. */
    shortBesideHeld: short && holds,
    noteOwed: noteMissing && noteOwedBy === line?.id,
    change: (next: GapAnswer) => {
      if (line) setReasons((prev) => ({ ...prev, [line.id]: next }));
    },
    /** What travels with the count; `false` while the note is still owed. */
    take: (): GapAnswer | undefined | false => {
      if (noteMissing) {
        setNoteOwedBy(line?.id ?? null);
        return false;
      }
      return gap
        ? { code: gap.code, reason: gap.reason?.trim() || undefined }
        : undefined;
    },
  };
}

function GapReasonFields({
  reason,
}: {
  reason: ReturnType<typeof useGapReason>;
}) {
  const { t } = useTranslation("warehouse");
  const { gap } = reason;
  if (!gap) return null;
  return (
    <ReceiveReasonFields
      label={t("receiving.short.discrepancy")}
      choices={gapCodes(false)}
      code={gap.code}
      holds={false}
      note={gap.reason ?? ""}
      noteError={
        reason.noteOwed ? t("receiving.short.noteRequired") : undefined
      }
      onCodeChange={(code) => reason.change({ ...gap, code })}
      onNoteChange={(note) => reason.change({ ...gap, reason: note })}
    />
  );
}

/**
 * The count set on the line's card, else what is saved of it. An open line
 * whose figure was typed on the sheet starts at that figure.
 */
function shownCount(
  line: WmsReceiveLine,
  counts: Record<string, number>,
): number {
  if (line.id in counts) return counts[line.id];
  return line.expected_is_count && line.status === "pending"
    ? Math.max(line.expected_quantity, line.received_quantity)
    : line.received_quantity;
}

/**
 * What "the rest did not come" may close. It books what is saved of a line, so
 * a line whose card shows another count stays open for the worker to confirm.
 * Before the receipt exists nothing is saved, and closing would put the whole
 * delivery away: not offered while a card holds a count.
 */
function restOfDelivery(
  open: WmsReceiveLine[],
  counts: Record<string, number>,
  receiptMade: boolean,
) {
  const unsaved = new Set(
    open
      .filter((ln) => shownCount(ln, counts) !== ln.received_quantity)
      .map((ln) => ln.id),
  );
  // "The rest" is said of goods somebody was waiting for. A line with no order
  // behind it, carrying only a count the sheet typed, was never owed: its
  // stepper goes to zero instead.
  const awaited = open.some(
    (ln) => !unsaved.has(ln.id) && (ln.from_order || !ln.expected_is_count),
  );
  return {
    unsaved,
    closing: open.length - unsaved.size,
    offered: awaited && (receiptMade || unsaved.size === 0),
  };
}

/**
 * A saved scan is the server's total: a count typed before it is dropped. Goods
 * already counted on the sheet are scanned to find their card, so there the
 * scan only raises the count once it passes it.
 */
function countsAfterScan(
  counts: Record<string, number>,
  line: WmsReceiveLine,
  total: number,
): Record<string, number> {
  if (!(line.id in counts)) return counts;
  if (line.expected_is_count) {
    return { ...counts, [line.id]: Math.max(counts[line.id], total) };
  }
  const next = { ...counts };
  delete next[line.id];
  return next;
}

/**
 * The counts this tab holds for the session, over those set on the cards before
 * its receipt was made.
 */
function startingCounts(
  sessionId: string,
  documentId: string | undefined,
  lines: WmsReceiveLine[],
): Record<string, number> {
  const opened = documentId ? openedCounts(documentId) : [];
  return {
    ...Object.fromEntries(
      lines.flatMap((line, index) => {
        const count = opened[index];
        return typeof count === "number" ? [[line.id, count]] : [];
      }),
    ),
    ...readCardCounts(sessionId),
  };
}

function ExpectedLines({
  lines,
  currentId,
  counts,
}: {
  lines: WmsReceiveLine[];
  currentId: string | null;
  counts: Record<string, number>;
}) {
  const { t } = useTranslation("warehouse");
  return (
    // A long delivery scrolls here, so it never pushes the scan field away.
    <ul
      aria-label={t("receiving.phone.lines")}
      className="max-h-[20dvh] space-y-0.5 overflow-y-auto pt-0.5"
    >
      {lines.map((ln) => {
        const counted = formatQuantityValue(shownCount(ln, counts));
        return (
          <li
            key={ln.id}
            className={cn(
              "flex items-baseline justify-between gap-2 text-xs",
              ln.id === currentId ? "font-medium text-on" : "text-on-secondary",
            )}
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {keepUnitsWithNumbers(ln.product_name)}
              <ProductCode code={ln.product_code} />
            </span>
            <span className="shrink-0 tabular-nums">
              {ln.expected_is_count
                ? counted
                : `${counted}/${formatQuantityValue(ln.expected_quantity)}`}{" "}
              {unitLabel(t, ln.uom_symbol)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The line the card shows: the one scanned or worked on, and once that is
 * confirmed, the next open line after it. Without a scan the delivery is walked
 * in the document's order.
 */
function currentLine(
  lines: WmsReceiveLine[],
  chosenId: string | null,
): WmsReceiveLine | null {
  const chosenAt = lines.findIndex((ln) => ln.id === chosenId);
  const after = chosenAt < 0 ? lines : lines.slice(chosenAt);
  return (
    after.find((ln) => ln.status === "pending") ??
    lines.find((ln) => ln.status === "pending") ??
    null
  );
}

/** A lot and date as the card's two fields hold them. */
interface CodeLot {
  lot: string;
  expiry: string;
  /** The code carried a lot that could not be read off it. */
  unclear?: boolean;
  /** A scan filled the fields, rather than the line or its product card. */
  fromCode?: boolean;
  /** The date the scanned code itself carried. */
  codeExpiry?: string | null;
  /** The date is still the product card's suggestion for a new lot. */
  suggested?: boolean;
  /** What the line held by lot when this was set. */
  over?: string;
}

/**
 * The lot and date that travel with the count, for the line's whole total. An
 * empty expiry in the fields is a deliberate no-date, sent as null so posting
 * does not fill the product card's suggestion back in. An untouched suggestion
 * is marked as one, so the server ignores it for a lot already on record. A
 * line in several lots has no fields and sends no tracking unless a scan filled
 * them.
 */
function trackingOf(read: CodeLot | undefined): WmsReceiveTracking | undefined {
  if (!read) return undefined;
  const lot = read.lot.trim();
  const suggested = Boolean(read.suggested && read.expiry);
  return {
    ...(lot && { batch_number: lot }),
    expiry_date: read.expiry || null,
    ...(suggested && { expiry_suggested: true }),
    whole_count: true,
  };
}

/**
 * The lot and date a card starts with: those of the one lot the line has
 * arrived in, else those the line names, else the date its product card
 * proposes. A line in several lots has no single pair to show.
 */
function startingLot(line: WmsReceiveLine): CodeLot | undefined {
  const parts = line.parts ?? [];
  if (parts.length > 1) return undefined;
  const [part] = parts;
  if (part) {
    return { lot: part.batch_number ?? "", expiry: part.expiry_date ?? "" };
  }
  const lot = line.batch_number ?? "";
  if (line.expiry_date) return { lot, expiry: line.expiry_date };
  const proposed = line.proposed_expiry_date ?? "";
  return { lot, expiry: proposed, suggested: Boolean(proposed) };
}

/** Changes whenever goods are booked under a lot on the line. */
function heldByLot(line: WmsReceiveLine): string {
  return JSON.stringify(line.parts ?? []);
}

/**
 * What was set on the card, until goods are booked under a lot: from then on the
 * line's own lot is what the card shows.
 */
function setLot(
  line: WmsReceiveLine,
  lots: Record<string, CodeLot>,
): CodeLot | undefined {
  const set = lots[line.id];
  return set?.over === heldByLot(line) ? set : undefined;
}

/** What was set on the card, else its starting lot and date. */
function cardLot(
  line: WmsReceiveLine,
  lots: Record<string, CodeLot>,
): CodeLot | undefined {
  return setLot(line, lots) ?? startingLot(line);
}

/**
 * What a count states of its lot and date. Empty fields nobody touched state
 * nothing: a null date there would book the goods as deliberately undated.
 */
function statedTracking(
  line: WmsReceiveLine,
  lots: Record<string, CodeLot>,
): WmsReceiveTracking | undefined {
  const set = setLot(line, lots);
  if (set) return trackingOf(set);
  const start = startingLot(line);
  return start?.lot || start?.expiry ? trackingOf(start) : undefined;
}

/**
 * The date for scanned goods whose code carried none: the card's own, unless
 * the code names another lot than that date belongs to, or a lot already on
 * record, whose own date applies rather than a new lot's suggestion.
 */
function undatedCodeRead(
  line: WmsReceiveLine,
  lot: string | null | undefined,
  lotKnown: boolean,
): { expiry: string; suggested: boolean } {
  const held = startingLot(line);
  if (held && held.lot && lot === held.lot) {
    return { expiry: held.expiry, suggested: Boolean(held.suggested) };
  }
  if (lotKnown) return { expiry: "", suggested: false };
  if (held && (!lot || !held.lot)) {
    return { expiry: held.expiry, suggested: Boolean(held.suggested) };
  }
  const proposed = line.proposed_expiry_date ?? "";
  return { expiry: proposed, suggested: Boolean(proposed) };
}

/**
 * The lot and date a scan or the worker set on each line. Kept, like the
 * counts, across Back and resume in this tab.
 */
function useCodeLots(sessionId: string) {
  const key = `wms-receiving-lots:${sessionId}`;
  const [lots, setLots] = useState<Record<string, CodeLot>>(() =>
    readSessionJson<Record<string, CodeLot>>(key, {}),
  );
  useEffect(() => {
    writeSessionJson(key, lots);
  }, [key, lots]);
  const fill = (line: WmsReceiveLine, read: CodeLot) =>
    setLots((prev) => ({
      ...prev,
      [line.id]: { ...read, over: heldByLot(line) },
    }));
  const take = (
    result: WmsReceiveScanResult | null | undefined,
    lines: WmsReceiveLine[],
  ) => {
    if (!result?.line_id || result.status !== "identified") return;
    if (!result.lot_name && !result.expiry_date && !result.lot_unclear) return;
    const line = lines.find((ln) => ln.id === result.line_id);
    if (!line) return;
    const read = result.expiry_date
      ? { expiry: result.expiry_date, suggested: false }
      : undatedCodeRead(line, result.lot_name, Boolean(result.lot_known));
    fill(line, {
      lot: result.lot_name ?? "",
      expiry: read.expiry,
      suggested: read.suggested,
      unclear: result.lot_unclear,
      fromCode: true,
      codeExpiry: result.expiry_date,
    });
  };
  return { lots, fill, take };
}

/**
 * The lot and date of the goods in hand, to be checked before the count is
 * confirmed.
 */
function CodeLotFields({
  read,
  onChange,
}: {
  read: CodeLot;
  onChange: (read: CodeLot) => void;
}) {
  const { t } = useTranslation("warehouse");
  const showingSuggestion = Boolean(read.suggested && read.expiry);
  return (
    <div className="space-y-2">
      {read.unclear && !read.lot ? (
        <p role="status" className="text-sm text-on-warning">
          {t("receive.lotUnclear")}
        </p>
      ) : read.fromCode ? (
        <p className="text-sm text-on-secondary">
          {t("receiving.phone.fromCode")}
        </p>
      ) : null}
      {showingSuggestion && (
        <p className="text-sm text-on-secondary">
          {t("receiving.phone.suggestedDate")}
        </p>
      )}
      <Input
        label={t("receiving.lotExpiry.lot")}
        value={read.lot}
        placeholder={t("receiving.lotExpiry.lotPlaceholder")}
        maxLength={100}
        onChange={(event) => {
          onChange({ ...read, lot: event.target.value });
        }}
      />
      <DateInput
        label={t("receiving.lotExpiry.expiry")}
        value={read.expiry}
        presets={["plus1Week", "plus1Month", "plus6Months"]}
        onChange={(expiry) => onChange({ ...read, expiry, suggested: false })}
      />
      {showingSuggestion && read.lot.trim() && (
        <p role="status" className="text-sm text-on-secondary">
          {t("receiving.phone.knownLotDate")}
        </p>
      )}
    </div>
  );
}

/**
 * The figure the card counts against: what the order asked for, or what an
 * office receipt expects. A line nobody expected (added beside an order, or
 * scanned on a receipt with none) carries only the count the sheet started it
 * at, so the card names no figure for it.
 */
function expectedFigure(
  t: (key: string, options?: Record<string, unknown>) => string,
  line: WmsReceiveLine,
): string | null {
  if (!line.from_order && line.expected_is_count) return null;
  const quantity = formatQuantityLocalized(
    t,
    line.expected_quantity,
    line.uom_symbol,
  );
  return line.from_order
    ? t("receiving.phone.ordered", { quantity })
    : t("receiving.phone.expected", { quantity });
}

/** Joins a number and its unit, so "200 g" does not break across lines. */
function keepUnitsWithNumbers(name: string | null | undefined) {
  return name?.replace(/(\d) (?=\p{L}{1,3}(?!\p{L}))/gu, "$1\u00a0");
}

function lineFigures(
  t: (key: string, options?: Record<string, unknown>) => string,
  line: WmsReceiveLine,
): string {
  // On a line counted on the sheet the stepper already holds more than the
  // scans saved so far, so their sum would contradict it.
  const counted =
    line.received_quantity > 0 && !line.expected_is_count
      ? t("receiving.phone.countedSoFar", {
          quantity: formatQuantityLocalized(
            t,
            line.received_quantity,
            line.uom_symbol,
          ),
        })
      : null;
  return [expectedFigure(t, line), counted].filter(Boolean).join(" · ");
}

function differenceNote(
  t: (key: string, options?: Record<string, unknown>) => string,
  line: WmsReceiveLine,
  quantity: number,
): string | null {
  const gap = line.expected_quantity - quantity;
  if (gap === 0) return null;
  // A figure the sheet or the start card set is a count, not a promise: a count
  // above or below it is nothing to warn about.
  if (line.expected_is_count) return null;
  const amount = {
    quantity: formatQuantityLocalized(t, Math.abs(gap), line.uom_symbol),
  };
  if (gap > 0) {
    return line.from_order
      ? t("receiving.phone.short", amount)
      : t("receiving.phone.shortOfExpected", amount);
  }
  return line.from_order
    ? t("receiving.phone.over", amount)
    : t("receiving.phone.overExpected", amount);
}

interface MissingQuestion {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

/**
 * What is asked before a count books goods as missing: a confirmed line cannot
 * be reopened here, and an ended receipt with nothing on it cannot be undone.
 * A short line is asked about once, at its own confirmation, so the last line
 * only adds the question of a receipt with nothing received at all. Without a
 * line on the card the receipt is ended as it stands.
 */
function missingQuestion(
  t: (key: string, options?: Record<string, unknown>) => string,
  line: WmsReceiveLine | null,
  quantity: number,
  lines: WmsReceiveLine[],
  ends: boolean,
): MissingQuestion | null {
  const ending = {
    confirmLabel: t("receiving.phone.restConfirm"),
    cancelLabel: t("receiving.phone.restKeep"),
  };
  const nothing =
    quantity === 0 &&
    lines.every((ln) => ln.id === line?.id || ln.received_quantity === 0);
  if (ends && nothing) {
    return {
      title: t("scanSession.nothingCountedTitle"),
      message: t("receiving.phone.nothingMessage"),
      ...ending,
    };
  }
  if (!line || line.expected_is_count || quantity >= line.expected_quantity) {
    return null;
  }
  const amount = (value: number) =>
    formatQuantityLocalized(t, value, line.uom_symbol);
  const counted = t("receiving.phone.missingMessage", {
    name: line.product_name ?? "",
    counted: formatQuantityValue(quantity),
    expected: amount(line.expected_quantity),
  });
  return {
    title: t("receiving.phone.missingTitle", {
      quantity: amount(line.expected_quantity - quantity),
    }),
    message: ends ? `${counted} ${t("receiving.phone.missingEnds")}` : counted,
    ...(ends && ending),
  };
}

/** Asks `missingQuestion` before `proceed`, or proceeds when nothing is missing. */
function useMissingQuestion({
  line,
  quantity,
  lines,
  isLast,
  isLoading,
  onConfirm,
}: {
  line: WmsReceiveLine | null;
  quantity: number;
  lines: WmsReceiveLine[];
  isLast: boolean;
  isLoading: boolean;
  onConfirm: () => Promise<void>;
}) {
  const { t } = useTranslation(["warehouse", "common"]);
  // Kept apart from `open`: the booking moves the card on while the dialog
  // still waits for the server's answer.
  const [asked, setAsked] = useState<MissingQuestion | null>(null);
  const [open, setOpen] = useState(false);
  // A scan still counts under the open question and changes the count it asks
  // about, so the question closes.
  useEffect(() => {
    setOpen(false);
  }, [line?.id, line?.received_quantity, quantity]);
  const question = missingQuestion(t, line, quantity, lines, !line || isLast);
  return {
    ask: () => {
      if (!question) return void onConfirm();
      setAsked(question);
      setOpen(true);
    },
    dialog: asked && (
      <ConfirmDialog
        {...asked}
        open={open}
        // A scan on its way may still change the count being asked about.
        confirmDisabled={isLoading}
        onConfirm={async () => {
          await onConfirm();
          setOpen(false);
        }}
        onCancel={() => setOpen(false)}
      />
    ),
  };
}

/**
 * Why the plan chose this location, when no rule did: a rule names itself in
 * the row's own reason line. Spelled out key by key so the catalogue gate reads
 * every one.
 */
function sourceReason(
  t: (key: string) => string,
  source: string,
): string | null {
  switch (source) {
    case "document":
      return t("receiving.phone.reason.document");
    case "line":
      return t("receiving.phone.reason.line");
    case "record":
      return t("receiving.phone.reason.record");
    case "serial":
      return t("receiving.phone.reason.serial");
    case "receiving":
      return t("receiving.phone.reason.receiving");
    default:
      return null;
  }
}

function CountStepper({
  line,
  quantity,
  onChange,
}: {
  line: WmsReceiveLine;
  quantity: number;
  onChange: (quantity: number) => void;
}) {
  const { t } = useTranslation(["warehouse", "common"]);
  const precision = useUomPrecisionBySymbol(line.uom_symbol);
  // A tap counts one more unit, as 0.001 kg per press is useless and a fraction
  // is typed. A unit counted in larger steps keeps them.
  const step = Math.max(1, precision.step);
  const by = (direction: 1 | -1) =>
    Number(
      Math.max(0, quantity + direction * step).toFixed(precision.decimalPlaces),
    );

  return (
    <div className="space-y-1">
      {/* The buttons and the box share one top edge and one height; the
          caption and any error sit under the box and move neither. */}
      <div className="flex items-start justify-center gap-3">
        <Button
          variant="outline"
          size="lg"
          aria-label={t("common:actions.decrease")}
          title={t("common:actions.decrease")}
          disabled={quantity <= 0}
          onClick={() => onChange(by(-1))}
        >
          <Minus size={20} aria-hidden="true" />
        </Button>
        <QuantityInput
          uomSymbol={line.uom_symbol}
          // The caption under the stepper names it.
          unitShownBeside
          // Zero is an answer: nothing of this line arrived.
          min={0}
          aria-label={t("receiving.phone.howMany", {
            name: line.product_name ?? "",
          })}
          value={quantity}
          onQuantityChange={(next) => onChange(next ?? 0)}
          className="h-control-lg text-center text-lg font-semibold"
          wrapperClassName="w-28"
        />
        <Button
          variant="outline"
          size="lg"
          aria-label={t("common:actions.increase")}
          title={t("common:actions.increase")}
          onClick={() => onChange(by(1))}
        >
          <Plus size={20} aria-hidden="true" />
        </Button>
      </div>
      <p className="text-center text-sm text-on-secondary">
        {t("receiving.phone.arrived", {
          unit: unitLabel(t, line.uom_symbol),
        })}
      </p>
    </div>
  );
}

interface CardShelf {
  id: string;
  place: FloorShelfPlace;
  reason: ReactNode;
  /**
   * Offered by the card rather than planned: confirming the count names it as
   * the line's shelf first, so the booking goes where the card said.
   */
  offered: boolean;
}

/**
 * The shelf the card names: the plan's, unless the plan is a whole zone (a
 * delivery addressed to the warehouse with no rule for its product), which
 * tells the person holding the box nothing. Then it is the shelf the server
 * offers (where the product already lies, else the last one used there), and
 * with no offer none, so the card asks for one.
 */
function cardShelf(
  t: (key: string) => string,
  line: WmsReceiveLine,
  locations: LocationChoice[],
): CardShelf | null {
  const planned = floorPutaway(line);
  if (!planned || !line.planned_location_id) return null;
  const codeOf = (id: string) =>
    locations.find((loc) => loc.id === id)?.code ?? null;
  if (
    planned.source === "document" &&
    line.suggested_location_id &&
    !line.target_location_id
  ) {
    return {
      id: line.suggested_location_id,
      place: {
        code: codeOf(line.suggested_location_id),
        name: line.suggested_location_name ?? "",
      },
      reason:
        line.suggested_source === "stock"
          ? t("receiving.phone.reason.stock")
          : t("receiving.phone.reason.zone"),
      offered: true,
    };
  }
  const plannedPlace = locations.find(
    (loc) => loc.id === line.planned_location_id,
  );
  if (planned.source === "document" && plannedPlace?.leaf === false) {
    return null;
  }
  return {
    id: line.planned_location_id,
    place: {
      code: codeOf(line.planned_location_id),
      name: planned.locationName,
    },
    reason: (
      <>
        {!planned.warning && sourceReason(t, planned.source) && (
          <p>{sourceReason(t, planned.source)}</p>
        )}
        <PlannedShelfReason line={line} />
      </>
    ),
    offered: false,
  };
}

/**
 * Where the goods of this line go, and the way to put them somewhere else: a
 * location picked from the list or scanned off its label.
 */
function PutawayBlock({
  line,
  shelf,
  session,
  pending,
  elsewhere,
  onElsewhere,
  onTargetChange,
}: {
  line: WmsReceiveLine;
  shelf: CardShelf | null;
  session: WmsReceiveSession;
  pending: boolean;
  /** The worker is naming another location for this line. */
  elsewhere: boolean;
  onElsewhere: (open: boolean) => void;
  onTargetChange: (line: WmsReceiveLine, target: string | null) => void;
}) {
  const { t } = useTranslation(["warehouse", "common"]);
  const { resolve } = useScanResolver({
    handle: (result) => {
      if (result.action === "set_storage_context" && result.location) {
        onTargetChange(line, result.location.id);
        onElsewhere(false);
      } else if (result.action === "show_archived_info" && result.location) {
        toast.error(
          t("scan:result.archivedLocation", { name: result.location.name }),
        );
      } else {
        toast.error(t("receiving.phone.notALocation"));
      }
      // Any other code is answered here: the offer to open it on another screen
      // would walk away from the delivery.
      return true;
    },
    acceptUnrecognized: () => {
      toast.error(t("receiving.phone.notALocation"));
      return true;
    },
  });

  return (
    <div className="space-y-2">
      {(shelf || !elsewhere) && (
        <FloorShelf
          label={t("receiving.phone.putOn")}
          shelf={shelf?.place ?? null}
          reason={shelf?.reason}
          confirmation={
            // Asked for only where the planned shelf has something to scan: a
            // codeless place is taken on the worker's word.
            shelf && !shelf.offered && line.planned_location_code
              ? shelfConfirmationState(session, shelf.id)
              : null
          }
          kind="receiving"
          onChoose={() => onElsewhere(true)}
        />
      )}
      {!shelf && !elsewhere && <BookedAt line={line} />}
      {elsewhere ? (
        <div className="space-y-2">
          <p className="text-sm text-on-secondary">
            {t("receiving.phone.elsewhereHint")}
          </p>
          <ShelfSelect
            value={line.target_location_id ?? null}
            plannedId={line.planned_location_id}
            disabled={pending}
            placeholder={t("floorShelf.choose")}
            onChange={(target) => {
              onTargetChange(line, target);
              onElsewhere(false);
            }}
          />
          <ScanField
            prompt={t("receiving.phone.scanLocation")}
            disabled={pending}
            onCode={(code) => void resolve(code)}
          />
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => onElsewhere(false)}
          >
            {t("common:form.cancel")}
          </Button>
        </div>
      ) : (
        shelf && (
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => onElsewhere(true)}
          >
            {t("receiving.phone.elsewhere")}
          </Button>
        )
      )}
    </div>
  );
}

/**
 * Where a line with no shelf to name is booked: the destination picked on the
 * document, so the card does not ask for a place as if none were chosen.
 */
function BookedAt({ line }: { line: WmsReceiveLine }) {
  const { t } = useTranslation("warehouse");
  const planned = floorPutaway(line);
  if (!planned) return null;
  return (
    <p className="text-xs text-on-secondary">
      {t("receive.plan.destination", { location: planned.locationName })}
    </p>
  );
}

function ReceivingCard({
  line,
  error,
  refusal,
  unrecorded,
  elsewhereFor,
  scanProduct,
  scannedId,
  quantity,
  onQuantityChange,
  note,
  read,
  onLotChange,
  isLoading,
  onSplitLots,
  onHeld,
  shelf,
  session,
  targetChangePending,
  onElsewhere,
  onTargetChange,
  somethingAwaited,
  onRest,
  heldLines,
  reason,
  cameraOpen,
  alreadyRead,
  inCamera,
  onCameraChange,
  progress,
  confirmButton,
}: {
  line: WmsReceiveLine | null;
  error: string | null;
  refusal: string | null;
  unrecorded: string[];
  elsewhereFor: string | null;
  scanProduct: (code: string) => void;
  scannedId: string | null;
  quantity: number;
  onQuantityChange: (next: number) => void;
  note: string | null;
  read: CodeLot | undefined;
  onLotChange: (read: CodeLot) => void;
  isLoading: boolean;
  onSplitLots: () => void;
  onHeld: () => void;
  shelf: CardShelf | null;
  session: WmsReceiveSession;
  targetChangePending: boolean;
  onElsewhere: (open: boolean) => void;
  onTargetChange: (line: WmsReceiveLine, target: string | null) => void;
  somethingAwaited: boolean;
  onRest: () => void;
  heldLines: WmsReceiveLine[];
  reason: ReturnType<typeof useGapReason>;
  cameraOpen: boolean;
  alreadyRead: string | null;
  /** The camera covers the card, which then stands in its sheet instead. */
  inCamera: boolean;
  onCameraChange: (open: boolean) => void;
  progress: string;
  confirmButton: ReactNode;
}) {
  const { t } = useTranslation(["warehouse", "common"]);
  const failure = error && (
    <p
      role="alert"
      className="whitespace-pre-line rounded-lg bg-red-50 px-3 py-2 text-sm text-on-danger"
    >
      {error}
    </p>
  );
  const counted = line && (
    <>
      {refusal && <ScanRefusal message={refusal} />}
      {unrecorded.length > 0 && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-on-danger"
        >
          {t("receiving.phone.scansNotRecorded", {
            codes: unrecorded.join(", "),
          })}
        </p>
      )}
      <Card
        role="region"
        aria-label={line.product_name ?? undefined}
        className="space-y-4 p-4"
      >
        <div className="space-y-0.5">
          {scannedId === line.id && (
            <p className="text-xs font-medium text-on-success">
              {t("receiving.phone.scanned")}
            </p>
          )}
          <h3 className="text-xl font-semibold text-on [overflow-wrap:anywhere]">
            {keepUnitsWithNumbers(line.product_name)}
          </h3>
          <ProductCode code={line.product_code} />
          {lineFigures(t, line) && (
            <p className="text-sm text-on-secondary">{lineFigures(t, line)}</p>
          )}
          <LotPartsNote line={line} />
        </div>
        {read && <CodeLotFields read={read} onChange={onLotChange} />}
        <CountStepper
          line={line}
          quantity={quantity}
          onChange={onQuantityChange}
        />
        {note && <p className="text-sm text-on-warning">{note}</p>}
        <GapReasonFields reason={reason} />
        <HeldBackNote line={line} />
        {reason.shortBesideHeld && (
          <p className="text-sm text-on-secondary">
            {t("receiving.phone.shortBesideHeld")}
          </p>
        )}
        <Button
          variant="ghost"
          className="w-full"
          disabled={isLoading}
          onClick={onSplitLots}
        >
          {t("receiving.lots.open")}
        </Button>
        <Button
          variant="ghost"
          className="w-full"
          disabled={isLoading}
          onClick={onHeld}
        >
          {t("receiving.phone.heldPart")}
        </Button>
        <PutawayBlock
          // A shelf code still being looked up belongs to the line it was read
          // for, never to the one that follows it.
          key={line.id}
          line={line}
          shelf={shelf}
          session={session}
          pending={targetChangePending}
          elsewhere={elsewhereFor === line.id}
          onElsewhere={onElsewhere}
          onTargetChange={onTargetChange}
        />
      </Card>
    </>
  );
  return (
    <SheetBody className="space-y-4 bg-surface p-5">
      {!inCamera && failure}

      {line ? (
        <>
          {elsewhereFor !== line.id && (
            <ScanField
              prompt={t("receiving.phone.scanPrompt")}
              onCode={scanProduct}
              startsWithCamera={cameraOpen}
              alreadyRead={alreadyRead}
              onCameraChange={onCameraChange}
              status={progress}
              actions={confirmButton}
            >
              {failure}
              {counted}
            </ScanField>
          )}
          {!inCamera && counted}
          {somethingAwaited && (
            <Button
              variant="outline"
              size="lg"
              className="w-full"
              disabled={isLoading}
              onClick={onRest}
            >
              {t("receiving.phone.rest")}
            </Button>
          )}
        </>
      ) : (
        <p className="text-sm text-on-secondary">
          {t("receiving.phone.allCounted")}
        </p>
      )}
      {/* A counted line leaves the card, and with it the part that went to
          quarantine: said here, so the worker sees what was set aside and
          why. */}
      {heldLines.length > 0 && (
        <ul className="space-y-1">
          {heldLines.map((ln) => (
            <li key={ln.id}>
              <p className="flex justify-between gap-x-3 text-sm font-medium text-on">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {ln.product_name}
                </span>
                <span className="shrink-0 text-xs text-on-secondary">
                  {formatQuantityValue(ln.received_quantity)}/
                  {formatQuantityValue(ln.expected_quantity)}{" "}
                  {unitLabel(t, ln.uom_symbol)}
                </span>
              </p>
              <HeldBackNote line={ln} />
            </li>
          ))}
        </ul>
      )}
    </SheetBody>
  );
}

/**
 * Receiving a delivery on a phone, one item at a time: scan the product (or
 * take the next one), set how many arrived, see where it goes, confirm. Every
 * confirmation is saved on the session at once, so a closed app opens again on
 * the item it left. When the rest did not come, one button closes what is left;
 * the missing quantities stay expected on the order.
 */
export default function WmsReceivingPhone({
  documentId,
  partnerName,
  session,
  lines,
  isLoading,
  error,
  locations,
  targetChangePending,
  onTargetChange,
  onScan,
  onConfirm,
  onFinishWithoutRest,
  onReportHeld,
  onSplitLots,
  onComplete,
  onClose,
  onCameraChange,
}: Props) {
  const { t } = useTranslation(["warehouse", "common"]);
  const { data: document } = useDocument(documentId);
  const headingId = useId();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [scannedId, setScannedId] = useState<string | null>(null);
  // The count set on each card, kept while the worker scans another item and,
  // in this tab, across Back and resume. It reaches the server only once
  // confirmed, and the header says so.
  const countsKey = cardCountsKeyOf(session.id);
  const [counts, setCounts] = useState<Record<string, number>>(() =>
    startingCounts(session.id, documentId, lines),
  );
  useEffect(() => {
    writeSessionJson(countsKey, counts);
  }, [countsKey, counts]);
  const codeLots = useCodeLots(session.id);
  const takeCodeLot = useRef(codeLots.take);
  takeCodeLot.current = codeLots.take;
  const [askRest, setAskRest] = useState(false);
  // The line whose location is being named. Meanwhile a scan is a location
  // label and the product scan steps aside: two fields listening to one
  // hardware scanner would both act on the same code.
  const [elsewhereFor, setElsewhereFor] = useState<string | null>(null);
  const [alreadyRead] = useState(() =>
    documentId ? pendingCameraCode(documentId) : null,
  );
  const [cameraOpen, setCameraOpen] = useState(alreadyRead !== null);
  useEffect(() => {
    if (!documentId) return;
    dropPendingCamera(documentId);
    dropOpenedCounts(documentId);
  }, [documentId]);
  const cameraFillsScreen = useCameraFillsScreen();
  // Scans wait here in the order they were read and go to the server one at a
  // time, so a code read while the last one is still out is neither dropped nor
  // answered out of order.
  const scanQueue = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef({ lines, onScan });
  latest.current = { lines, onScan };
  // The codes the server did not record, until they are read again.
  const [unrecorded, setUnrecorded] = useState<string[]>([]);
  const [refusal, setRefusal] = useScanRefusal(
    lines,
    (ln) => ln.received_quantity,
  );

  const line = currentLine(lines, chosenId);
  const open = lines.filter((ln) => ln.status === "pending");
  const heldLines = lines.filter(
    (ln) =>
      ln.received_quantity > 0 &&
      ln.status !== "pending" &&
      Number(ln.held_quantity) > 0,
  );
  const done = lines.length - open.length;
  const rest = restOfDelivery(open, counts, documentId !== undefined);
  const percent = lines.length ? Math.round((done / lines.length) * 100) : 0;
  const quantity = line ? shownCount(line, counts) : 0;
  const isLast = open.length === 1;
  const progress = t("receiving.phone.progress", {
    count: done,
    total: lines.length,
  });
  // Naming another location sets the product camera aside until it is named.
  const inCamera =
    cameraOpen &&
    cameraFillsScreen &&
    line !== null &&
    elsewhereFor !== line.id;
  const partner = document?.partner_snapshot?.name ?? partnerName;
  const title = partner
    ? t("receiving.phone.title", { partner })
    : t("receiving.title");

  const scanProduct = (code: string) => {
    scanQueue.current = scanQueue.current.then(async () => {
      // A scan that throws was not recorded by the server, and must not leave
      // the queue rejected for every scan after it.
      const result = await latest.current.onScan(code).catch(() => null);
      setUnrecorded((prev) => {
        const rest = prev.filter((other) => other !== code);
        return result ? rest : [...rest, code];
      });
      takeCodeLot.current(result, latest.current.lines);
      const refused = receivingRefusal(t, result, code);
      setRefusal(refused);
      if (refused) buzzRefusal();
      const scanned = latest.current.lines.find(
        (ln) => ln.id === result?.line_id,
      );
      if (result && scanned) {
        setChosenId(scanned.id);
        // A refused scan counts nothing. Any other one is booked, at once or
        // once its question is answered, so the server's total replaces a count
        // typed before it.
        if (!refused) {
          setCounts((prev) =>
            countsAfterScan(prev, scanned, result.received_quantity),
          );
        }
        if (result.status === "received") setScannedId(scanned.id);
      }
    });
  };

  // The scans that opened this receipt, before it had a session to take them.
  const send = useRef(scanProduct);
  send.current = scanProduct;
  useEffect(() => {
    if (documentId) takePendingScans(documentId).forEach(send.current);
  }, [documentId]);

  // What was read before the worker pressed Back is sent first.
  const leave = () => {
    void scanQueue.current.then(onClose);
  };

  const shelf = line ? cardShelf(t, line, locations) : null;

  // Whichever way the count is booked, it goes where the card said.
  const read = line ? cardLot(line, codeLots.lots) : undefined;
  const book = async (
    send: (
      line: WmsReceiveLine,
      quantity: number,
      tracking?: WmsReceiveTracking,
    ) => void | Promise<void>,
  ) => {
    if (!line) return;
    setChosenId(line.id);
    if (shelf?.offered && !(await onTargetChange(line, shelf.id))) return;
    await send(line, quantity, statedTracking(line, codeLots.lots));
  };

  const note = line ? differenceNote(t, line, quantity) : null;
  const reason = useGapReason(session.id, line, quantity);
  const proceed = async () => {
    if (!line) return onComplete();
    const answer = reason.take();
    if (answer === false) return;
    await book((ln, count, tracking) => onConfirm(ln, count, tracking, answer));
  };
  const missing = useMissingQuestion({
    line,
    quantity,
    lines,
    isLast,
    isLoading,
    onConfirm: proceed,
  });
  const confirm = () => {
    // A note still owed is said on the card, before any question covers it.
    if (reason.take() !== false) missing.ask();
  };

  const confirmButton = (
    <Button
      saves
      size="lg"
      className="w-full"
      isLoading={isLoading}
      onClick={confirm}
    >
      {isLast ? t("receiving.phone.finish") : t("receiving.phone.next")}
    </Button>
  );

  return (
    <Sheet
      open
      onClose={leave}
      zIndex="modal"
      maxWidth="md"
      fullBleedOnMobile
      aria-labelledby={headingId}
    >
      <div className="shrink-0 space-y-2 border-b border-border bg-surface-card px-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-3">
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            leftIcon={<ChevronLeft size={16} aria-hidden="true" />}
            onClick={leave}
          >
            {t("receiving.phone.back")}
          </Button>
          {/* Before the receipt exists nothing here outlives a reload. */}
          {documentId && (
            <span className="px-2 text-right text-sm text-on-secondary">
              {t("receiving.phone.confirmedSaved")}
            </span>
          )}
        </div>
        <div className="space-y-1.5 px-2">
          <div className="space-y-0.5">
            <h2
              id={headingId}
              className="text-base md:text-lg font-semibold text-on"
            >
              {title}
            </h2>
            {document?.number && (
              <p className="text-sm text-on-secondary">
                {t("receiving.phone.documentNumber", {
                  number: document.number,
                })}
              </p>
            )}
          </div>
          <div className="flex items-center gap-3">
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-label={progress}
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-raised"
            >
              <div
                className="h-full rounded-full bg-primary-600"
                style={{ width: `${percent}%` }}
              />
            </div>
            <span className="text-sm text-on-secondary tabular-nums">
              {progress}
            </span>
          </div>
          <ExpectedLines
            lines={lines}
            currentId={line?.id ?? null}
            counts={counts}
          />
        </div>
      </div>

      <ReceivingCard
        line={line}
        error={error}
        refusal={refusal}
        unrecorded={unrecorded}
        elsewhereFor={elsewhereFor}
        scanProduct={scanProduct}
        scannedId={scannedId}
        quantity={quantity}
        onQuantityChange={(next) =>
          setCounts((prev) => (line ? { ...prev, [line.id]: next } : prev))
        }
        note={note}
        read={read}
        onLotChange={(next) => {
          if (line) codeLots.fill(line, next);
        }}
        isLoading={isLoading}
        onSplitLots={() => void book(onSplitLots)}
        onHeld={() => {
          if (line) {
            onReportHeld(line, quantity, statedTracking(line, codeLots.lots));
          }
        }}
        shelf={shelf}
        session={session}
        targetChangePending={targetChangePending}
        onElsewhere={(open) =>
          setElsewhereFor(open ? (line?.id ?? null) : null)
        }
        onTargetChange={(ln, target) => void onTargetChange(ln, target)}
        somethingAwaited={rest.offered}
        onRest={() => setAskRest(true)}
        heldLines={heldLines}
        reason={reason}
        cameraOpen={cameraOpen}
        alreadyRead={alreadyRead}
        inCamera={inCamera}
        onCameraChange={(next) => {
          setCameraOpen(next);
          onCameraChange?.(next);
        }}
        progress={progress}
        confirmButton={confirmButton}
      />

      <SheetFooter>
        <SheetActions>
          {line ? (
            !inCamera && confirmButton
          ) : (
            <Button saves size="lg" isLoading={isLoading} onClick={confirm}>
              {t("receiving.complete")}
            </Button>
          )}
        </SheetActions>
      </SheetFooter>

      <ConfirmDialog
        open={askRest}
        title={t("receiving.phone.restTitle")}
        message={[
          t("receiving.phone.restMessage", { count: rest.closing }),
          rest.unsaved.size > 0 &&
            t("receiving.phone.restKept", { count: rest.unsaved.size }),
        ]
          .filter(Boolean)
          .join(" ")}
        confirmLabel={t("receiving.phone.restConfirm")}
        cancelLabel={t("receiving.phone.restKeep")}
        onConfirm={() => {
          setAskRest(false);
          onFinishWithoutRest(rest.unsaved);
        }}
        onCancel={() => setAskRest(false)}
      />
      {missing.dialog}
    </Sheet>
  );
}
