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
import {
  AttachmentLink,
  FieldRows,
  RecordFrame,
  StatStrip,
  useAtPartnerName,
  useRecordOnPhone,
  type RecordField,
  useIsHomeProfile,
} from "@/module-sdk";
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
function useFieldAnswers(
  item: Item,
  storage: StorageLocationSummary | undefined,
  category: CategoryDTO | undefined,
): RecordField[] {
  const { t } = useTranslation(["items", "common"]);
  const tDyn = makeTDynamic(t);
  const words: [string, string] = [
    t("items:fieldOptions.yes"),
    t("items:fieldOptions.no"),
  ];
  return computeFieldDefinitions({
    selectedCategory: category,
    selectedStorage: storage,
    uomCategoryName: null,
  })
    .filter((f) => f.is_custom && f.visible !== false)
    .map((field) => {
      const value = item.metadata?.[field.key];
      const fileName = field.type === "file" ? storedFileName(value) : null;
      return {
        key: `field:${field.key}`,
        label: getLabel(field, tDyn),
        value: fileName ? (
          <AttachmentLink href={String(value)} name={fileName} />
        ) : (
          answerText(field, value, words)
        ),
      };
    });
}

/**
 * The product's label code, with the way to take that label off again. A
 * label put on the wrong product is put right where it is seen: freeing it
 * leaves the product as it is.
 */
function LabelCode({ item, code }: { item: Item; code: string }) {
  const { t } = useTranslation(["items", "labels"]);
  const canWrite = useCanWrite("items");
  const { freeLabel, isFreeing, confirmDialogProps } = useFreeLabel();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {code}
      {canWrite && (
        <Button
          size="content"
          variant="ghost"
          className="min-h-touch px-2 text-xs sm:min-h-0 sm:py-1"
          disabled={isFreeing}
          aria-label={t("labels:actions.freeLabelNamed", { code })}
          onClick={() => void freeLabel(code, item.name)}
        >
          {t("labels:actions.freeLabel")}
        </Button>
      )}
      <ConfirmDialog {...confirmDialogProps} />
    </span>
  );
}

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
function useProductTotal(item: Item): { text: string; href?: string } | null {
  const { t } = useTranslation("items");
  const enabledModules = useEnabledModulesOptional();
  const { data: stock } = useProductTemplateStock(item.template_id);
  // Said only when the product has more than this record: a search result
  // reads "2 pcs. in 2 records", and the record it opens owes that total.
  if (!stock || Number(stock.total_quantity) === Number(item.quantity)) {
    return null;
  }
  return {
    text: formatQuantityLocalized(t, stock.total_quantity, stock.uom_symbol),
    href:
      item.template_id && recordsMovements(enabledModules)
        ? `/inventory/stock?template=${item.template_id}`
        : undefined,
  };
}

/**
 * The weight of a line counted in pieces; one counted in kg or l says it in
 * its quantity. A total in litres is a volume and is called one.
 */
function weightField(t: TranslateFn, item: Item): RecordField {
  const unit = item.weight_unit ?? "kg";
  // A line counted in a weight or volume unit carries its weight in the
  // quantity itself: a separate weight row would only repeat the quantity.
  const counted = !isContinuousUomCategory(item.uom?.category_name);
  return {
    key: "weight",
    label: unit === "l" ? t("items:itemVolume") : t("items:itemWeight"),
    // The weight is converted, not stored, and arrives with the scale of
    // the conversion — "1.600" for an item weighing 1.6 kg. The number of
    // digits is not a claim about the scale it was weighed on.
    value:
      item.weight != null && counted
        ? formatQuantityLocalized(t, item.weight, unit)
        : null,
  };
}

/**
 * The record's cost, read per the unit people quote it in. A record a
 * production run made carries the run's cost, not a price anybody paid for
 * it, and the batch number only sets it apart from a received record.
 */
