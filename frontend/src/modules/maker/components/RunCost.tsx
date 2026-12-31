import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  unitResult,
  useMoney,
  useUnitCost,
  useUnitPrice,
} from "@/hooks/useMoney";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useModules } from "@/contexts/ModulesContext";
import { extractApiError } from "@/lib/errors";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { CostFigure, CostGapNote } from "@/modules/maker/components/CostFigure";
import { useAddShortagesToShoppingList } from "@/modules/maker/hooks/useProduction";
import { useMakerSettings } from "@/modules/maker/hooks/useRecipes";
import type {
  ProductionOrderCreateInput,
  ProductionPreviewResponse,
} from "@/modules/maker/types/maker";

type Ingredient = NonNullable<ProductionPreviewResponse["ingredients"]>[number];

/** The result per unit against the reference price: a sale price for a margin,
 * the shop's price for savings. */
function referenceSentence(
  t: TFunction<"maker">,
  savings: boolean,
  result: number,
  values: { price: string; result: string; unit: string },
): string {
  if (result >= 0) {
    return savings
      ? t("create.needs.savingsLeft", values)
      : t("create.needs.marginLeft", values);
  }
  return savings
    ? t("create.needs.savingsLost", values)
    : t("create.needs.marginLost", values);
}

/** What the run costs, per unit where every ingredient has a price. */
export function CostLine({ preview }: { preview: ProductionPreviewResponse }) {
  const { t, i18n } = useTranslation("maker");
  const currency = useOrganizationCurrency();
  const money = useMoney();
  // The currency's places from a grosz up; finer below it.
  const unitCost = useUnitCost();
  // A reference or result per unit is a rate: 0.125 a gram is not 0.13.
  const unitPrice = useUnitPrice();
  // A sale price for a margin, a shop price for savings. Margin until the
  // server says.
  const { data: settings } = useMakerSettings();
  const savings = settings?.reference_direction === "SAVINGS";
  // An ingredient nobody can price adds nothing, so the total is a floor. A
  // per-unit figure built from it would be read as the product's cost, so an
  // incomplete preview states the total only and names the ingredients to
  // price.
  const unpriced = preview.missing_cost_lines.length;
  const priced = Math.max(preview.entries.length - unpriced, 0);
  const missingIds = new Set(preview.missing_cost_lines);
  const missingNames = preview.entries
    .filter((entry) => missingIds.has(entry.child_template_id))
    .map((entry) => entry.child_template_name)
    .filter((name): name is string => Boolean(name));
  const gapId = "production-create-cost-gap";
  if (unpriced > 0) {
    return (
      <Card className="p-3 bg-surface-raised text-sm space-y-1">
        <p className="text-on">
          {t("preview.totalCost")}:{" "}
          <CostFigure
            value={preview.total_cost}
            priced={priced}
            unpriced={unpriced}
            announce={false}
            describedBy={gapId}
          />
        </p>
        <CostGapNote
          id={gapId}
          priced={priced}
          unpriced={unpriced}
          names={missingNames}
        />
      </Card>
    );
  }
  if (preview.unit_cost == null)
    return <CostGapNote priced={priced} unpriced={unpriced} />;
  const unit = preview.planned_uom_symbol
    ? unitLabel(t, preview.planned_uom_symbol)
    : t("create.needs.unitFallback");
  const result =
    preview.reference_price != null && preview.result_per_unit != null
      ? unitResult(
          Number(preview.reference_price),
          Number(preview.unit_cost),
          currency,
          i18n.language,
        )
      : null;
  return (
    <Card className="p-3 bg-surface-raised text-sm space-y-1">
      <p className="text-on">
        {t("create.needs.cost", {
          unitCost: unitCost(preview.unit_cost),
          unit,
          // The batch's own total: a four-place rate multiplied by a large
          // count drifts from the lines it was costed at.
          total: money(preview.total_cost),
        })}
      </p>
      <CostGapNote priced={priced} unpriced={unpriced} />
      {preview.reference_price != null && result != null && (
        <p className="text-on-secondary">
          {referenceSentence(t, savings, result, {
            // A rate like the cost beside it: 0.001 a gram is not 0.00.
            price: unitPrice(preview.reference_price),
            // A margin per unit, so a rate like the cost.
            result: unitPrice(Math.abs(result)),
            unit,
          })}
        </p>
      )}
    </Card>
  );
}

/** Puts what a planned run lacks on the shopping list. */
export function AddShortfallButton({
  short,
  payload,
}: {
  short: Ingredient[];
  payload: ProductionOrderCreateInput;
}) {
  const { t } = useTranslation("maker");
  const { isModuleEnabled } = useModules();
  const canWrite = useCanWrite("shopping_lists");
  const mutation = useAddShortagesToShoppingList();
  if (!isModuleEnabled("shopping_lists") || !canWrite) return null;
  const label =
    short.length === 1
      ? t("create.needs.addOne", {
          // The preview's to-buy figure, on the ingredient's step: half a piece
          // short puts a whole piece on the list, so the raw shortage would not
          // match it.
          quantity: formatQuantityLocalized(
            t,
            short[0].to_buy ?? short[0].shortage,
            short[0].to_buy_uom_symbol ?? short[0].uom_symbol,
          ),
          name: short[0].child_template_name ?? "",
        })
      : t("create.needs.addAll");
  return (
    <Button
      variant="outline"
      size="sm"
      leftIcon={<ShoppingCart size={16} />}
      isLoading={mutation.isPending}
      onClick={() =>
        mutation.mutate(payload, {
          onSuccess: (result) =>
            toast.success(
              result.added_count + result.raised_count > 0
                ? t("create.needs.added", { name: result.list_name ?? "" })
                : t("create.needs.alreadyListed"),
            ),
          onError: (err) =>
            toast.error(extractApiError(err, t("create.needs.addFailed"))),
        })
      }
      data-testid="maker-create-add-shortfall"
    >
      {label}
    </Button>
  );
}
