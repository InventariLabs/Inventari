import { foldHyphens, scannedCode } from "@/module-sdk";

/** What a record says about a unit beyond the name it shares with others. */
type UnitFacts = {
  serial_number?: string | null;
  asset_tag?: string | null;
  label_code?: string | null;
};

export type NamedUnit = UnitFacts & { name: string };

/** The mark recorded for a unit: what a person can find written on it. */
function recordedMark(unit: UnitFacts | undefined): string | null {
  return unit?.serial_number || unit?.asset_tag || unit?.label_code || null;
}

/**
 * How the rentals screens tell units of one name apart. ``fleet`` is every bookable
 * unit: it completes a record that carries only part of a unit's marks, and shows which
 * names are shared by units with no mark. Those are numbered by the end of their id,
 * the same on every screen; with the fleet ``unread`` every unmarked unit is.
 */
export function unitNames(
  fleet: (NamedUnit & { id: string })[],
  unread = false,
) {
  const known = new Map(fleet.map((unit) => [unit.id, unit]));
  const unmarked = new Map<string, number>();
  for (const unit of fleet) {
    if (recordedMark(unit)) continue;
    unmarked.set(unit.name, (unmarked.get(unit.name) ?? 0) + 1);
  }
  const identifier = (itemId: string, unit: NamedUnit): string | null => {
    const mark = recordedMark(unit) ?? recordedMark(known.get(itemId));
    if (mark) return mark;
    const shared = unread || (unmarked.get(unit.name) ?? 0) > 1;
    return shared ? `#${itemId.slice(-6)}` : null;
  };
  return {
    identifier,
    /** The unit as a picker or a row names it: name and identifier. */
    label(itemId: string, unit: NamedUnit): string {
      const found = identifier(itemId, unit);
      return found ? `${unit.name} · ${found}` : unit.name;
    },
  };
}

/** The unit a booking line names, as the names above read it. */
export function bookedUnit(line: {
  item_name?: string | null;
  item_serial_number?: string | null;
  item_asset_tag?: string | null;
  item_label_code?: string | null;
}): NamedUnit {
  return {
    name: line.item_name ?? "",
    serial_number: line.item_serial_number,
    asset_tag: line.item_asset_tag,
    label_code: line.item_label_code,
  };
}

export const folded = (text: string | null | undefined) =>
  (text ?? "").trim().toLocaleLowerCase();

/**
 * Every unit that carries a scanned or typed code, whole. A unit's own marks come before
 * the barcode, which units of one product may share: more than one answer means the code
 * does not say which unit is in the hand.
 */
export function unitsByCode<T extends UnitFacts & { barcode?: string | null }>(
  fleet: T[],
  code: string,
): T[] {
  const wanted = folded(scannedCode(code));
  if (!wanted) return [];
  const marked = fleet.filter((unit) =>
    [unit.serial_number, unit.asset_tag, unit.label_code].some(
      (mark) => folded(mark) === wanted,
    ),
  );
  if (marked.length > 0) return marked;
  const barcode = foldHyphens(wanted);
  return fleet.filter((unit) => foldHyphens(folded(unit.barcode)) === barcode);
}
