import { useTranslation } from "react-i18next";
import { QueryFailure } from "@/components/ui/QueryResult";
import { LocationCombobox, useLocationOffer } from "@/module-sdk";
import { StorageRequired } from "@/modules/shared/components/StorageRequired";
import { OUTPUT_LOCATION_SCOPE } from "@/modules/maker/lib/outputLocationScope";

/**
 * Where the run's output goes. The picker stays even with nothing to offer, or
 * the page would ask for a control that is not on the screen. The way forward
 * sits under it: create a location, or show the module's own via the settings
 * switch.
 */
export function OutputLocationField({
  locations,
  value,
  onChange,
}: {
  locations: ReturnType<typeof useLocationOffer>;
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useTranslation("maker");
  return (
    <div className="space-y-2">
      {locations.isError ? (
        <QueryFailure
          error={locations.error}
          onRetry={() => locations.refetch()}
        />
      ) : (
        <LocationCombobox
          id="maker-create-storage"
          label={t("create.storageLabel")}
          scope={OUTPUT_LOCATION_SCOPE}
          creatable
          value={value}
          onChange={onChange}
          title={t("create.storageLabel")}
          placeholder={t("create.storagePlaceholder")}
          searchPlaceholder={t("create.storageSearchPlaceholder")}
          emptyMessage={t("create.storageEmpty")}
        />
      )}
      {/* On a failed load the list is undefined, so this cannot show over the
          QueryFailure. */}
      {locations.total === 0 && (
        <StorageRequired
          variant="field"
          purpose="stock"
          onCreated={(storage) => onChange(storage.id)}
        />
      )}
    </div>
  );
}
