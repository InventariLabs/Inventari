import { useTranslation } from "react-i18next";
import { todayIso } from "@/utils/formatters";
import { ProductionOrderStats } from "@/modules/maker/components/ProductionOrderStats";
import { StepLine } from "@/modules/maker/components/StepLine";
import { StepsAhead } from "@/modules/maker/components/StepsAhead";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** A planned run for an account that may only read it. */
export function PlannedRunReadOnly({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const today = todayIso();
  return (
    <>
      <ProductionOrderStats order={order} />
      <StepLine aria-label={t("start.steps")}>
        <StepsAhead
          recipeId={order.recipe_id ?? null}
          day={order.production_date ?? today}
          today={today}
          unit={order.output_uom_symbol ?? null}
        />
      </StepLine>
    </>
  );
}