function priceField(
  t: TranslateFn,
  item: Item,
  currency: string | undefined,
): RecordField {
  const made = Boolean(item.production_order_number);
  return {
    key: "price",
    label: made
      ? t("items:detail.productionCost")
      : t("items:fields.purchase_price"),
    value:
      item.purchase_price == null ? null : (
        <UnitPriceText
          amount={item.purchase_price}
          currency={item.currency ?? currency}
          uomId={item.uom_id}
          uomSymbol={item.uom?.symbol}
        />
      ),
  };
}

/** What a used-up record's own screen says about the way back. */
function useVirtualPlace(
  item: Item,
  storage: StorageLocationSummary | undefined,
  storages: StorageLocationSummary[] | undefined,
) {
  const { t } = useTranslation(["items", "locations"]);
  // The system moved the record here itself when the last unit left — this
  // row is the only witness on the record's own screen, and the way back
  // (Move to a shelf, then Add) has to be discoverable from it.
  const usage =
    storage && isVirtualUsage(storage.usage) ? (storage.usage ?? null) : null;
  const emptied = usage !== null && (toAmount(item.quantity) ?? 0) <= 0;
  const previousPlace = emptied ? emptiedFromPath(item, storages) : null;
  if (!emptied || !usage) return { usage, previousPlace, hint: null };
  const location = virtualUsageLabel(t, usage);
  return {
    usage,
    previousPlace,
    hint: previousPlace
      ? t("items:detail.virtualStorageHintUsedUp", {
          location,
          lastLocation: previousPlace,
        })
      : t("items:detail.virtualStorageHint", { location }),
  };
}

const day = (value: string | null | undefined) =>
  value ? formatDate(value) : null;

/** The fields every record can carry, in the order the wide screen reads. */
function useItemFields({
  item,
  storages,
  categories,
}: ItemDetailOverviewProps) {
  const { t } = useTranslation(["items", "categories", "common", "locations"]);
  const partial = usePartialPackage()(item);
  const orgCurrency = useOrganizationCurrency();
  const total = useProductTotal(item);
  const storage = storages?.find((s) => s.id === item.location_id);
  const category = categories?.find((c) => c.id === item.category_id);
  const answers = useFieldAnswers(item, storage, category);
  const virtual = useVirtualPlace(item, storage, storages);
  const shownCategory = category ?? item.category;
  // A home is shown which pack to eat first, not a rotation rule.
  const home = useIsHomeProfile();

  const fields: RecordField[] = [
    { key: "brand", label: t("items:itemBrand"), value: item.brand },
    {
      key: "category",
      label: t("items:itemCategory"),
      value:
        shownCategory &&
        categoryLabel(t, shownCategory.code, shownCategory.name),
    },
    {
      key: "quantity",
      label: t("items:itemQuantity"),
      value: quantityText(t, item, partial),
    },
    {
      key: "total",
      label: t("items:detail.productTotal"),
      value: total?.href ? (
        <Link
          to={total.href}
          className="inline-flex min-h-6 items-center text-on-primary hover:underline"
        >
          {total.text}
        </Link>
      ) : (
        total?.text
      ),
    },
    {
      key: "storage",
      label: t("items:itemStorage"),
      value: storage && (
        <RecordLocation
          storage={storage}
          shelfLocation={item.shelf_location}
          virtualUsage={virtual.hint ? virtual.usage : null}
          previousPlace={virtual.previousPlace}
        />
      ),
    },
    {
      key: "shelf",
      label: t("items:itemShelfLocation"),
      value: storage ? null : item.shelf_location,
    },
    { key: "batch", label: t("items:detail.batch"), value: item.lot_name },
    {
      key: "productionBatch",
      label: t("items:detail.productionBatch"),
      value: item.production_order_number,
    },
    {
      key: "serial",
      label: t("items:fields.serial_number"),
      value: item.serial_number,
    },
    {
      key: "barcode",
      label: t("items:fields.barcode"),
      value: productCode(item),
    },
    {
      key: "otherBarcodes",
      label: t("items:otherBarcodes.label"),
      value: item.template?.extra_barcodes?.join(", "),
    },
    { key: "sku", label: "SKU", value: itemSku(item) },
    {
      key: "label",
      label: t("items:detail.labelCode"),
      value: item.label_code && (
        <LabelCode item={item} code={item.label_code} />
      ),
    },
    // The price of this one product, shown when it is set. The
    // "Show inventory value" switch decides aggregated value — totals,
    // valuation, stock-as-of — not this row.
    priceField(t, item, orgCurrency),
    {
      key: "minQuantity",
      label: t("items:detail.minQuantity"),
      value:
        item.min_quantity != null
          ? formatQuantityLocalized(t, item.min_quantity, item.uom?.symbol)
          : null,
    },
    {
      key: "removal",
      label: t("items:detail.removalStrategy"),
      value: home ? null : removalStrategyText(t, item),
    },
    weightField(t, item),
    {
      key: "expiry",
      label: t("items:itemExpiryDate"),
      value: effectiveExpiry(item) ? <ExpiryChip item={item} /> : null,
    },
    {
      key: "useBy",
      label: t("items:detail.useBy"),
      value: isOpenedRecord(item) ? <ItemUseBy item={item} /> : null,
    },
    {
      key: "frozen",
      label: t("items:table.freezeDate"),
      value: day(item.freeze_date),
    },
    {
      key: "added",
      label: t("items:detail.addedOn"),
      value: day(item.added_date),
    },
    ...answers,
    {
      key: "description",
      label: t("items:detail.description"),
      value: item.description,
    },
  ];
  return { fields, total, hint: virtual.hint };
}

