import { MapPin } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";

/**
 * Stands in for the product form while there is no location to file a product
 * in: none is configured, or those that are belong to hidden module data.
 */
export function NoLocationsNotice({ hidden }: { hidden: boolean }) {
  const { t } = useTranslation(["labels", "locations"]);

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-4">
      <div className="w-16 h-16 rounded-2xl bg-amber-50 flex items-center justify-center">
        <MapPin size={32} className="text-on-warning" />
      </div>
      <div>
        <p className="font-semibold text-on text-base md:text-lg">
          {hidden ? t("locations:hidden.title") : t("quickAdd.noLocations")}
        </p>
        <p className="text-on-secondary text-sm mt-1">
          {hidden
            ? t("locations:hidden.description")
            : t("quickAdd.noLocationsHint")}
        </p>
      </div>
      <Button
        // A new tab, so the form behind keeps what was typed while a location
        // is configured.
        onClick={() =>
          window.open(
            hidden ? "/settings#module-data" : "/inventory/locations",
            "_blank",
            "noopener",
          )
        }
        size="lg"
      >
        {hidden
          ? t("locations:hidden.openSettings")
          : t("quickAdd.configureStorages")}
      </Button>
    </div>
  );
}
