import { resolve } from "node:path";
import loadConfig from "tailwindcss/loadConfig";
import resolveConfig from "tailwindcss/resolveConfig";
import { describe, expect, it } from "vitest";
import { moduleRegistry } from "@/lib/moduleRegistry";

import.meta.glob("/src/modules/*/module.ts", { eager: true });

// The modules of this repository that the store offers; a module from outside is
// not listed, and may leave its colour out.
const catalog = Object.values(
  import.meta.glob("/scripts/module-catalog.json", {
    eager: true,
    import: "default",
  }),
)[0] as string[];

const backgrounds = resolveConfig(
  loadConfig(resolve(process.cwd(), "tailwind.config.js")),
).theme.backgroundColor as unknown as Record<string, unknown>;

/** Whether `bg-<name>-<shade>` paints a colour of the theme. */
function paints(className: string) {
  const [, name, shade] = /^bg-(.+)-([a-z0-9]+)$/.exec(className) ?? [];
  const ramp = backgrounds[name] as Record<string, unknown> | undefined;
  return typeof ramp?.[shade] === "string";
}

describe("a module's colour", () => {
  // Without one the square takes the primary colour, and so does a misspelt
  // class: neither is visible as an error on the screen.
  it.each(catalog)("is named by %s", (name) => {
    const color = moduleRegistry.getModule(name)?.launcher?.color;
    expect(color).toBeDefined();
    expect(paints(color!), color).toBe(true);
  });

  it("puts no tile on the start screen for a module that only has settings", () => {
    expect(
      moduleRegistry.getModulesWithLauncher(["stats", "webhooks"]),
    ).toEqual([]);
  });
});
