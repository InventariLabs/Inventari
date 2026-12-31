// @vitest-environment node
/**
 * What must hold: every browser run ends with the number of tests that passed
 * only on a retry, zero included, and names each of them — in the output and,
 * on CI, in the job's summary.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import config from "../playwright.config";
import RetriedTestsReporter from "./retried-tests-reporter.mjs";

const test = (title, outcome, attempts = 1) => ({
  outcome: () => outcome,
  titlePath: () => ["", "chromium", "items.spec.ts", "Items", title],
  location: { file: "/app/tests/e2e/items.spec.ts", line: 12 },
  results: Array.from({ length: attempts }),
});

let folder;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = undefined;
});

/** What the reporter prints for a run of `tests`. */
function report(tests) {
  const printed = vi.spyOn(console, "log").mockImplementation(() => {});
  const reporter = new RetriedTestsReporter();
  reporter.onBegin({}, { allTests: () => tests });
  reporter.onEnd();
  return printed.mock.calls.map(([text]) => text).join("\n");
}

describe("retried-tests-reporter", () => {
  it("counts and names the tests that passed only on a retry", () => {
    vi.stubEnv("GITHUB_STEP_SUMMARY", "");
    const output = report([
      test("opens the list", "expected"),
      test("saves a product", "flaky", 2),
      test("deletes a product", "unexpected", 2),
      test("exports", "skipped"),
    ]);

    expect(output).toBe(
      [
        "Passed only on a retry: 1",
        "  [chromium] › items.spec.ts:12 › Items › saves a product (attempt 2)",
      ].join("\n"),
    );
  });

  it("says zero when every test passed at once", () => {
    vi.stubEnv("GITHUB_STEP_SUMMARY", "");

    expect(report([test("opens the list", "expected")])).toBe(
      "Passed only on a retry: 0",
    );
  });

  it("adds the count and the names to the CI job's summary", () => {
    folder = mkdtempSync(join(tmpdir(), "retried-"));
    const summary = join(folder, "summary.md");
    vi.stubEnv("GITHUB_STEP_SUMMARY", summary);

    report([test("saves a product", "flaky", 3)]);

    expect(readFileSync(summary, "utf8")).toBe(
      [
        "### Browser tests passed only on a retry: 1",
        "",
        "- `[chromium] › items.spec.ts:12 › Items › saves a product (attempt 3)`",
        "",
      ].join("\n"),
    );
  });

  it("stays quiet when the run never began", () => {
    const printed = vi.spyOn(console, "log").mockImplementation(() => {});

    new RetriedTestsReporter().onEnd();

    expect(printed).not.toHaveBeenCalled();
  });

  it("is one of the reporters the config gives every run", () => {
    expect(config.reporter.map(([name]) => name)).toContain(
      "./scripts/retried-tests-reporter.mjs",
    );
  });
});
