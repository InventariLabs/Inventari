import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { unitLabel } from "@/lib/i18nHelpers";
import { NativeSelect, QUANTITY_STEP } from "@/module-sdk";
import { ProductSearchInput } from "@/modules/maker/components/ProductSearchInput";
import type {
  IngredientRunForm,
  StatedRow,
} from "@/modules/maker/hooks/useIngredientRun";

/**
 * One ingredient: its quantity and unit, the product filling a class, and the
 * way back to following the base for a line typed by hand.
 */
export function IngredientRow({
  row,
  run,
  canFollow,
}: {
  row: StatedRow;
  run: IngredientRunForm;
  canFollow: boolean;
}) {
  const { t } = useTranslation("maker");
  const [picking, setPicking] = useState(false);
  const { line, qty, uomId, product } = row;
  const units = line.unit_options ?? [];
  const label = line.group_name
    ? t("fromIngredients.classLabel", {
        group: line.group_name,
        name: product?.name ?? line.name,
      })
    : line.name;
  return (
    <div className="space-y-1">
      <div className="flex items-end gap-2">
        <Input
          wrapperClassName="flex-1 min-w-0"
          label={label}
          type="number"
          step={QUANTITY_STEP}
          min="0"
          suffix={
            units.length > 1
              ? undefined
              : unitLabel(t, line.uom_symbol) || undefined
          }
          value={qty}
          onChange={(e) => run.setQty(line.template_id, e.target.value)}
          data-testid={`maker-ingredient-qty-${line.template_id}`}
        />
        {units.length > 1 && (
          <NativeSelect
            wrapperClassName="w-28 shrink-0"
            aria-label={t("fromIngredients.unitOf", {
              name: product?.name ?? line.name,
            })}
            value={uomId ?? ""}
            onChange={(e) => run.setUnit(line.template_id, e.target.value)}
          >
            {units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unitLabel(t, unit.symbol)}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {canFollow && (
          <Button
            variant="link"
            size="sm"
            aria-label={t("fromIngredients.followNamed", { name: label })}
            onClick={() => run.follow(line.template_id)}
            data-testid={`maker-ingredient-follow-${line.template_id}`}
          >
            {t("fromIngredients.follow")}
          </Button>
        )}
        {line.group_name && !picking && (
          <Button
            variant="link"
            size="sm"
            onClick={() => setPicking(true)}
            data-testid={`maker-ingredient-fill-${line.template_id}`}
          >
            {t("fromIngredients.fillClass", { group: line.group_name })}
          </Button>
        )}
        {product && (
          <Button
            variant="link"
            size="sm"
            onClick={() => run.setProduct(line.template_id, null)}
          >
            {t("fromIngredients.fillWithOwn", { name: line.name })}
          </Button>
        )}
      </div>
      {picking && (
        <ProductSearchInput
          label={t("fromIngredients.fillClassLabel", {
            group: line.group_name,
          })}
          testId={`maker-ingredient-pick-${line.template_id}`}
          onSelect={(picked) => {
            setPicking(false);
            run.setProduct(
              line.template_id,
              picked.product_template_id === line.template_id
                ? null
                : { id: picked.product_template_id, name: picked.name },
            );
          }}
        />
      )}
    </div>
  );
}
