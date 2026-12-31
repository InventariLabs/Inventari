import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it, expect } from "vitest";

/**
 * A file picker worn by a label stays in the tab order.
 *
 * A label takes no focus of its own, so the input inside it is the only thing
 * Tab can land on. `display: none` — the `hidden` class — takes it out of the
 * order and leaves the picker to the mouse alone. `sr-only` keeps it there, and
 * `has-[:focus-visible]` on the label draws the ring where the eye is.
 *
 * A hidden input that a button opens through a ref is another thing: the button
 * is what takes the focus.
 */
const SRC = join(process.cwd(), "src");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith(".tsx") && !full.endsWith(".test.tsx"))
      out.push(full);
  }
  return out;
}

const labelledFileInputs = (text: string) =>
  [...text.matchAll(/<[Ll]abel\b[\s\S]*?<\/[Ll]abel>/g)].flatMap((label) =>
    [...label[0].matchAll(/<input\b[\s\S]*?\/>/g)]
      .map((input) => input[0])
      .filter((input) => input.includes('type="file"')),
  );

const isOutOfTabOrder = (input: string) =>
  /className="(?:[^"]*\s)?hidden(?:\s[^"]*)?"|\shidden[\s=/]/.test(input);

describe("a file picker worn by a label is reached by Tab", () => {
  it("hides no input inside a label from the keyboard", () => {
    const found: string[] = [];
    const offenders: string[] = [];

    for (const file of walk(SRC)) {
      for (const input of labelledFileInputs(readFileSync(file, "utf8"))) {
        const name = relative(SRC, file);
        found.push(name);
        if (isOutOfTabOrder(input)) offenders.push(name);
      }
    }

    // The pattern still finds the pickers it is about.
    expect(found).toContain("modules/inventory/components/items/PhotoTile.tsx");
    expect(found).toContain(
      "modules/warehouse/components/DocumentImportModal.tsx",
    );
    expect(offenders).toEqual([]);
  });
});
