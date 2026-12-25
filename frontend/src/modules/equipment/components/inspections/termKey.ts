import type { InspectionTerm } from "@/modules/equipment/api/equipment_inspections";

/** A term is one plan on one asset. */
export const termKey = (term: InspectionTerm) =>
  `${term.plan_id}:${term.item_id}`;
