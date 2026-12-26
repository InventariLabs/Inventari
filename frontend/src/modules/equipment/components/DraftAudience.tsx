import { useTranslation } from "react-i18next";
import type { ScopeType } from "@/modules/equipment/api/equipment_campaigns";
import { useScopePreview } from "@/modules/equipment/hooks/useEquipment";

// A draft names the people it will ask; past this many the rest is a count.
const AUDIENCE_NAMES_SHOWN = 5;

/** Who a draft campaign will ask, before the mail has gone. */
export function DraftAudience({
  scopeType,
  scopeFilterId,
}: {
  scopeType: ScopeType;
  scopeFilterId: string | null;
}) {
  const { t } = useTranslation("equipment");
  const { data: preview } = useScopePreview(
    scopeType,
    scopeFilterId ?? undefined,
  );
  // No default list: a preview that failed to load says nothing here, rather
  // than reading as a campaign with nobody to ask (Launch still shows counts).
  const holders = preview?.holders;
  if (!holders || holders.length === 0) return null;
  const rest = holders.length - AUDIENCE_NAMES_SHOWN;
  const names =
    holders.slice(0, AUDIENCE_NAMES_SHOWN).join(", ") +
    (rest > 0 ? ` (+${rest})` : "");
  return (
    <p className="text-sm text-muted-foreground">
      {t("attestation.audience", { names })}
    </p>
  );
}
