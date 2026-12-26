import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  X,
  ScanLine,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  Link2,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetActions, SheetFooter } from "@/components/ui/Sheet";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type {
  PickingStartResponse,
  PickingScanResponse,
  PickingItem,
} from "@/modules/recipes/types/core";
import { formatDate } from "@/utils/helpers";
import { unitLabel } from "@/lib/i18nHelpers";
import { fmtQty, isPickingItemPartial, needsProductLink } from "../utils";
import PickingItemRow from "./PickingItemRow";
import { DisambiguationOverlay } from "./PickingDisambiguation";
import { PickingAmountSheet } from "./PickingAmount";
import type { PickingRefusal } from "../hooks/usePickingSession";
import type { TFunction } from "i18next";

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
  onTakeAmount: (item: PickingItem, quantity: string) => void;
  recipeId: string;
  /** Re-reads the session after an ingredient was linked in place. */
  onLinked: () => void;
  onComplete: () => void;
  onCancel: () => void;
  onClose: () => void;
  resolveDisambiguation: (itemId: string) => void;
  dismissOpenedSuggestion: () => void;
}

/**
 * The sheet's title row: the recipe, the resumed badge when an open session
 * came back, and how far the checklist is. Extracted from the phase component
 * to keep its branch count under the lint cap.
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
          {/* An open session comes back with its own servings and its own
              half-ticked list; the toast that said so is gone in seconds, and
              the sheet is read for as long as the cooking takes. */}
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

/** The lines a partly picked list leaves short: the ingredient and what the
 *  shelf did not cover, named in the question before the cooking is saved. */
function ShortfallList({ items, t }: { items: PickingItem[]; t: TFunction }) {
  if (items.length === 0) return null;
  return (
    <ul className="list-disc list-inside text-sm text-on-secondary space-y-1">
      {items.map((item) => (
        <li key={item.ingredient_id}>
          {item.name} —{" "}
          {t("picking.partial_remaining", {
            quantity: fmtQty(
              Math.max(0, item.quantity_to_pick - (item.quantity_picked ?? 0)),
            ),
            uom: unitLabel(t, item.uom_symbol),
          })}
        </li>
      ))}
    </ul>
  );
}

/** The question the finish button asks: whether every line is in, and when
 *  not, that the rest stays behind. */
