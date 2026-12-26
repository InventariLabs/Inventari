const NAVIGATION_FAILURE = /Execution context was destroyed/;
const DROPPED_LOAD = /net::ERR_/;
const ERROR_PAGE = "chrome-error:";
const ERROR_PAGE_TIMEOUT = 5_000;

/**
 * Run `action`, and when the browser drops its page load, throw only after the
 * browser's error page is in place. Playwright reports the drop before Chromium
 * opens that page, and a navigation started in between is interrupted by it.
 */
async function withErrorPageSettled(page, action) {
  let arrived;
  const errorPage = new Promise((resolve) => {
    arrived = resolve;
  });
  const onNavigated = (frame) => {
    if (frame === page.mainFrame() && frame.url().startsWith(ERROR_PAGE)) {
      arrived();
    }
  };
  page.on("framenavigated", onNavigated);
  try {
    return await action();
  } catch (error) {
    if (DROPPED_LOAD.test(String(error))) {
      // An aborted load opens no error page, so the wait has an end.
      const timer = setTimeout(arrived, ERROR_PAGE_TIMEOUT);
      await errorPage;
      clearTimeout(timer);
      await page
        .waitForLoadState("load", { timeout: ERROR_PAGE_TIMEOUT })
        .catch(() => {});
    }
    throw error;
  } finally {
    page.off("framenavigated", onNavigated);
  }
}

/**
 * Retry one browser visit without hiding a failure that persists.
 *
 * A document reload destroys the context of an evaluation in flight. Wait for
 * the page that stays and restart the whole visit instead of reloading over
 * that navigation. One recovery is allowed within three visits in total;
 * ordinary failures keep their two-attempt budget and every final failure
 * still reaches the caller. Each failure is printed, because the last one may
 * not show what started it.
 */
export async function visitWithRetry(worker, job, visit) {
  const { page } = worker;
  let failure;
  let ordinaryFailures = 0;
  let navigationRecoveryUsed = false;
  while (ordinaryFailures < 2) {
    try {
      return await withErrorPageSettled(page, () => visit(worker, job));
    } catch (error) {
      failure = error;
      console.warn(
        `check:layout: a visit to ${job.screen ?? job} failed: ${error}`,
      );
      if (!navigationRecoveryUsed && NAVIGATION_FAILURE.test(String(error))) {
        navigationRecoveryUsed = true;
        await page.waitForLoadState();
        continue;
      }
      ordinaryFailures += 1;
      // A host network change aborts requests in flight; take it again.
      await withErrorPageSettled(page, () => page.reload()).catch(() => {});
    }
  }
  throw failure;
}
