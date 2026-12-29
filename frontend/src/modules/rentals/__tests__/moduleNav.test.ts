import { describe, expect, it } from "vitest";

import { moduleRegistry } from "@/lib/moduleRegistry";
import "../module";

describe("rentals navigation", () => {
  const items = moduleRegistry.getModuleNav("rentals")?.items ?? [];

  it("puts the module's views in the shell's module bar", () => {
    // One item would leave the bar's height reserved and empty above the title.
    expect(items.map((item) => item.path)).toEqual([
      "/rentals",
      "/rentals/requests",
      "/rentals/calendar",
      "/rentals/bookings",
      "/rentals/kits",
      "/rentals/blocks",
      "/rentals/settings",
    ]);
  });

  it("shows four views in a phone's bottom bar and the rest under More", () => {
    const onPhone = items.filter((item) => item.showOnMobile !== false);
    expect(onPhone).toHaveLength(items.length);
    expect(onPhone.filter((item) => item.mobileBar).map((i) => i.path)).toEqual(
      [
        "/rentals",
        "/rentals/requests",
        "/rentals/calendar",
        "/rentals/bookings",
      ],
    );
  });
});
