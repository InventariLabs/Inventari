import { emptiedFromPath } from "../../lib/emptiedFrom";
import { memo } from "react";
import { categoryLabel } from "@/lib/i18nHelpers";
import { useTranslation } from "react-i18next";
import {
  Minus,
  MapPin,
  Barcode,
  Hash,
  MoreVertical,
  TrendingDown,
  Tag,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Checkbox } from "@/components/ui/Checkbox";
import Button from "@/components/ui/Button";
import { Tooltip } from "@/components/ui/Tooltip";
import { isOpenedRecord } from "./ItemUseBy";
import { removeTriggerWords } from "../../lib/removeAmount";
import type { Item, CategoryDTO, StorageLocationSummary } from "@/types";
import { itemSku, productCode } from "@/types";

import BatchName from "./BatchName";
import ExpiryChip from "./ExpiryChip";
import { toAmount } from "@/utils/formatters";
import { splitLocationPath } from "@/utils/helpers";
import {
  badgeQuantity,
  usePartialPackage,
} from "@/modules/shared/hooks/usePartialPackage";
import { partialPackageSentence } from "@/utils/partialPackage";
import type { SwipeExit } from "./useSwipeExit";
import { useCardSwipe } from "./useCardSwipe";
import { useRecordPlaceName } from "./useRecordPlaceName";

interface ItemMobileCardProps {
  item: Item;
  storages?: StorageLocationSummary[];
  categories?: CategoryDTO[];
  onItemClick: (item: Item) => void;
  onConsume: (itemId: string) => void;
  /** Whether to offer consuming and the swipe gestures. */
  canWrite?: boolean;
  /** Opens the per-item actions sheet (owned by the list, like every modal). */
  onOpenActions: (item: Item) => void;
  consumingId: string | null;
  isSelected: boolean;
  onToggleSelect: (id: string) => void;
  /** List-driven selection mode: checkbox replaces the quantity badge, the
      row tap toggles selection, swipe and quick actions stand down. */
  selectionMode?: boolean;
  /** Books the whole record as used up or thrown away, as answered on a left
      swipe, once the Undo window closes. */
  onSwipeExit?: SwipeExit;
  /** First row of the list: play the one-time swipe affordance. */
  swipeHint?: boolean;
}

/**
 * The codes a product is found by: barcode, SKU, serial number.
 *
 * Each is optional and most rows carry none, so they are three conditions
 * that say nothing about the rest of the card — which is exactly what a
 * separate component is for. The card is at the complexity ceiling and these
 * were three of its branches.
 */
