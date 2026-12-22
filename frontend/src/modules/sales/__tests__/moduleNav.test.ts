import { describe, expect, it } from "vitest";

import { moduleRegistry } from "@/lib/moduleRegistry";
import "../module";

describe("sales navigation", () => {
  const items = moduleRegistry.getModuleNav("sales")?.items ?? [];

  it("puts its views in the shell's module bar", () => {
    expect(items.map((item) => item.path)).toEqual([
      "/sales",
      "/sales/orders",
      "/sales/prices",
      "/sales/report",
      "/sales/import",
    ]);
  });

  it("offers the margin report and the import only to who may use them", () => {
    expect(
      items
        .filter((item) => item.permission)
        .map((i) => [i.path, i.permission]),
    ).toEqual([
      ["/sales/report", "sales:margin"],
      ["/sales/import", "sales:write"],
    ]);
  });

  it("shows three views in a phone's bottom bar and the rest under More", () => {
    const onPhone = items.filter((item) => item.showOnMobile !== false);
    expect(onPhone).toHaveLength(items.length);
    expect(onPhone.filter((item) => item.mobileBar).map((i) => i.path)).toEqual(
      ["/sales", "/sales/orders", "/sales/prices"],
    );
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
