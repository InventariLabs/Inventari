import { describe, expect, it } from "vitest";

import { moduleRegistry } from "@/lib/moduleRegistry";
import "../module";

describe("sales navigation", () => {
  const items = moduleRegistry.getModuleNav("sales")?.items ?? [];

  it("puts the four views in the shell's module bar", () => {
    expect(items.map((item) => item.path)).toEqual([
      "/sales",
      "/sales/orders",
      "/sales/prices",
      "/sales/import",
    ]);
  });

  it("leaves a phone's bottom bar to the pages' own row of views", () => {
    expect(
      items.filter((item) => item.showOnMobile !== false).map((i) => i.path),
    ).toEqual(["/sales"]);
  });

  it("adds a tab to the partner page for those who may read sales", () => {
    const tab = moduleRegistry
      .getSlotContributions("partner_tab", ["sales"])
      .find((c) => c.tab?.key === "sales")?.tab;
    expect(tab).toMatchObject({
      label: "sales:navigation.title",
      permission: "sales:read",
    });
  });
});
