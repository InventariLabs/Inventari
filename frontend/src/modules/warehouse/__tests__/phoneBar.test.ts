import { describe, expect, it } from "vitest";
import { Camera } from "lucide-react";
import { moduleRegistry } from "@/lib/moduleRegistry";
import "../module";
import "@/modules/inventory/module";
import warehouseEn from "../i18n/en.json";
import inventoryEn from "@/modules/inventory/i18n/en.json";
import warehousePl from "../i18n/pl.json";
import inventoryPl from "@/modules/inventory/i18n/pl.json";
import warehouseDe from "../i18n/de.json";
import inventoryDe from "@/modules/inventory/i18n/de.json";
import warehouseFr from "../i18n/fr.json";
import inventoryFr from "@/modules/inventory/i18n/fr.json";
import warehouseEs from "../i18n/es.json";
import inventoryEs from "@/modules/inventory/i18n/es.json";
import warehousePt from "../i18n/pt.json";
import inventoryPt from "@/modules/inventory/i18n/pt.json";

const items = moduleRegistry.getModule("warehouse")?.moduleNav?.items ?? [];
const byOrder = (a: (typeof items)[number], b: (typeof items)[number]) =>
  (a.order ?? 100) - (b.order ?? 100);
const byMobileOrder = (a: (typeof items)[number], b: (typeof items)[number]) =>
  (a.mobileOrder ?? a.order ?? 100) - (b.mobileOrder ?? b.order ?? 100);

// The module menu is the things the warehouse's day is made of. A phone
// keeps the three it works from in the bottom bar; configuration and the
// desk's board sit behind it / wait for a wider screen.
describe("the warehouse module's navigation", () => {
  it("has Start, Board, History, My requests, Places, Codes and labels and Configuration on a desktop, in that order", () => {
    expect(
      items
        .filter((item) => item.showOnDesktop !== false)
        .sort(byOrder)
        .map((item) => item.path),
    ).toEqual([
      "/warehouse/todo",
      "/warehouse/board",
      "/warehouse/history",
      "/warehouse/requests",
      "/inventory/locations",
      "/warehouse/location-settings",
      "/warehouse/settings",
    ]);
  });

  it("puts Start, Scan and History in a phone's bottom bar", () => {
    expect(
      items
        .filter((item) => item.showOnMobile !== false && item.mobileBar)
        .sort(byMobileOrder)
        .map((item) => item.path),
    ).toEqual(["/warehouse/todo", "/warehouse/scan", "/warehouse/history"]);
  });

  it("keeps My requests, Places, the shelf codes and Configuration in the phone's module menu and the board off it", () => {
    const more = items
      .filter((item) => item.showOnMobile !== false && !item.mobileBar)
      .sort(byMobileOrder)
      .map((item) => item.path);
    expect(more).toEqual([
      "/warehouse/requests",
      "/inventory/locations",
      "/warehouse/location-settings",
      "/warehouse/settings",
    ]);
    expect(
      items.find((item) => item.path === "/warehouse/board")?.showOnMobile,
    ).toBe(false);
    expect(
      items.find((item) => item.path === "/inventory/locations")?.labelKey,
    ).toBe("inventory:nav.storages");
  });

  it("shows Places once in focus mode, where the kept core nav already offers it", () => {
    const warehouse = moduleRegistry.getModule("warehouse")!;
    const shellItems = moduleRegistry.getShellNavItems(warehouse, "warehouse");
    const places = shellItems.filter(
      (item) => item.labelKey === "inventory:nav.storages",
    );
    expect(places).toHaveLength(1);
    expect(places[0].path).toBe("/inventory/locations");

    const desktopPlaces = shellItems
      .filter((item) => item.showOnDesktop !== false)
      .filter((item) => item.labelKey === "inventory:nav.storages");
    expect(desktopPlaces).toHaveLength(1);
    const morePlaces = shellItems
      .filter((item) => item.showOnMobile !== false && !item.mobileBar)
      .filter((item) => item.labelKey === "inventory:nav.storages");
    expect(morePlaces).toHaveLength(1);
  });

  it("counts the approvals waiting on Start, where they are tasks", () => {
    const start = items.find((item) => item.path === "/warehouse/todo");
    expect(start?.Badge).toBeDefined();
    expect(
      items.find((item) => item.path === "/warehouse/approvals"),
    ).toBeUndefined();
  });
});

// Five of the bar's tabs are links inside Start, History and Configuration.
// A bookmark to any of the nine addresses the bar linked to still opens a screen.
describe("the addresses the nine-tab bar linked to", () => {
  const routes = new Set(
    (moduleRegistry.getModule("warehouse")?.routes ?? []).map((r) => r.path),
  );

  it.each([
    "/warehouse",
    "/warehouse/todo",
    "/warehouse/approvals",
    "/warehouse/register",
    "/warehouse/scan",
    "/warehouse/templates",
    "/warehouse/putaway-rules",
    "/warehouse/periods",
    "/warehouse/settings",
  ])("%s still has a route", (path) => {
    expect(routes.has(path)).toBe(true);
  });
});

// A one-module Warehouse phone keeps the inventory's own Scan tab beside the
// warehouse's: two tabs reading "Scan", one for documents and one for
// products. Every language labels the document one by what it scans.
describe("the two scan tabs of a one-module phone", () => {
  const warehouse = {
    en: warehouseEn,
    pl: warehousePl,
    de: warehouseDe,
    fr: warehouseFr,
    es: warehouseEs,
    pt: warehousePt,
  };
  const inventory = {
    en: inventoryEn,
    pl: inventoryPl,
    de: inventoryDe,
    fr: inventoryFr,
    es: inventoryEs,
    pt: inventoryPt,
  };

  it("draws the document scan unlike the camera of the product scan", () => {
    const tab = items.find((item) => item.path === "/warehouse/scan");
    expect(tab?.icon).not.toBe(Camera);
    expect(tab?.mobileLabelKey).toBe("warehouse:navigation.scanShort");
  });

  // Six tabs share 390 px, which leaves each about ten characters.
  it.each(Object.keys(warehouse) as (keyof typeof warehouse)[])(
    "%s: the document scan tab's phone label fits its place",
    (language) => {
      const label = warehouse[language].navigation.scanShort;
      expect(label.length).toBeLessThanOrEqual(10);
      expect(label).not.toBe(inventory[language].nav.scan);
    },
  );

  it.each(Object.keys(warehouse) as (keyof typeof warehouse)[])(
    "%s: the document scan tab is not labelled like the product scan tab",
    (language) => {
      expect(warehouse[language].navigation.scan).not.toBe(
        inventory[language].nav.scan,
      );
    },
  );
});
