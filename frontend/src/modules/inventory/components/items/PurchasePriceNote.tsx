import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocationsById } from "@/module-sdk";
import { trackedFieldKeys } from "@/modules/inventory/hooks/computeFieldDefinitions";
import { useShowInventoryValue } from "@/modules/shared/hooks/useShowInventoryValue";

/**
 * Where the price paid goes when the form has no box for it. With "Show
 * inventory value" off, only a place that tracks Price asks for one; the
 * setting never decides whether a product's own price can be entered.
 */
export function PurchasePriceNote({ locationId }: { locationId: string }) {
  const { t } = useTranslation(["items", "common"]);
  const showInventoryValue = useShowInventoryValue();
  const { byId } = useLocationsById([locationId]);
  const place = byId.get(locationId);
  if (showInventoryValue || !place) return null;

  const tracked = trackedFieldKeys(place);
  if (tracked.includes("purchase_price")) return null;

  return (
    <p className="mt-1.5 text-xs text-on-secondary">
      {t("items:priceNote.place")}{" "}
      {/* A new tab, so what is typed here stays. */}
      <a
        href={`/inventory/locations/${locationId}?configure=true`}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-6 items-center gap-1 text-on-primary underline"
      >
        {t("items:configureStorageTitle")}
        <ExternalLink size={12} aria-hidden="true" />
      </a>
    </p>
  );
}
