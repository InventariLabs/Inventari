/**
 * What tells two units of one model apart, or null when neither the serial
 * nor the asset tag is recorded.
 */
export function unitIdentifier(unit: {
  serial_number?: string | null;
  asset_tag?: string | null;
}): string | null {
  return unit.serial_number || unit.asset_tag || null;
}

/** A unit as a picker or row names it: its name and its identifier. */
export function unitLabel(unit: {
  name: string;
  serial_number?: string | null;
  asset_tag?: string | null;
}): string {
  const identifier = unitIdentifier(unit);
  return identifier ? `${unit.name} · ${identifier}` : unit.name;
}
