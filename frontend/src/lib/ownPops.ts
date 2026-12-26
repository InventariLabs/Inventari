/**
 * Tells the browser's back button from the application's own `navigate(-1)`:
 * both arrive as the same POP, and only the first may be stopped.
 */
let pending = false;

interface NumericNavigation {
  navigate: (...args: never[]) => unknown;
}

export function markOwnPops<R extends NumericNavigation>(router: R): R {
  const navigate = router.navigate as (...args: unknown[]) => unknown;
  router.navigate = ((...args: unknown[]) => {
    if (typeof args[0] === "number") pending = true;
    return navigate(...args);
  }) as R["navigate"];
  return router;
}

/** Whether the POP at hand is the application's own; answers once. */
export function takeOwnPop(): boolean {
  const own = pending;
  pending = false;
  return own;
}
