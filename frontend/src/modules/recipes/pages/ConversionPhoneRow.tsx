import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { PhoneListRow } from "@/module-sdk";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityValue } from "@/utils/formatters";
import type { UnitConversion } from "@/modules/recipes/types/nutrition-defaults";

export type ConversionDraft = {
  ingredient_name: string;
  metric_quantity: string;
  metric_unit: string;
};

interface ConversionPhoneRowProps {
  row: UnitConversion;
  /** Whether this account may change the row: only then does it open. */
  canWrite: boolean;
  /** The figures being changed, while the row is open. */
  draft: ConversionDraft | null;
  isPending: boolean;
  onStartEdit: (row: UnitConversion) => void;
  onCancelEdit: () => void;
  onSaveEdit: (row: UnitConversion) => void;
  /** Deletes the organization's own row, or restores the system's figures. */
  onDelete: (row: UnitConversion) => void;
  onDraftChange: (change: Partial<ConversionDraft>) => void;
}

/** A conversion on a phone: the row opens in place on its fields. */
export function ConversionPhoneRow({
  row,
  canWrite,
  draft,
  isPending,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  onDraftChange,
}: ConversionPhoneRowProps) {
  const { t } = useTranslation(["recipes", "common"]);
  const opening = canWrite
    ? {
        onOpen: () => (draft ? onCancelEdit() : onStartEdit(row)),
        expanded: draft !== null,
      }
    : {};

  return (
    <PhoneListRow
      titleAs="h3"
      title={row.ingredient_name}
      value={`${formatQuantityValue(row.metric_quantity)} ${row.metric_unit}`}
      {...opening}
      panel={
        draft && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              onSaveEdit(row);
            }}
          >
            <Input
              label={t("unit_conversions.field_name")}
              value={draft.ingredient_name}
              onChange={(e) =>
                onDraftChange({ ingredient_name: e.target.value })
              }
            />
            <div className="field-row grid grid-cols-2 gap-3">
              <Input
                label={t("unit_conversions.field_metric_qty")}
                type="number"
                inputMode="decimal"
                step="any"
                value={draft.metric_quantity}
                onChange={(e) =>
                  onDraftChange({ metric_quantity: e.target.value })
                }
              />
              <NativeSelect
                label={t("unit_conversions.field_metric_unit")}
                value={draft.metric_unit}
                onChange={(e) => onDraftChange({ metric_unit: e.target.value })}
              >
                <option value="g">g</option>
                <option value="ml">ml</option>
              </NativeSelect>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" isLoading={isPending}>
                {t("common:actions.save")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onCancelEdit}
              >
                {t("common:actions.cancel")}
              </Button>
              {row.is_system ? (
                row.organization_id && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onDelete(row)}
                  >
                    {t("unit_conversions.tooltip_reset")}
                  </Button>
                )
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghostDanger"
                  onClick={() => onDelete(row)}
                >
                  {t("common:actions.delete")}
                </Button>
              )}
            </div>
          </form>
        )
      }
    >
      <p className="text-xs text-on-secondary">
        {unitLabel(t, row.source_unit)} ·{" "}
        {row.is_system
          ? t("unit_conversions.system")
          : t("unit_conversions.custom")}
      </p>
    </PhoneListRow>
  );
}
