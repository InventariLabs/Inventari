import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";

/**
 * The way from a form's place picker to the locations screen, in a new tab so
 * that what is typed stays. With a place chosen it opens that place's edit
 * sheet; without the parameter it would land on the location's product list
 * and leave one more click to guess.
 */
export function ManageLocationsLink({ locationId }: { locationId?: string }) {
  const { t } = useTranslation("items");
  return (
    <a
      href={
        locationId
          ? `/inventory/locations/${locationId}?configure=true`
          : "/inventory/locations"
      }
      target="_blank"
      rel="noopener noreferrer"
      // The link-text token: `primary-500` measured 2.53:1 on white at 12px,
      // where AA asks 4.5:1 in both themes.
      className="flex min-h-6 items-center gap-1 text-xs text-on-primary hover:underline"
      title={locationId ? t("configureStorageTitle") : t("manageStoragesTitle")}
    >
      <ExternalLink size={12} aria-hidden="true" />
      {t("manageStorages")}
    </a>
  );
}
