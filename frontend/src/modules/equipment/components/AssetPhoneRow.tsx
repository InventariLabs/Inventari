import { memo } from "react";
import { useTranslation } from "react-i18next";
import { PhoneListRow } from "@/module-sdk";
import { DepartureLine } from "@/modules/equipment/components/AssetDeparture";
import { AssetStatusBadge } from "@/modules/equipment/components/AssetStatusBadge";
import { WarrantyBadge } from "@/modules/equipment/components/AssetTable";
import {
  getEquipmentMeta,
  isGone,
} from "@/modules/equipment/components/assetUtils";
import type { EquipmentAssetItem } from "@/modules/equipment/api/equipment_assets";
import type { AssetImage } from "@/modules/equipment/hooks/useAssetImage";

interface AssetPhoneRowProps {
  item: EquipmentAssetItem;
  /** The list is selecting: a tap ticks the row instead of opening it. */
  selecting: boolean;
  isSelected: boolean;
  onToggleSelect: (id: string) => void;
  /** Resolved by the list, so one query serves every row. */
  image: AssetImage | null;
  /** Resolved by the list, in the reader's language (seeded locations). */
  locationName: string | null;
  /** The list stands in the order of the warranty, so the row says it. */
  showWarranty: boolean;
}

/**
 * One asset on a phone: its number, where it is or who has it, and its state.
 * The rest is on the asset's page.
 */
export const AssetPhoneRow = memo(function AssetPhoneRow({
  item,
  selecting,
  isSelected,
  onToggleSelect,
  image,
  locationName,
  showWarranty,
}: AssetPhoneRowProps) {
  const { t } = useTranslation("equipment");
  const meta = getEquipmentMeta(item);
  const number =
    meta.serial_number || (meta.asset_tag ? `#${meta.asset_tag}` : null);
  // An asset checked out to a place has that place as its location already.
  const person = item.holder_kind === "location" ? null : item.holder_name;
  const whereabouts = person
    ? t("list.assignedToName", { name: person })
    : locationName;

  return (
    <PhoneListRow
      data-testid="asset-card"
      title={item.name}
      to={`/equipment/${item.id}`}
      value={<AssetStatusBadge status={meta.status} gone={isGone(item)} />}
      leading={
        image ? (
          <img
            src={image.url}
            alt=""
            loading="lazy"
            className="h-10 w-10 shrink-0 self-center rounded-lg border border-border object-cover"
          />
        ) : undefined
      }
      selection={
        selecting
          ? {
              checked: isSelected,
              onChange: () => onToggleSelect(item.id),
              label: t("list.select_item", { name: item.name }),
            }
          : undefined
      }
    >
      {(number || whereabouts) && (
        <p className="mt-0.5 break-words text-xs text-on-muted">
          {number && <span>{number}</span>}
          {number && whereabouts && " · "}
          {whereabouts && <span>{whereabouts}</span>}
        </p>
      )}
      {item.gone && <DepartureLine departure={item.gone} />}
      {showWarranty && meta.warranty_until && (
        <p
          data-testid="asset-card-warranty"
          className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-on-muted"
        >
          {t("table.columns.warranty")}
          <WarrantyBadge item={item} />
        </p>
      )}
    </PhoneListRow>
  );
});
