import {
  isInVirtualPlace,
  isVirtualUsage,
  virtualUsageLabel,
} from "@/modules/shared/lib/storageUsage";
import { emptiedFromId, emptiedFromPath } from "../../lib/emptiedFrom";
import { isEquipmentRecord } from "@/modules/shared/lib/equipmentRecord";
import { memo, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  QrCode,
  Barcode,
  Bell,
  CircleMinus,
  Edit2,
  Trash2,
  Hash,
  Plus,
  RotateCcw,
  TrendingDown,
  Tag,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { Checkbox } from "@/components/ui/Checkbox";
import Button from "@/components/ui/Button";
import { Tooltip } from "@/components/ui/Tooltip";
import { categoryLabel } from "@/lib/i18nHelpers";
import {
  badgeQuantity,
  usePartialPackage,
} from "@/modules/shared/hooks/usePartialPackage";
import { partialPackageOfSize } from "@/utils/partialPackage";
import {
  formatDate,
  getStorageLocationPath,
  LOCATION_PATH_SEPARATOR,
  splitLocationPath,
} from "@/utils/helpers";
import { toAmount } from "@/utils/formatters";
import { useAtPartnerName } from "@/module-sdk";
import type { MeasuredRowProps } from "@/modules/shared/hooks/useWindowedRows";
import { isOpenedRecord } from "./ItemUseBy";
import { oneUnitOf } from "../../hooks/useAddOneUnit";
import { removeTriggerWords } from "../../lib/removeAmount";
import type { Item, CategoryDTO, StorageLocationSummary } from "@/types";
import { itemSku, productCode } from "@/types";

import BatchName from "./BatchName";
import ExpiryChip from "./ExpiryChip";

interface ColumnContributorLike {
  key: string;
  render: (item: Item) => React.ReactNode;
}

interface ItemTableRowProps {
  item: Item;
  isSelected: boolean;
  onItemClick: (item: Item) => void;
  onConsume: (itemId: string) => void;
  onAddOne: (itemId: string) => void;
  onBringBack?: (itemId: string) => void;
  onEdit: (itemId: string) => void;
  onDelete: (itemId: string) => void;
  onSetThreshold: (item: Item) => void;
  /** Whether to offer the row's actions — all of them write. */
  canWrite?: boolean;
  /** Whether the row may offer Delete — `items:delete`, a narrower key. */
  canDelete?: boolean;
  onToggleSelect: (id: string) => void;
  consumingId: string | null;
  showFreezeDate: boolean;
  showExpiryDate: boolean;
  extraBeforeName: ColumnContributorLike[];
  extraBeforeActions: ColumnContributorLike[];
  storages?: StorageLocationSummary[];
  categories?: CategoryDTO[];
  /** From a windowed list, which measures the height of each row it draws. */
  rowProps?: MeasuredRowProps;
}

/**
 * Where the product sits, written as the whole path.
 *
 * A nested location shows its warehouse as well as its shelf, and the segments
 * are joined with `LOCATION_PATH_SEPARATOR` (§14.2: one concept, one word — and
 * one glyph), the separator the rest of the product speaks.
 * `getStorageLocationPath` is the shared answer: the backend's `full_path`
 * when the record carries one, the ancestor walk when it does not. A place
 * at a partner says so beside its name: its goods are offered to nobody
 * else, and a bare path reads as one's own shelf.
 */
function getStoragePath(
  storageId: string | null | undefined,
  shelfLocation: string | null | undefined,
  storages: StorageLocationSummary[] | undefined,
  t: ReturnType<typeof useTranslation>["t"],
  atPartner: ReturnType<typeof useAtPartnerName>,
): string {
  const unknown = String(
    t("unknown", { ns: "common", defaultValue: "Unknown" }),
  );
  if (!storageId) return unknown;
  // The places have not arrived yet: a record is not "Unknown" for as long as
  // the list that names it is still on its way.
  if (!storages) return "";
  const storage = storages.find((s) => s.id === storageId);
  if (!storage) return unknown;
  const path = getStorageLocationPath(
    storage,
    shelfLocation,
    undefined,
    storages,
  );
  return storage.at_partner_name
    ? atPartner(path, storage.at_partner_name)
    : path;
}

function getCategoryName(
  categoryId: string | null | undefined,
  categories: CategoryDTO[] | undefined,
  t: ReturnType<typeof useTranslation>["t"],
): string | null {
  if (!categoryId) return null;
  const category = categories?.find((c) => c.id === categoryId);
  if (!category) return null;
  return categoryLabel(t, category.code, category.name);
}

/** Where the record stands; a virtual place is named by what happened to the stock. */
function ItemLocation({
  item,
  storages,
}: {
  item: Item;
  storages: StorageLocationSummary[] | undefined;
}) {
  const { t } = useTranslation(["items", "common"]);
  const atPartner = useAtPartnerName();
  const storage = storages?.find((s) => s.id === item.location_id);
  if (storage && isVirtualUsage(storage.usage)) {
    const previous = emptiedFromPath(item, storages);
    return (
      <span className="flex flex-col gap-0.5">
        <span className="text-sm text-on-muted">
          {virtualUsageLabel(t, storage.usage ?? "")}
        </span>
        {previous && (
          <span
            data-testid="item-previous-location"
            className="text-xs text-on-muted"
          >
            {t("items:detail.previousPlace", { lastLocation: previous })}
          </span>
        )}
      </span>
    );
  }
  const path = getStoragePath(
    item.location_id,
    item.shelf_location,
    storages,
    t,
    atPartner,
  );
  // While the places are on their way there is no name to link with, and a
  // link without one reads to a screen reader as "link" and nothing more.
  if (!path) return null;
  return (
    <LocationLink
      locationId={item.location_id}
      path={path}
      atPartnerPlace={!!storage?.at_partner_name}
    />
  );
}

/**
 * "+1", where a unit can be added: not to a used-up record, an asset, or
 * a record a serial number already names as one unit. A record a used-up
 * shelf still remembers offers the way back to that shelf instead.
 */
function AddOneButton({
  item,
  storages,
  label,
  name,
  onAddOne,
  onBringBack,
  bringBackLabel,
  bringBackName,
}: {
  item: Item;
  storages: StorageLocationSummary[] | undefined;
  label: string;
  name: string;
  onAddOne: (itemId: string) => void;
  onBringBack?: (itemId: string) => void;
  bringBackLabel: string;
  bringBackName: string;
}) {
  if (isInVirtualPlace(item.location_id, storages)) {
    if (
      onBringBack &&
      (toAmount(item.quantity) ?? 0) <= 0 &&
      emptiedFromId(item) !== null &&
      !isEquipmentRecord(item)
    ) {
      return (
        <Button
          size="iconSm"
          variant="ghost"
          onClick={() => onBringBack(item.id)}
          className="relative group/tooltip text-on-muted hover:text-primary-600 hover:bg-primary-50"
          aria-label={bringBackName}
        >
          <RotateCcw size={16} />
          <Tooltip label={bringBackLabel} />
        </Button>
      );
    }
    return (
      <span
        aria-hidden="true"
        data-testid="item-add-one-spacer"
        className="inline-block h-8 w-8 shrink-0"
      />
    );
  }
  if (isEquipmentRecord(item) || item.serial_number) {
    return (
      <span
        aria-hidden="true"
        data-testid="item-add-one-spacer"
        className="inline-block h-8 w-8 shrink-0"
      />
    );
  }
  return (
    <Button
      size="iconSm"
      variant="ghost"
      onClick={() => onAddOne(item.id)}
      className="relative group/tooltip text-on-muted hover:text-primary-600 hover:bg-primary-50"
      aria-label={name}
    >
      <Plus size={16} />
      <Tooltip label={label} />
    </Button>
  );
}

/**
 * The road to a place, in the two lines the cell gives it. A longer one loses
 * levels from its middle: the site and the place that holds the leaf are what
 * tell two shelves of one name apart.
 */
function PlaceRoad({ road }: { road: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  // The text is written here rather than rendered: how much of it fits is
  // known only once it is laid out.
  useLayoutEffect(() => {
    const el = ref.current!;
    const fit = () => {
      const [site, ...below] = road.split(LOCATION_PATH_SEPARATOR);
      el.textContent = road;
      // A pixel over is rounding, not a third line.
      while (el.scrollHeight > el.clientHeight + 1 && below.length > 1) {
        below.shift();
        el.textContent = [site, "…", ...below].join(LOCATION_PATH_SEPARATOR);
      }
    };
    fit();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [road]);
  return (
    <span
      ref={ref}
      data-testid="item-location-parents"
      className="line-clamp-2 break-words text-xs text-on-muted"
    />
  );
}

/**
 * The location cell's link: the leaf of the path first, the road to it behind.
 * It carries no `aria-label`: the name a screen reader speaks is the text on
 * screen, leaf first, so the visible words are always part of it (WCAG 2.5.3).
 * The `title` keeps the whole root-to-leaf path for a pointer that hovers.
 */
function LocationLink({
  locationId,
  path,
  atPartnerPlace,
}: {
  locationId: string | null | undefined;
  path: string;
  atPartnerPlace: boolean;
}) {
  const { leaf, parents } = splitLocationPath(path);
  return (
    <Link
      to={`/inventory/locations/${locationId}`}
      className={cn(
        "block min-w-0 text-sm text-on-secondary underline decoration-border underline-offset-2 hover:text-accent-700 hover:decoration-accent-600 transition-colors",
        // A partner's name makes a long leaf, which a narrow column stacks
        // a word to a line.
        atPartnerPlace && "min-w-56",
      )}
      title={path}
    >
      <span
        className={cn(
          "break-words font-medium",
          // A place at a partner carries the partner's whole name beside its
          // own ("Stoisko · u partnera …"), which QA saw run to five lines at
          // 1920 px and seven at 1440 px, pushing the row apart. The partner
          // is named in full in the link's `title`; here the leaf keeps two
          // lines at most.
          atPartnerPlace ? "line-clamp-2" : "block",
        )}
      >
        {leaf}
      </span>
      {parents && <PlaceRoad road={parents} />}
    </Link>
  );
}

/** Remove 1 unit has nothing to take at zero, and waits for a press in flight. */
function removeOneBlocked(inFlight: boolean, quantity: number): boolean {
  return inFlight || quantity <= 0;
}

/** An opened package sits beside the sealed ones of the same product. */
function OpenedBadge({
  item,
  t,
}: {
  item: Item;
  t: ReturnType<typeof useTranslation>["t"];
}) {
  if (!isOpenedRecord(item)) return null;
  return (
    <Badge variant="info" className="px-1.5 py-0">
      {t("items:stock.opened")}
    </Badge>
  );
}

/** A single virtualizable item row in the desktop table. */
function ItemTableRowBase({
  item,
  isSelected,
  onItemClick,
  onConsume,
  onAddOne,
  onBringBack,
  onEdit,
  onDelete,
  onSetThreshold,
  onToggleSelect,
  canWrite = true,
  canDelete,
  consumingId,
  showFreezeDate,
  showExpiryDate,
  extraBeforeName,
  extraBeforeActions,
  storages,
  categories,
  rowProps,
}: ItemTableRowProps) {
  const { t } = useTranslation(["items", "categories", "common"]);

  const hasThreshold = item.min_quantity != null;
  // The quantity crosses the wire as a Decimal string; the comparison runs
  // on the number it denotes (TECHNICAL_DECISIONS §18).
  const qty = toAmount(item.quantity) ?? 0;
  const isLow = hasThreshold && qty <= (item.min_quantity ?? 0);
  // Empty when the product records no unit — which is most of them. The row
  // still fills the unit slot, with a mark rather than an invented "pcs".
  const effectiveUnit = item.uom?.symbol ?? "";
  // A partly used package reads in the product's weight or volume unit, not
  // as a fraction of a piece. Only the screen changes; the stored quantity
  // stays in the card's unit.
  const partial = usePartialPackage()(item);
  const { number: badgeNumber, unit: badgeUnit } = badgeQuantity(
    t,
    item,
    partial,
  );

  // The row's icon actions say what they do in one place: these words are
  // the accessible name and the tooltip both, so the two cannot drift.
  const oneUnit = oneUnitOf(t, item);
  const remove = removeTriggerWords(t, item);
  const addOneLabel = t("items:actions.addOneUnit", { amount: oneUnit });
  const bringBackLabel = t("items:quickActions.bringBack");
  const editLabel = t("items:actions.edit");
  // Every row carries the same three words, so the accessible name adds the
  // product; it still starts with the tooltip's text (WCAG 2.5.3).
  const forProduct = { name: item.name, amount: oneUnit };

  // A real table, not a stack of cards: hairline row dividers via border-b,
  // no per-row boxes. The border lives on the cells because a `<tr>` cannot
  // carry one with the table's `border-separate`.
  const cell = `px-4 py-2 align-middle border-b transition-colors ${
    isSelected
      ? "bg-accent-50/30 border-accent-200"
      : "bg-surface-card border-border group-hover:bg-surface-raised"
  }`;
  const lastCell = `${cell} pr-4`;

  const quantityContent = (
    <>
      <span className="flex flex-wrap items-center justify-end gap-x-1.5">
        {/* Right-aligned digits against a left-aligned unit slot, so the
                  numbers form a column. Aligning the pair as one block put the
                  digits wherever the unit's width left them: "10 szt." sat far
                  left of "8 g", and nothing in the column lined up. */}
        <span className="font-medium text-sm leading-none tabular-nums text-on text-right">
          {badgeNumber}
        </span>
        {/* The unit slot is always filled, with the symbol or with the
                  mark the product uses for a value it does not have.
                  Not printing anything was meant to avoid inventing "pcs" for a
                  product that records no unit — but 2661 of 3243 products record
                  none, so the column was a wall of bare numbers that read as
                  complete. "10" with nothing after it does not stop a reader
                  assuming pieces; it just moves the invention off the screen and
                  into their head. "10 —" says the quantity is known and the unit
                  is not, which is the truth. */}
        {/* Lower case, and no `uppercase` to force it. The catalogue
                  already writes these correctly — "szt.", "kg", "g", "ml" — and
                  the class was overriding good data with bad: unit symbols are
                  case-sensitive, so "G" is not a gram and "ML" is not how a
                  millilitre is written. Polish abbreviates them lower case
                  besides, and shouting them made the unit outweigh the number
                  it belongs to.
                  The slot has a minimum width so the digits beside it line up
                  across rows; a long unit grows its own row rather than being
                  cut. */}
        <span
          className="min-w-[2.75rem] text-left text-xs font-medium text-on-muted"
          title={effectiveUnit ? undefined : t("items:stock.noUnitRecorded")}
        >
          {badgeUnit || "—"}
        </span>
      </span>
      {partial && (
        <span className="block text-right text-xs text-on-muted whitespace-nowrap">
          {partialPackageOfSize(t, partial)}
        </span>
      )}
    </>
  );

  return (
    <tr data-testid="item-row" className="group" {...rowProps}>
      {/* Selecting leads to the bulk actions, and all of them write. */}
      {canWrite && (
        <td className={cell}>
          <Checkbox
            checked={isSelected}
            onChange={() => onToggleSelect(item.id)}
            className="w-4 h-4 text-accent-600 focus:ring-accent-500"
            aria-label={t("items:actions.select", {
              defaultValue: "Select {{name}}",
              name: item.name,
            })}
          />
        </td>
      )}

      {/* Product Info — the row's primary target is a real button, so the
          product is reachable by keyboard. Its accessible name is computed
          from the content (name, brand, code, SKU, category) rather than
          pinned to an aria-label, which would silence all of it. */}
      <td className={cell}>
        {/* eslint-disable-next-line no-restricted-syntax -- full-width content target with the row's own layout, not a chrome button; Button variants would impose padding/height/rounding */}
        <button
          type="button"
          // The focus ring is the app's, not Chrome's default outline — the
          // same token set `<Button>` uses.
          className="flex w-full items-center gap-4 text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          onClick={() => onItemClick(item)}
        >
          {item.image_url ? (
            <img
              src={item.image_url}
              // Decorative here: the product name sits right next to the
              // thumbnail, and alt text would announce it twice.
              alt=""
              loading="lazy"
              className="w-10 h-10 rounded-lg object-cover border border-border shadow-sm"
            />
          ) : null}
          <div className="min-w-0">
            <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
              <p
                data-testid="item-name"
                className="self-center text-sm font-semibold text-on group-hover:text-accent-700 transition-colors leading-tight line-clamp-2 break-words"
                title={item.name}
              >
                {item.name}
              </p>
              {item.brand && (
                <span className="row-name text-[10px] font-medium text-on-secondary uppercase tracking-tight bg-surface-raised px-1.5 py-0.5 rounded">
                  {item.brand}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {item.label_code ? (
                <span className="flex items-center gap-1 font-mono font-semibold text-[10px] text-accent-700 bg-accent-50 px-1.5 py-0.5 rounded border border-accent-100 uppercase tracking-tighter">
                  <QrCode size={10} />
                  {item.label_code}
                </span>
              ) : productCode(item) ? (
                <span className="flex items-center gap-1 font-mono font-semibold text-[10px] text-on-secondary bg-surface-raised px-1.5 py-0.5 rounded border border-border uppercase tracking-tighter">
                  <Barcode size={10} />
                  {productCode(item)}
                </span>
              ) : null}
              {itemSku(item) && (
                <span className="flex items-center gap-1 font-mono font-semibold text-[10px] text-on-secondary bg-surface-raised px-1.5 py-0.5 rounded border border-border uppercase tracking-tighter">
                  <Tag size={10} />
                  {itemSku(item)}
                </span>
              )}
              {item.serial_number && (
                <span
                  className="flex items-center gap-1 font-mono font-semibold text-[10px] text-on-secondary bg-surface-raised px-1.5 py-0.5 rounded border border-border uppercase tracking-tighter"
                  title={t("items:fields.serial_number")}
                >
                  <Hash size={10} />
                  {item.serial_number}
                </span>
              )}
              <BatchName item={item} />
              <OpenedBadge item={item} t={t} />
              {getCategoryName(item.category_id, categories, t) && (
                <span className="flex items-center gap-1.5 text-[10px] font-medium text-on-secondary bg-surface-raised px-1.5 py-0.5 rounded uppercase tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-current opacity-50 shrink-0" />
                  {getCategoryName(item.category_id, categories, t)}
                </span>
              )}
            </div>
          </div>
        </button>
      </td>

      {/* Extra columns: position=after-name */}
      {extraBeforeName.map((c) => (
        <td key={c.key} className={cell}>
          {c.render(item)}
        </td>
      ))}

      {/* Location — the name of a place opens the place.
          The link opens the storage's own page, which always has something to
          show. Narrowing this list by storage is what the filter panel is for.

          The leaf comes first and is never cut: a product held in twelve
          records on twelve shelves of one warehouse differs only in its last
          segment, and a one-line path truncated at the end printed twelve
          identical rows. The road to the leaf ("Pantry Building › Dry
          Goods") takes up to two lines of its own; a longer one loses its
          middle, and `title` carries all of it.

          Each line is one box with no hole in it: as inline text the
          link wrapped, and the interline gap down the middle of the cell
          swallowed the click a reader aims at its centre. `aria-label` keeps
          the whole path as the link's name. */}
      <td className={cell}>
        <ItemLocation item={item} storages={storages} />
      </td>

      {/* Quantity — the low-stock state says so in a word, exactly like the
 mobile card since. Amber tints and a dashed border
          made "below threshold" and "has a threshold, is fine" one state for
          anyone who does not separate those two hues; the second state is
          a product setting, not list information, and now shows nothing. */}
      <td className={cell}>
        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          {/* Before the figure: after it, the badge would push this row's
              number out of the column the other rows line up in. */}
          {isLow && (
            <Badge variant="warning" className="gap-1 px-1.5 py-0 shrink-0">
              <TrendingDown size={10} />
              <span>{t("items:stock.lowStock")}</span>
            </Badge>
          )}
          {/* A figure, not a control: a click on a quantity that opened
              "Set stock alert" gave no warning of it. The alert has its own
              button among the row's actions. */}
          <div className="flex flex-col items-end gap-0.5 px-2 py-1">
            {quantityContent}
          </div>
        </div>
      </td>

      {/* Freeze Date */}
      {showFreezeDate && (
        <td className={`${cell} text-xs font-medium text-on-secondary`}>
          {item.freeze_date ? (
            formatDate(item.freeze_date, t)
          ) : (
            <span className="opacity-20 text-xl font-light">-</span>
          )}
        </td>
      )}

      {/* Expiry Date */}
      {showExpiryDate && (
        <td className={cell}>
          <ExpiryChip
            item={item}
            fallback={
              <span className="opacity-20 text-xl font-light text-on-muted ml-2">
                -
              </span>
            }
          />
        </td>
      )}

      {/* Extra columns: position=before-actions */}
      {extraBeforeActions.map((c) => (
        <td key={c.key} className={cell}>
          {c.render(item)}
        </td>
      ))}

      {/* Actions — always visible: contrast comes from the colour tokens,
          not from an opacity that reads as "disabled" and never exists on a
 touch screen (UI_GUIDELINES §2.9). */}
      {canWrite && (
        <td className={lastCell}>
          <div className="flex items-center justify-end gap-1">
            {/* Each icon-only button carries its words in a tooltip of the
                app's own, on hover and on keyboard focus — `title` answers
                hover only and stacks a second bubble beside this one. The
                `aria-label` begins with the tooltip's words and adds the
                product, so "activate Remove 1 unit" still lands on the
                control (WCAG 2.5.3) and each row's buttons tell apart. */}
            <Button
              size="iconSm"
              variant="ghost"
              onClick={() => onConsume(item.id)}
              disabled={removeOneBlocked(consumingId === item.id, qty)}
              className="relative group/tooltip text-on-muted hover:text-accent-600 hover:bg-accent-50"
              aria-label={remove.name}
            >
              {consumingId === item.id ? (
                <span className="text-[10px] font-medium">…</span>
              ) : (
                <CircleMinus size={16} />
              )}
              <Tooltip label={remove.label} />
            </Button>
            {/* The opposite of the button beside it. "+1" existed only in the
              actions sheet, one click deeper than the action it undoes. */}
            <AddOneButton
              item={item}
              storages={storages}
              label={addOneLabel}
              name={t("items:actions.addOneUnitFor", forProduct)}
              onAddOne={onAddOne}
              onBringBack={onBringBack}
              bringBackLabel={bringBackLabel}
              bringBackName={t("items:actions.bringBackFor", {
                name: item.name,
              })}
            />
            <Button
              size="iconSm"
              variant="ghost"
              onClick={() => onSetThreshold(item)}
              className="relative group/tooltip text-on-muted hover:text-primary-600 hover:bg-primary-50"
              aria-label={t("items:setStockAlertForItem", forProduct)}
            >
              <Bell size={16} />
              <Tooltip label={t("items:setStockAlert")} />
            </Button>
            <Button
              size="iconSm"
              variant="ghost"
              onClick={() => onEdit(item.id)}
              className="relative group/tooltip text-on-muted hover:text-primary-600 hover:bg-primary-50"
              aria-label={t("items:actions.editFor", forProduct)}
            >
              <Edit2 size={16} />
              <Tooltip label={editLabel} />
            </Button>
            <DeleteAction
              canDelete={canDelete}
              label={t("items:actions.delete")}
              name={t("items:actions.deleteFor", forProduct)}
              onClick={() => onDelete(item.id)}
            />
          </div>
        </td>
      )}
    </tr>
  );
}

/**
 * The row's destructive action, and the line that separates it from the safe
 * ones: flush against a safe action it read as one cluster (§2.13a), and with
 * nothing to separate, the line would point at the edit button. Marked at
 * rest, not only on hover — on touch, pre-tap hover never happens.
 *
 * A reader without `items:delete` gets nothing: the endpoint checks the
 * narrower key, and a dimmed button the API would refuse is still an offer.
 */
function DeleteAction({
  canDelete,
  label,
  name,
  onClick,
}: {
  canDelete?: boolean;
  label: string;
  name: string;
  onClick: () => void;
}) {
  if (!canDelete) return null;
  return (
    <>
      <span aria-hidden="true" className="w-px h-5 shrink-0 bg-border mx-1" />
      <Button
        size="iconSm"
        variant="ghostDanger"
        onClick={onClick}
        className="relative group/tooltip"
        aria-label={name}
      >
        <Trash2 size={16} />
        <Tooltip label={label} />
      </Button>
    </>
  );
}

export const ItemTableRow = memo(ItemTableRowBase);
