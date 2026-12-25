import { useTranslation } from "react-i18next";
import { PackageX } from "lucide-react";
import type { TFunction } from "i18next";
import { useFormatOrgDay } from "@/hooks/useOrganizationTimezone";
import type { EquipmentDeparture } from "@/modules/equipment/api/equipment_assets";
import { useAssetDeparture } from "@/modules/equipment/hooks/useEquipmentAssets";

const HOW_KEYS = {
  ISSUED: "equipment:departure.issued",
  SCRAPPED: "equipment:departure.scrapped",
  CONSUMED: "equipment:departure.consumed",
  DISPOSED: "equipment:departure.disposed",
  MISSING: "equipment:departure.missing",
  NO_STOCK: "equipment:departure.no_stock",
} as const satisfies Record<EquipmentDeparture["how"], string>;

/** What happened to an asset with no stock left, and by which document. */
function departureSummary(
  t: TFunction<"equipment">,
  departure: EquipmentDeparture,
) {
  return [t(HOW_KEYS[departure.how]), departure.document_number]
    .filter(Boolean)
    .join(" · ");
}

/** The line a row of the register carries under its "Gone" state. */
export function DepartureLine({
  departure,
}: {
  departure: EquipmentDeparture;
}) {
  const { t } = useTranslation("equipment");
  return (
    <div className="mt-1 text-xs text-on-muted">
      {departureSummary(t, departure)}
    </div>
  );
}

/** Why the card of a gone asset offers no hand-out. Its history stays below. */
export function GoneNotice({
  itemId,
  gone,
}: {
  itemId: string;
  gone: boolean;
}) {
  const { t } = useTranslation("equipment");
  const formatOrgDay = useFormatOrgDay();
  const { data: departure } = useAssetDeparture(itemId, gone);
  if (!gone) return null;
  return (
    <div
      role="note"
      className="flex items-start gap-2 rounded-xl bg-surface-inset px-4 py-3 text-on-secondary"
    >
      <PackageX size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-sm font-medium text-on">
          {t("departure.notice_title")}
        </p>
        {departure && (
          <p className="break-words text-sm">
            {[departureSummary(t, departure), formatOrgDay(departure.at)]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        <p className="text-sm">{t("departure.notice_hint")}</p>
      </div>
    </div>
  );
}
