import { useTranslation } from "react-i18next";
import { leftOutOfWeight } from "@/modules/maker/lib/putIn";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/** Under a run's weights: the ingredients they do not count. */
export function WeightLeavesOut({ order }: { order: ProductionOrder }) {
  const { t } = useTranslation("maker");
  const names = leftOutOfWeight(order);
  if (names.length === 0) return null;
  return (
    <p
      className="text-xs text-on-muted [overflow-wrap:anywhere]"
      data-testid="maker-weight-leaves-out"
    >
      {t("expectedLoss.leavesOut", { names: names.join(", ") })}
    </p>
  );
}
