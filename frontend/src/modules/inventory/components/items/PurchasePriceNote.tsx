import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useHasPermission } from "@/hooks/useHasPermission";
import { useLocationsById } from "@/module-sdk";
import { trackedFieldKeys } from "@/modules/inventory/hooks/computeFieldDefinitions";
import { useShowInventoryValue } from "@/modules/shared/hooks/useShowInventoryValue";

/**
 * Where the price paid goes when the form has no box for it. With "Show
 * inventory value" off, only a place that tracks Price asks for one. A place
 * that lists its tracked fields is where to add it; one that lists none keeps
 * the whole form, which naming Price there would cut down to it, so the
 * setting is named instead.
 */
export function PurchasePriceNote({ locationId }: { locationId: string }) {
  const { t } = useTranslation(["items", "common"]);
  const showInventoryValue = useShowInventoryValue();
  const isAdmin = useHasPermission("admin:access");
  const { byId } = useLocationsById([locationId]);
  const place = byId.get(locationId);
  if (showInventoryValue || !place) return null;

  const tracked = trackedFieldKeys(place);
  if (tracked.includes("purchase_price")) return null;

  const link =
    tracked.length > 0
      ? {
          href: `/inventory/locations/${locationId}?configure=true`,
          label: t("items:configureStorageTitle"),
        }
      : isAdmin
        ? {
            href: "/settings/modules/stats",
            label: t("common:settings.moduleSettings.open"),
          }
        : null;

  return (
    <p className="mt-1.5 text-xs text-on-secondary">
      {tracked.length > 0
        ? t("items:priceNote.place")
        : t("items:priceNote.setting")}
      {link && (
        <>
          {" "}
          {/* A new tab, so what is typed here stays. */}
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-6 items-center gap-1 text-on-primary underline"
          >
            {link.label}
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        </>
      )}
    </p>
  );
}
