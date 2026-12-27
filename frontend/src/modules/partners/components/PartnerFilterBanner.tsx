import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { usePartner } from "@/modules/partners/hooks/usePartners";

interface PartnerFilterBannerProps {
  /** From `?partner_id=` — null when the list is not filtered. */
  partnerId: string | null;
  /**
   * Built by the caller, since each list phrases it its own way ("Documents for X" /
   * "Orders for X") and its `t()` calls must stay literal for the i18n checker.
   */
  label: (partnerName: string) => string;
  onClear: () => void;
}

/**
 * Names the partner a list is filtered to, with a way back to all of it: a short list
 * with no explanation reads as data loss. The id stands in until the name arrives, or
 * if it never does.
 */
export function PartnerFilterBanner({
  partnerId,
  label,
  onClear,
}: PartnerFilterBannerProps) {
  const { t } = useTranslation("common");
  const { data: partner } = usePartner(partnerId);

  if (!partnerId) return null;

  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-on-secondary">
        {label(partner?.name ?? partnerId)}
      </span>
      <Button size="sm" variant="ghost" onClick={onClear}>
        {t("actions.showAll")}
      </Button>
    </div>
  );
}
