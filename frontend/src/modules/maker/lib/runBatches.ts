import type { ProductionOrder, RunBatch } from "@/modules/maker/types/maker";

/**
 * Every batch a run's output was filed under, the run's own first.
 *
 * A run filled in portions has one per name its portions went under; the page
 * of one run carries them all. A run read from a list, or one that put
 * everything in a single batch, has the one its own fields name.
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
 * The batch a closing would name, when the product already holds it back.
 *
 * A closing may file output into a batch the run has not used yet: the name
 * it was planned with, or one typed in — names are reused on purpose, and
 * the batch may be an earlier run's. The read carries every batch of the
 * product on hold for exactly that question.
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

/** The codes of the batches, for a line that has room for them all. A run
 *  that has filed nothing yet speaks of the batch it plans to. */
export function runBatchNames(order: ProductionOrder): string {
  const batches = runBatches(order);
  if (batches.length === 0) return order.output_lot_name ?? "";
  return batches.map((batch) => batch.lot_name).join(", ");
}

/** The states a batch is on hold in. */
export const HELD = new Set(["quarantined", "held"]);
