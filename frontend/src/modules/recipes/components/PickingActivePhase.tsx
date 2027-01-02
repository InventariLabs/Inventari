import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  X,
  ScanLine,
  CheckCircle2,
  ChevronDown,
  Link2,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetActions, SheetFooter } from "@/components/ui/Sheet";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import type {
  PickingStartResponse,
  PickingScanResponse,
  PickingItem,
} from "@/modules/recipes/types/core";
import { isPickingItemPartial, needsProductLink } from "../utils";
import PickingItemRow from "./PickingItemRow";
import { DisambiguationOverlay } from "./PickingDisambiguation";
import { amountNeeded, PickingAmountSheet } from "./PickingAmount";
import { PickingCompleteConfirm } from "./PickingCompleteConfirm";
import type { PickingRefusal } from "../hooks/usePickingSession";
import type { TFunction } from "i18next";
import { formatDate } from "@/utils/helpers";

interface Props {
  phase: "active" | "disambiguation" | "opened_suggestion" | "fefo_mismatch";
  session: PickingStartResponse;
  items: PickingItem[];
  /** Per ingredient, the last scan the server refused to act on. */
  refusals?: Record<string, PickingRefusal>;
  scanResult?: PickingScanResponse;
  recipeName: string;
  servings: number;
  isLoading: boolean;
  error: string | null;
  onScan: (barcode: string) => void;
  onTapIngredient: (item: PickingItem) => void;
  onUndoIngredient: (item: PickingItem) => void;
  /** Takes an amount the cook typed in place of the line's. */
  onTakeAmount: (
    item: PickingItem,
    quantity: string,
  ) => Promise<PickingScanResponse | undefined>;
  recipeId: string;
  /** Re-reads the session after an ingredient was linked in place. */
  onLinked: () => void;
  onComplete: () => void;
  onCancel: () => void;
  onClose: () => void;
  resolveDisambiguation: (
    itemId: string,
  ) => Promise<PickingScanResponse | undefined>;
  dismissOpenedSuggestion: () => void;
}

/**
 * The sheet's title row: the recipe, the resumed badge when an open session
 * came back, and how far the checklist is.
 */
function SheetHeaderRow({
  recipeName,
  session,
  servings,
  pickedCount,
  trackableCount,
  onClose,
  t,
}: {
  recipeName: string;
  session: PickingStartResponse;
  servings: number;
  pickedCount: number;
  trackableCount: number;
  onClose: () => void;
  t: TFunction;
}) {
  return (
    <div className="flex items-center justify-between px-5 py-3.5 border-b border-border shrink-0">
      <div className="min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <p className="min-w-0 text-base font-semibold text-on break-words">
            {t("picking.title", {
              recipe: session?.recipe_name ?? recipeName,
            })}
          </p>
          {/* An open session comes back with its own servings and half-ticked
              list. The toast that says so is gone in seconds; the sheet is read
              for as long as the picking takes. */}
          {session?.resumed && (
            <Badge variant="warning" className="shrink-0">
              {t("picking.resumed_badge")}
            </Badge>
          )}
        </div>
        <p className="text-xs text-on-secondary mt-0.5">
          {progressText(pickedCount, trackableCount)}
          {t("picking.subtitle", { count: session?.servings ?? servings })}
        </p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        onClick={onClose}
        className="text-on-muted hover:text-on-secondary shrink-0 ml-2"
        aria-label={t("common:a11y.close")}
      >
        <X size={16} />
      </Button>
    </div>
  );
}

/** "2/5 · " before the portions; nothing where the list has no row to count. */
const progressText = (picked: number, total: number) =>
  total > 0 ? `${picked}/${total} · ` : "";

/** What stands where the rows would, when there is none to collect. */
function EmptyList({ items, t }: { items: PickingItem[]; t: TFunction }) {
  if (items.some((item) => item.status !== "skipped")) return null;
  return (
    <div className="p-8 text-center text-sm text-on-muted">
      {items.length === 0
        ? t("picking.no_ingredients")
        : t("picking.only_skipped")}
    </div>
  );
}

