/**
 * A write goes under a key of its own; only a lost answer lends its key to
 * the same request sent again.
 *
 * The server answers a key it has seen with the first answer, so a key
 * shared by two intents swallows the second (two scans of two units), and a
 * retry under a new key writes twice. These tests read the header as the
 * server would.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { forgetLostAnswers, writeOnce } from "./idempotency";
import { itemsApi } from "./items";
import { labelsApi } from "./labels";

/** Answers the route, or drops the connection while `lost` says so. */
function route(path: string, lost: { now: boolean } = { now: false }) {
  const keys: (string | null)[] = [];
  server.use(
    http.all(`*/api/v1${path}`, ({ request }) => {
      keys.push(request.headers.get("Idempotency-Key"));
      return lost.now ? HttpResponse.error() : HttpResponse.json({ id: "i1" });
    }),
  );
  return keys;
}

afterEach(() => {
  forgetLostAnswers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("writeOnce", () => {
  it("sends every write under a new key, identical ones and ones still on their way included", async () => {
    const keys = route("/categories");

    await Promise.all([
      writeOnce.post("/categories", { code: "A" }),
      writeOnce.post("/categories", { code: "A" }),
    ]);
    await writeOnce.post("/categories", { code: "A" });

    expect(keys).toHaveLength(3);
    expect(keys.every((key) => key && key.length >= 8)).toBe(true);
    expect(new Set(keys).size).toBe(3);
  });

  it("writes on a page served over plain http, which has no randomUUID", async () => {
    const keys = route("/categories");
    vi.stubGlobal("crypto", {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    });

    await writeOnce.post("/categories", { code: "A" });

    expect(keys).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/)]);
  });

  it("sends the same request again under the key whose answer was lost", async () => {
    const lost = { now: true };
    const keys = route("/categories", lost);

    await expect(
      writeOnce.post("/categories", { code: "A" }),
    ).rejects.toThrow();
    lost.now = false;
    await writeOnce.post("/categories", { code: "A" });
    await writeOnce.post("/categories", { code: "A" });

    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("gives another request a new key even while a lost one waits", async () => {
    const lost = { now: true };
    const keys = route("/categories", lost);

    await expect(
      writeOnce.post("/categories", { code: "A" }),
    ).rejects.toThrow();
    lost.now = false;
    await writeOnce.post("/categories", { code: "B" });
    await writeOnce.post("/categories", { code: "A" }, { confirm: true });

    expect(new Set(keys).size).toBe(3);
  });

  it("retires the key on any answer, a refusal included", async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post("*/api/v1/categories", ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        return HttpResponse.json({ detail: "no" }, { status: 400 });
      }),
    );

    await expect(
      writeOnce.post("/categories", { code: "A" }),
    ).rejects.toThrow();
    await expect(
      writeOnce.post("/categories", { code: "A" }),
    ).rejects.toThrow();

    expect(keys[1]).not.toBe(keys[0]);
  });

  it("lets a lost key go after a few minutes, long before the server forgets it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const lost = { now: true };
    const keys = route("/categories", lost);

    await expect(
      writeOnce.post("/categories", { code: "A" }),
    ).rejects.toThrow();
    lost.now = false;
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    await writeOnce.post("/categories", { code: "A" });

    expect(keys[1]).not.toBe(keys[0]);
  });

  it("forgets the lost keys when the session ends", async () => {
    const lost = { now: true };
    const keys = route("/categories", lost);

    await expect(
      writeOnce.post("/categories", { code: "A" }),
    ).rejects.toThrow();
    forgetLostAnswers();
    lost.now = false;
    await writeOnce.post("/categories", { code: "A" });

    expect(keys[1]).not.toBe(keys[0]);
  });
});

describe("the item writes that change stock", () => {
  it.each([
    [
      "create",
      "/items",
      () => itemsApi.create({ name: "Cable", location_id: "s1" }),
    ],
    ["add", "/items/i1/add", () => itemsApi.addQuantity("i1")],
    ["consume", "/items/i1/consume", () => itemsApi.consume("i1")],
    ["discard", "/items/i1/discard", () => itemsApi.discard("i1")],
    ["move", "/items/i1/move", () => itemsApi.move("i1", "s2")],
    [
      "use partially",
      "/items/i1/use-partially",
      () => itemsApi.openPartly("i1", { left: 0.5 }),
    ],
    [
      "add from a scan",
      "/labels/scan/AB12/assign",
      () =>
        labelsApi.assign("AB12", {
          name: "Cable",
          location_id: "s1",
        } as Parameters<typeof labelsApi.assign>[1]),
    ],
  ])("%s sends a key of its own each time", async (_name, path, write) => {
    const keys = route(path);

    await write();
    await write();

    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBeTruthy();
    expect(keys[1]).not.toBe(keys[0]);
  });
});
