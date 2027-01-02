import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { InlineQueryError } from "@/components/ui/QueryResult";
import type { UnitConversionCreate } from "@/modules/recipes/types/nutrition-defaults";
import { unitLabel } from "@/lib/i18nHelpers";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";

const CATEGORY_ORDER = ["dry", "liquid", "fat", "other"] as const;
/** A conversion answers in these, so none of them is a measure to convert. */
const METRIC_SYMBOLS = ["mg", "g", "kg", "ml", "l"];

interface ConversionAddFormProps {
  form: Partial<UnitConversionCreate>;
  onFormChange: React.Dispatch<
    React.SetStateAction<Partial<UnitConversionCreate>>
  >;
  onAdd: () => void;
  onCancel: () => void;
  t: (key: string) => string;
}

export function categoryLabel(t: (k: string) => string, cat: string) {
  const key = `unit_conversions.category_${cat}`;
  const label = t(key);
  return label === key ? cat : label;
}

export function ConversionAddForm({
  form,
  onFormChange,
  onAdd,
  onCancel,
  t,
}: ConversionAddFormProps) {
  // The unit catalogue: what a recipe line can be written in.
  const {
    data: units = [],
    isLoading: unitsLoading,
    isError: unitsFailed,
    error: unitsError,
    refetch: refetchUnits,
  } = useFlatUoms();
  // The system's units and the organization's own may share a symbol.
  const symbols = [...new Set(units.map((unit) => unit.symbol))].filter(
    (symbol) => !METRIC_SYMBOLS.includes(symbol),
  );
  return (
    <div className="bg-surface-raised rounded-lg border border-border p-4 space-y-3">
      <div className="field-row grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Input
          label={t("recipes:unit_conversions.field_name")}
          placeholder={t("recipes:unit_conversions.name_placeholder")}
          aria-required
          value={form.ingredient_name || ""}
          onChange={(e) =>
            onFormChange((f) => ({ ...f, ingredient_name: e.target.value }))
          }
        />
        <NativeSelect
          label={t("recipes:unit_conversions.field_unit")}
          aria-required
          value={form.source_unit || ""}
          disabled={unitsLoading}
          onChange={(e) =>
            onFormChange((f) => ({ ...f, source_unit: e.target.value }))
          }
        >
          <option value="">
            {unitsLoading
              ? t("common:messages.loading")
              : t("recipes:unit_conversions.choose_unit")}
          </option>
          {symbols.map((symbol) => (
            <option key={symbol} value={symbol}>
              {unitLabel(t, symbol)}
            </option>
          ))}
        </NativeSelect>
        <Input
          type="number"
          inputMode="decimal"
          label={t("recipes:unit_conversions.field_metric_qty")}
          aria-required
          value={form.metric_quantity ?? ""}
          // Kept as typed: an emptied field is a missing amount, not a zero.
          onChange={(e) =>
            onFormChange((f) => ({ ...f, metric_quantity: e.target.value }))
          }
        />
        <NativeSelect
          label={t("recipes:unit_conversions.field_metric_unit")}
          value={form.metric_unit || "g"}
          onChange={(e) =>
            onFormChange((f) => ({ ...f, metric_unit: e.target.value }))
          }
        >
          <option value="g">g</option>
          <option value="ml">ml</option>
        </NativeSelect>
        <NativeSelect
          label={t("recipes:unit_conversions.field_category")}
          value={form.category || "dry"}
          onChange={(e) =>
            onFormChange((f) => ({ ...f, category: e.target.value }))
          }
        >
          {CATEGORY_ORDER.map((c) => (
            <option key={c} value={c}>
              {categoryLabel(t, c)}
            </option>
          ))}
        </NativeSelect>
      </div>
      {/* An empty list of units reads as a catalogue without any. */}
      {unitsFailed && (
        <InlineQueryError
          error={unitsError}
          onRetry={() => void refetchUnits()}
        />
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={onAdd}>
          {t("recipes:unit_conversions.add")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onCancel}
          aria-label={t("common:actions.cancel")}
          title={t("common:actions.cancel")}
        >
          <X size={16} />
        </Button>
      </div>
    </div>
  );
}
