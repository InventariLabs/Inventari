import { describe, expect, it } from "vitest";
import "@/modules/warehouse/module";
import { findActiveNavItem, moduleRegistry } from "@/lib/moduleRegistry";

describe("the warehouse module bar on screens that have no tab of their own", () => {
  const nav = moduleRegistry.getModuleNav("warehouse");
  const active = (pathname: string) =>
    findActiveNavItem(pathname, nav?.items ?? [], nav?.basePath)?.path;

  it.each([
    "/warehouse/all",
    "/warehouse/periods",
    "/warehouse/cost-variances",
    "/warehouse/register",
  ])("underlines the history tab on %s", (pathname) => {
    expect(active(pathname)).toBe("/warehouse/history");
  });

  it.each(["/warehouse/occupancy", "/warehouse/occupancy/shelf-1"])(
    "underlines the configuration tab on %s",
    (pathname) => {
      expect(active(pathname)).toBe("/warehouse/settings");
    },
  );
});
