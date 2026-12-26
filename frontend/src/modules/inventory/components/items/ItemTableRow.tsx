import {
  isVirtualUsage,
  virtualUsageLabel,
} from "@/modules/shared/lib/storageUsage";
import { emptiedFromPath } from "../../lib/emptiedFrom";
import { Fragment, memo, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { TrendingDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/Badge";
import { Checkbox } from "@/components/ui/Checkbox";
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
import { openOnRowClick, ProductNameLink } from "../productRow";
import type { Item, CategoryDTO, StorageLocationSummary } from "@/types";
import { itemSku, productCode } from "@/types";

import ExpiryChip from "./ExpiryChip";
import {
  hasSeveralPacks,
  packCount,
  rowAmount,
  type ListRow,
} from "@/modules/inventory/lib/packs";

interface ColumnContributorLike {
  key: string;
  render: (item: Item) => React.ReactNode;
}

interface ItemTableRowProps {
  item: ListRow;
  isSelected: boolean;
  /** The card of this row is the one open. */
  isOpen: boolean;
  onItemClick: (item: Item) => void;
  /** Whether the row may be selected — the bulk actions all write. */
  canWrite?: boolean;
  onToggleSelect: (id: string) => void;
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
  item: ListRow;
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
        // Only as wide as its text: the rest of the cell is the row's.
        "block w-fit min-w-0 text-sm text-on-secondary underline decoration-border underline-offset-2 hover:text-accent-700 hover:decoration-accent-600 transition-colors",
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

/** An opened package sits beside the sealed ones of the same product. */
function OpenedBadge({
  item,
  t,
}: {
  item: ListRow;
  t: ReturnType<typeof useTranslation>["t"];
}) {
  // Of several packs one may be open; the product's card says which.
  if (hasSeveralPacks(item) || !isOpenedRecord(item)) return null;
  return (
    <Badge variant="info" className="px-1.5 py-0">
      {t("items:stock.opened")}
    </Badge>
  );
}

/**
 * The codes a product is found by and the batch that tells two records of it
 * apart, as one quiet line under the name.
 */
function IdentityLine({
  item,
  category,
}: {
  item: ListRow;
  category: string | null;
}) {
  const { t } = useTranslation("items");
  // A row of several packs names no one pack's batch, serial or label.
  const pack = hasSeveralPacks(item) ? null : item;
  // A serial number names its own batch, and is listed as the serial.
  const batch = pack?.lot_name !== pack?.serial_number ? pack?.lot_name : null;
  const codes = [pack?.label_code ?? productCode(item), itemSku(item)];
  const all: {
    text: string | null | undefined;
    code?: true;
    title?: string;
  }[] = [
    ...codes.map((text) => ({ text, code: true as const })),
    {
      text: pack?.serial_number,
      code: true,
      title: t("items:fields.serial_number"),
    },
    { text: batch && t("items:stock.batchInline", { name: batch }) },
    { text: category },
  ];
  const parts = all.filter((part) => part.text);
  if (parts.length === 0) return null;
  return (
    <p data-testid="item-identity" className="mt-1 text-xs text-on-muted">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 && " · "}
          <span
            className={cn("[overflow-wrap:anywhere]", part.code && "font-mono")}
            title={part.title}
          >
            {part.text}
          </span>
        </Fragment>
      ))}
    </p>
  );
}

/** A single virtualizable item row in the desktop table. */
function ItemTableRowBase({
  item,
  isSelected,
  isOpen,
  onItemClick,
  onToggleSelect,
  canWrite = true,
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
  const amount = rowAmount(item);
  const several = hasSeveralPacks(item);
  const qty = toAmount(amount) ?? 0;
  const isLow = hasThreshold && qty <= (item.min_quantity ?? 0);
  // Empty when the product records no unit — which is most of them. The row
  // still fills the unit slot, with a mark rather than an invented "pcs".
  const effectiveUnit = item.uom?.symbol ?? "";
  // A partly used package reads in the product's weight or volume unit, not
  // as a fraction of a piece. Only the screen changes; the stored quantity
  // stays in the card's unit.
  const partialOf = usePartialPackage();
  const partial = several ? null : partialOf(item);
  const { number: badgeNumber, unit: badgeUnit } = badgeQuantity(
    t,
    { ...item, quantity: amount },
    partial,
  );

  // A real table, not a stack of cards: hairline row dividers via border-b,
  // no per-row boxes. The border lives on the cells because a `<tr>` cannot
  // carry one with the table's `border-separate`.
  const cell = cn(
    "px-4 py-2 align-middle border-b transition-colors",
    isSelected
      ? "bg-accent-50/30 border-accent-200"
      : "bg-surface-card border-border group-hover:bg-surface-raised",
    isOpen && "bg-surface-raised",
  );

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
      {several && (
        <span className="block text-right text-xs text-on-muted whitespace-nowrap">
          {t("items:packs.count", { count: packCount(item) })}
        </span>
      )}
    </>
  );

  return (
    <tr
      data-testid="item-row"
      className="group cursor-pointer"
      onClick={openOnRowClick(() => onItemClick(item))}
      {...rowProps}
    >
      {/* Selecting leads to the bulk actions, and all of them write. A press
          beside the box is meant for the box, not for the card. */}
      {canWrite && (
        <td className={cell} data-row-skip="">
          <Checkbox
            touchTarget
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

      {/* Product — the name is the row's link; the codes under it are text. */}
      <td className={cell}>
        <div className="flex items-center gap-4">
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
              <ProductNameLink
                itemId={item.id}
                onOpen={() => onItemClick(item)}
                open={isOpen}
                className="min-w-0 self-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  data-testid="item-name"
                  className="text-sm font-semibold text-on group-hover:text-accent-700 transition-colors leading-tight line-clamp-2 break-words"
                  title={item.name}
                >
                  {item.name}
                </span>
              </ProductNameLink>
              {item.brand && (
                <span className="row-name text-[10px] font-medium text-on-secondary uppercase tracking-tight bg-surface-raised px-1.5 py-0.5 rounded">
                  {item.brand}
                </span>
              )}
              <OpenedBadge item={item} t={t} />
            </div>
            <IdentityLine
              item={item}
              category={getCategoryName(item.category_id, categories, t)}
            />
          </div>
        </div>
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
        {item.packs && item.packs.places > 1 ? (
          <span className="text-sm text-on-secondary">
            {t("items:packs.places", { count: item.packs.places })}
          </span>
        ) : (
          <ItemLocation item={item} storages={storages} />
        )}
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
              action on the row's card. */}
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
    </tr>
  );
}

export const ItemTableRow = memo(ItemTableRowBase);
