/**
 * Lines grouped by the unit they are measured in.
 *
 * Quantities may be added up only when they share a measure (20 pieces and
 * 12.5 kilograms have no sum), so a caller that shows a total groups its lines
 * first and renders one figure per unit.
 *
 * The unit is the line's symbol as the wire carries it; lines with no unit form
 * a group of their own. Groups keep first-appearance order.
 */
export interface UnitGroup<T> {
  /** The unit symbol the group's lines share; null for unit-less lines. */
  unit: string | null;
  lines: T[];
}

export function groupLinesByUnit<T>(
  lines: readonly T[],
  unitOf: (line: T) => string | null | undefined,
): UnitGroup<T>[] {
  const groups = new Map<string | null, T[]>();
  for (const line of lines) {
    const key = unitOf(line)?.trim() || null;
    const group = groups.get(key);
    if (group) {
      group.push(line);
    } else {
      groups.set(key, [line]);
    }
  }
  return Array.from(groups, ([unit, groupLines]) => ({
    unit,
    lines: groupLines,
  }));
}
