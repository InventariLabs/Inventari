import { memo } from "react";
import { useTranslation } from "react-i18next";
import { TrendingDown } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { PhoneListRow } from "@/module-sdk";
import {
  badgeQuantity,
  usePartialPackage,
} from "@/modules/shared/hooks/usePartialPackage";
import { partialPackageSentence } from "@/utils/partialPackage";
import { toAmount } from "@/utils/formatters";
import { effectiveExpiry } from "@/utils/effectiveExpiry";
import { formatDate, getExpiryState } from "@/utils/helpers";
import {
  hasSeveralPacks,
  packCount,
  rowAmount,
  type ListRow,
} from "@/modules/inventory/lib/packs";
import type { Item, StorageLocationSummary } from "@/types";
import { emptiedFromPath } from "../../lib/emptiedFrom";
import ExpiryChip from "./ExpiryChip";
import { isOpenedRecord } from "./ItemUseBy";
import { useCardSwipe } from "./useCardSwipe";
import { useRecordPlaceName } from "./useRecordPlaceName";
import type { SwipeExit } from "./useSwipeExit";

interface ItemPhoneRowProps {
  item: ListRow;
  storages?: StorageLocationSummary[];
  onItemClick: (item: Item) => void;
  onConsume: (itemId: string) => void;
  /** Whether to offer the swipe gestures. */
  canWrite?: boolean;
  isSelected: boolean;
  onToggleSelect: (id: string) => void;
  /** The row gets its checkbox, a tap selects, swipes stand down. */
  selectionMode?: boolean;
  onSwipeExit?: SwipeExit;
  /** First row of the list: play the one-time swipe affordance. */
  swipeHint?: boolean;
}

/**
 * One row of the product list on a phone: the name, where it is and which
 * batch, anything about it that asks for attention, then the quantity. A row
 * of a per-product list says how many packs it stands for and, under the
 * total, the nearest date. A tap opens the product's card, which has the
 * actions.
 */
export default memo(function ItemPhoneRow({
  item,
  storages,
  onItemClick,
  onConsume,
  isSelected,
  onToggleSelect,
  selectionMode = false,
  onSwipeExit,
  swipeHint = false,
  canWrite = true,
}: ItemPhoneRowProps) {
  const { t } = useTranslation("items");
  // A swipe books out one record, so a row of several packs takes none.
  const several = hasSeveralPacks(item);
  const swipe = useCardSwipe(item, {
    locked: several || selectionMode || !canWrite,
    onConsume,
    onSwipeExit,
    swipeHint,
  });
  const partialOf = usePartialPackage();
  const partial = several ? null : partialOf(item);
  const badge = badgeQuantity(
    t,
    { ...item, quantity: rowAmount(item) },
    partial,
  );

  return (
    <>
      <PhoneListRow
        data-testid="item-row"
        {...swipe.handlers}
        underlay={swipe.underlay}
        contentStyle={swipe.style}
        title={item.name}
        onOpen={() =>
          selectionMode ? onToggleSelect(item.id) : onItemClick(item)
        }
        selection={
          selectionMode
            ? {
                checked: isSelected,
                onChange: () => onToggleSelect(item.id),
                label: t("items:actions.select", { name: item.name }),
              }
            : undefined
        }
        leading={
          item.image_url ? (
            <img
              src={item.image_url}
              alt=""
              loading="lazy"
              className="h-10 w-10 shrink-0 self-center rounded-lg border border-border object-cover"
            />
          ) : undefined
        }
        value={[badge.number, badge.unit].filter(Boolean).join(" ")}
        subValue={item.packs && <NearestDate item={item} />}
      >
        <QuietLines item={item} storages={storages} />
      </PhoneListRow>
      {swipe.question}
    </>
  );
});

/** The date the row's first pack is judged by, coloured as its chip is. */
function NearestDate({ item }: { item: ListRow }) {
  const { t } = useTranslation("items");
  const date = effectiveExpiry(item);
  if (!date) return null;
  const state = getExpiryState(date);
  return (
    <span
      className={NEAREST_DATE_TONE[state]}
      data-testid="item-expiry"
      data-expiry-state={state}
    >
      {t("packs.until", { date: formatDate(date, t) })}
    </span>
  );
}

const NEAREST_DATE_TONE = {
  expired: "text-red-600 dark:text-red-400",
  expiring: "text-amber-700 dark:text-amber-400",
  ok: undefined,
} as const;

/** Where the record is and which one it is; under that, what to watch. */
function QuietLines({
  item,
  storages,
}: {
  item: ListRow;
  storages?: StorageLocationSummary[];
}) {
  const { t } = useTranslation("items");
  const placeName = useRecordPlaceName(storages);
  const previousPlace = emptiedFromPath(item, storages);
  const several = hasSeveralPacks(item);
  const partialOf = usePartialPackage();
  const partial = several ? null : partialOf(item);
  // The quantity crosses the wire as a Decimal string; the comparison runs
  // on the number it denotes (TECHNICAL_DECISIONS §18).
  const isLow =
    item.min_quantity != null &&
    (toAmount(rowAmount(item)) ?? 0) <= item.min_quantity;
  const places = item.packs?.places ?? 1;
  const place =
    places > 1
      ? t("items:packs.places", { count: places })
      : placeName(item.location_id, item.shelf_location, { short: true });
  const ofOnePack = [
    item.lot_name && item.lot_name !== item.serial_number
      ? t("items:stock.batch", { name: item.lot_name })
      : null,
    item.serial_number
      ? `${t("items:fields.serial_number")} ${item.serial_number}`
      : null,
  ];
  const facts = [
    place,
    ...(several
      ? [t("items:packs.count", { count: packCount(item) })]
      : ofOnePack),
  ].filter(Boolean);

  return (
    <div className="mt-0.5 space-y-1 text-xs text-on-muted">
      <p className="break-words">{facts.join(" · ")}</p>
      {previousPlace && (
        <p data-testid="item-previous-location" className="break-words">
          {t("items:detail.previousPlace", { lastLocation: previousPlace })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
        {partial && (
          <span className="text-on-secondary">
            {partialPackageSentence(t, partial)}
          </span>
        )}
        {!item.packs && <ExpiryChip item={item} compact />}
        {isLow && (
          <Badge variant="warning" className="gap-1 px-1.5 py-0">
            <TrendingDown size={10} />
            <span>{t("items:stock.lowStock")}</span>
          </Badge>
        )}
        {!several && isOpenedRecord(item) && (
          <Badge variant="info" className="px-1.5 py-0">
            {t("items:stock.opened")}
          </Badge>
        )}
      </div>
    </div>
  );
}
