import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { recordsMovements } from "@/modules/inventory/constants/movementModules";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import type {
  CategoryDTO,
  FieldDefinition,
  Item,
  StorageLocationSummary,
} from "@/types";
import { itemSku, productCode } from "@/types";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useFreeLabel } from "@/modules/inventory/hooks/useFreeLabel";
import ItemUseBy, { isOpenedRecord } from "./ItemUseBy";
import ExpiryChip from "./ExpiryChip";
import { effectiveExpiry } from "@/utils/effectiveExpiry";
import {
  categoryLabel,
  formatQuantityLocalized,
  makeTDynamic,
} from "@/lib/i18nHelpers";
import { computeFieldDefinitions } from "@/modules/inventory/hooks/computeFieldDefinitions";
import {
  getLabel,
  storedFileName,
} from "@/modules/inventory/components/FieldRenderers/helpers";
import { UnitPriceText } from "@/modules/shared/components/UnitPrice";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useProductTemplateStock } from "@/modules/inventory/hooks/useProductTemplateStock";
import {
  quantityText,
  usePartialPackage,
} from "@/modules/shared/hooks/usePartialPackage";
import { getStorageLocationPath } from "@/utils/helpers";
import { AttachmentLink, useAtPartnerName } from "@/module-sdk";
import { formatDate, toAmount } from "@/utils/formatters";
import { removalStrategyLabel } from "@/modules/inventory/lib/removalStrategy";
import type { TranslateFn } from "@/types/i18n";
import {
  isVirtualUsage,
  virtualUsageLabel,
} from "@/modules/shared/lib/storageUsage";
import { emptiedFromPath } from "@/modules/inventory/lib/emptiedFrom";
import { isContinuousUomCategory } from "@/modules/shared/hooks/useUoms";

interface ItemDetailOverviewProps {
  item: Item;
  storages: StorageLocationSummary[] | undefined;
  categories: CategoryDTO[] | undefined;
}

/** The product's issue order, in words; a record without a product has no
 *  row. */
function removalStrategyText(t: TranslateFn, item: Item): string | null {
  if (!item.template) return null;
  return removalStrategyLabel(t, item.template.removal_strategy);
}

/** One labelled value. Rows with nothing in them are not rendered at all. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === "")
    return null;
  return (
    <div className="py-3 border-b border-border">
      <dt className="text-xs font-medium text-on-muted uppercase tracking-wide">
        {label}
      </dt>
      <dd className="mt-1 text-sm text-on break-words">{children}</dd>
    </div>
  );
}

/** A field's answer as the reader reads it, or null when it holds none. A
 *  saved false is an answer — the form stores it only when someone unticks
 *  the box, and an import stores a "no" — so it reads as No, not as blank. */
function answerText(
  field: FieldDefinition,
  value: unknown,
  [yes, no]: [string, string],
): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (field.type === "boolean") return value === true ? yes : no;
  if (field.type === "date") return formatDate(String(value));
  if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : null;
  if (typeof value === "object") {
    const money = value as { amount?: unknown; currency?: unknown };
    return money.amount
      ? `${money.amount} ${money.currency ?? ""}`.trim()
      : null;
  }
  return String(value);
}

/**
 * The product fields the record's location and category ask for, with what
 * the record answered. A field set on a warehouse applies to every shelf
 * inside it, so the definitions are the form's own — computeFieldDefinitions
 * over the same location and category — and an answer typed into the form
 * reads back here under the label it was asked by.
 */
function FieldAnswers({
  item,
  storage,
  category,
}: {
  item: Item;
  storage: StorageLocationSummary | undefined;
  category: CategoryDTO | undefined;
}) {
  const { t } = useTranslation(["items", "common"]);
  const tDyn = makeTDynamic(t);
  const fields = computeFieldDefinitions({
    selectedCategory: category,
    selectedStorage: storage,
    uomCategoryName: null,
  }).filter((f) => f.is_custom && f.visible !== false);
  return (
    <>
      {fields.map((field) => {
        const value = item.metadata?.[field.key];
        const fileName = field.type === "file" ? storedFileName(value) : null;
        return (
          <Field key={field.key} label={getLabel(field, tDyn)}>
            {fileName ? (
              <AttachmentLink href={String(value)} name={fileName} />
            ) : (
              answerText(field, value, [
                t("items:fieldOptions.yes"),
                t("items:fieldOptions.no"),
              ])
            )}
          </Field>
        );
      })}
    </>
  );
}

/**
 * The product's label code, with the way to take that label off again. A
 * label put on the wrong product is put right where it is seen: freeing it
 * leaves the product as it is.
 */
