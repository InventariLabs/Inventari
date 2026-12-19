/** Whether any goods have arrived against this order.
 *
 * The detail carries its lines; a list row carries only the per-unit sums
 * (`unit_progress`). A confirmed order that has received something is closed
 * with what arrived, not cancelled: a cancel would be refused.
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