/** What stands in the record's first frame on a phone, in this order: where
 *  the goods are and what decides whether they can be used. */
const PHONE_FIRST = ["storage", "expiry", "useBy", "batch", "serial"];
/** Said by the figures above the frames. */
const PHONE_FIGURES = ["quantity", "total"];

/** The record on a phone: its figures, then a row for each field. */
function OverviewPhone(props: ItemDetailOverviewProps) {
  const { fields, total, hint } = useItemFields(props);
  const of = (key: string) => fields.find((field) => field.key === key);
  const quantity = of("quantity");
  const first = PHONE_FIRST.flatMap((key) => {
    const field = of(key);
    // Goods nobody can find are the one gap to see to here.
    return field ? [{ ...field, attention: key === "storage" }] : [];
  });
  const rest = fields.filter(
    ({ key }) => !PHONE_FIRST.includes(key) && !PHONE_FIGURES.includes(key),
  );
  return (
    <>
      <StatStrip
        items={[
          {
            key: "quantity",
            label: quantity?.label ?? "",
            value: quantity?.value,
          },
          ...(total
            ? [
                {
                  key: "total",
                  label: of("total")?.label ?? "",
                  value: total.text,
                  href: total.href,
                },
              ]
            : []),
        ]}
      />
      <RecordFrame data-testid="item-fields">
        {hint && <p className="py-3 text-sm text-on-secondary">{hint}</p>}
        <FieldRows fields={first} />
      </RecordFrame>
      <RecordFrame data-testid="item-more-fields">
        <FieldRows fields={rest} />
      </RecordFrame>
    </>
  );
}

/**
 * Everything the record says about itself, in one place.
 *
 * The action sheet over the list answers "what can I do with this"; this
 * answers "what is this". The name is not repeated here, because the page
 * header already carries it, and the fields share one flowing two-column list
 * rather than two fixed cards: a record with four values would put three in
 * the left card and leave the right one holding a single row.
 *
 * A field the record does not carry is absent rather than empty: a column of
 * blank rows buries the handful that have values.
 */
function OverviewWide(props: ItemDetailOverviewProps) {
  const { fields, hint } = useItemFields(props);
  return (
    <Card className="p-6">
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-10">
        {fields.map(({ key, label, value }) => (
          <Field key={key} label={label}>
            {value}
          </Field>
        ))}
        {hint && (
          <div className="sm:col-span-2 rounded-xl bg-surface-inset px-4 py-3 text-sm text-on-secondary">
            {hint}
          </div>
        )}
      </dl>
    </Card>
  );
}

export default function ItemDetailOverview(props: ItemDetailOverviewProps) {
  return useRecordOnPhone() ? (
    <OverviewPhone {...props} />
  ) : (
    <OverviewWide {...props} />
  );
}