function LabelCodeField({ item }: { item: Item }) {
  const { t } = useTranslation(["items", "labels"]);
  const canWrite = useCanWrite("items");
  const { freeLabel, isFreeing, confirmDialogProps } = useFreeLabel();
  const code = item.label_code;
  return (
    <Field label={t("items:detail.labelCode")}>
      {code ? (
        <span className="inline-flex flex-wrap items-center gap-2">
          {code}
          {canWrite && (
            <Button
              size="content"
              variant="ghost"
              className="min-h-11 px-2 text-xs sm:min-h-0 sm:py-1"
              disabled={isFreeing}
              aria-label={t("labels:actions.freeLabelNamed", { code })}
              onClick={() => void freeLabel(code, item.name)}
            >
              {t("labels:actions.freeLabel")}
            </Button>
          )}
          <ConfirmDialog {...confirmDialogProps} />
        </span>
      ) : null}
    </Field>
  );
}

/**
 * Everything the record says about itself, in one place.
 *
 * The action sheet over the list answers "what can I do with this"; this
 * answers "what is this". Two decisions the first draft got wrong and this
 * one does not: the name is not repeated here, because the page header
 * already carries it, and the fields share one flowing two-column list
 * rather than two fixed cards — a record with four values put three in the
 * left card and left the right one holding a single row.
 *
 * A field the record does not carry is absent rather than empty: a column of
 * blank rows buries the handful that have values.
 */
/** The record's place; a virtual one is named by what happened to the stock. */
function RecordLocation({
  storage,
  shelfLocation,
  virtualUsage,
  previousPlace,
}: {
  storage: StorageLocationSummary | undefined;
  shelfLocation: string | null | undefined;
  virtualUsage: string | null;
  previousPlace: string | null;
}) {
  const { t } = useTranslation(["items", "locations"]);
  const atPartner = useAtPartnerName();
  // A record emptied by a disposal reads "Inventory loss", not "Consumed":
  // the place's own role is the only witness of what emptied it.
  if (virtualUsage) {
    return (
      <span className="flex flex-col gap-0.5">
        <span>{virtualUsageLabel(t, virtualUsage)}</span>
        {previousPlace && (
          <span
            data-testid="item-previous-location"
            className="text-xs text-on-secondary"
          >
            {t("items:detail.previousPlace", { lastLocation: previousPlace })}
          </span>
        )}
      </span>
    );
  }
  if (!storage) return null;
  const path = getStorageLocationPath(storage, shelfLocation);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {storage.at_partner_name
        ? atPartner(path, storage.at_partner_name)
        : path}
      {isVirtualUsage(storage.usage) && storage.usage && (
        <span className="px-1.5 py-0.5 rounded-md bg-surface-inset text-on-secondary text-[10px] font-medium uppercase tracking-wide">
          {virtualUsageLabel(t, storage.usage)}
        </span>
      )}
    </span>
  );
}

/**
 * Where the product is, and how much of it there is in all.
 *
 * The shelves say where the product is, in every place that holds it and out
 * of which batch; that link is only offered where an organization keeps the
 * record at all (ADR-004). Only a product held in more than this record has
 * such an answer: a record that is the whole product names its one place in
 * the row below, and a total equal to its own quantity says nothing.
 */
function ProductStockRow({
  item,
  productTotal,
}: {
  item: Item;
  productTotal: { total_quantity: string; uom_symbol?: string | null } | null;
}) {
  const { t } = useTranslation("items");
  const enabledModules = useEnabledModulesOptional();
  if (!productTotal) return null;
  const totalText = formatQuantityLocalized(
    t,
    productTotal.total_quantity,
    productTotal.uom_symbol,
  );
  const label = t("items:detail.productTotal");
  if (!item.template_id || !recordsMovements(enabledModules)) {
    return <Field label={label}>{totalText}</Field>;
  }
  return (
    <Field label={label}>
      <Link
        to={`/inventory/stock?template=${item.template_id}`}
        className="inline-flex min-h-6 items-center text-on-primary hover:underline"
      >
        {totalText}
      </Link>
    </Field>
  );
}

/**
 * The weight of a line counted in pieces; one counted in kg or l says it in
 * its quantity. A total in litres is a volume and is called one.
 */
function WeightField({ item, counted }: { item: Item; counted: boolean }) {
  const { t } = useTranslation("items");
  const unit = item.weight_unit ?? "kg";
  return (
    <Field label={unit === "l" ? t("items:itemVolume") : t("items:itemWeight")}>
      {/* The weight is converted, not stored, and arrives with the scale of
          the conversion — "1.600" for an item weighing 1.6 kg. The number of
          digits is not a claim about the scale it was weighed on. */}
      {item.weight != null && counted
        ? formatQuantityLocalized(t, item.weight, unit)
        : null}
    </Field>
  );
}

/**
 * The record's cost, read per the unit people quote it in. A record a
 * production run made carries the run's cost, not a price anybody paid for
 * it, and the batch number only sets it apart from a received record.
 */
