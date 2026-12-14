import { memo } from "react";
import {
  CheckCircle2,
  Package,
  Clock,
  ChevronRight,
  AlertTriangle,
  RotateCcw,
  Pencil,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { PickingItem } from "@/modules/recipes/types/core";
import type { PickingRefusal } from "../hooks/usePickingSession";
import {
  fmtQty,
  isFractionalCountable,
  isPickingItemPartial,
  needsProductLink,
} from "../utils";
import IngredientLinkButton from "./IngredientLinkButton";
import { formatDate } from "@/utils/helpers";
import { unitLabel } from "@/lib/i18nHelpers";

const itemStatusVariant: Record<
  string,
  "success" | "warning" | "secondary" | "danger"
> = {
  picked: "success",
  partial: "warning",
  pending: "secondary",
  skipped: "warning",
  missing: "danger",
  unknown: "secondary",
};

/** The label each row state reads. The table keeps the wire's id out of the
 *  key, and check-i18n-keys reads every value here as a used key. */
const STATUS_LABEL_KEYS: Record<string, string> = {
  picked: "picking.status.picked",
  partial: "picking.status.partial",
  pending: "picking.status.pending",
  skipped: "picking.status.skipped",
  missing: "picking.status.missing",
  unknown: "picking.status.unknown",
};

interface Props {
  item: PickingItem;
  /** The last scan of this ingredient the server refused to act on, if any. */
  refusal?: PickingRefusal;
  onTap: (item: PickingItem) => void;
  onUndo: (item: PickingItem) => void;
  /** Takes another amount than the line proposes. */
  onChangeAmount?: (item: PickingItem) => void;
  /** Set to offer linking in place on rows nothing could match. */
  recipeId?: string;
  onLinked?: () => void;
}

function StatusIcon({
  status,
  itemStatus,
}: {
  status: string;
  itemStatus: string;
}) {
  if (status === "picked") {
    return <CheckCircle2 size={18} className="text-success-500" />;
  }
  if (status === "partial") {
    return <Clock size={18} className="text-amber-500" />;
  }
  if (itemStatus === "missing") {
    return <Package size={18} className="text-red-400" />;
  }
  if (itemStatus === "unknown") {
    return <Clock size={18} className="text-on-muted/60" />;
  }
  return <Clock size={18} className="text-on-muted" />;
}

/** The left half of a row: what the ingredient is, where it is, and what the
 *  sheet already said about it. */
function RowDetails({
  item,
  partial,
  needsLink,
  refusal,
  t,
}: {
  item: PickingItem;
  partial: boolean;
  needsLink: boolean;
  refusal?: PickingRefusal;
  t: TFunction;
}) {
  return (
    <div className="flex items-center gap-3 min-w-0 flex-1">
      <span className="shrink-0 mt-0.5">
        <StatusIcon
          status={partial ? "partial" : item.status}
          itemStatus={item.status}
        />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-on break-words">{item.name}</p>
        {item.is_linked &&
          item.template_name &&
          item.template_name.trim() !== item.name.trim() && (
            <p
              className="text-xs text-on-muted mt-0.5"
              data-testid="linked-product"
            >
              {t("availability.linked_product", { name: item.template_name })}
            </p>
          )}
        {item.location && (
          <p className="text-xs text-on-secondary break-words mt-0.5">
            {item.location}
          </p>
        )}
        {partial && (
          // The amount still needed, kept beside the row for as long as the
          // session is open — not only in the toast that announced the take.
          <p className="text-xs text-amber-600 mt-0.5">
            {t("picking.partial_remaining", {
              quantity: fmtQty(
                Math.max(0, item.quantity_to_pick - item.quantity_picked),
              ),
              uom: unitLabel(t, item.uom_symbol),
            })}
          </p>
        )}
        {needsLink && (
          <p className="text-xs text-on-muted mt-0.5">
            {t("picking.unlinked_badge")}
          </p>
        )}
        {item.status === "missing" && (
          <p className="text-xs text-on-muted mt-0.5">
            {t("picking.missing_reason")}
          </p>
        )}
        {refusal && (
          // The scan that was refused took nothing off the shelf, and the
          // toast saying so is gone in seconds. The row keeps the fact for
          // as long as the checklist is open.
          <p className="text-xs text-on-warning flex items-center gap-1 mt-0.5">
            <AlertTriangle size={11} aria-hidden="true" className="shrink-0" />
            {t(`picking.not_taken.${refusal}`)}
          </p>
        )}
        {item.fefo_expiry_date != null && (
          <p className="text-xs text-amber-600 flex items-center gap-0.5 mt-0.5">
            <AlertTriangle size={10} />
            {t("availability.fefo_expiry", {
              date: formatDate(item.fefo_expiry_date),
            })}
          </p>
        )}
      </div>
    </div>
  );
}

/** The right half of a row: the amount against the requirement, the state,
 *  and the ways to take the rest, link the product or put a pick back. */
function RowActions({
  item,
  partial,
  status,
  fractionalCountable,
  hasStock,
  needsLink,
  recipeId,
  onUndo,
  onChangeAmount,
  onLinked,
  t,
}: {
  item: PickingItem;
  partial: boolean;
  status: string;
  fractionalCountable: boolean;
  hasStock: boolean;
  needsLink: boolean;
  recipeId?: string;
  onUndo: (item: PickingItem) => void;
  onChangeAmount?: (item: PickingItem) => void;
  onLinked?: () => void;
  t: TFunction;
}) {
  const canTake = (item.status === "pending" || partial) && hasStock;
  return (
    <div className="flex max-w-full flex-wrap items-center justify-end gap-2 shrink-0 self-end sm:self-auto">
      <span
        className={`text-xs whitespace-nowrap ${
          fractionalCountable || partial
            ? "text-amber-600 font-medium"
            : "text-on-secondary"
        }`}
      >
        {partial
          ? `${fmtQty(item.quantity_picked)}/${fmtQty(item.quantity_to_pick)}`
          : fmtQty(item.quantity_to_pick)}{" "}
        {unitLabel(t, item.uom_symbol)}
      </span>
      <Badge
        variant={itemStatusVariant[status] ?? "secondary"}
        className="text-xs"
      >
        {t(STATUS_LABEL_KEYS[status] ?? "picking.status.unknown")}
      </Badge>
      {needsLink && recipeId && (
        // Icon-only on a phone; the popover it opens does the naming.
        <span onClick={(e) => e.stopPropagation()}>
          <IngredientLinkButton
            ingredientId={item.ingredient_id}
            recipeId={recipeId}
            ingredientName={item.name}
            uomSymbol={item.uom_symbol}
            onLinked={onLinked}
            primary
          />
        </span>
      )}
      {canTake && onChangeAmount && (
        // Tapping the row takes the proposed amount; this asks how much.
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="rounded text-on-muted hover:bg-surface-inset"
          title={t("picking.amount.change")}
          aria-label={t("picking.amount.change")}
          onClick={(e) => {
            e.stopPropagation();
            onChangeAmount(item);
          }}
          // Enter and Space on the button are its own, not the row's tap.
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Pencil size={16} />
        </Button>
      )}
      {canTake && <ChevronRight size={14} className="text-on-muted" />}
      {partial && (
        // Tapping the row takes the rest; this puts back the part already
        // taken without closing the row's way to the next record.
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="rounded text-on-muted hover:bg-surface-inset"
          title={t("picking.undo_hint")}
          aria-label={t("picking.undo_hint")}
          onClick={(e) => {
            e.stopPropagation();
            onUndo(item);
          }}
        >
          <RotateCcw size={16} />
        </Button>
      )}
      {item.status === "picked" && !partial && (
        <span className="text-xs text-on-muted">{t("picking.undo_hint")}</span>
      )}
    </div>
  );
}

const PickingItemRow = memo(function PickingItemRow({
  item,
  refusal,
  onTap,
  onUndo,
  onChangeAmount,
  recipeId,
  onLinked,
}: Props) {
  const { t } = useTranslation("recipes");
  // A decision, not a sentence: an amount that cannot be halved is flagged
  // in amber. Read once, above the markup, so the unit reaches the screen
  // only through the resolver two lines below.
  const fractionalCountable = isFractionalCountable(
    item.quantity_to_pick,
    item.uom_symbol,
  );
  // A pick that took only part of the requirement is not a full tick: the
  // row says how much came off the shelf and how much is still needed, and
  // tapping it reaches for another record.
  const partial = isPickingItemPartial(item);
  const status = partial ? "partial" : item.status;
  // An ingredient with nothing to pick is not tappable — the row must not
  // pretend otherwise. That is a stock fact, so it reads the recommendation.
  const hasStock = item.recommended_item_id != null;
  const canContinue = (item.status === "pending" || partial) && hasStock;
  // A partial take is still stock that left the shelf, so it can be undone
  // even when no other record is left to take the remainder from.
  const canUndo = item.status === "picked";
  const isDisabled =
    item.status === "skipped" ||
    item.status === "missing" ||
    (!canContinue && !canUndo);
  const needsLink = needsProductLink(item);

  const activate = () => {
    if (canContinue) onTap(item);
    else if (canUndo) onUndo(item);
  };

  return (
    <div
      onClick={isDisabled ? undefined : activate}
      onKeyDown={
        isDisabled
          ? undefined
          : (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                activate();
              }
            }
      }
      className={`flex flex-col gap-2 px-5 py-3.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:flex-row sm:items-center sm:justify-between sm:gap-3 ${
        isDisabled
          ? "opacity-60 cursor-default"
          : "cursor-pointer hover:bg-surface active:bg-surface"
      }`}
      /* A row that cannot be tapped is not a button. Claiming the role
         anyway buried the link control this row now carries: a control
         nested inside role="button" is not reachable as its own thing. */
      role={isDisabled ? undefined : "button"}
      tabIndex={isDisabled ? undefined : 0}
    >
      <RowDetails
        item={item}
        partial={partial}
        needsLink={needsLink}
        refusal={refusal}
        t={t}
      />
      <RowActions
        item={item}
        partial={partial}
        status={status}
        fractionalCountable={fractionalCountable}
        hasStock={hasStock}
        needsLink={needsLink}
        recipeId={recipeId}
        onUndo={onUndo}
        onChangeAmount={onChangeAmount}
        onLinked={onLinked}
        t={t}
      />
    </div>
  );
});

export default PickingItemRow;
