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
  /** Set by a windowed list, which measures each row it draws. */
  rowProps?: MeasuredRowProps;
}

/**
 * The product's place as the whole path, joined with `LOCATION_PATH_SEPARATOR` (§14.2).
 * `getStorageLocationPath` prefers the backend's `full_path`, else walks ancestors. A
 * place at a partner says so: its goods are offered to nobody else.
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
  // While the places are loading a record is not "Unknown".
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
  // Without the path the link would read to a screen reader as just "link".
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
 * The road to a place in two lines. A longer one loses levels from its middle: the site
 * and the place holding the leaf tell same-named shelves apart.
 */
function PlaceRoad({ road }: { road: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  // Written here, not rendered: how much fits is known only after layout.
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
 * Leaf first, the road behind. No `aria-label`: the spoken name is the visible text
 * (WCAG 2.5.3). `title` keeps the whole path for hover.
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
        // A partner's name makes a long leaf, which a narrow column stacks a word per
        // line.
        atPartnerPlace && "min-w-56",
      )}
      title={path}
    >
      <span
        className={cn(
          "break-words font-medium",
          // A partner place's leaf keeps two lines at most (the partner's name can run
          // to seven); `title` has it in full.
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

/** Codes and the batch telling two records of a product apart, on one quiet line. */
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
  // Empty for a product with no unit, which is most; the slot then shows a mark, not
  // "pcs".
  const effectiveUnit = item.uom?.symbol ?? "";
  // A partly used package reads in the product's weight or volume unit, not as a
  // fraction of a piece. Display only: the stored quantity stays in the card's unit.
  const partialOf = usePartialPackage();
  const partial = several ? null : partialOf(item);
  const { number: badgeNumber, unit: badgeUnit } = badgeQuantity(
    t,
    { ...item, quantity: amount },
    partial,
  );

  // Hairline rows via border-b on the cells: a `<tr>` cannot carry a border with
  // `border-separate`.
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
        {/* Right-aligned digits against a left-aligned unit slot, so the numbers
            form a column whatever the unit's width. */}
        <span className="font-medium text-sm leading-none tabular-nums text-on text-right">
          {badgeNumber}
        </span>
        {/* The unit slot is always filled: most products record no unit, and a bare
            number reads as pieces. A dash says the unit is unknown. */}
        {/* No `uppercase`: unit symbols are case-sensitive and the catalogue writes
            them correctly. The min width keeps the digits aligned across rows. */}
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
      {/* Selection is only for bulk writes. A press beside the box is for the box,
          not the card. */}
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

      {/* The name is the row's link; the codes under it are text. */}
      <td className={cell}>
        <div className="flex items-center gap-4">
          {item.image_url ? (
            <img
              src={item.image_url}
              // Decorative: alt text would announce the name twice.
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

      {extraBeforeName.map((c) => (
        <td key={c.key} className={cell}>
          {c.render(item)}
        </td>
      ))}

      {/* The place name links to the storage's page. The leaf comes first and is
          never cut, as records on twelve shelves of one warehouse differ only there.
          The road to it takes up to two lines, losing its middle; `title` has all of
          it. Each line is one block: a wrapped inline link leaves a gap that
          swallows clicks. */}
      <td className={cell}>
        {item.packs && item.packs.places > 1 ? (
          <span className="text-sm text-on-secondary">
            {t("items:packs.places", { count: item.packs.places })}
          </span>
        ) : (
          <ItemLocation item={item} storages={storages} />
        )}
      </td>

      {/* Low stock says so in a word, as the mobile card does: colour or a dashed
          border alone fails colour-blind readers. A threshold that is met shows
          nothing. */}
      <td className={cell}>
        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          {/* Before the figure, so the badge does not push the number out of its
              column. */}
          {isLow && (
            <Badge variant="warning" className="gap-1 px-1.5 py-0 shrink-0">
              <TrendingDown size={10} />
              <span>{t("items:stock.lowStock")}</span>
            </Badge>
          )}
          {/* A figure, not a control; the stock alert has its own action on the
              card. */}
          <div className="flex flex-col items-end gap-0.5 px-2 py-1">
            {quantityContent}
          </div>
        </div>
      </td>

      {showFreezeDate && (
        <td className={`${cell} text-xs font-medium text-on-secondary`}>
          {item.freeze_date ? (
            formatDate(item.freeze_date, t)
          ) : (
            <span className="opacity-20 text-xl font-light">-</span>
          )}
        </td>
      )}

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

      {extraBeforeActions.map((c) => (
        <td key={c.key} className={cell}>
          {c.render(item)}
        </td>
      ))}
    </tr>
  );
}

export const ItemTableRow = memo(ItemTableRowBase);