/** A scan of a sealed pack while one of the same is already open. */
function OpenedPackSuggestion({
  scanResult,
  suggestion,
  onUse,
  onIgnore,
}: {
  scanResult: PickingScanResponse;
  suggestion: NonNullable<PickingScanResponse["opened_suggestion"]>;
  onUse: (itemId: string) => void;
  onIgnore: () => void;
}) {
  const { t } = useTranslation(["recipes", "common"]);
  return (
    <div className="flex flex-col h-full p-5">
      <div className="flex-1">
        <p className="text-base font-semibold text-on mb-1">
          {t("picking.opened_suggestion.title")}
        </p>
        <p className="text-sm text-on-secondary">
          {t("picking.opened_suggestion.description", {
            item: scanResult.ingredient_name ?? "",
            quantity: suggestion.opened_quantity,
            uom: suggestion.opened_uom ?? "",
            location: suggestion.opened_location ?? "",
          })}
        </p>
      </div>
      <SheetActions className="shrink-0 mt-3.5 md:mt-5">
        <Button variant="outline" onClick={() => onIgnore()}>
          {t("picking.opened_suggestion.ignore")}
        </Button>
        <Button onClick={() => onUse(suggestion.opened_item_id)}>
          {t("picking.opened_suggestion.use")}
        </Button>
      </SheetActions>
    </div>
  );
}

/** The scanned pack is not the one that expires first. */
function FefoMismatch({
  scanResult,
  onChoose,
}: {
  scanResult: PickingScanResponse;
  onChoose: (itemId: string) => void;
}) {
  const { t } = useTranslation(["recipes", "common"]);
  return (
    <div className="flex flex-col h-full p-5">
      <div className="flex-1">
        <div className="flex items-center gap-2 mb-1">
          <AlertTriangle size={18} className="text-amber-500 shrink-0" />
          <p className="text-base font-semibold text-on">
            {t("picking.fefo_mismatch.title")}
          </p>
        </div>
        <p className="text-sm text-on-secondary">
          {t("picking.fefo_mismatch.description", {
            ingredient: scanResult.ingredient_name ?? "",
            date: scanResult.fefo_recommended_expiry_date
              ? formatDate(scanResult.fefo_recommended_expiry_date)
              : "",
          })}
        </p>
      </div>
      {/* The recommended button carries a date and is wider than a
          phone even alone on its row, so these labels may wrap. */}
      <SheetActions className="shrink-0 mt-3.5 md:mt-5 [&>button]:whitespace-normal">
        <Button
          variant="outline"
          onClick={() => onChoose(scanResult.fefo_scanned_item_id!)}
        >
          {t("picking.fefo_mismatch.use_scanned")}
        </Button>
        <Button
          variant="primary"
          onClick={() => onChoose(scanResult.fefo_recommended_item_id!)}
        >
          {t("picking.fefo_mismatch.use_recommended", {
            date: scanResult.fefo_recommended_expiry_date
              ? formatDate(scanResult.fefo_recommended_expiry_date)
              : "",
          })}
        </Button>
      </SheetActions>
    </div>
  );
}

