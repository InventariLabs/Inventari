import { useId } from "react";
import { Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/Input";
import { UomSelect } from "@/modules/shared/components/UomSelect";
import { QUANTITY_STEP } from "@/hooks/useUomPrecision";
import { findUom, useUoms } from "@/modules/shared/hooks/useUoms";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantity } from "@/utils/formatters";
import type { FieldDefinition, Uom } from "@/types";
import { getPlaceholder, getLabel } from "./helpers";
import { MEASURE_MAX } from "@/modules/inventory/hooks/submitUnit";
import { makeTDynamic } from "@/lib/i18nHelpers";

interface WeightFieldProps {
  /** Id the surrounding label points at — lands on the amount input. */
  id?: string;
  field: FieldDefinition;
  /** Weight of a single unit, as recorded on the product template. */
  value: unknown;
  weightUomId?: string;
  /** How many units this line holds — used for the informational total. */
  quantity?: unknown;
  /** The product is counted in packages, not pieces: the hint says "package". */
  perPackage?: boolean;
  error?: string;
  onChange: (value: unknown) => void;
  onUomChange: (uomId: string) => void;
}

/**
 * Weight or volume of one unit, with an explicit unit: a 1.5 l bottle counted in pieces
 * has no other place for its volume. Both are stored in thousandths of the reference
 * unit (``app.services.items.weight``).
 *
 * The total shows the unit's rounding step but never fewer than the quantity columns'
 * three places, since the step says how finely an amount is typed, not what a record
 * holds. The formatter trims to four places before applying a step; no catalogue unit
 * is finer than 0.001. No unit picked, no total.
 *
 * The value belongs to the product template (ADR-015); the line's total is read-only,
 * quantity × unit weight, as the API computes it.
 */
export function WeightField({
  id,
  field,
  value,
  weightUomId,
  quantity,
  perPackage = false,
  error,
  onChange,
  onUomChange,
}: WeightFieldProps) {
  const { t } = useTranslation(["items", "common"]);
  const tDyn = makeTDynamic(t);

  const { data: uomCategories } = useUoms();

  const perUnit = parseFloat(String(value ?? ""));
  const qty = parseFloat(String(quantity ?? ""));

  // The total is grams or millilitres, so show which.
  const weightUom = findUom(uomCategories, weightUomId);
  const weightUomSymbol = unitLabel(t, weightUom?.symbol);
  const showTotal = !!weightUom && !isNaN(perUnit) && !isNaN(qty) && qty > 1;
  const hintId = useId();
  const totalId = useId();

  return (
    <div>
      <div className="flex items-stretch gap-2">
        <div className="flex-1">
          <Input
            id={id}
            type="number"
            inputMode="decimal"
            min={0}
            max={MEASURE_MAX}
            step="any"
            value={String(value ?? "")}
            // Named from the same source as the visible label (`getLabel`), not only by
            // htmlFor.
            aria-label={getLabel(field, tDyn)}
            aria-describedby={showTotal ? `${hintId} ${totalId}` : hintId}
            onChange={(e) => {
              const raw = e.target.value;
              onChange(raw === "" ? null : raw.replace(",", "."));
            }}
            placeholder={getPlaceholder(field, undefined, tDyn)}
            className={error ? "border-red-300 bg-red-50" : ""}
          />
        </div>
        <div className="w-28 self-stretch">
          <UomSelect
            compact
            value={weightUomId || null}
            categoryFilter={["Weight", "Volume"]}
            onChange={(uomId: string, _uom: Uom) => onUomChange(uomId)}
          />
        </div>
      </div>

      <p
        id={hintId}
        className="text-xs text-on-muted mt-1.5 flex items-center gap-1.5 font-medium"
      >
        <Info size={12} className="text-primary-400" />
        {t(
          perPackage
            ? "items:weightPerPackageHint"
            : "items:weightPerPieceHint",
        )}
      </p>

      {showTotal && (
        <p id={totalId} className="text-xs text-on-muted mt-0.5 font-medium">
          {/* The formatter reads the number directly: at least the three places of
              the quantity columns, more only for a finer unit step. */}
          {t("items:weightTotalHint", {
            total: formatQuantity(
              perUnit * qty,
              weightUomSymbol,
              weightUom.rounding ?? QUANTITY_STEP,
            ),
          })}
        </p>
      )}
    </div>
  );
}
