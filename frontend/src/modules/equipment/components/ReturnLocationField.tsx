import { useTranslation } from "react-i18next";
import { LocationCombobox } from "@/module-sdk";

/**
 * Where a returned asset goes (single and bulk return). A checkout to a place
 * keeps the asset's home in the record; the field starts on it, so another
 * destination is chosen at return time.
 */
export function ReturnLocationField({
  value,
  onChange,
  leadingOption,
}: {
  value: string;
  onChange: (id: string) => void;
  /** The answer that names no place, e.g. "each to its own location". */
  leadingOption?: { id: string; name: string };
}) {
  const { t } = useTranslation("equipment");
  const none = leadingOption?.id;
  return (
    <LocationCombobox
      label={t("assignments.returns_to")}
      title={t("assignments.returns_to")}
      scope={{ moduleScope: "equipment", includeUniversal: true }}
      creatable
      value={value === none ? "" : value}
      onChange={(id) => onChange(id || (none ?? ""))}
      placeholder={leadingOption?.name ?? t("bulk_edit.select_location")}
      clearable={leadingOption !== undefined}
      clearLabel={leadingOption?.name}
    />
  );
}
