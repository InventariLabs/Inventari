import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { Minus, Plus, ScanLine, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { QuantityInput } from "@/components/ui/QuantityInput";
import { ScanCameraPanel } from "@/components/ui/ScanCameraPanel";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useCameraFillsScreen, newUuid, scannedCode } from "@/module-sdk";
import { useUomPrecision } from "@/hooks/useUomPrecision";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";
import { cn } from "@/lib/utils";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents";
import {
  SUMMED_STOCK_MARKER,
  withStockMarkers,
  type LineFieldErrors,
  type ReceiptDraftLine,
} from "@/modules/warehouse/components/documentFormShared";
import {
  onHandDrawn,
  onHandOf,
  OnHandNote,
} from "@/modules/shared/components/OnHandNote";
import { useDocumentScanner } from "@/modules/warehouse/hooks/useDocumentScanner";
import { useProductSearch } from "@/modules/warehouse/hooks/useProductSearch";
import { useSearchScope } from "@/modules/warehouse/hooks/useSearchScope";
import { SearchElsewhere } from "@/modules/shared/components/LineItemsEditor/SearchElsewhere";
import { LineQuantityStepper } from "@/modules/warehouse/components/LineQuantityStepper";
import { formatDate } from "@/utils/formatters";

/** The product on the card, with the search row that knew where it stands. */
interface Candidate {
  line: ReceiptDraftLine;
  found?: ProductSearchResult;
}

/** What the screen's bottom bar asks of the entry above it. */
export interface LineEntryHandle {
  scan: () => void;
  typeName: () => void;
}

interface PhoneLineByLineProps {
  entry?: Ref<LineEntryHandle>;
  /** The lines entered so far, without the blank starting row. */
  lines: ReceiptDraftLine[];
  /** Drawn under a line; return null for a line with nothing to add. */
  renderLineExtra?: (line: ReceiptDraftLine) => ReactNode;
  stockLocationId: string | null;
  /** With the way to change it, the search says it covers this place only. */
  stockLocationName?: string | null;
  onChangeSource?: () => void;
  /** The partner the document serves: other partners' places are not offered. */
  partnerId?: string | null;
  /** The search may fold identical records into one row per shelf. */
  merge: boolean;
  /** The goods are written off: see onHandDrawn. */
  writeOff: boolean;
  /** A record picked from the search starts at all it holds (a move). */
  wholeRecord: boolean;
  lineErrors: LineFieldErrors;
  /** A location label scanned where a product was expected. */
  onLocationScanned?: (locationId: string, name: string) => void;
  onAdd: (line: ReceiptDraftLine) => void;
  onRemove: (key: string) => void;
  onChangeQuantity: (key: string, quantity: number) => void;
}

function candidateFrom(
  result: ProductSearchResult,
  wholeRecord: boolean,
  /** Set where the line pulls across records. */
  pulls?: { writeOff: boolean },
): Candidate {
  const available =
    result.available_quantity != null
      ? Number(result.available_quantity)
      : undefined;
  return {
    found: result,
    line: {
      _key: newUuid(),
      item_id: result.item_id ?? undefined,
      product_template_id: result.product_template_id ?? undefined,
      name: result.name,
      brand: result.brand ?? undefined,
      barcode: result.barcode ?? undefined,
      sku: result.sku ?? undefined,
      image_url: result.image_url ?? undefined,
      quantity: wholeRecord && available ? available : 1,
      uom_id: result.uom_id ?? null,
      onHand: pulls
        ? onHandDrawn(result, { named: true, ...pulls })
        : onHandOf(result),
      batch_number: result.batch_number ?? "",
      serial_number: result.serial_number ?? undefined,
      expiry_date: result.expiry_date ?? "",
      notes: "",
      unit_price: "",
      tax_rate: "",
      meta_data: withStockMarkers(undefined, {
        [SUMMED_STOCK_MARKER]: Boolean(result.merged),
      }),
    },
  };
}

/** The card once `line`, the product it already holds, was read again. */
function withPieceRead(
  current: Candidate | null,
  line: ReceiptDraftLine,
): Candidate {
  if (!current) return { line };
  const quantity = Number(current.line.quantity) + Number(line.quantity);
  return { ...current, line: { ...current.line, quantity } };
}

