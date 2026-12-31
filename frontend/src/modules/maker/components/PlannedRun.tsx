import { useLocationOffer } from "@/module-sdk";
import { StartView } from "@/modules/maker/components/StartView";
import { useStartForm } from "@/modules/maker/hooks/useStartForm";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * A planned run's page: the first step, open, as it was planned, ready to be
 * started or moved to another day.
 */
export function PlannedRun({
  order,
  onAlreadyMade,
}: {
  order: ProductionOrder;
  onAlreadyMade: () => void;
}) {
  const locations = useLocationOffer();
  const form = useStartForm(
    {
      output_template_id: order.output_template_id,
      name: order.output_template_name ?? "",
      recipe_id: order.recipe_id,
    },
    locations,
    order,
  );
  return (
    <StartView
      form={form}
      locations={locations}
      onAlreadyMade={onAlreadyMade}
    />
  );
}
