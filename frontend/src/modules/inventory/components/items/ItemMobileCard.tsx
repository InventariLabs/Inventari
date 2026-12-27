import { emptiedFromPath } from "../../lib/emptiedFrom";
import { memo, useId } from "react";
import { categoryLabel } from "@/lib/i18nHelpers";
import { useTranslation } from "react-i18next";
import { MapPin, Barcode, Hash, TrendingDown, Tag } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Checkbox } from "@/components/ui/Checkbox";
import { isOpenedRecord } from "./ItemUseBy";
import { ProductNameLink } from "../productRow";
import type { Item, CategoryDTO, StorageLocationSummary } from "@/types";
import { itemSku, productCode } from "@/types";

import {
  hasSeveralPacks,
  packCount,
  rowAmount,
  type ListRow,
} from "@/modules/inventory/lib/packs";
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
  item: ListRow;
  storages?: StorageLocationSummary[];
  categories?: CategoryDTO[];
  onItemClick: (item: Item) => void;
  onConsume: (itemId: string) => void;
  /** Whether to offer the swipe gestures. */
  canWrite?: boolean;
  isSelected: boolean;
  onToggleSelect: (id: string) => void;
  /** List-driven selection mode: checkbox replaces the quantity badge, the
      row tap toggles selection, swipes stand down. */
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
 * product's card, under its own name.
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
    // ui-patterns: allow control-height — the tile stands in the photo's place and holds two lines of text.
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
  // A swipe books out one record, so a row of several packs takes none.
  const several = hasSeveralPacks(item);
  const amount = rowAmount(item);
  const swipe = useCardSwipe(item, {
    locked: several || selectionMode || !canWrite,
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
    hasThreshold && (toAmount(amount) ?? 0) <= (item.min_quantity ?? 0);

  // A partly used package says what is left in the product's own weight or
  // volume unit; the badge carries the remainder and the line below the
  // name carries the full sentence.
  const partialOf = usePartialPackage();
  const partial = several ? null : partialOf(item);
  const badge = badgeQuantity(t, { ...item, quantity: amount }, partial);

  const checkboxId = useId();
  const name = (
    <span className="text-sm font-semibold text-on line-clamp-2 break-words leading-tight">
      {item.name}
    </span>
  );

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
        className={`relative p-3 flex items-center gap-3 transition-all ${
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
              id={checkboxId}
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

        {/* The name is stretched over the card (§2.3a), so a press anywhere
            on it opens the product's card. While selecting it labels the
            checkbox instead: two interaction models never share a target. */}
        <div className="flex-1 min-w-0">
          <h3 className="mb-1">
            {selectionMode ? (
              <label
                htmlFor={checkboxId}
                className="block cursor-pointer after:absolute after:inset-0"
              >
                {name}
              </label>
            ) : (
              <ProductNameLink
                itemId={item.id}
                onOpen={() => onItemClick(item)}
                className="block max-w-full text-left after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
              >
                {name}
              </ProductNameLink>
            )}
          </h3>

          {!several && <ItemIdentifiers item={item} t={t} />}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <PlaceLine
              place={
                item.packs && item.packs.places > 1
                  ? t("items:packs.places", { count: item.packs.places })
                  : getStorageName(item.location_id, item.shelf_location)
              }
            />
            {several && (
              <span className="text-xs font-medium text-on-secondary">
                {t("items:packs.count", { count: packCount(item) })}
              </span>
            )}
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

            {!several && <BatchName item={item} />}

            {!several && isOpenedRecord(item) && (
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
        </div>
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
