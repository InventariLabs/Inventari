import { describe, expect, it } from "vitest";
import { moduleRegistry } from "@/lib/moduleRegistry";
import "@/modules/maker/module";

/**
 * An owner looking for production's options opens the organization's
 * settings and its list of modules first. The options live in the module, and
 * that list leads to the same page under the module's own name.
 */
describe("production's settings in the organization settings", () => {
  it("are listed among the module settings under the module's name", () => {
    const sections = moduleRegistry.getSettingsSections(["maker"]);

    expect(sections).toMatchObject([
      { title: "maker:launcher.title", path: "modules/maker" },
    ]);
  });

  it("are offered only to an account that may change them", () => {
    const [section] = moduleRegistry.getSettingsSections(["maker"]);
    const tab = moduleRegistry
      .getModule("maker")
      ?.moduleNav?.items.find((item) => item.path === "/maker/settings");

    expect(section.permission).toBe("maker:manage");
    expect(tab?.permission).toBe("maker:manage");
  });
});