function ItemIdentifiers({
  item,
  t,
}: {
  item: Item;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  const row =
    "flex items-center gap-1 font-mono text-[10px] text-on-muted mb-1";
  return (
    <>
      {productCode(item) && (
        <div className={row}>
          <Barcode size={10} />
          <span>{productCode(item)}</span>
        </div>
      )}
      {itemSku(item) && (
        <div className={row}>
          <Tag size={10} />
          <span>{itemSku(item)}</span>
        </div>
      )}
      {item.serial_number && (
        <div className={row} title={t("items:fields.serial_number")}>
          <Hash size={10} />
          <span>{item.serial_number}</span>
        </div>
      )}
    </>
  );
}

/**
 * The quantity on the card's left: the product photo with the badge over it,
 * or the badge alone. A figure, not a control: the stock alert is set from the
 * card's actions menu, under its own name.
 */
function QuantityBadge({
  item,
  badge,
}: {
  item: Item;
  badge: { number: string; unit: string };
}) {
  const { number, unit } = badge;
  if (item.image_url) {
    return (
      <div className="shrink-0 relative">
        <img
          src={item.image_url}
          alt={item.name}
          loading="lazy"
          className="w-12 h-12 rounded-xl object-cover border border-border"
        />
        <span className="absolute -top-1.5 -right-1.5 px-1.5 py-0.5 bg-gray-900 text-white text-[10px] font-medium rounded-md shadow-sm ring-1 ring-white">
          {number}
          {/* The unit has no room on the photo; a screen reader still gets it. */}
          <span className="sr-only"> {unit}</span>
        </span>
      </div>
    );
  }
  return (
    <div className="h-11 min-w-11 shrink-0 flex flex-col items-center justify-center rounded-xl px-1 shadow-inner overflow-hidden bg-surface-raised text-on">
      <span
        // Measured on what the badge shows, not on what the column stores:
        // "1.000" is five characters and "1" is one.
        className={`font-medium leading-none mb-0.5 tabular-nums ${
          number.length > 3 ? "text-[10px]" : "text-sm"
        }`}
      >
        {number}
      </span>
      <span className="text-[10px] font-medium tracking-tight leading-none max-w-full px-0.5">
        {/* Same rule as the desktop row: the slot always says something.
            A bare number reads as complete and lets the reader supply
            "pcs" themselves. */}
        {unit || "—"}
      </span>
    </div>
  );
}

/** Where the record stands: the place itself, and under it what holds it. */
function PlaceLine({ place }: { place: string }) {
  const { leaf, parents } = splitLocationPath(place);
  return (
    <div className="flex min-w-0 max-w-full items-start gap-1 text-[10px] font-medium text-on-muted uppercase tracking-tight">
      <MapPin size={10} className="mt-0.5 shrink-0 text-on-muted" />
      <span className="min-w-0 break-words" title={place}>
        <span className="block">{leaf}</span>
        {parents && <span className="block normal-case">{parents}</span>}
      </span>
    </div>
  );
}

export default memo(function ItemMobileCard({
  item,
  storages,
  categories,
  onItemClick,
  onConsume,
  onOpenActions,
  consumingId,
  isSelected,
  onToggleSelect,
  selectionMode = false,
  onSwipeExit,
  swipeHint = false,
  canWrite = true,
}: ItemMobileCardProps) {
  const { t } = useTranslation(["items", "categories", "common"]);
  const getStorageName = useRecordPlaceName(storages);
  // The card's swipe gestures write, and two different things stand them
  // down: selection mode, where a drag must scroll, and an account that may
  // not write at all. One name for both, because the swipes behave
  // identically either way.
  const swipe = useCardSwipe(item, {
    locked: selectionMode || !canWrite,
    onConsume,
    onSwipeExit,
    swipeHint,
  });

  const previousPlace = emptiedFromPath(item, storages);

  const getCategoryName = (categoryId: string | null | undefined) => {
    if (!categoryId) return "";
    const category = categories?.find((c) => c.id === categoryId);
    if (!category) return "";
    return categoryLabel(t, category.code, category.name);
  };

  const hasThreshold = item.min_quantity != null;
  // The quantity crosses the wire as a Decimal string; the comparison runs
  // on the number it denotes (TECHNICAL_DECISIONS §18).
  const isLow =
    hasThreshold && (toAmount(item.quantity) ?? 0) <= (item.min_quantity ?? 0);

  // A partly used package says what is left in the product's own weight or
  // volume unit; the badge carries the remainder and the line below the
  // name carries the full sentence.
  const partial = usePartialPackage()(item);
  const badge = badgeQuantity(t, item, partial);

  const card = (
    <div
      data-testid="item-row"
      className="relative overflow-hidden rounded-xl"
      {...swipe.handlers}
    >
      {swipe.underlay}

      {/* Main card */}
      <Card
        hoverable
        className={`p-3 flex items-center gap-3 transition-all ${
          isSelected
            ? "bg-primary-50 border-primary-200"
            : "bg-surface-card border-border"
        }`}
        style={swipe.style}
      >
        {/* Left column: the selection checkbox in selection mode, the
            quantity badge otherwise — the control costs 0px at rest, which
            matters on a 390px card. */}
        {selectionMode ? (
          <div className="shrink-0 flex items-center justify-center w-11 aspect-square">
            <Checkbox
              touchTarget
              checked={isSelected}
              onChange={() => onToggleSelect(item.id)}
              aria-label={t("items:actions.select", {
                defaultValue: "Select {{name}}",
                name: item.name,
              })}
            />
          </div>
        ) : (
          /* Product Image or Quantity */
          <QuantityBadge item={item} badge={badge} />
        )}

        {/* Main Info — the row's primary target is a real button, so the
            product is reachable by keyboard. Its accessible name is computed
            from the content — name, location, expiry, "Low" — because a fixed
            aria-label would silence every metadata line the eye can see.
            Nothing interactive may nest inside: the quantity badge keeps its
            own column to the left.
            Left at 228x38 below `md` on purpose: a row is aimed at, a control
            is hit — see UI_GUIDELINES §14.1b before padding it to 44. */}
        {/* eslint-disable-next-line no-restricted-syntax -- full-width content target with the card's own layout, not a chrome button; Button variants would impose padding/height/rounding */}
        <button
          type="button"
          // The focus ring is the app's, not Chrome's default outline — the
          // same token set `<Button>` uses.
          className="flex-1 min-w-0 text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          onClick={() =>
            // Two interaction models must never share one target: while the
            // list is in selection mode the row tap selects, it never opens.
            selectionMode ? onToggleSelect(item.id) : onItemClick(item)
          }
        >
          <h3 className="text-sm font-semibold text-on line-clamp-2 break-words leading-tight mb-1">
            {item.name}
          </h3>

          <ItemIdentifiers item={item} t={t} />

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <PlaceLine
              place={getStorageName(item.location_id, item.shelf_location)}
            />
            {previousPlace && (
              <div
                data-testid="item-previous-location"
                className="flex min-w-0 max-w-full items-center text-[10px] font-medium text-on-muted"
              >
                <span className="min-w-0 break-words">
                  {t("items:detail.previousPlace", {
                    lastLocation: previousPlace,
                  })}
                </span>
              </div>
            )}

            {partial && (
              <span className="text-xs font-medium text-on-secondary">
                {partialPackageSentence(t, partial)}
              </span>
            )}

            {getCategoryName(item.category_id) && (
              <div className="flex min-w-0 max-w-full items-center gap-1 text-[10px] font-medium text-on-secondary uppercase tracking-tight">
                <span className="w-2 h-2 rounded-full bg-current opacity-50 shrink-0" />
                <span className="row-name">
                  {getCategoryName(item.category_id)}
                </span>
              </div>
            )}

            <BatchName item={item} />

            {isOpenedRecord(item) && (
              <Badge variant="info" className="px-1.5 py-0">
                {t("items:stock.opened")}
              </Badge>
            )}

            <ExpiryChip item={item} compact />

            {/* Low stock speaks in a word, not in a 4px shade of amber
. "Has a threshold but is fine" carries no signal at
                all — that is a product setting, not list information. */}
            {isLow && (
              <Badge variant="warning" className="gap-1 px-1.5 py-0">
                <TrendingDown size={10} />
                <span>{t("items:stock.lowStock")}</span>
              </Badge>
            )}
          </div>
        </button>

        {/* Quick Action Buttons — stood down in selection mode, so the two
            interaction models never share the card, and for a reader, since
            every action in the sheet writes; the card itself opens the
            product page for everyone. */}
        {!selectionMode && canWrite && (
          <ItemCardQuickActions
            item={item}
            consumingId={consumingId}
            onConsume={onConsume}
            onOpenActions={onOpenActions}
          />
        )}
      </Card>
    </div>
  );

  return (
    <>
      {card}
      {swipe.question}
    </>
  );
});

