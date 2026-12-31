// @vitest-environment node
/**
 * A gate nobody can make fail is a gate nobody can trust.
 *
 * Each case below plants one shape of the class `lint-i18n-raw` exists for —
 * the three that were once its declared blind spots (a JSX text node, a label
 * literal in an option table, English glued onto a `t()` inside a template)
 * and one that was never in doubt (a bare toast argument). The negative cases
 * beside them are the boundaries: the tree is full of names and symbols that
 * are the same in every language, and a rule that flags `Inventari` or a URL
 * is a rule that gets switched off the first week it is red.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectFiles, findViolations } from "./lint-i18n-raw.mjs";

const component = (text) => [{ path: "src/pages/Planted.tsx", text }];
const module_ = (text) => [{ path: "src/pages/Planted.ts", text }];

describe("lint-i18n-raw", () => {
  it("flags a JSX text node written in prose", () => {
    const findings = findViolations(
      component(`export const A = () => <span>Active list</span>;`),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("Active list");
  });

  it("flags a single word a reader still has to read", () => {
    const findings = findViolations(
      component(`export const A = () => <span>Yes</span>;`),
    );
    expect(findings).toHaveLength(1);
  });

  it("leaves a product name, a unit and an entity alone", () => {
    expect(
      findViolations(
        component(
          `export const A = () => (
             <p>Inventari &middot; <span>kcal</span> <span>Open Food Facts</span></p>
           );`,
        ),
      ),
    ).toHaveLength(0);
  });

  it("flags a label literal in a module-scope table of options", () => {
    const findings = findViolations(
      component(
        `const PRESETS = [{ name: "Small (38x15)", width: 38, height: 15 }] as const;`,
      ),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("Small (38x15)");
  });

  it("flags an option label with prose on both sides of a slash", () => {
    const findings = findViolations(
      component(
        `const UNITS = [{ label: "Kilograms / litres", value: "kg" }];`,
      ),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("Kilograms / litres");
  });

  it("flags a raw error fallback shown as a toast", () => {
    const findings = findViolations(
      component(
        `const useThing = () => useAppMutation(fn, invalidate, { errorFallback: "Failed to switch workspace mode" });`,
      ),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("Failed to switch workspace mode");
  });

  it("leaves a third-party service descriptor alone — its name is its own", () => {
    expect(
      findViolations(
        component(
          `const PROVIDERS = [{ id: "openai", name: "OpenAI", docsUrl: "https://example.test" }];`,
        ),
      ),
    ).toHaveLength(0);
  });

  it("leaves a technical identifier in a label field alone", () => {
    expect(
      findViolations(component(`const A = [{ name: "announcements" }];`)),
    ).toHaveLength(0);
  });

  it("flags English glued onto a t() interpolation", () => {
    const findings = findViolations(
      module_(`const m = (t, q) => \`\${t("items:consumed")} (\${q} left)\`;`),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("left)");
  });

  it("leaves a URL built around a t() interpolation alone", () => {
    expect(
      findViolations(
        module_("const u = (t, host) => `${t('items:proto')}//${host}/api`;"),
      ),
    ).toHaveLength(0);
  });

  it("still flags a bare string passed to a toast", () => {
    const findings = findViolations(
      component(`toast.success("Saved the thing");`),
    );
    expect(findings).toHaveLength(1);
  });

  it("flags a single-quoted string passed to a toast", () => {
    const findings = findViolations(
      component(`toast.error('Could not save the thing');`),
    );
    expect(findings).toHaveLength(1);
  });

  it("flags a toast sentence that contains a slash", () => {
    const findings = findViolations(
      component(`toast.error("Could not read the file and/or folder");`),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("and/or");
  });

  it("flags a toast sentence that contains an @", () => {
    const findings = findViolations(
      component(`toast.error("Ask the admin @ the front desk");`),
    );
    expect(findings).toHaveLength(1);
  });

  it("flags a dialog sentence that contains a slash", () => {
    const findings = findViolations(
      component(`window.confirm("Delete the file and/or folder?");`),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("and/or");
  });

  it("flags a bare string in a title attribute a reader hovers", () => {
    const findings = findViolations(
      component(`export const A = () => <span title="Open settings" />;`),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("Open settings");
  });

  it("flags a prose template in a text attribute", () => {
    const findings = findViolations(
      component(
        "export const A = ({ n }: { n: number }) => <span title={`${n} items`} />;",
      ),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("items");
  });

  it("flags short attribute text a reader still reads", () => {
    const findings = findViolations(
      component(`export const A = () => <button aria-label="Go up" />;`),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("Go up");
  });

  it("flags English beside a slash in a template attribute", () => {
    const findings = findViolations(
      component(
        "export const A = ({ a, b }: { a: number; b: number }) => <span title={`${a}/${b} items used`} />;",
      ),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("items used");
  });

  it("flags each raw branch of a conditional text attribute", () => {
    const findings = findViolations(
      component(
        `export const A = ({ c }: { c: boolean }) => <button aria-label={c ? "Expand" : "Collapse"} />;`,
      ),
    );
    expect(findings).toHaveLength(2);
    expect(findings.join("\n")).toContain("Expand");
    expect(findings.join("\n")).toContain("Collapse");
  });

  it("flags raw fallback branches after ?? and ||", () => {
    const findings = findViolations(
      component(
        `export const A = ({ a, b }: { a?: string; b?: string }) => (
           <>
             <span title={a ?? "Untitled item"} />
             <span title={b || "No title"} />
           </>
         );`,
      ),
    );
    expect(findings).toHaveLength(2);
    expect(findings.join("\n")).toContain("Untitled item");
    expect(findings.join("\n")).toContain("No title");
  });

  it("leaves an e-mail example and a model id alone", () => {
    expect(
      findViolations(
        component(
          `export const A = () => (
             <>
               <span title="name@example.com" />
               <span title="google/gemini-2.0-flash-001" />
             </>
           );`,
        ),
      ),
    ).toHaveLength(0);
  });

  it("leaves a language-neutral title and a translated title alone", () => {
    expect(
      findViolations(
        component(
          `export const A = ({ t }: { t: (k: string) => string }) => (
             <>
               <span title="SKU" />
               <span title={t("items:itemSku")} />
               <span title="https://example.test" />
             </>
           );`,
        ),
      ),
    ).toHaveLength(0);
  });

  it("reads option tables outside src/modules too", () => {
    const findings = findViolations([
      {
        path: "src/lib/Plant.ts",
        text: `export const OPTIONS = [{ label: "Small (38x15)", width: 1 }];`,
      },
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("Small (38x15)");
  });

  it("collects sources outside the screen folders it used to scan", () => {
    const root = mkdtempSync(join(tmpdir(), "lint-i18n-raw-"));
    try {
      mkdirSync(join(root, "src/lib"), { recursive: true });
      mkdirSync(join(root, "src/hooks"), { recursive: true });
      writeFileSync(join(root, "src/lib/Plant.ts"), "export const A = 1;");
      writeFileSync(join(root, "src/hooks/usePlant.ts"), "export const B = 1;");

      const paths = collectFiles(root).map((file) => file.path);

      expect(paths).toContain(join("src", "lib", "Plant.ts"));
      expect(paths).toContain(join("src", "hooks", "usePlant.ts"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not read a test file's English as shipped UI", () => {
    expect(
      findViolations([
        {
          path: "src/pages/Planted.test.tsx",
          text: `expect(screen.getByText("Active list")).toBeTruthy();`,
        },
      ]),
    ).toHaveLength(0);
  });
});

describe("lint-i18n-raw: the fallback of extractApiError", () => {
  it("flags a sentence written out as the fallback", () => {
    const findings = findViolations(
      module_(
        `export const f = (e) => toast.error(extractApiError(e, "Failed to move item"));`,
      ),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("Failed to move item");
  });

  it("leaves a translated or an empty fallback alone", () => {
    expect(
      findViolations(
        module_(
          `export const f = (e) => [extractApiError(e, t("items.failed")), extractApiError(e, "")];`,
        ),
      ),
    ).toHaveLength(0);
  });
});
