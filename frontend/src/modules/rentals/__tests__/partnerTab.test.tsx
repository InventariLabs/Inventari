import { describe, expect, it } from "vitest";

import { moduleRegistry } from "@/lib/moduleRegistry";

import "../module";

describe("the rentals partner tab", () => {
  it("puts the partner's rentals on the partner page", () => {
    const contributions = moduleRegistry.getSlotContributions("partner_tab", [
      "rentals",
    ]);

    expect(
      contributions.find((c) => c.tab?.key === "rentals")?.tab,
    ).toMatchObject({
      label: "rentals:navigation.title",
      permission: "rentals:read",
    });
  });
});
