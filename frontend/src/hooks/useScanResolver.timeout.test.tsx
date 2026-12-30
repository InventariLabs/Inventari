/**
 * Codes are looked up one at a time, so a lookup that is never answered would
 * hold every scan behind it.
 */
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { describe, expect, it, vi } from "vitest";
import { useScanResolver } from "@/hooks/useScanResolver";
import { REQUEST_TIMEOUT_MS } from "@/lib/api/timeouts";
import { server } from "@/test/mocks/server";
import { deafToTheFirst } from "@/test/deafServer";
import { until } from "@/test/time";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }),
}));

describe("useScanResolver on a connection that went quiet", () => {
  it("says the server cannot be reached and looks up the next code", async () => {
    server.use(
      http.get("*/api/v1/labels/scan/:code", ({ params }) =>
        HttpResponse.json({
          status: "storage_context",
          label_code: params.code,
        }),
      ),
    );
    const { sent, runOutOfTime } = deafToTheFirst((config) =>
      String(config.url).includes("/labels/"),
    );
    const handle = vi.fn().mockReturnValue(true);
    const { result } = renderHook(() => useScanResolver({ handle }), {
      wrapper: MemoryRouter,
    });

    act(() => {
      void result.current.resolve("LOC-1");
      void result.current.resolve("LOC-2");
    });
    await until(() => sent.length > 0);
    expect(sent).toHaveLength(1);
    expect(sent[0].timeout).toBe(REQUEST_TIMEOUT_MS);

    act(runOutOfTime);
    await until(() => handle.mock.calls.length === 1);

    expect(handle.mock.calls[0][1]).toBe("LOC-2");
    expect(toast.error).toHaveBeenCalledWith(
      "Cannot reach the server",
      expect.anything(),
    );
  });
});
