import { useTranslation } from "react-i18next";

import type { Item } from "@/types";

/**
 * The batch a record holds, which tells two records of one product apart. A
 * serial number names its own batch and already has a mark of its own.
 */
export default function BatchName({ item }: { item: Item }) {
  const { t } = useTranslation("items");
  if (!item.lot_name || item.lot_name === item.serial_number) return null;
  return (
    <span className="text-[10px] font-medium text-on-secondary bg-surface-raised px-1.5 py-0.5 rounded border border-border break-all">
      {t("items:stock.batch", { name: item.lot_name })}
    </span>
  );
}