/**
 * The card's two quick actions, in their own component so the card stays
 * inside its frozen length. Each icon's words are one variable shared by its
 * accessible name and its tooltip, so the two cannot drift.
 */
function ItemCardQuickActions({
  item,
  consumingId,
  onConsume,
  onOpenActions,
}: {
  item: Item;
  consumingId: string | null;
  onConsume: (itemId: string) => void;
  onOpenActions: (item: Item) => void;
}) {
  const { t } = useTranslation("items");
  const remove = removeTriggerWords(t, item);
  const actionsLabel = t("items:actions.itemActions");
  // Six cards give six buttons: the name each carries must tell them apart.
  // It still starts with the visible tooltip text (WCAG 2.5.3).
  const actionsName = t("items:actions.itemActionsFor", { name: item.name });
  return (
    <div className="flex flex-col gap-1 flex-shrink-0">
      {/* The words live in a tooltip on hover and on focus, opening to the
          left: the swipe layer clips anything above. On a touch screen the
          row's menu carries these words instead. */}
      <Button
        size="icon"
        variant="ghost"
        onClick={(e) => {
          e.stopPropagation();
          onConsume(item.id);
        }}
        disabled={
          consumingId === item.id || (toAmount(item.quantity) ?? 0) <= 0
        }
        className="relative group/tooltip rounded-xl shadow-none bg-surface-raised text-on-secondary hover:bg-surface-inset hover:text-on"
        aria-label={remove.name}
      >
        {consumingId === item.id ? (
          <span className="text-[10px] font-medium">…</span>
        ) : (
          <Minus size={16} />
        )}
        <Tooltip label={remove.label} side="left" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        onClick={(e) => {
          e.stopPropagation();
          onOpenActions(item);
        }}
        className="relative group/tooltip rounded-xl shadow-none text-on-muted hover:bg-surface-inset hover:text-on"
        aria-label={actionsName}
      >
        <MoreVertical size={16} />
        <Tooltip label={actionsLabel} side="left" />
      </Button>
    </div>
  );
}
