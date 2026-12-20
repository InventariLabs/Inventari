import { describe, expect, it } from "vitest";

import { moduleRegistry } from "@/lib/moduleRegistry";
import "../module";

describe("rentals navigation", () => {
  const items = moduleRegistry.getModuleNav("rentals")?.items ?? [];

  it("puts the module's views in the shell's module bar", () => {
    // One item would leave the bar's height reserved and empty above the title.
    expect(items.map((item) => item.path)).toEqual([
      "/rentals",
      "/rentals/calendar",
      "/rentals/bookings",
      "/rentals/kits",
      "/rentals/blocks",
      "/rentals/settings",
    ]);
  });

  it("leaves a phone's bottom bar to the pages' own row of views", () => {
    expect(
      items.filter((item) => item.showOnMobile !== false).map((i) => i.path),
    ).toEqual(["/rentals"]);
  });
});
