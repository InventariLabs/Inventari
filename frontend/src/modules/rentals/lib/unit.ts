/** What a record says about a unit beyond the name it shares with others. */
type UnitFacts = {
  serial_number?: string | null;
  asset_tag?: string | null;
  label_code?: string | null;
};

type NamedUnit = UnitFacts & { name: string };

/** The mark recorded for a unit: what a person can find written on it. */
function recordedMark(unit: UnitFacts | undefined): string | null {
  return unit?.serial_number || unit?.asset_tag || unit?.label_code || null;
}

/**
 * How the rentals screens tell units of one name apart. ``fleet`` is every
 * bookable unit: it completes a record that carries only part of a unit's
 * marks, and shows which names are shared by units with no mark at all. Those
 * are numbered by the end of their id, the same on every screen. With the
 * fleet ``unread`` every unit with no mark of its own is numbered.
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
