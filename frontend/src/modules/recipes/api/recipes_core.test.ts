/**
 * A picking scan takes stock off the shelf, so it goes under a key of its
 * own: sent again after a lost answer it picks once, and the next scan of
 * the same thing is a new pick.
 */
import { describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { recipesApi } from "./recipes";

describe("recipesApi.scanPicking", () => {
  it("resends a scan whose answer was lost under its key, and keys the next one anew", async () => {
    const keys: (string | null)[] = [];
    let lost = true;
    server.use(
      http.post("*/api/v1/recipes/r1/picking/s1/scan", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        return lost
          ? HttpResponse.error()
          : HttpResponse.json({ status: "picked" });
      }),
    );
    const scan = () => recipesApi.scanPicking("r1", "s1", { barcode: "590" });

    await expect(scan()).rejects.toThrow();
    lost = false;
    await expect(scan()).resolves.toEqual({ status: "picked" });
    await scan();

    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });
});
