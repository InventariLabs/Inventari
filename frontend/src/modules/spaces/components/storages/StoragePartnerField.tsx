import { useTranslation } from "react-i18next";
import { SearchableCombobox } from "@/components/ui/SearchableCombobox";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import { PARTNER_TYPES, usePartnerPicker } from "@/module-sdk";

interface StoragePartnerFieldProps {
  value: string | null;
  onChange: (partnerId: string | null) => void;
}

const FIELD_ID = "edit-storage-partner";

/**
 * The partner a location stands at — a café selling the goods, a gallery, a
 * client's site. Any partner may be chosen, whatever their role. The goods
 * there and in the locations inside stay in stock and value, but nobody else
 * is offered them; the hint under the field says so. Offered only where the
 * partners module is on.
 */
export function StoragePartnerField(props: StoragePartnerFieldProps) {
  // The picker reads the partners register, which is not there while the
  // module is off; the form renders without a modules context as well.
  const enabled = useEnabledModulesOptional().includes("partners");
  return enabled ? <PartnerCombobox {...props} /> : null;
}

function PartnerCombobox({ value, onChange }: StoragePartnerFieldProps) {
  const { t } = useTranslation(["locations", "common"]);
  const picker = usePartnerPicker(PARTNER_TYPES, value ?? undefined, true);

  return (
    <div>
      {picker.error != null ? (
        <InlineQueryError error={picker.error} onRetry={picker.retry} />
      ) : (
        <SearchableCombobox
          id={FIELD_ID}
          label={t("locations:settings.atPartner")}
          labelClassName="mb-1.5 ml-0 block text-[10px] font-medium uppercase tracking-widest text-on-muted"
          options={picker.options}
          onSearchChange={picker.setSearch}
          value={value ?? ""}
          onChange={(id) => onChange(id === "" ? null : id)}
          clearable
          clearLabel={t("locations:settings.atPartnerNone")}
          placeholder={t("locations:settings.atPartnerNone")}
          searchPlaceholder={t("common:search")}
          emptyMessage={t("common:noResults")}
          title={t("locations:settings.atPartner")}
          loading={picker.loading}
        />
      )}
      <p className="mt-1 text-xs text-on-muted">
        {t("locations:settings.atPartnerHint")}
      </p>
    </div>
  );
}