/** The product in hand: how many, with buttons a thumb can hit. */
function CandidateCard({
  candidate,
  oneRecord,
  onChange,
  onConfirm,
  onCancel,
  inCamera = false,
}: {
  candidate: Candidate;
  /** The line draws on the picked record alone, not on all the place holds. */
  oneRecord: boolean;
  onChange: (quantity: number) => void;
  onConfirm: () => void;
  onCancel: () => void;
  /** Over the open camera, whose sheet is the card's own surface. */
  inCamera?: boolean;
}) {
  const { t } = useTranslation(["warehouse", "common"]);
  const { line } = candidate;
  const headingId = useId();
  const precision = useUomPrecision(line.uom_id);
  const step = line.uom_id ? precision.step : 1;
  const quantity = Number(line.quantity) || 0;
  // As the stock search listed them.
  const batch = [
    line.batch_number,
    line.expiry_date && formatDate(line.expiry_date),
  ]
    .filter(Boolean)
    .join(" · ");
  const by = (direction: 1 | -1) =>
    Number(
      Math.max(0, quantity + direction * step).toFixed(precision.decimalPlaces),
    );

  return (
    <Card
      role="region"
      aria-labelledby={headingId}
      className={cn(
        "space-y-4 p-4",
        inCamera && "border-0 bg-transparent p-0 shadow-none",
      )}
    >
      <div className="space-y-0.5">
        <h3 id={headingId} className="text-base font-semibold text-on">
          {line.name}
        </h3>
        {!oneRecord &&
          !line.onHand?.number &&
          !line.onHand?.part &&
          candidate.found?.location_name && (
            <p className="text-sm text-on-secondary">
              {t("action.phone.standsWithQuantity", {
                location: candidate.found.location_name,
                quantity: formatQuantityLocalized(
                  t,
                  line.onHand?.quantity ?? 0,
                  candidate.found.uom_symbol,
                ),
              })}
            </p>
          )}
        {batch && <p className="text-sm text-on-secondary">{batch}</p>}
        {/* The sentence above says what the place holds. A scanned product
            has no search row to say it, and one record, batch or part of the
            shelf is not all of it. */}
        {line.onHand &&
          (oneRecord ||
            line.onHand.number ||
            line.onHand.part ||
            !candidate.found ||
            quantity > line.onHand.quantity) && (
            <OnHandNote
              onHand={line.onHand}
              quantity={quantity}
              uomId={line.uom_id}
              oneRecord={oneRecord}
            />
          )}
      </div>
      {/* The "lg" buttons are 48px; the box takes the same height at every
          width. */}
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
          uomId={line.uom_id}
          label={t("action.phone.howMany", { name: line.name })}
          labelClassName="sr-only"
          value={line.quantity}
          onQuantityChange={(next) => onChange(next ?? 0)}
          // The line names the warehouse record, which may be an opened package
          // whose remainder is stock.
          allowOpenRemainder
          className="h-control-lg md:h-12 text-center text-lg font-semibold"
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
      <div className="flex flex-col gap-2">
        <Button size="lg" disabled={!(quantity > 0)} onClick={onConfirm}>
          {t("action.phone.add")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("common:form.cancel")}
        </Button>
      </div>
    </Card>
  );
}

/**
 * Goods entered one product at a time, the way a person on the floor works:
 * scan or search, set how many, add, and the field is ready for the next one.
 * What is on the list stays below. The camera opens from the screen's pinned
 * bar, through `entry`.
 */