/** Spices and auto-skipped rows, collapsed. */
function SkippedRows({
  items,
  refusals,
  onTap,
  onUndo,
  recipeId,
  onLinked,
}: {
  items: PickingItem[];
  refusals: Record<string, PickingRefusal>;
  onTap: (item: PickingItem) => void;
  onUndo: (item: PickingItem) => void;
  recipeId: string;
  onLinked: () => void;
}) {
  const { t } = useTranslation(["recipes", "common"]);
  const [expanded, setExpanded] = useState(false);
  return (
    <div>
      <Button
        size="content"
        variant="ghost"
        onClick={() => setExpanded((v) => !v)}
        // `active:scale-100` on purpose: shrinking a full-width row by
        // 2% reads as a glitch, not a press. The `active:` background
        // is the feedback, as for the item rows above.
        className="w-full justify-between px-5 py-2.5 text-xs text-on-secondary hover:bg-surface active:bg-surface rounded-none active:scale-100"
      >
        <span>{t("picking.spices_section", { count: items.length })}</span>
        <ChevronDown
          size={16}
          className={`transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </Button>
      {expanded &&
        items.map((item) => (
          <PickingItemRow
            key={item.ingredient_id}
            item={item}
            refusal={refusals[item.ingredient_id]}
            onTap={onTap}
            onUndo={onUndo}
            recipeId={recipeId}
            onLinked={onLinked}
          />
        ))}
    </div>
  );
}

/** The amount the cook is changing, kept until it left the shelf. */
interface AmountAsk {
  ingredientId: string;
  value: string;
  /** The last press took nothing. */
  failed: boolean;
}

/** Answers that ask the cook something before anything is taken. */
const QUESTIONS = ["disambiguation_required", "fefo_mismatch"];

/** The amount asked for after the answer to its take. */
function amountAfter(
  asked: AmountAsk,
  result: PickingScanResponse | undefined,
): AmountAsk | null {
  if (result?.status === "picked") {
    // Using the opened pack instead puts this take back and asks it again.
    return result.opened_suggestion ? asked : null;
  }
  const questioned = result && QUESTIONS.includes(result.status);
  return { ...asked, failed: !questioned };
}

/** What each refusal says. check-i18n-keys reads every value here as a used key. */
const REFUSAL_LABEL_KEYS: Record<PickingRefusal, string> = {
  unit_mismatch: "picking.not_taken.unit_mismatch",
  not_in_recipe: "picking.not_taken.not_in_recipe",
  already_picked: "picking.not_taken.already_picked",
};

/**
 * The typed amount through its take and the questions it may raise: cleared once it
 * left the shelf, otherwise still there for the next press.
 */
function usePickingAmount({
  phase,
  items,
  refusals,
  error,
  onTakeAmount,
  resolveDisambiguation,
  dismissOpenedSuggestion,
}: Pick<
  Props,
  | "phase"
  | "items"
  | "error"
  | "onTakeAmount"
  | "resolveDisambiguation"
  | "dismissOpenedSuggestion"
> & { refusals: Record<string, PickingRefusal> }) {
  const { t } = useTranslation("recipes");
  const [asked, setAsked] = useState<AmountAsk | null>(null);
  const item = items.find((i) => i.ingredient_id === asked?.ingredientId);

  const settle = (sent: AmountAsk, result: PickingScanResponse | undefined) => {
    // A sheet closed, or opened on another line, meanwhile is left as it is.
    setAsked((current) =>
      current?.ingredientId === sent.ingredientId
        ? amountAfter(sent, result)
        : current,
    );
  };
  const send = async (
    next: AmountAsk,
    request: () => Promise<PickingScanResponse | undefined>,
  ) => {
    const sent = { ...next, failed: false };
    setAsked(sent);
    settle(sent, await request());
  };
  const choose = async (itemId: string) => {
    if (!asked || !item) {
      await resolveDisambiguation(itemId);
      return;
    }
    // The opened pack takes the whole line again, not only the last amount.
    const value =
      phase === "opened_suggestion"
        ? String(item.quantity_to_pick)
        : asked.value;
    await send({ ...asked, value }, () => resolveDisambiguation(itemId));
  };
  const why = (ingredientId: string) => {
    const refusal = refusals[ingredientId];
    return (
      error ??
      (refusal
        ? t(REFUSAL_LABEL_KEYS[refusal])
        : t("picking.scan_result.not_in_stock"))
    );
  };

  return {
    open: (line: PickingItem) =>
      setAsked({
        ingredientId: line.ingredient_id,
        value: String(amountNeeded(line)),
        failed: false,
      }),
    choose,
    ignoreOpened: () => {
      setAsked(null);
      dismissOpenedSuggestion();
    },
    sheet:
      asked && item && phase === "active"
        ? {
            item,
            value: asked.value,
            error: asked.failed ? why(asked.ingredientId) : undefined,
            onChange: (value: string) => setAsked({ ...asked, value }),
            onTake: (quantity: string) =>
              void send(asked, () => onTakeAmount(item, quantity)),
            onClose: () => setAsked(null),
          }
        : null,
  };
}

export default function PickingActivePhase({
  phase,
  session,
  items,
  refusals = {},
  scanResult,
  recipeName,
  servings,
  isLoading,
  error,
  onScan,
  onTapIngredient,
  onUndoIngredient,
  onTakeAmount,
  recipeId,
  onLinked,
  onComplete,
  onCancel,
  onClose,
  resolveDisambiguation,
  dismissOpenedSuggestion,
}: Props) {
  const { t } = useTranslation(["recipes", "common"]);
  const barcodeRef = useRef<HTMLInputElement>(null);
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false);
  const [barcodeValue, setBarcodeValue] = useState("");
  const amount = usePickingAmount({
    phase,
    items,
    refusals,
    error,
    onTakeAmount,
    resolveDisambiguation,
    dismissOpenedSuggestion,
  });

  const trackableItems = items.filter((i) => i.status !== "skipped");
  const skippedItems = items.filter((i) => i.status === "skipped");
  // Only a row with its whole requirement collected counts as picked: a partial
  // take still has something left to reach for.
  const pickedCount = items.filter(
    (i) => i.status === "picked" && !isPickingItemPartial(i),
  ).length;
  // One notice for the whole list: the fact is collective, and the way out of
  // it costs the session.
  const unlinkedCount = trackableItems.filter(needsProductLink).length;
  // A recipe with none of its ingredients on the shelf still gets a session,
  // and the sheet says why it is empty.
  const nothingInStock =
    trackableItems.length > 0 &&
    trackableItems.every((i) => i.recommended_item_id == null);
  const noticeText = nothingInStock
    ? t("picking.nothing_in_stock_notice")
    : unlinkedCount > 0
      ? t("picking.unlinked_notice", {
          count: unlinkedCount,
          total: trackableItems.length,
        })
      : null;

  const handleBarcodeSubmit = () => {
    const val = barcodeValue.trim();
    if (val) {
      onScan(val);
      setBarcodeValue("");
    }
  };

  return (
    <>
      <Sheet
        open
        onClose={onClose}
        zIndex="modal"
        maxWidth="xl"
        fullBleedOnMobile
        aria-label={t("picking.title", {
          recipe: session?.recipe_name ?? recipeName,
        })}
      >
        <SheetHeaderRow
          recipeName={recipeName}
          session={session}
          servings={servings}
          pickedCount={pickedCount}
          trackableCount={trackableItems.length}
          onClose={onClose}
          t={t}
        />

        {phase === "active" && items.length > 0 && (
          <div className="px-5 py-3 border-b border-border shrink-0">
            <div className="flex gap-2">
              <div className="flex-1">
                <Input
                  ref={barcodeRef}
                  aria-label={t("picking.scan_prompt")}
                  value={barcodeValue}
                  onChange={(e) => setBarcodeValue(e.target.value)}
                  placeholder={t("picking.scan_prompt")}
                  leftIcon={<ScanLine size={16} className="text-on-muted" />}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleBarcodeSubmit();
                  }}
                  autoFocus
                />
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="px-5 py-2.5 bg-red-50 text-sm text-on-danger font-medium shrink-0 border-b border-red-100">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-border">
          {/* Nothing here can reach stock: said once, above the list. */}
          {noticeText && (
            <div className="flex items-start gap-2.5 px-5 py-3 border-b border-amber-200 bg-amber-50">
              <Link2 size={15} className="text-on-warning mt-0.5 shrink-0" />
              <p className="min-w-0 text-xs text-on-warning leading-relaxed">
                {noticeText}
              </p>
            </div>
          )}

          {trackableItems.map((item) => (
            <PickingItemRow
              key={item.ingredient_id}
              item={item}
              refusal={refusals[item.ingredient_id]}
              onTap={onTapIngredient}
              onUndo={onUndoIngredient}
              onChangeAmount={amount.open}
              recipeId={recipeId}
              onLinked={onLinked}
            />
          ))}

          <EmptyList items={items} t={t} />

          {skippedItems.length > 0 && (
            <SkippedRows
              items={skippedItems}
              refusals={refusals}
              onTap={onTapIngredient}
              onUndo={onUndoIngredient}
              recipeId={recipeId}
              onLinked={onLinked}
            />
          )}
        </div>

        {phase !== "active" && (
          <div className="absolute inset-0 bg-surface-card/[0.97] flex flex-col z-10 animate-in fade-in zoom-in-95 duration-200 motion-reduce:animate-none">
            {phase === "disambiguation" && scanResult && (
              <DisambiguationOverlay
                scanResult={scanResult}
                onChoose={(id) => void amount.choose(id)}
                onCancel={dismissOpenedSuggestion}
              />
            )}

            {phase === "opened_suggestion" && scanResult?.opened_suggestion && (
              <OpenedPackSuggestion
                scanResult={scanResult}
                suggestion={scanResult.opened_suggestion}
                onUse={(id) => void amount.choose(id)}
                onIgnore={amount.ignoreOpened}
              />
            )}

            {phase === "fefo_mismatch" && scanResult && (
              <FefoMismatch
                scanResult={scanResult}
                onChoose={(id) => void amount.choose(id)}
              />
            )}
          </div>
        )}

        {/* `bg-surface`, not `-card`: a recessed footer tint that inverts
            correctly in dark. */}
        <SheetFooter className="bg-surface">
          <SheetActions>
            <Button
              variant="outline"
              onClick={onCancel}
              isLoading={isLoading}
              className="text-on-danger border-red-200 hover:bg-red-50"
            >
              {t("picking.cancel")}
            </Button>
            <Button
              onClick={() => setShowCompleteConfirm(true)}
              isLoading={isLoading}
              leftIcon={<CheckCircle2 size={16} />}
              className="gap-1"
            >
              {t("picking.complete")}
            </Button>
          </SheetActions>
        </SheetFooter>
      </Sheet>
      <PickingAmountSheet asked={amount.sheet} isLoading={isLoading} />
      <PickingCompleteConfirm
        open={showCompleteConfirm}
        items={trackableItems}
        pickedCount={pickedCount}
        onCancel={() => setShowCompleteConfirm(false)}
        onConfirm={() => {
          setShowCompleteConfirm(false);
          onComplete();
        }}
      />
    </>
  );
}
