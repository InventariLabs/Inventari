/**
 * Read from the detail's lines or a list row's `unit_progress`. A confirmed order
 * with goods received is closed, not cancelled: a cancel is refused.
 */
export function hasReceivedGoods(po: {
  lines?: { quantity_received?: string | number }[];
  unit_progress?: { received: string | number }[];
}): boolean {
  if (po.lines && po.lines.length > 0) {
    return po.lines.some((line) => Number(line.quantity_received) > 0);
  }
  return (po.unit_progress ?? []).some((group) => Number(group.received) > 0);
}
