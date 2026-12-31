// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newUuid } from "./uuid";

/** What a page opened over plain http has of `crypto`. */
function overPlainHttp() {
  const { getRandomValues } = crypto;
  vi.stubGlobal("crypto", {
    getRandomValues: getRandomValues.bind(crypto),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("newUuid", () => {
  it("makes a version 4 UUID where crypto.randomUUID does not exist", () => {
    overPlainHttp();

    const first = newUuid();

    expect(first).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(newUuid()).not.toBe(first);
  });

  it("is the only way the application makes one", () => {
    const src = resolve(process.cwd(), "src");
    const callers = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\./.test(path))
      .filter((path) =>
        /crypto\s*\.\s*randomUUID\s*\(/.test(
          readFileSync(join(src, path), "utf8"),
        ),
      );

    expect(callers).toEqual([]);
  });
});
