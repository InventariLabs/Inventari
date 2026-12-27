import { useTranslation } from "react-i18next";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { useOrganization } from "@/modules/settings/hooks/useOrganization";

/**
 * The preset identifiers the backend stores, and the key each is named by. The
 * identifier stays on the wire; the screen shows a translated name.
 */
const PRESET_KEYS: Record<string, string> = {
  Simple: "simple",
  "PL Magazyn": "pl_warehouse",
  "UK Warehouse": "uk_warehouse",
  "DE Lager": "de_warehouse",
  "FR Entrepôt": "fr_warehouse",
  "ES Almacén": "es_warehouse",
  "Full Value": "full_value",
};

/**
 * The country each regional preset belongs to. It only decides which preset is
 * offered first; the tax rule follows the organization's country on its own.
 */
const PRESET_COUNTRY: Record<string, string> = {
  "PL Magazyn": "PL",
  "UK Warehouse": "GB",
  "DE Lager": "DE",
  "FR Entrepôt": "FR",
  "ES Almacén": "ES",
};

interface ProfilePresetSelectorProps {
  selectedPreset: string;
  presets: string[];
  isPending: boolean;
  onChange: (preset: string) => void;
  onApply: (preset: string) => void;
}

export function ProfilePresetSelector({
  selectedPreset,
  presets,
  isPending,
  onChange,
  onApply,
}: ProfilePresetSelectorProps) {
  const { t } = useTranslation("warehouse");
  const { data: organization } = useOrganization();
  const country = organization?.country;
  const suggested = country
    ? presets.find((preset) => PRESET_COUNTRY[preset] === country)
    : undefined;
  const ordered = suggested
    ? [suggested, ...presets.filter((preset) => preset !== suggested)]
    : presets;

  return (
    <div className="max-w-md">
      <NativeSelect
        // The section heading above is not a label for the control.
        aria-label={t("profile.presetsLabel")}
        value={selectedPreset}
        onChange={(e) => {
          const val = e.target.value;
          onChange(val);
          if (val) onApply(val);
        }}
        disabled={isPending}
      >
        <option value="">— {t("profile.presetsLabel")} —</option>
        {ordered.map((preset) => {
          const name = PRESET_KEYS[preset]
            ? t(`profile.presets.${PRESET_KEYS[preset]}`)
            : preset;
          return (
            <option key={preset} value={preset}>
              {preset === suggested
                ? t("profile.presetSuggested", { name })
                : name}
            </option>
          );
        })}
      </NativeSelect>
      {isPending && (
        <p className="text-[10px] text-primary-600 font-medium mt-1.5 animate-pulse">
          {t("profile.applyPreset")}...
        </p>
      )}
    </div>
  );
}
