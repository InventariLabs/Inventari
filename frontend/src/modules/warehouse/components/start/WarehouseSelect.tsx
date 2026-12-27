import { useTranslation } from "react-i18next";
import { NativeSelect } from "@/components/ui/NativeSelect";
import type { StorageLocationNode } from "@/types";

/**
 * The warehouse the screen is showing; "All warehouses" keeps the whole
 * organization in view. Absent with a single top-level location, as there is
 * nothing to choose.
 */
export function WarehouseSelect({
  warehouses,
  value,
  onChange,
  compact = false,
}: {
  warehouses: StorageLocationNode[];
  value: string | null;
  onChange: (warehouseId: string | null) => void;
  /** Words with a chevron, to stand on a phone's line over the list. */
  compact?: boolean;
}) {
  const { t } = useTranslation("warehouse");
  return (
    <NativeSelect
      aria-label={t("start.warehouse.label")}
      plain={compact}
      wrapperClassName={
        compact ? "w-auto min-w-0" : "min-w-0 flex-1 sm:flex-none sm:w-56"
      }
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value || null)}
    >
      <option value="">{t("start.warehouse.all")}</option>
      {warehouses.map((warehouse) => (
        <option key={warehouse.id} value={warehouse.id}>
          {warehouse.name}
        </option>
      ))}
    </NativeSelect>
  );
}