function completeMessage(
  t: TFunction,
  pickedAny: boolean,
  allPicked: boolean,
  partialCount: number,
  pickedCount: number,
  trackableCount: number,
): string {
  if (!pickedAny) return t("picking.completeZeroConfirmMessage");
  if (allPicked) return t("picking.completeAllConfirmMessage");
  if (partialCount > 0) return t("picking.completePartialConfirmMessage");
  return t("picking.completeConfirmMessage", {
    picked: pickedCount,
    total: trackableCount,
  });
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
  const [skippedExpanded, setSkippedExpanded] = useState(false);
  const [amountFor, setAmountFor] = useState<PickingItem | null>(null);

  const trackableItems = items.filter((i) => i.status !== "skipped");
  const skippedItems = items.filter((i) => i.status === "skipped");
  // Only a row with its whole requirement collected counts as picked: a
  // partial take still has something left to reach for, and the count above
  // the list must not say otherwise.
  const pickedCount = items.filter(
    (i) => i.status === "picked" && !isPickingItemPartial(i),
  ).length;
  const pickedAny = items.some((i) => i.status === "picked");
  const partialItems = trackableItems.filter(isPickingItemPartial);
  const partialCount = partialItems.length;
  // One notice for the whole list: the fact is collective, and the way out of
  // it costs the session, so it is stated once instead of in every row.
  const unlinkedCount = trackableItems.filter(needsProductLink).length;
  // A recipe none of whose ingredients is on the shelf is still given a
  // session, not refused on a guess made from `template_id`. The session
  // starts and the sheet says the true reason it is empty.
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

  // A session that picked everything has nothing left to skip, and was still
  // being warned that the remainder would be marked as skipped — over 1 of 1.
  const allPicked =
    trackableItems.length > 0 &&
    trackableItems.every(
      (i) => i.status === "picked" && !isPickingItemPartial(i),
    );
  const completeConfirmMessage = completeMessage(
    t,
    pickedAny,
    allPicked,
    partialCount,
    pickedCount,
    trackableItems.length,
  );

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

        {/* Barcode input */}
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

        {/* Error */}
        {error && (
          <div className="px-5 py-2.5 bg-red-50 text-sm text-on-danger font-medium shrink-0 border-b border-red-100">
            {error}
          </div>
        )}

        {/* Ingredients list */}
        <div className="flex-1 overflow-y-auto divide-y divide-border">
          {/* Nothing here can reach stock — said once, above the list */}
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
              onChangeAmount={setAmountFor}
              recipeId={recipeId}
              onLinked={onLinked}
            />
          ))}

          <EmptyList items={items} t={t} />

          {/* Collapsed spices / auto-skipped section */}
          {skippedItems.length > 0 && (
            <div>
              <Button
                size="content"
                variant="ghost"
                onClick={() => setSkippedExpanded((v) => !v)}
                // `active:scale-100` on purpose: this is a full-width
                // row in a list, and shrinking the whole strip by 2% reads as a
                // glitch rather than a press. The `active:` background is the
                // feedback here, as it is for the item rows above it.
                className="w-full justify-between px-5 py-2.5 text-xs text-on-secondary hover:bg-surface active:bg-surface rounded-none active:scale-100"
              >
                <span>
                  {t("picking.spices_section", { count: skippedItems.length })}
                </span>
                <ChevronDown
                  size={16}
                  className={`transition-transform ${skippedExpanded ? "rotate-180" : ""}`}
                />
              </Button>
              {skippedExpanded &&
                skippedItems.map((item) => (
                  <PickingItemRow
                    key={item.ingredient_id}
                    item={item}
                    refusal={refusals[item.ingredient_id]}
                    onTap={onTapIngredient}
                    onUndo={onUndoIngredient}
                    recipeId={recipeId}
                    onLinked={onLinked}
                  />
                ))}
            </div>
          )}
        </div>

        {/* Overlays */}
        {phase !== "active" && (
          <div className="absolute inset-0 bg-surface-card/[0.97] flex flex-col z-10 animate-in fade-in zoom-in-95 duration-200 motion-reduce:animate-none">
            {phase === "disambiguation" && scanResult && (
              <DisambiguationOverlay
                scanResult={scanResult}
                onChoose={resolveDisambiguation}
                onCancel={dismissOpenedSuggestion}
              />
            )}

            {/* Opened suggestion overlay */}
            {phase === "opened_suggestion" && scanResult?.opened_suggestion && (
              <div className="flex flex-col h-full p-5">
                <div className="flex-1">
                  <p className="text-base font-semibold text-on mb-1">
                    {t("picking.opened_suggestion.title")}
                  </p>
                  <p className="text-sm text-on-secondary">
                    {t("picking.opened_suggestion.description", {
                      item: scanResult.ingredient_name ?? "",
                      quantity: scanResult.opened_suggestion.opened_quantity,
                      uom: scanResult.opened_suggestion.opened_uom ?? "",
                      location:
                        scanResult.opened_suggestion.opened_location ?? "",
                    })}
                  </p>
                </div>
                <SheetActions className="shrink-0 mt-3.5 md:mt-5">
                  <Button
                    variant="outline"
                    onClick={() => dismissOpenedSuggestion()}
                  >
                    {t("picking.opened_suggestion.ignore")}
                  </Button>
                  <Button
                    onClick={() =>
                      resolveDisambiguation(
                        scanResult.opened_suggestion!.opened_item_id,
                      )
                    }
                  >
                    {t("picking.opened_suggestion.use")}
                  </Button>
                </SheetActions>
              </div>
            )}

            {/* FEFO mismatch overlay */}
            {phase === "fefo_mismatch" && scanResult && (
              <div className="flex flex-col h-full p-5">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <AlertTriangle
                      size={18}
                      className="text-amber-500 shrink-0"
                    />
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
                {/* The recommended button carries a date: alone on its row it is
                    still wider than a phone, so these labels may wrap. */}
                <SheetActions className="shrink-0 mt-3.5 md:mt-5 [&>button]:whitespace-normal">
                  <Button
                    variant="outline"
                    onClick={() =>
                      resolveDisambiguation(scanResult.fefo_scanned_item_id!)
                    }
                  >
                    {t("picking.fefo_mismatch.use_scanned")}
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() =>
                      resolveDisambiguation(
                        scanResult.fefo_recommended_item_id!,
                      )
                    }
                  >
                    {t("picking.fefo_mismatch.use_recommended", {
                      date: scanResult.fefo_recommended_expiry_date
                        ? formatDate(scanResult.fefo_recommended_expiry_date)
                        : "",
                    })}
                  </Button>
                </SheetActions>
              </div>
            )}
          </div>
        )}

        {/* `bg-surface` (not `-card`) keeps the recessed footer tint the
            original `bg-surface/50` gave it — and inverts correctly in dark. */}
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
      <PickingAmountSheet
        item={amountFor}
        onTake={onTakeAmount}
        onClose={() => setAmountFor(null)}
      />
      <ConfirmDialog
        open={showCompleteConfirm}
        onCancel={() => setShowCompleteConfirm(false)}
        onConfirm={() => {
          setShowCompleteConfirm(false);
          onComplete();
        }}
        title={
          !pickedAny
            ? t("picking.completeZeroConfirmTitle")
            : t("picking.completeConfirmTitle")
        }
        message={completeConfirmMessage}
        confirmLabel={t("picking.complete")}
        cancelLabel={t("common:form.cancel")}
        variant={!pickedAny || partialCount > 0 ? "warning" : "default"}
      >
        <ShortfallList items={partialItems} t={t} />
      </ConfirmDialog>
    </>
  );
}
