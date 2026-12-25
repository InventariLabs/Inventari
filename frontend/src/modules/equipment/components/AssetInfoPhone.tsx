import { useTranslation } from "react-i18next";
import { Download, ImageOff, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { FieldRows, RecordFrame, type RecordField } from "@/module-sdk";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useFormatOrgDay } from "@/hooks/useOrganizationTimezone";
import {
  fmt,
  getCategoryLabel,
  getEquipmentMeta,
} from "@/modules/equipment/components/assetUtils";
import { useAssetValuation } from "@/modules/equipment/hooks/useValuation";
import { formatMoney, formatPercentLocale } from "@/utils/formatters";
import { formatDate } from "@/utils/helpers";
import type { EquipmentAssignment } from "@/modules/equipment/api/equipment";
import type { Item } from "@/types";

interface AssetInfoPhoneProps {
  item: Item;
  activeAssignment?: EquipmentAssignment | null;
  image: { url: string; fromModel: boolean } | null;
  location: React.ReactNode;
  /** The category's own fields, already written for the reader. */
  extraFields: RecordField[];
  categoriesError: unknown;
  onRetryCategories: () => void;
  onDeleteImage: () => void;
  onDownloadQr: () => void;
  qrPending: boolean;
}

/** Who has the asset, since when and until when. */
function HolderFrame({ assignment }: { assignment: EquipmentAssignment }) {
  const { t } = useTranslation("equipment");
  const formatOrgDay = useFormatOrgDay();
  const isPlace = assignment.holder_kind === "location";
  const name =
    assignment.holder_name ??
    assignment.checkout_location_name ??
    assignment.assigned_to_name;
  return (
    <RecordFrame>
      <FieldRows
        fields={[
          {
            key: "holder",
            label: isPlace
              ? t("assignments.standing_in")
              : t("assignments.held_by"),
            value: name && (
              <>
                <div>{name}</div>
                {!isPlace && assignment.assigned_to_email && (
                  <div className="text-xs text-on-muted">
                    {assignment.assigned_to_email}
                  </div>
                )}
              </>
            ),
            attention: true,
          },
          {
            key: "since",
            label: t("assignments.checked_out_at"),
            value: formatDate(assignment.checked_out_at),
          },
          {
            key: "until",
            label: t("assignments.expected_return"),
            value:
              assignment.expected_return_at &&
              formatOrgDay(assignment.expected_return_at),
          },
        ]}
      />
    </RecordFrame>
  );
}

/** The asset's information on a phone: one frame per subject, one row a field. */
export function AssetInfoPhone({
  item,
  activeAssignment,
  image,
  location,
  extraFields,
  categoriesError,
  onRetryCategories,
  onDeleteImage,
  onDownloadQr,
  qrPending,
}: AssetInfoPhoneProps) {
  const { t, i18n } = useTranslation("equipment");
  const currency = useOrganizationCurrency();
  const lang = i18n.language?.substring(0, 2) ?? "en";
  const meta = getEquipmentMeta(item);
  const { data: valuation } = useAssetValuation(item.id);
  const depreciable = valuation?.is_depreciable ? valuation : null;

  const identity: RecordField[] = [
    {
      key: "category",
      label: t("form.fields.category"),
      value: item.category && getCategoryLabel(t, item.category),
    },
    {
      key: "location",
      label: t("form.fields.location"),
      value: location,
      // An asset nobody can find is the one thing to see to here.
      attention: true,
    },
    {
      key: "manufacturer",
      label: t("form.fields.manufacturer"),
      value: meta.manufacturer,
    },
    { key: "model", label: t("form.fields.model"), value: meta.model },
    {
      key: "serial",
      label: t("form.fields.serialNumber"),
      value: meta.serial_number,
    },
    { key: "tag", label: t("form.fields.assetTag"), value: meta.asset_tag },
    { key: "barcode", label: t("form.fields.barcode"), value: item.barcode },
    {
      key: "qr",
      label: t("qr.label"),
      value: item.label_code && (
        <span className="flex items-center gap-2">
          <span className="min-w-0 font-mono [overflow-wrap:anywhere]">
            {item.label_code}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onDownloadQr}
            disabled={qrPending}
            leftIcon={
              qrPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Download size={14} />
              )
            }
            className="shrink-0"
          >
            {t("qr.download")}
          </Button>
        </span>
      ),
    },
  ];

  const purchase: RecordField[] = [
    {
      key: "bought",
      label: t("form.fields.purchaseDate"),
      value: meta.purchase_date && fmt(meta.purchase_date),
    },
    {
      key: "price",
      label: t("form.fields.purchasePrice"),
      value:
        item.purchase_price != null &&
        formatMoney(item.purchase_price, item.currency ?? currency, lang),
    },
    {
      key: "warranty",
      label: t("form.fields.warrantyUntil"),
      value: meta.warranty_until && fmt(meta.warranty_until),
    },
    ...(depreciable
      ? [
          {
            key: "book",
            label: t("valuation.book_value"),
            value: formatMoney(depreciable.book_value, currency, lang),
          },
          {
            key: "depreciation",
            label: t("valuation.depreciation"),
            value: formatPercentLocale(depreciable.depreciation_pct, 1),
          },
          {
            key: "life",
            label: t("valuation.useful_life"),
            value: t("valuation.years", {
              count: depreciable.useful_life_years,
            }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      {activeAssignment && <HolderFrame assignment={activeAssignment} />}
      {image && (
        <div className="flex items-start gap-3 rounded-xl border border-border bg-surface-card p-3">
          <img
            src={image.url}
            alt={item.name}
            loading="lazy"
            className="h-24 w-auto rounded-lg object-cover"
          />
          {!item.is_deleted &&
            (image.fromModel ? (
              <p className="min-w-0 text-xs text-on-muted">
                {t("form.image_from_model")}
              </p>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                onClick={onDeleteImage}
                leftIcon={<ImageOff size={14} />}
              >
                {t("form.delete_image")}
              </Button>
            ))}
        </div>
      )}

      <RecordFrame>
        <FieldRows fields={identity} />
      </RecordFrame>

      <RecordFrame
        title={
          depreciable
            ? t("form.sections.purchaseValue")
            : t("form.sections.purchase")
        }
      >
        <FieldRows fields={purchase} />
      </RecordFrame>

      {meta.notes && (
        <RecordFrame title={t("form.sections.notes")}>
          <p className="py-3 text-sm text-on whitespace-pre-wrap [overflow-wrap:anywhere]">
            {meta.notes}
          </p>
        </RecordFrame>
      )}

      {categoriesError ? (
        <InlineQueryError error={categoriesError} onRetry={onRetryCategories} />
      ) : null}

      {extraFields.length > 0 && (
        <RecordFrame title={t("form.sections.details")}>
          <FieldRows fields={extraFields} />
        </RecordFrame>
      )}
    </div>
  );
}
