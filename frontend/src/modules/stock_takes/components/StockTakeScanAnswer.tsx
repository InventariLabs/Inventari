import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle, MapPin } from "lucide-react";
import type { Item } from "@/types";
import { formatQuantityValue } from "@/utils/formatters";

interface Props {
  /** The record the last scan counted. */
  item?: Item;
  /** Its number as it stands now. */
  quantity?: string;
  saveError?: string;
  /** The shelf the count stands at. */
  shelfPath?: string;
}

/**
 * What the last scan counted, over a phone's open camera: the card whose
 * number moved is on the page the camera covers.
 */
export default function StockTakeScanAnswer({
  item,
  quantity,
  saveError,
  shelfPath,
}: Props) {
  const { t } = useTranslation(["stock_takes"]);
  return (
    <div role="status" className="space-y-1.5">
      {shelfPath && (
        <p className="flex min-w-0 items-center gap-2 text-sm text-on-secondary">
          <MapPin size={16} className="shrink-0 text-primary-600" />
          <span className="min-w-0 break-words">
            {t("shelf.counting")} {shelfPath}
          </span>
        </p>
      )}
      {item && (
        <div className="flex items-start gap-3">
          {saveError ? (
            <AlertTriangle size={24} className="shrink-0 text-red-600" />
          ) : (
            <CheckCircle size={24} className="shrink-0 text-success-600" />
          )}
          <div className="min-w-0">
            <p className="row-name font-semibold text-on">{item.name}</p>
            <p className="text-sm text-on-secondary">
              {t("scan.counted", {
                quantity: formatQuantityValue(quantity ?? ""),
              })}
            </p>
            {saveError && <p className="text-sm text-on-danger">{saveError}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
