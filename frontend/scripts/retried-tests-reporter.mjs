/**
 * A Playwright reporter that says which tests passed only on a retry.
 *
 * A run retries a failed test, so a flaky pass ends as green as a clean one.
 * This ends every run with the count, zero included, and the tests by name,
 * so a number that grows is seen. On CI it adds them to the job's summary.
 */
import { appendFileSync } from "node:fs";
import { basename } from "node:path";

/** `[project] › file:line › describe › title (attempt n)` */
function name(test) {
  // The root suite, the project, the file, then the describes and the title.
  const [, project, , ...titles] = test.titlePath();
  const place = `${basename(test.location.file)}:${test.location.line}`;
  return `[${project}] › ${place} › ${titles.join(" › ")} (attempt ${test.results.length})`;
}

export default class RetriedTestsReporter {
  onBegin(_config, suite) {
    this.suite = suite;
  }

  onEnd() {
    if (!this.suite) return;
    const retried = this.suite
      .allTests()
      .filter((test) => test.outcome() === "flaky")
      .map(name);
    console.log(
      [
        `Passed only on a retry: ${retried.length}`,
        ...retried.map((line) => `  ${line}`),
      ].join("\n"),
    );
    const summary = process.env.GITHUB_STEP_SUMMARY;
    if (!summary) return;
    appendFileSync(
      summary,
      [
        `### Browser tests passed only on a retry: ${retried.length}`,
        "",
        ...retried.map((line) => `- \`${line}\``),
        "",
      ].join("\n"),
    );
  }

  // The list or CI reporter beside this one is the run's progress output.
  printsToStdio() {
    return false;
  }
}
