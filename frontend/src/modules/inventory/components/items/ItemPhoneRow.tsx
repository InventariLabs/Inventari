import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Minus, TrendingDown } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { PhoneListRow } from "@/module-sdk";
import { Tooltip } from "@/components/ui/Tooltip";
import {
  badgeQuantity,
  usePartialPackage,
} from "@/modules/shared/hooks/usePartialPackage";
import { partialPackageSentence } from "@/utils/partialPackage";
import { toAmount } from "@/utils/formatters";
import type { Item, StorageLocationSummary } from "@/types";
import { emptiedFromPath } from "../../lib/emptiedFrom";
import { removeTriggerWords } from "../../lib/removeAmount";
import ExpiryChip from "./ExpiryChip";
import { isOpenedRecord } from "./ItemUseBy";
import { useCardSwipe } from "./useCardSwipe";
import { useRecordPlaceName } from "./useRecordPlaceName";
import type { SwipeExit } from "./useSwipeExit";

interface ItemPhoneRowProps {
  item: Item;
  storages?: StorageLocationSummary[];
  onItemClick: (item: Item) => void;
  onConsume: (itemId: string) => void;
  /** Whether to offer consuming and the swipe gestures. */
  canWrite?: boolean;
  consumingId: string | null;
  isSelected: boolean;
  onToggleSelect: (id: string) => void;
  /** The row gets its checkbox, a tap selects, swipe and the minus stand down. */
  selectionMode?: boolean;
  onSwipeExit?: SwipeExit;
  /** First row of the list: play the one-time swipe affordance. */
  swipeHint?: boolean;
}

/**
 * One record of the product list on a phone: the name, where it is and which
 * batch, anything about it that asks for attention, then the quantity and the
 * minus. Everything else about it is on the product's page.
 */
export default memo(function ItemPhoneRow({
  item,
  storages,
  onItemClick,
  onConsume,
  consumingId,
  isSelected,
  onToggleSelect,
  selectionMode = false,
  onSwipeExit,
  swipeHint = false,
  canWrite = true,
}: ItemPhoneRowProps) {
  const { t } = useTranslation("items");
  const swipe = useCardSwipe(item, {
    locked: selectionMode || !canWrite,
    onConsume,
    onSwipeExit,
    swipeHint,
  });
  const partial = usePartialPackage()(item);
  const badge = badgeQuantity(t, item, partial);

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
        action={
          !selectionMode && canWrite ? (
            <RemoveButton
              item={item}
              pending={consumingId === item.id}
              onConsume={onConsume}
            />
          ) : undefined
        }
      >
        <QuietLines item={item} storages={storages} />
      </PhoneListRow>
      {swipe.question}
    </>
  );
});

/** Where the record is and which one it is; under that, what to watch. */
function QuietLines({
  item,
  storages,
}: {
  item: Item;
  storages?: StorageLocationSummary[];
}) {
  const { t } = useTranslation("items");
  const placeName = useRecordPlaceName(storages);
  const previousPlace = emptiedFromPath(item, storages);
  const partial = usePartialPackage()(item);
  // The quantity crosses the wire as a Decimal string; the comparison runs
  // on the number it denotes (TECHNICAL_DECISIONS §18).
  const isLow =
    item.min_quantity != null &&
    (toAmount(item.quantity) ?? 0) <= item.min_quantity;
  const facts = [
    placeName(item.location_id, item.shelf_location, { short: true }),
    item.lot_name && item.lot_name !== item.serial_number
      ? t("items:stock.batch", { name: item.lot_name })
      : null,
    item.serial_number
      ? `${t("items:fields.serial_number")} ${item.serial_number}`
      : null,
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
        <ExpiryChip item={item} compact />
        {isLow && (
          <Badge variant="warning" className="gap-1 px-1.5 py-0">
            <TrendingDown size={10} />
            <span>{t("items:stock.lowStock")}</span>
          </Badge>
        )}
        {isOpenedRecord(item) && (
          <Badge variant="info" className="px-1.5 py-0">
            {t("items:stock.opened")}
          </Badge>
        )}
      </div>
    </div>
  );
}

function RemoveButton({
  item,
  pending,
  onConsume,
}: {
  item: Item;
  pending: boolean;
  onConsume: (itemId: string) => void;
}) {
  const { t } = useTranslation("items");
  const remove = removeTriggerWords(t, item);
  return (
    <Button
      size="icon"
      variant="ghost"
      onClick={() => onConsume(item.id)}
      disabled={pending || (toAmount(item.quantity) ?? 0) <= 0}
      className="relative group/tooltip rounded-xl shadow-none bg-surface-raised text-on-secondary hover:bg-surface-inset hover:text-on"
      aria-label={remove.name}
    >
      {pending ? (
        <span className="text-[10px] font-medium">…</span>
      ) : (
        <Minus size={16} />
      )}
      <Tooltip label={remove.label} side="left" />
    </Button>
  );
}
