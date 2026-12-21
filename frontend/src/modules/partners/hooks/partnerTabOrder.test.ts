import { describe, expect, it } from "vitest";

import { moduleRegistry } from "@/lib/moduleRegistry";

// Registering every real module, the same way App.tsx does.
import.meta.glob("../../*/module.ts", { eager: true });

describe("the partner page's tabs", () => {
  it("each have a place of their own, so they never swap between loads", () => {
    const priorities = moduleRegistry
      .getAllRegisteredModules()
      .flatMap((name) => moduleRegistry.getModule(name)?.slots ?? [])
      .filter((contribution) => contribution.slot === "partner_tab")
      .map((contribution) => contribution.priority);

    expect(priorities.length).toBeGreaterThan(1);
    expect(new Set(priorities).size).toBe(priorities.length);
  });
});
