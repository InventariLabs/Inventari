import { useTranslation } from "react-i18next";
import { useUoms } from "@/modules/shared/hooks/useUoms";
import { useOrgNow } from "@/modules/maker/hooks/useOrgNow";
import { finishTitle } from "@/modules/maker/lib/finishTitle";
import { dayWords } from "@/modules/maker/lib/momentWords";
import { outputKind } from "@/modules/maker/lib/outputUnit";
import { runSchedule } from "@/modules/maker/lib/runSchedule";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * What to do next with something being made, and the day it falls on: the first
 * step still ahead, or else the weighing of what came out.
 */
export function NextStepLine({ order }: { order: ProductionOrder }) {
  if (order.status !== "IN_PROGRESS") return null;
  return <RunningStep order={order} />;
}

function RunningStep({ order }: { order: ProductionOrder }) {
  const { t, i18n } = useTranslation("maker");
  const { data: categories } = useUoms();
  const now = useOrgNow();

  const steps = order.steps ?? [];
  const schedule = runSchedule(steps, now);
  const due = steps.findIndex((step) => !step.done_on);
  const step =
    due === -1
      ? finishTitle(t, outputKind(categories, order.output_uom_symbol))
      : steps[due].text;
  const { day } = schedule.steps[due] ?? schedule.finish;
  return (
    <p
      className="line-clamp-2 break-words text-xs font-medium text-on"
      data-testid="maker-order-next-step"
    >
      {t("productionList.card.nextStep", {
        step,
        day: dayWords(t, day, now.day, i18n.language),
      })}
    </p>
  );
}
