// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { unregisterLeftoverServiceWorkers } from "./serviceWorkerCleanup";

describe("unregisterLeftoverServiceWorkers", () => {
  it("unregisters every registration an earlier build left at this origin", async () => {
    const first = vi.fn().mockResolvedValue(true);
    const second = vi.fn().mockResolvedValue(true);

    unregisterLeftoverServiceWorkers({
      getRegistrations: async () => [
        { unregister: first },
        { unregister: second },
      ],
    });

    await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    expect(first).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the origin holds no registration", async () => {
    const getRegistrations = vi.fn().mockResolvedValue([]);

    unregisterLeftoverServiceWorkers({ getRegistrations });

    await vi.waitFor(() => expect(getRegistrations).toHaveBeenCalledTimes(1));
  });
});
