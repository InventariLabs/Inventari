import { describe, expect, it } from "vitest";
import "@/modules/inventory/module";
import { findActiveNavItem, moduleRegistry } from "@/lib/moduleRegistry";

describe("the inventory module bar on the batch screens", () => {
  it.each(["/inventory/lots", "/inventory/lots/abc"])(
    "underlines the stock tab on %s, not the overview",
    (pathname) => {
      const nav = moduleRegistry.getModuleNav("inventory");

      expect(
        findActiveNavItem(pathname, nav?.items ?? [], nav?.basePath)?.path,
      ).toBe("/inventory/stock");
    },
  );
});
