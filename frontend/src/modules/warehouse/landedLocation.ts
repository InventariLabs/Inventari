import type {
  DocumentLine,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/**
 * The shelf a line's goods went to when a putaway rule redirected them from the
 * document's target.
 *
 * `null` when they landed where the document said, and on a line a zone pinned
 * to the shelf it takes from, which the line already names.
 */
export function landedElsewhere(
  document: Pick<WarehouseDocument, "target_location_id">,
  line: Pick<
    DocumentLine,
    "executed_location_id" | "executed_location_name" | "source_location_id"
  >,
): string | null {
  if (!line.executed_location_id) return null;
  if (line.executed_location_id === document.target_location_id) return null;
  if (line.executed_location_id === line.source_location_id) return null;
  return line.executed_location_name ?? null;
}

/**
 * The shelves a receipt's header names, each once by id: where lines landed and
 * where waiting lines are planned (landings only once completed). Empty for a
 * non-receipt, a cancelled one, or with no such shelf: the header then names
 * the document's target.
 */
export function receiptShelves(
  document: Pick<WarehouseDocument, "type" | "status" | "lines">,
): string[] {
  if (document.type !== "IN" && document.type !== "INTERNAL_IN") return [];
  if (document.status === "CANCELLED") return [];
  const shelves = new Map<string, string>();
  for (const line of document.lines) {
    if (line.executed_location_id && line.executed_location_name) {
      shelves.set(line.executed_location_id, line.executed_location_name);
    } else if (
      document.status !== "COMPLETED" &&
      line.planned_location_id &&
      line.planned_location_name
    ) {
      shelves.set(line.planned_location_id, line.planned_location_name);
    }
  }
  return [...shelves.values()];
}

/**
 * Where a waiting receipt line will land, computed by the backend with the
 * executor's own decision. `plannedPutaway` returns `null` once the line
 * executed, on a finished receipt, and for a plan that is just the document's
 * target when the header names that one shelf.
 */
export interface PlannedPutaway {
  locationName: string;
  source: string;
  /** For a rule decision: what it matched by, named instead of a rule id. */
  ruleMatchKey: string | null;
  ruleMatchName: string | null;
  /** A matching rule could not take the line (archived or virtual target) and
   *  the plan fell to the next source. */
  warning: string | null;
  /** The planned shelf is too full: the goods still go there. */
  overCapacity: boolean;
  capacityUsed: string | null;
  capacityMax: string | null;
  /** The shelf's whole fill in percent, set when other products share it. */
  shelfFill: number | null;
}

export function plannedPutaway(
  document: Pick<WarehouseDocument, "type" | "status" | "lines">,
  line: Pick<
    DocumentLine,
    | "executed_location_id"
    | "planned_location_id"
    | "planned_location_name"
    | "planned_source"
    | "planned_rule_match_key"
    | "planned_rule_match_name"
    | "planned_rule_warning"
    | "planned_over_capacity"
    | "planned_capacity_used"
    | "planned_capacity_max"
    | "planned_shelf_fill"
  >,
): PlannedPutaway | null {
  if (line.executed_location_id) return null;
  // Nothing went there on a finished receipt, though the plan remains.
  if (document.status === "COMPLETED") return null;
  // The header already says the document's target, unless it names several
  // shelves or a rule had to step aside (the warning says why).
  if (
    line.planned_source === "document" &&
    !line.planned_rule_warning &&
    receiptShelves(document).length < 2
  ) {
    return null;
  }
  if (!line.planned_location_id || !line.planned_location_name) return null;
  return toPlanned(line);
}

/** Shape the transport fields into the sentence's own vocabulary. */
function toPlanned(line: PlannedFields): PlannedPutaway {
  return {
    locationName: line.planned_location_name ?? "",
    source: line.planned_source ?? "document",
    ruleMatchKey: line.planned_rule_match_key ?? null,
    ruleMatchName: line.planned_rule_match_name ?? null,
    warning: line.planned_rule_warning ?? null,
    overCapacity: line.planned_over_capacity === true,
    capacityUsed: line.planned_capacity_used ?? null,
    capacityMax: line.planned_capacity_max ?? null,
    shelfFill: line.planned_shelf_fill ?? null,
  };
}

type PlannedFields = Pick<
  DocumentLine,
  | "planned_location_id"
  | "planned_location_name"
  | "planned_source"
  | "planned_rule_match_key"
  | "planned_rule_match_name"
  | "planned_rule_warning"
  | "planned_over_capacity"
  | "planned_capacity_used"
  | "planned_capacity_max"
  | "planned_shelf_fill"
>;

/**
 * The same plan for the WMS receiving screen, which has no header naming the
 * target: there every planned shelf is shown.
 */
export function floorPutaway(line: PlannedFields): PlannedPutaway | null {
  if (!line.planned_location_id || !line.planned_location_name) return null;
  return toPlanned(line);
}
