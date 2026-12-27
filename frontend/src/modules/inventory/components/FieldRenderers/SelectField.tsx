import type { ChangeEvent } from "react";
import type { FieldDefinition } from "@/types";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { getLabel } from "./helpers";

interface SelectFieldProps {
  id: string;
  field: FieldDefinition;
  value: unknown;
  error?: string;
  onChange: (val: string | null) => void;
  /** Resolves the copy for an option and for the "not in the list" marker. */
  tDyn: (key: string, opts?: Record<string, unknown>) => string;
}

/**
 * A `select` field's picker over its declared options (a closed set on the backend).
 *
 * A stored value outside the options (old free text, a legacy empty `options`) is shown
 * marked and stays selected: a `<select>` would otherwise report the first option and
 * change the record on save. The backend still refuses to save it until a declared
 * choice is made or the field cleared.
 *
 * The empty entry emits `null` ("not set"); `""` would be refused as an undeclared
 * value.
 */
export function SelectField({
  id,
  field,
  value,
  error,
  onChange,
  tDyn,
}: SelectFieldProps) {
  const current = typeof value === "string" ? value : "";
  const options = field.options ?? [];
  const isUnknown = current !== "" && !options.includes(current);

  // An option's word comes from the field's declarer via `options_i18n` (e.g.
  // `equipment:status.*`); without it the user's own word is shown as typed, as
  // `getLabel` does for labels.
  const optionLabel = (opt: string): string => {
    const key = field.options_i18n?.[opt];
    if (!key) return opt;
    return tDyn(key, { defaultValue: opt });
  };

  const handleChange = (e: ChangeEvent<HTMLSelectElement>) =>
    // `""` would be refused by the validator; `null` means "not set".
    onChange(e.target.value === "" ? null : e.target.value);

  return (
    <NativeSelect
      id={id}
      value={current}
      error={error}
      // Named from the same source as the visible label the parent renders.
      aria-label={getLabel(field, tDyn)}
      aria-required={field.required || undefined}
      onChange={handleChange}
    >
      {/* Optional fields must be clearable, and an empty required one must not
          report the first option as chosen. */}
      <option value="">
        {tDyn("items:fieldOptions.none", { defaultValue: "—" })}
      </option>
      {options.map((opt) => (
        <option key={opt} value={opt}>
          {optionLabel(opt)}
        </option>
      ))}
      {isUnknown && (
        <option value={current}>
          {tDyn("items:fieldOptions.unknownValue", {
            value: current,
            defaultValue: current,
          })}
        </option>
      )}
    </NativeSelect>
  );
}
