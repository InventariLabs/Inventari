import type { InspectionTerm } from "@/modules/equipment/api/equipment_inspections";
import { useLocationLabel } from "@/modules/equipment/hooks/useLocationLabel";

/**
 * How a term's asset is named where its own name may be another's too: with
 * the serial number, else the asset tag, else the place it stands in.
 */
export function useTermName(terms: readonly InspectionTerm[]) {
  const locationLabel = useLocationLabel(terms.map((term) => term.location_id));
  const identifier = (term: InspectionTerm) =>
    term.serial_number ??
    (term.asset_tag
      ? `#${term.asset_tag}`
      : locationLabel(term.location_id, term.location_name));
  const asset = (term: InspectionTerm) =>
    [term.item_name, identifier(term)].filter(Boolean).join(" · ");
  return {
    identifier,
    asset,
    assetAndPlan: (term: InspectionTerm) =>
      `${asset(term)} · ${term.plan_name}`,
  };
}