export function PhoneLineByLine({
  entry,
  lines,
  stockLocationId,
  stockLocationName,
  onChangeSource,
  partnerId,
  merge,
  writeOff,
  wholeRecord,
  lineErrors,
  renderLineExtra,
  onLocationScanned,
  onAdd,
  onRemove,
  onChangeQuantity,
}: PhoneLineByLineProps) {
  const { t } = useTranslation(["warehouse", "common"]);
  const { data: uoms } = useFlatUoms();
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [query, setQuery] = useState("");
  // The listed line whose quantity is being typed, set from the first change,
  // not on focus: a refused press focuses the field, and its sentence must stay.
  // A half-typed fraction ("12.") reads as no number, so the line holds zero
  // meanwhile and the sentence asking for a quantity waits until the field is
  // left.
  const [typingLine, setTypingLine] = useState<string | null>(null);
  const candidateRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);
  // A scan is answered after a lookup, so its answer must meet the card of now.
  const onCard = useRef(candidate);
  onCard.current = candidate;
  const fieldRef = useRef<HTMLInputElement>(null);
  // What Enter last sent from the field: a hardware scanner's code, or a name.
  const sent = useRef("");
  const scanner = useDocumentScanner({
    // The product on the card, read again, is one more piece of it. Another one
    // is refused: the card's count is not confirmed yet.
    onAddOrIncrementLine: (line) => {
      const held = onCard.current?.line;
      if (held && held.item_id !== line.item_id) {
        toast.warning(
          t("scan.notTaken", { name: line.name, current: held.name }),
        );
        return;
      }
      setCandidate((current) => withPieceRead(current, line));
    },
    onOpenQuickAdd: () => toast.warning(t("action.phone.notInStock")),
    stock: { locationId: stockLocationId, merge, writeOff },
    announceAdded: false,
    onLocationScanned,
    // Text sent from the field that is no code is a name: it goes back, where
    // the search answers it, selected so that the next scan replaces it.
    onUnrecognized: (code) => {
      const typed = sent.current;
      const field = fieldRef.current;
      if (scannedCode(typed) !== code || !field || field.value) return false;
      sent.current = "";
      // At once: a key pressed between the two would join the old text.
      flushSync(() => setQuery(typed));
      field.select();
      void search(typed);
      return true;
    },
  });
  const {
    results,
    elsewhere,
    reserved,
    isLoading,
    error: searchFailure,
    search,
    clearSearch,
  } = useProductSearch({
    locationId: stockLocationId,
    stockOnly: true,
    merge,
    partnerId,
  });
  const { scope, emptyMessage } = useSearchScope({
    locationId: stockLocationId,
    locationName: stockLocationName,
    onChangeLocation: onChangeSource,
    elsewhere,
    reserved,
  });

  // The answer on screen is about one place and partner: another asks again.
  const asked = useRef({ query, search });
  asked.current = { query, search };
  useEffect(() => {
    const latest = asked.current;
    if (latest.query) void latest.search(latest.query);
  }, [stockLocationId, merge, partnerId]);

  // The pinned action bar floats over the bottom of the page. "nearest" brings
  // a result or picked product just clear of it, as the shell's scroll padding
  // includes the bar's height (ActionFooter).
  const candidateKey = candidate?.line._key ?? null;
  useEffect(() => {
    if (!candidateKey) return;
    candidateRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [candidateKey]);
  useEffect(() => {
    if (results.length === 0) return;
    resultsRef.current
      ?.querySelector<HTMLElement>("button")
      ?.scrollIntoView?.({ block: "nearest" });
  }, [results]);

  const answeredEmpty = !!query.trim() && !isLoading && results.length === 0;
  const elsewhereRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (elsewhere.length === 0) return;
    elsewhereRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [elsewhere]);

  const choose = (result: ProductSearchResult) => {
    setCandidate(
      candidateFrom(result, wholeRecord, merge ? { writeOff } : undefined),
    );
    setQuery("");
    clearSearch();
  };

  const confirm = () => {
    if (!candidate) return;
    onAdd(candidate.line);
    toast.success(
      t("action.phone.added", {
        name: candidate.line.name,
        quantity: candidate.line.quantity,
      }),
    );
    setCandidate(null);
  };

  // A scanned product is confirmed over the camera, which goes on to the next.
  const inCamera = useCameraFillsScreen() && scanner.scanOpen;
  // Leaving the camera shows what it read, wherever the form was scrolled to.
  const listRef = useRef<HTMLDivElement>(null);
  const cameToRead = useRef(false);
  useEffect(() => {
    if (!inCamera && cameToRead.current) {
      if (candidateRef.current)
        candidateRef.current.scrollIntoView?.({ block: "nearest" });
      else listRef.current?.scrollIntoView?.({ block: "start" });
    }
    cameToRead.current = inCamera;
  }, [inCamera]);

  useImperativeHandle(entry, () => ({
    scan: () => {
      scanner.setScanOpen(true);
      scanner.restartCamera();
    },
    typeName: () => {
      // A product in hand stands where the field was: show it instead.
      const target = candidateRef.current ?? fieldRef.current;
      target?.scrollIntoView?.({ block: "center" });
      fieldRef.current?.focus({ preventScroll: true });
    },
  }));
  const card = candidate && (
    <CandidateCard
      candidate={candidate}
      oneRecord={!merge}
      onChange={(quantity) =>
        setCandidate({
          ...candidate,
          line: { ...candidate.line, quantity },
        })
      }
      onConfirm={confirm}
      onCancel={() => setCandidate(null)}
      inCamera={inCamera}
    />
  );

  return (
    <div className="space-y-3">
      <ScanCameraPanel
        // From `md` up the panel is a part of the search card's step.
        open={scanner.scanOpen && (inCamera || !candidate)}
        scannerError={scanner.scannerError}
        isCameraActive={scanner.isCameraActive}
        isTorchOn={scanner.isTorchOn}
        onRetry={scanner.restartCamera}
        onToggleTorch={scanner.toggleTorch}
        onClose={() => scanner.setScanOpen(false)}
        onManualCode={scanner.handleCodeScanned}
        status={
          lines.length > 0 &&
          t("action.phone.listTitle", { count: lines.length })
        }
      >
        {card}
      </ScanCameraPanel>
      {card && !inCamera ? (
        <div ref={candidateRef}>{card}</div>
      ) : (
        <Card className="space-y-3 p-4">
          <form
            onSubmit={(event) => {
              // A hardware scanner types the code and presses Enter.
              event.preventDefault();
              if (!query.trim()) return;
              sent.current = query.trim();
              scanner.handleCodeScanned(sent.current);
              setQuery("");
              clearSearch();
            }}
          >
            <Input
              ref={fieldRef}
              label={t("action.phone.scanOrSearch")}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                void search(event.target.value);
              }}
              leftIcon={<ScanLine size={16} />}
              autoComplete="off"
              disabled={scanner.scanLoading}
            />
          </form>
          {scope && query.trim() && (
            <p className="text-xs text-on-muted">{scope.hint}</p>
          )}
          {answeredEmpty &&
            (searchFailure ? (
              <InlineQueryError
                error={searchFailure}
                message={searchFailure}
                onRetry={() => void search(query)}
              />
            ) : (
              <div ref={elsewhereRef} className="space-y-2">
                <p className="text-sm text-on-secondary">{emptyMessage}</p>
                {scope && (
                  <SearchElsewhere scope={scope} onChange={scope.onChange} />
                )}
              </div>
            ))}
          {results.length > 0 && (
            <ul
              ref={resultsRef}
              className="space-y-2"
              aria-label={t("action.phone.results")}
            >
              {results.map((result) => (
                <li key={`${result.item_id}-${result.location_name}`}>
                  <Button
                    variant="outline"
                    size="row"
                    className="w-full flex-col items-start gap-0.5 rounded-lg p-3 text-left whitespace-normal"
                    onClick={() => choose(result)}
                  >
                    <span className="font-medium text-on">{result.name}</span>
                    {result.location_name && (
                      <span className="text-xs text-on-secondary">
                        {t("action.phone.standsWithQuantity", {
                          location: result.location_name,
                          quantity: formatQuantityLocalized(
                            t,
                            result.available_quantity ?? 0,
                            result.uom_symbol,
                          ),
                        })}
                      </span>
                    )}
                    {/* Two records of one product on one shelf differ by date. */}
                    {result.expiry_date && (
                      <span className="text-xs text-on-secondary">
                        {t("lines.expiryDate")}:{" "}
                        {formatDate(result.expiry_date)}
                      </span>
                    )}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {lines.length > 0 && (
        <Card ref={listRef} className="scroll-mt-20 p-0">
          <h3 className="border-b border-border px-4 py-3 text-sm font-semibold text-on">
            {t("action.phone.listTitle", { count: lines.length })}
          </h3>
          <ul className="divide-y divide-border">
            {lines.map((line) => {
              const error = lineErrors[line._key];
              const lotAndExpiry = [
                line.batch_number &&
                  `${t("lines.batchNumber")}: ${line.batch_number}`,
                line.expiry_date &&
                  `${t("lines.expiryDate")}: ${formatDate(line.expiry_date)}`,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <li
                  key={line._key}
                  className="flex items-start justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="row-name text-sm font-medium text-on">
                      {line.name}
                    </p>
                    <p className="text-sm text-on-secondary">
                      {t("action.phone.lineQuantity", {
                        quantity: formatQuantityLocalized(
                          t,
                          line.quantity,
                          uoms?.find((uom) => uom.id === line.uom_id)?.symbol,
                        ),
                      })}
                    </p>
                    {lotAndExpiry && (
                      <p className="text-xs text-on-secondary">
                        {lotAndExpiry}
                      </p>
                    )}
                    <OnHandNote
                      onHand={line.onHand}
                      quantity={Number(line.quantity)}
                      uomId={line.uom_id}
                      oneRecord={!merge}
                    />
                    <div
                      onChange={() => setTypingLine(line._key)}
                      onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget))
                          setTypingLine(null);
                      }}
                    >
                      <LineQuantityStepper
                        value={Number(line.quantity)}
                        // An emptied field is a line of zero, which the screen
                        // refuses to post, never the quantity held before.
                        onChange={(next) =>
                          onChangeQuantity(line._key, next ?? 0)
                        }
                        // A line holding no number says so once its field is
                        // left, also after a refused press: while it is typed
                        // in, "12." is no number yet, not a missing one.
                        error={
                          Number(line.quantity) > 0
                            ? error?.quantity
                            : typingLine === line._key
                              ? undefined
                              : (error?.quantity ??
                                t("errors.lineQuantityPositive"))
                        }
                        uomId={line.uom_id}
                        label={t("action.phone.lineQuantityLabel", {
                          name: line.name,
                        })}
                        decreaseLabel={t("action.phone.lineDecrease", {
                          name: line.name,
                        })}
                        increaseLabel={t("action.phone.lineIncrease", {
                          name: line.name,
                        })}
                        allowOpenRemainder
                      />
                    </div>
                    {error?.name && (
                      <p className="text-xs text-on-danger">{error.name}</p>
                    )}
                    {renderLineExtra?.(line)}
                  </div>
                  <Button
                    variant="ghostDanger"
                    size="icon"
                    aria-label={t("action.phone.remove", { name: line.name })}
                    title={t("action.phone.remove", { name: line.name })}
                    onClick={() => onRemove(line._key)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