function PurchasePriceField({ item }: { item: Item }) {
  const { t } = useTranslation("items");
  const orgCurrency = useOrganizationCurrency();
  if (item.purchase_price == null) return null;
  const made = Boolean(item.production_order_number);
  return (
    <Field
      label={made ? t("detail.productionCost") : t("fields.purchase_price")}
    >
      <UnitPriceText
        amount={item.purchase_price}
        currency={item.currency ?? orgCurrency}
        uomId={item.uom_id}
        uomSymbol={item.uom?.symbol}
      />
    </Field>
  );
}

export default function ItemDetailOverview({
  item,
  storages,
  categories,
}: ItemDetailOverviewProps) {
  const { t } = useTranslation(["items", "categories", "common", "locations"]);
  const partial = usePartialPackage()(item);
  const { data: productStock } = useProductTemplateStock(item.template_id);
  // Said only when the product has more than this record: a search result
  // reads "2 pcs. in 2 records", and the record it opens owes that total.
  const productTotal =
    productStock &&
    Number(productStock.total_quantity) !== Number(item.quantity)
      ? productStock
      : null;

  const storage = storages?.find((s) => s.id === item.location_id);
  const category = categories?.find((c) => c.id === item.category_id);
  // A line counted in a weight or volume unit carries its weight in the
  // quantity itself: a separate weight row would only repeat the quantity.
  const quantityIsMeasure = isContinuousUomCategory(item.uom?.category_name);
  const categorySource = category ?? item.category;
  const categoryName = categorySource
    ? categoryLabel(t, categorySource.code, categorySource.name)
    : null;

  // The system moved the record here itself when the last unit left — this
  // row is the only witness on the record's own screen, and the way back
  // (Move to a shelf, then Add) has to be discoverable from it.
  const virtualUsage =
    storage && isVirtualUsage(storage.usage) ? (storage.usage ?? null) : null;
  const inVirtualStorage =
    virtualUsage !== null && (toAmount(item.quantity) ?? 0) <= 0;
  const previousPlace = inVirtualStorage
    ? emptiedFromPath(item, storages)
    : null;

  return (
    <Card className="p-6">
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-10">
        <Field label={t("items:itemBrand")}>{item.brand}</Field>
        <Field label={t("items:itemCategory")}>{categoryName}</Field>
        <Field label={t("items:itemQuantity")}>
          {quantityText(t, item, partial)}
        </Field>
        <ProductStockRow item={item} productTotal={productTotal} />
        <Field label={t("items:itemStorage")}>
          <RecordLocation
            storage={storage}
            shelfLocation={item.shelf_location}
            virtualUsage={virtualUsage}
            previousPlace={previousPlace}
          />
        </Field>
        <Field label={t("items:itemShelfLocation")}>
          {storage ? null : item.shelf_location}
        </Field>
        <Field label={t("items:detail.batch")}>{item.lot_name}</Field>
        <Field label={t("items:detail.productionBatch")}>
          {item.production_order_number}
        </Field>
        <Field label={t("items:fields.serial_number")}>
          {item.serial_number}
        </Field>
        <Field label={t("items:fields.barcode")}>{productCode(item)}</Field>
        <Field label="SKU">{itemSku(item)}</Field>
        <LabelCodeField item={item} />
        {/* The price of this one product, shown when it is set. The
            "Show inventory value" switch decides aggregated value — totals,
            valuation, stock-as-of — not this row. */}
        <PurchasePriceField item={item} />
        <Field label={t("items:detail.minQuantity")}>
          {item.min_quantity != null
            ? formatQuantityLocalized(t, item.min_quantity, item.uom?.symbol)
            : null}
        </Field>
        <Field label={t("items:detail.removalStrategy")}>
          {removalStrategyText(t, item)}
        </Field>
        <WeightField item={item} counted={!quantityIsMeasure} />
        {effectiveExpiry(item) ? (
          <Field label={t("items:itemExpiryDate")}>
            <ExpiryChip item={item} />
          </Field>
        ) : null}
        <Field label={t("items:detail.useBy")}>
          {isOpenedRecord(item) ? <ItemUseBy item={item} /> : null}
        </Field>
        <Field label={t("items:table.freezeDate")}>
          {item.freeze_date ? formatDate(item.freeze_date) : null}
        </Field>
        <Field label={t("items:detail.addedOn")}>
          {item.added_date ? formatDate(item.added_date) : null}
        </Field>
        <FieldAnswers item={item} storage={storage} category={category} />
        <Field label={t("items:detail.description")}>{item.description}</Field>
        {inVirtualStorage && virtualUsage && (
          <div className="sm:col-span-2 rounded-xl bg-surface-inset px-4 py-3 text-sm text-on-secondary">
            {previousPlace
              ? t("items:detail.virtualStorageHintUsedUp", {
                  location: virtualUsageLabel(t, virtualUsage),
                  lastLocation: previousPlace,
                })
              : t("items:detail.virtualStorageHint", {
                  location: virtualUsageLabel(t, virtualUsage),
                })}
          </div>
        )}
      </dl>
    </Card>
  );
}
