/**
 * A picked day reaches the journal and the movement ledger as the whole of the
 * reader's day: the server compares instants, and a bare date reads there as
 * midnight UTC.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { auditLogApi } from "./auditLog";
import { stockMovesApi } from "./stockMoves";

const originalTZ = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "Europe/Warsaw";
});
afterEach(() => {
  process.env.TZ = originalTZ;
});

const readers = [
  { path: "/audit-log", read: auditLogApi.list },
  { path: "/stock-moves", read: stockMovesApi.list },
  { path: "/stock-moves/export/xlsx", read: stockMovesApi.exportXlsx },
];

describe.each(readers)("the days asked of $path", ({ path, read }) => {
  async function asked(filters: { since?: string; until?: string }) {
    let params = new URLSearchParams();
    server.use(
      http.get(`*/api/v1${path}`, ({ request }) => {
        params = new URL(request.url).searchParams;
        return HttpResponse.json({ items: [] });
      }),
    );
    await read(filters);
    return params;
  }

  it("run from the first day's midnight to the last day's end", async () => {
    // One day, 23 hours long: the clocks go forward in it.
    const params = await asked({ since: "2026-03-29", until: "2026-03-29" });

    expect(params.get("since")).toBe("2026-03-28T23:00:00.000Z");
    expect(params.get("until")).toBe("2026-03-29T21:59:59.999Z");
  });

  it("leave out an end that was not picked", async () => {
    const params = await asked({ until: "2026-06-30" });

    expect(params.has("since")).toBe(false);
    expect(params.get("until")).toBe("2026-06-30T21:59:59.999Z");
  });
});
