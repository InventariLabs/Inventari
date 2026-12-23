import type {
  DocumentLine,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/**
 * The shelf a line's goods went to, when it is not the one the document asked
 * for.
 *
 * A putaway rule can redirect a delivery: the document names Floor 2, the rule
 * says Floor 1, and the goods go to Floor 1. The document reports where the
 * goods landed, so the record, the ledger and the header answer "where is this"
 * the same way.
 *
 * Returns `null` when the goods landed where the document said, which is the
 * ordinary case and needs no second sentence, and on a line a zone pinned to
 * the shelf it takes from: the executed place there is the shelf the goods
 * left, which the line already names as such.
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
 * The shelves a receipt's header names: where its lines landed, and, for
 * lines still waiting, where the plan sends them. Each shelf once, by id —
 * two shelves may carry the same name.
 *
 * Empty for a document that is no receipt, for a cancelled one, whose plan
 * nobody will carry out, and for a receipt with neither: the header then
 * names the document's own target. On a completed receipt a line that brought
 * nothing keeps its plan, and no goods stand there, so only landings count.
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
 * The shelf a receipt line's goods will land on, while they still wait.
 *
 * The backend computes this at read time with the same decision the executor
 * runs, so the sentence on the line and the booking it makes cannot disagree:
 * edit a rule and the next read says the new shelf. Returns `null` once the
 * line has executed — from then on `landedElsewhere` owns the story — on a
 * finished receipt, and for lines whose plan is the document's own target, as long as that is the
 * one shelf the header names.
 */
export interface PlannedPutaway {
  locationName: string;
  source: string;
  /** For a rule decision: the match key and the row it matched by, so the
   *  line can say "reguła: kategoria Farby" instead of a bare rule id. */
  ruleMatchKey: string | null;
  ruleMatchName: string | null;
  /** Set when a matching rule could not take the line — its target is
   *  archived or virtual — and the plan fell to the next source. */
  warning: string | null;
  /** The plan names a shelf that is already too full: goods still go
   *  there (they have arrived), and the numbers say by how much. */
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
  // A line a finished receipt brought nothing on keeps its plan, and no goods
  // went there.
  if (document.status === "COMPLETED") return null;
  // The document target is the header's own sentence; repeating it per line
  // says nothing the reader did not already read. Two exceptions: a header
  // that names several shelves does not say which one is this line's, and a
  // warning — a matched rule that had to step aside (archived or virtual
  // target) — is exactly why the line fell back to the document.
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
 * The same plan, for a screen that has no header to lean on.
 *
 * ``plannedPutaway`` stays quiet when the plan is simply the document's own
 * target, because the office page prints that target at the top and a
 * per-line repetition says nothing. The WMS receiving screen prints it
 * nowhere: the worker holding the scanner sees rows and only rows. Staying
 * quiet there means the most ordinary delivery of all — no rule, no
 * override — is the one that arrives with no address on it.
 *
 * So the floor gets the shelf every time there is one. Same fields, same
 * planner, one suppression fewer.
 */
export function floorPutaway(line: PlannedFields): PlannedPutaway | null {
  if (!line.planned_location_id || !line.planned_location_name) return null;
  return toPlanned(line);
}
