/**
 * The modules whose presence offers the movement ledger: every organization records
 * movements (ADR-004), but the ledger tab and nav entry show only where a module that
 * reads them is on. The backend flag `consumes_stock_quant` is the authority;
 * `test_which_modules_record_movements.py` fails if this mirror drifts.
 */
export const MOVEMENT_RECORDING_MODULES = [
  "warehouse",
  "maker",
  "purchase_orders",
  "stock_takes",
] as const;

/** Does this organization see the movement ledger? */
export function recordsMovements(enabledModules: string[]): boolean {
  return MOVEMENT_RECORDING_MODULES.some((name) =>
    enabledModules.includes(name),
  );
}
