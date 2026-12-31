// @vitest-environment node
/**
 * Vite reads `vite.config.js` before `vite.config.ts`, so a compiled copy left
 * beside the source silently replaces it in dev, in the tests and in the
 * production build.
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";

const FRONTEND = join(import.meta.dirname, "..");

describe("the Vite config", () => {
  it("has no compiled copy beside it", () => {
    expect(existsSync(join(FRONTEND, "vite.config.ts"))).toBe(true);
    expect(existsSync(join(FRONTEND, "vite.config.js"))).toBe(false);
  });
});
