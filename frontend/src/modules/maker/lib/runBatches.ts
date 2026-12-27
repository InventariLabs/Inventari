import type { ProductionOrder, RunBatch } from "@/modules/maker/types/maker";

/**
 * Every batch a run's output was filed under, the run's own first. A run filled
 * in portions has one per name they went under; only a single run's page reads
 * them all, so otherwise the one its own fields name.
 */
export function runBatches(order: ProductionOrder): RunBatch[] {
  if (order.output_batches && order.output_batches.length > 0)
    return order.output_batches;
  if (!order.output_lot_id) return [];
  return [
    {
      lot_id: order.output_lot_id,
      lot_name: order.output_lot_name ?? "",
      status: order.output_lot_status ?? "active",
      best_before: order.best_before ?? null,
    },
  ];
}

/**
 * The batch a closing would name, when the product already has it on hold. The
 * name may be typed in or planned, and names are reused on purpose, so it can
 * be an earlier run's batch. The read carries every batch of the product on
 * hold.
 */
export function heldBatchNamed(
  order: ProductionOrder,
  name: string | null | undefined,
): RunBatch | null {
  const wanted = (name ?? "").trim();
  if (!wanted) return null;
  const used = runBatches(order).find((batch) => batch.lot_name === wanted);
  if (used) return HELD.has(used.status) ? used : null;
  const held = (order.held_batches ?? []).find(
    (batch) => batch.lot_name === wanted,
  );
  if (held) return HELD.has(held.status) ? held : null;
  if (wanted !== (order.output_lot_name ?? "").trim()) return null;
  if (!order.output_lot_status || !HELD.has(order.output_lot_status)) {
    return null;
  }
  return {
    lot_id: order.output_lot_id ?? "",
    lot_name: wanted,
    status: order.output_lot_status,
    best_before: order.best_before ?? null,
  };
}

/** The codes of all the batches. A run that has filed nothing yet speaks of the
 * batch it plans to. */
export function runBatchNames(order: ProductionOrder): string {
  const batches = runBatches(order);
  if (batches.length === 0) return order.output_lot_name ?? "";
  return batches.map((batch) => batch.lot_name).join(", ");
}

/** The states a batch is on hold in. */
export const HELD = new Set(["quarantined", "held"]);
