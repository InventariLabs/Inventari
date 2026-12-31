// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const config = readFileSync(
  resolve(import.meta.dirname, "../nginx.conf"),
  "utf8",
);

/** Each `location` block: what it matches and the directives inside. */
const locations = [
  ...config.matchAll(/^ *location ([^{]+) \{\n(.*?)^ {4}\}/gms),
].map(([, match, body]) => ({ match: match.trim(), body }));

describe("how long a browser keeps a file without asking again", () => {
  it("is for good only under /assets/, where a name carries a content hash", () => {
    const forever = locations.filter(({ body }) => body.includes("immutable"));

    expect(forever.map(({ match }) => match)).toEqual(["^~ /assets/"]);
  });

  it("is not at all for a picture or a font under a fixed name", () => {
    const fixed = locations.filter(({ match }) => match.startsWith("~* \\.("));

    expect(fixed).toHaveLength(1);
    expect(fixed[0].body).toContain("expires -1;");
  });
});
