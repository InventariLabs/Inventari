/** The "tracked fields" toggle list shared by the storage editors. */
import { Check } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import {
  getNeutralBaseFields,
  NEUTRAL_BASE_FIELD_ICONS,
  type NeutralBaseFieldKey,
} from "@/modules/spaces/utils/neutralBaseFields";

interface StorageTrackingFieldsProps {
  /** Currently enabled field keys (the storage's `context_schema`). */
  value: string[];
  onChange: (next: string[]) => void;
  /** Passed in so the caller controls the namespace and tests can inject a stub. */
  t: (key: string, opts?: Record<string, unknown>) => string;
  /**
   * Chrome only; the row geometry is shared.
   * - `bordered` (default): outlined chips. Selection is colour plus a tint, not a
   *   heavier border: 2px would change the outer box and break the alignment with
   *   neighbours (§2.10).
   * - `solid`: filled/outline Button pair (`StorageEditSheet`).
   */
  variant?: "bordered" | "solid";
  /**
   * Fields a location above already tracks. They apply here whatever this location
   * sets, so their rows are shown on and locked, naming the level they come from; a
   * field set here too stays a toggle.
   */
  inherited?: Array<{ key: string; from_name: string }>;
}

export function StorageTrackingFields({
  value,
  onChange,
  t,
  variant = "bordered",
  inherited = [],
}: StorageTrackingFieldsProps) {
  // The argument is ignored; `undefined` says so.
  const fields = getNeutralBaseFields(undefined);

  return (
    <div className="space-y-1.5">
      {fields.map((key) => {
        const fromAbove = value.includes(key)
          ? undefined
          : inherited.find((field) => field.key === key);
        const checked = value.includes(key) || fromAbove !== undefined;
        const Icon = NEUTRAL_BASE_FIELD_ICONS[key as NeutralBaseFieldKey];

        return (
          <Button
            size="content"
            key={key}
            type="button"
            variant={
              variant === "bordered"
                ? "ghost"
                : checked
                  ? "secondary"
                  : "outline"
            }
            disabled={fromAbove !== undefined}
            // The tick and the fill say "tracked" to the eye only.
            aria-pressed={checked}
            onClick={() =>
              onChange(
                checked ? value.filter((f) => f !== key) : [...value, key],
              )
            }
            className={cn(
              // `size="content"` alone gives a 21px row, below the controls around it,
              // so the row sets its padding and minimum height. `text-left` because
              // `<button>` centres text and `justify-start` places only the flex
              // children, not the text in a `flex-1` one.
              "w-full justify-start gap-3 px-3 py-2 min-h-control md:min-h-10 text-left",
              // Locked, not unavailable: a field from above applies here, so it keeps
              // full contrast.
              "disabled:opacity-100",
              variant === "bordered" &&
                "rounded-xl border active:scale-100 " +
                  (checked
                    ? "border-primary-400 bg-primary-50 hover:bg-primary-50 active:bg-primary-50"
                    : "border-border bg-surface hover:bg-surface active:bg-surface"),
            )}
          >
            {Icon ? (
              <Icon
                size={16}
                className={`flex-shrink-0 ${
                  checked ? "text-on-primary" : "text-on-muted"
                }`}
              />
            ) : (
              <span className="w-5 text-center text-on-muted">·</span>
            )}
            <span
              className={`flex-1 text-sm font-semibold ${
                checked ? "text-on-primary" : "text-on-secondary"
              }`}
            >
              {t(`fieldLabels.${key}`, { defaultValue: key })}
            </span>
            {fromAbove && (
              <span className="text-xs font-normal text-on-muted">
                {t("locations:settings.inheritedFrom", {
                  name: fromAbove.from_name,
                })}
              </span>
            )}
            {checked && (
              <Check size={15} className="text-on-primary flex-shrink-0" />
            )}
          </Button>
        );
      })}
    </div>
  );
}
