const NAVIGATION_FAILURE = /Execution context was destroyed/;

/**
 * Retry one browser visit without hiding a failure that persists.
 *
 * A document reload destroys the context of an evaluation in flight. Wait for
 * the page that stays and restart the whole visit instead of reloading over
 * that navigation. One recovery is allowed within three visits in total;
 * ordinary failures keep their two-attempt budget and every final failure
 * still reaches the caller.
 */
export async function visitWithRetry(worker, job, visit) {
  let failure;
  let ordinaryFailures = 0;
  let navigationRecoveryUsed = false;
  while (ordinaryFailures < 2) {
    try {
      return await visit(worker, job);
    } catch (error) {
      failure = error;
      if (!navigationRecoveryUsed && NAVIGATION_FAILURE.test(String(error))) {
        navigationRecoveryUsed = true;
        await worker.page.waitForLoadState();
        continue;
      }
      ordinaryFailures += 1;
      // A host network change aborts requests in flight; take it again.
      await worker.page.reload().catch(() => {});
    }
  }
  throw failure;
}
