/**
 * A run that has stopped taking stock. Its cost is what it recorded, so a
 * price set on the recipe afterwards belongs to the next run, not this one.
 */
export function isClosedRun(status: string) {
  return (
    status === "COMPLETED" || status === "CANCELLED" || status === "REVERSED"
  );
}
