/**
 * A refusal written for a reader arrives in the language the app
 * is read in. The authenticated client adds Accept-Language in its request
 * interceptor — but the silent refresh deliberately bypasses that
 * interceptor (it must not re-enter the 401 machinery), and its refusal
 * (expired session, revoked refresh token) surfaces in the toasts of the
 * requests it was queueing. So the refresh call has to carry the header by
 * hand; this pins it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import i18next from "i18next";
import { toast, type ToastT } from "sonner";
import { server } from "@/test/mocks/server";
import { apiErrorStatus, extractApiError } from "@/lib/errors";
import { takeUnsavedNote } from "@/lib/signInAgain";
import { useFormGuardStore } from "@/store/formGuardStore";
import { api, tokenStore } from "./client";
import { nextTurn } from "@/test/time";

describe("the silent refresh speaks the app's language", () => {
  it("carries Accept-Language on the refresh call it makes after a 401", async () => {
    await i18next.changeLanguage("pl");
    let refreshLanguage: string | null = null;
    server.use(
      http.get("*/api/v1/categories", () =>
        HttpResponse.json(
          { detail: { message: "stale token" } },
          {
            status: 401,
          },
        ),
      ),
      http.post("*/api/v1/auth/refresh", ({ request }) => {
        refreshLanguage = request.headers.get("Accept-Language");
        return HttpResponse.json({ access_token: "fresh-token" });
      }),
    );
    tokenStore.set("expired-token");

    // First GET answers 401 → silent refresh fires → the retry answers 401
    // again and the guarded _retry stops the loop: the call rejects, the
    // refresh has already been observed.
    await api.get("/categories").catch(() => undefined);

    expect(refreshLanguage).toBe("pl");
    tokenStore.clear();
    await i18next.changeLanguage("en");
  });
});

describe("a refused sign-in is not a session to refresh", () => {
  it("does not fire the silent refresh for a 401 on /auth/login", async () => {
    let refreshes = 0;
    server.use(
      http.post("*/api/v1/auth/login", () =>
        HttpResponse.json({ detail: "invalid credentials" }, { status: 401 }),
      ),
      http.post("*/api/v1/auth/refresh", () => {
        refreshes += 1;
        return HttpResponse.json({ access_token: "fresh-token" });
      }),
    );

    const status = await api.post("/auth/login", {}).then(
      () => "resolved",
      (e: unknown) => apiErrorStatus(e),
    );

    // The form's own 401 reaches the form, and no probe is triggered: it would
    // double the failed requests and replace the sentence.
    expect(status).toBe(401);
    expect(refreshes).toBe(0);
  });
});

describe("a refresh that answers 204 has no session to give", () => {
  it("clears the token and ends the session", async () => {
    const dispatchSpy = vi.spyOn(window, "dispatchEvent");
    server.use(
      http.get("*/api/v1/categories", () =>
        HttpResponse.json({ detail: "stale token" }, { status: 401 }),
      ),
      http.post(
        "*/api/v1/auth/refresh",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    tokenStore.set("expired-token");

    await api.get("/categories").catch(() => undefined);

    expect(tokenStore.get()).toBeNull();
    expect(dispatchSpy.mock.calls.some(([e]) => e.type === "auth:logout")).toBe(
      true,
    );
    dispatchSpy.mockRestore();
  });
});

describe("a silent refresh that never got an answer is an outage, not a logout", () => {
  it("keeps the token when the refresh call dies unanswered", async () => {
    const dispatchSpy = vi.spyOn(window, "dispatchEvent");
    server.use(
      http.get("*/api/v1/categories", () =>
        HttpResponse.json({ detail: "stale token" }, { status: 401 }),
      ),
      http.post("*/api/v1/auth/refresh", () => HttpResponse.error()),
    );
    tokenStore.set("token-that-may-still-be-good");

    await api.get("/categories").catch(() => undefined);

    // The server never answered the refresh: the credential may still be
    // good the moment it returns, so the session is not torn down.
    expect(tokenStore.get()).toBe("token-that-may-still-be-good");
    expect(dispatchSpy.mock.calls.some(([e]) => e.type === "auth:logout")).toBe(
      false,
    );
    dispatchSpy.mockRestore();
  });

  it("the server's own refusal still ends the session", async () => {
    const dispatchSpy = vi.spyOn(window, "dispatchEvent");
    server.use(
      http.get("*/api/v1/categories", () =>
        HttpResponse.json({ detail: "stale token" }, { status: 401 }),
      ),
      http.post("*/api/v1/auth/refresh", () =>
        HttpResponse.json({ detail: "revoked" }, { status: 400 }),
      ),
    );
    tokenStore.set("expired-token");

    await api.get("/categories").catch(() => undefined);

    expect(tokenStore.get()).toBeNull();
    expect(dispatchSpy.mock.calls.some(([e]) => e.type === "auth:logout")).toBe(
      true,
    );
    dispatchSpy.mockRestore();
  });
});

describe("a refresh failure that is the server's own error", () => {
  it.each([500, 502, 503])(
    "keeps the token when the refresh answers %i",
    async (status) => {
      const dispatchSpy = vi.spyOn(window, "dispatchEvent");
      server.use(
        http.get("*/api/v1/categories", () =>
          HttpResponse.json({ detail: "stale token" }, { status: 401 }),
        ),
        http.post(
          "*/api/v1/auth/refresh",
          () => new HttpResponse(null, { status }),
        ),
      );
      tokenStore.set("token-that-may-still-be-good");

      const rejected = await api.get("/categories").then(
        () => null,
        (e: unknown) => apiErrorStatus(e),
      );

      // The shapes an outage actually arrives in: the backend's own unhandled
      // error as 500, the proxy in front of it as 502/503 — the production
      // shape the no-response test above could not name. None of them is the
      // server saying the credential is bad, so the token stays.
      expect(rejected).toBe(status);
      expect(tokenStore.get()).toBe("token-that-may-still-be-good");
      expect(
        dispatchSpy.mock.calls.some(([e]) => e.type === "auth:logout"),
      ).toBe(false);
      tokenStore.clear();
      dispatchSpy.mockRestore();
    },
  );
});

describe("a 401 against a refresh that keeps failing", () => {
  it("makes one refresh attempt per request and coalesces a burst", async () => {
    let refreshes = 0;
    let asks = 0;
    // The refresh answers only once all three requests have reached the
    // server, as they do on a real network where the burst is in flight
    // together. Without the wait, how many requests the mock server has seen
    // by the time the refresh fails is a matter of microtask ordering inside
    // the interceptor, and the test would measure that instead of the client.
    let burstArrived!: () => void;
    const allArrived = new Promise<void>((resolve) => {
      burstArrived = resolve;
    });
    server.use(
      http.get("*/api/v1/categories", () => {
        asks += 1;
        if (asks === 3) burstArrived();
        return HttpResponse.json({ detail: "stale token" }, { status: 401 });
      }),
      http.post("*/api/v1/auth/refresh", async () => {
        refreshes += 1;
        if (refreshes === 1) await allArrived;
        return new HttpResponse(null, { status: 503 });
      }),
    );
    tokenStore.set("stale-token");

    const burst = await Promise.all(
      ["a", "b", "c"].map(() =>
        api.get("/categories").then(
          () => "resolved",
          (e: unknown) => apiErrorStatus(e),
        ),
      ),
    );

    // Three requests arriving together wait on the one refresh already in
    // flight — the failure is asked about once for the whole burst.
    expect(burst).toEqual([503, 503, 503]);
    expect(refreshes).toBe(1);
    expect(asks).toBe(3);

    // The next request does probe again — but once: `_retry` guards each
    // request from re-entering the refresh it already asked for, and a request
    // that fails is not re-sent, so the probe rate is the app's request rate,
    // not a loop the client drives by itself. The token stays, because the
    // 503 never answered the question.
    const next = await api.get("/categories").then(
      () => "resolved",
      (e: unknown) => apiErrorStatus(e),
    );
    expect(next).toBe(503);
    expect(refreshes).toBe(2);
    expect(asks).toBe(4);
    expect(tokenStore.get()).toBe("stale-token");
    tokenStore.clear();
  });
});

describe("a session that ended under a request says so", () => {
  const sentence = () => i18next.t("common:errors.sessionEnded");

  it.each([
    ["answers 204", () => new HttpResponse(null, { status: 204 })],
    [
      "is refused with 401",
      () => HttpResponse.json({ detail: "revoked" }, { status: 401 }),
    ],
  ])(
    "reads as the session's end, not a generic failure, when the refresh %s",
    async (_name, refreshAnswer) => {
      server.use(
        http.post("*/api/v1/categories", () =>
          HttpResponse.json({ detail: "stale token" }, { status: 401 }),
        ),
        http.post("*/api/v1/auth/refresh", refreshAnswer),
      );
      tokenStore.set("expired-token");

      const message = await api.post("/categories", {}).then(
        () => null,
        (e: unknown) => extractApiError(e, "Failed to add"),
      );

      expect(message).toBe(sentence());
      expect(message).not.toBe("Failed to add");
    },
  );

  it("does not tell a read that it saved nothing", async () => {
    server.use(
      http.get("*/api/v1/categories", () =>
        HttpResponse.json({ detail: "stale token" }, { status: 401 }),
      ),
      http.post("*/api/v1/categories", () =>
        HttpResponse.json({ detail: "stale token" }, { status: 401 }),
      ),
      http.post(
        "*/api/v1/auth/refresh",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    tokenStore.set("expired-token");

    const read = await api.get("/categories").then(
      () => null,
      (e: unknown) => extractApiError(e, "Failed to load"),
    );
    tokenStore.set("expired-token");
    const write = await api.post("/categories", {}).then(
      () => null,
      (e: unknown) => extractApiError(e, "Failed to add"),
    );

    expect(read).toBe(i18next.t("common:errors.sessionEndedRead"));
    expect(write).toBe(sentence());
    expect(read).not.toBe(write);
  });

  it("hands a request queued behind the refresh the session's end, not the refresh's raw refusal", async () => {
    server.use(
      http.get("*/api/v1/categories", () =>
        HttpResponse.json({ detail: "stale token" }, { status: 401 }),
      ),
      http.get("*/api/v1/partners", () =>
        HttpResponse.json({ detail: "stale token" }, { status: 401 }),
      ),
      http.post("*/api/v1/auth/refresh", async () => {
        // Long enough for the second request to be refused and queued.
        await nextTurn(10);
        return HttpResponse.json({ detail: "raw refusal" }, { status: 401 });
      }),
    );
    tokenStore.set("expired-token");

    const [first, queued] = await Promise.all(
      ["/categories", "/partners"].map((url) =>
        api.get(url).then(
          () => null,
          (e: unknown) => extractApiError(e, "Failed to load"),
        ),
      ),
    );

    expect(first).toBe(i18next.t("common:errors.sessionEndedRead"));
    expect(queued).toBe(i18next.t("common:errors.sessionEndedRead"));
  });

  it.each([
    ["answers 204", () => new HttpResponse(null, { status: 204 })],
    [
      "is refused with 401",
      () => HttpResponse.json({ detail: "revoked" }, { status: 401 }),
    ],
  ])(
    "announces the sign-out once when the refresh %s",
    async (_name, refreshAnswer) => {
      server.use(
        http.get("*/api/v1/categories", () =>
          HttpResponse.json({ detail: "stale token" }, { status: 401 }),
        ),
        http.post("*/api/v1/auth/refresh", refreshAnswer),
      );
      tokenStore.set("expired-token");
      let logouts = 0;
      const count = () => {
        logouts += 1;
      };
      window.addEventListener("auth:logout", count);
      try {
        await api.get("/categories").catch(() => null);
      } finally {
        window.removeEventListener("auth:logout", count);
      }

      expect(logouts).toBe(1);
      expect(tokenStore.get()).toBeNull();
    },
  );
});

describe("the sentence follows what the request was doing", () => {
  const refuse = () =>
    HttpResponse.json({ detail: "stale token" }, { status: 401 });
  const ended = () => new HttpResponse(null, { status: 204 });
  const readSentence = () => i18next.t("common:errors.sessionEndedRead");
  const writeSentence = () => i18next.t("common:errors.sessionEnded");
  const message = (run: Promise<unknown>) =>
    run.then(
      () => null,
      (e: unknown) => extractApiError(e, "Failed"),
    );

  it.each([
    "/printing/product-labels/png",
    "/printing/location-labels/png",
    "/warehouse/templates/preview",
    "/maker/production/orders/preview",
    "/warehouse/putaway/preview",
    "/recipes/import/preview",
    "/modules/focus/preview",
    "/vision/extract",
    "/vision/extract-nutrition",
    "/items/import/analyze",
    "/equipment/campaigns/scope-preview",
  ])("does not tell a POST to %s that it saved nothing", async (url) => {
    server.use(
      http.post(`*/api/v1${url}`, refuse),
      http.post("*/api/v1/auth/refresh", ended),
    );
    tokenStore.set("expired-token");

    expect(await message(api.post(url, {}))).toBe(readSentence());
  });

  it("lets a module declare its own POST read-only, whatever its path ends in", async () => {
    server.use(
      http.post("*/api/v1/categories", refuse),
      http.post("*/api/v1/partners", refuse),
      http.post("*/api/v1/auth/refresh", ended),
    );
    tokenStore.set("expired-token");

    expect(await message(api.post("/categories", {}, { readOnly: true }))).toBe(
      readSentence(),
    );
    // The declaration is the module's to make: without it the route is a write.
    expect(await message(api.post("/partners", {}))).toBe(writeSentence());
  });

  it("still tells a POST that saves, with a query string, that it did not", async () => {
    server.use(
      http.post("*/api/v1/items", refuse),
      http.post("*/api/v1/auth/refresh", ended),
    );
    tokenStore.set("expired-token");

    expect(await message(api.post("/items?dry=1", {}))).toBe(writeSentence());
  });

  it.each([
    ["a POST behind a GET", "get", "post"],
    ["a GET behind a POST", "post", "get"],
  ] as const)(
    "words %s by its own method, not by the request that started the refresh",
    async (_name, starter, queued) => {
      server.use(
        http.all("*/api/v1/categories", refuse),
        http.all("*/api/v1/partners", refuse),
        http.post("*/api/v1/auth/refresh", async () => {
          await nextTurn(10);
          return new HttpResponse(null, { status: 204 });
        }),
      );
      tokenStore.set("expired-token");

      const [first, second] = await Promise.all([
        message(api.request({ url: "/categories", method: starter })),
        message(api.request({ url: "/partners", method: queued })),
      ]);

      const sentence = (method: string) =>
        method === "get" ? readSentence() : writeSentence();
      expect(first).toBe(sentence(starter));
      expect(second).toBe(sentence(queued));
    },
  );

  it("announces the sign-out once for 401s that arrive after the refresh round closed", async () => {
    let refreshes = 0;
    server.use(
      http.all("*/api/v1/categories", refuse),
      http.post("*/api/v1/auth/refresh", () => {
        refreshes += 1;
        return ended();
      }),
    );
    tokenStore.set("expired-token");
    let logouts = 0;
    const count = () => {
      logouts += 1;
    };
    window.addEventListener("auth:logout", count);
    try {
      await message(api.get("/categories"));
      // Requests sent before the round ended, answered after it.
      const late = await Promise.all([
        message(api.get("/categories")),
        message(api.post("/categories", {})),
      ]);
      expect(late).toEqual([readSentence(), writeSentence()]);
    } finally {
      window.removeEventListener("auth:logout", count);
    }

    expect(refreshes).toBe(1);
    expect(logouts).toBe(1);
  });

  it("refreshes again once a new token has been issued", async () => {
    let refreshes = 0;
    server.use(
      http.all("*/api/v1/categories", refuse),
      http.post("*/api/v1/auth/refresh", () => {
        refreshes += 1;
        return ended();
      }),
    );
    tokenStore.set("expired-token");
    await message(api.get("/categories"));
    tokenStore.set("signed-in-again");
    await message(api.get("/categories"));

    expect(refreshes).toBe(2);
  });
});

describe("a read that meets the end of the session while a form holds unsaved work", () => {
  const refuse = () =>
    HttpResponse.json({ detail: "stale token" }, { status: 401 });
  const ended = () => new HttpResponse(null, { status: 204 });
  const message = (run: Promise<unknown>) =>
    run.then(
      () => null,
      (e: unknown) => extractApiError(e, "Failed"),
    );

  afterEach(() => useFormGuardStore.getState().setDirtyForm(null));

  it.each([
    ["a GET", () => api.get("/categories")],
    [
      "a read-only POST",
      () => api.post("/warehouse/import/analyze", {}, { readOnly: true }),
    ],
  ])("tells %s that the work on screen was not kept", async (_name, run) => {
    server.use(
      http.get("*/api/v1/categories", refuse),
      http.post("*/api/v1/warehouse/import/analyze", refuse),
      http.post("*/api/v1/auth/refresh", ended),
    );
    tokenStore.set("expired-token");
    useFormGuardStore.getState().setDirtyForm("Goods receipt");

    const sentence = await message(run());

    expect(sentence).toBe(i18next.t("common:errors.sessionEndedReadUnsaved"));
    expect(sentence).not.toBe(i18next.t("common:errors.sessionEndedRead"));
  });

  it("says it to a read answered after the sign-in took the form away", async () => {
    server.use(
      http.get("*/api/v1/categories", refuse),
      http.post("*/api/v1/auth/refresh", ended),
    );
    tokenStore.set("expired-token");
    useFormGuardStore.getState().setDirtyForm("Goods receipt");
    // The shell's listener signs out, and the redirect unmounts the form.
    const signOut = () => useFormGuardStore.getState().setDirtyForm(null);
    window.addEventListener("auth:logout", signOut, { once: true });
    await message(api.get("/categories"));

    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
    expect(await message(api.get("/categories"))).toBe(
      i18next.t("common:errors.sessionEndedReadUnsaved"),
    );

    // The next session starts with nothing lost.
    tokenStore.set("fresh-token");
    expect(await message(api.get("/categories"))).toBe(
      i18next.t("common:errors.sessionEndedRead"),
    );
  });

  it("keeps the plain sentence when nothing is unsaved", async () => {
    server.use(
      http.get("*/api/v1/categories", refuse),
      http.post("*/api/v1/auth/refresh", ended),
    );
    tokenStore.set("expired-token");

    expect(await message(api.get("/categories"))).toBe(
      i18next.t("common:errors.sessionEndedRead"),
    );
  });
});

describe("a session that owes the sign-in provider a new sign-in", () => {
  const owed = (startUrl?: string) =>
    http.post("*/api/v1/auth/refresh", () =>
      HttpResponse.json(
        {
          detail: {
            code: "SIGN_IN_AGAIN",
            message: "It is time to sign in again.",
            ...(startUrl && { start_url: startUrl }),
          },
        },
        { status: 401 },
      ),
    );
  const refuse = () =>
    HttpResponse.json({ detail: "stale token" }, { status: 401 });
  const replace = vi.fn();
  const signOut = vi.fn();

  beforeEach(() => {
    server.use(http.all("*/api/v1/categories", refuse));
    vi.stubGlobal("location", {
      ...window.location,
      pathname: "/inventory",
      search: "?page=2",
      hash: "",
      replace,
    });
    window.addEventListener("auth:logout", signOut);
    tokenStore.set("expired-token");
  });

  afterEach(() => {
    window.removeEventListener("auth:logout", signOut);
    useFormGuardStore.getState().setDirtyForm(null);
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    takeUnsavedNote();
  });

  it("goes to the provider and back to the page, without signing out", async () => {
    server.use(owed("/api/v1/auth/provider/start"));

    await api.get("/categories").catch(() => undefined);

    expect(replace).toHaveBeenCalledExactlyOnceWith(
      "/api/v1/auth/provider/start?next=%2Finventory%3Fpage%3D2",
    );
    // Signing out would unmount the screen, and its kept counts with it.
    expect(signOut).not.toHaveBeenCalled();
    // A read with nothing on screen loses nothing.
    expect(takeUnsavedNote()).toBe(false);
  });

  it("notes for the way back that a save was lost", async () => {
    server.use(owed("/api/v1/auth/provider/start"));

    await api.post("/categories", {}).catch(() => undefined);

    expect(takeUnsavedNote()).toBe(true);
    expect(takeUnsavedNote()).toBe(false);
  });

  it("leaves once, whatever is still answered on the way out", async () => {
    server.use(owed("/api/v1/auth/provider/start"));

    await api.get("/categories").catch(() => undefined);
    await api.get("/categories").catch(() => undefined);

    expect(replace).toHaveBeenCalledOnce();
  });

  it("signs out where the provider's button is hidden", async () => {
    server.use(owed());

    await api.post("/categories", {}).catch(() => undefined);

    expect(replace).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledOnce();
    expect(takeUnsavedNote()).toBe(false);
  });
});

describe("a page holding unsaved work when the provider is owed a sign-in", () => {
  const START = "/api/v1/auth/provider/start";
  const tokenOf = (sub: string, issue = 1) =>
    `h.${btoa(JSON.stringify({ sub, issue }))}.s`;
  const replace = vi.fn();
  const signOut = vi.fn();
  /** What the server answers a refresh with, changed as the story goes. */
  let answer: () => Response;
  let refreshes = 0;
  /** The bodies saved, each under the account that saved it. */
  let saved: unknown[] = [];

  const owed = () =>
    HttpResponse.json(
      {
        detail: { code: "SIGN_IN_AGAIN", message: "Again.", start_url: START },
      },
      { status: 401 },
    );
  const signedIn = (sub: string) => () =>
    HttpResponse.json({ access_token: tokenOf(sub, 2) });
  const save = () =>
    api.post("/categories", { name: "Flour" }).then(
      () => null,
      (e: unknown) => extractApiError(e, "Failed"),
    );
  const read = () => api.get("/categories").catch(() => undefined);
  const notSavedYet = () => i18next.t("common:errors.sessionEndedHeld");
  const messages = () =>
    toast.getToasts().filter((shown) => !("dismiss" in shown)) as (ToastT & {
      title: string;
    })[];
  const offerTitle = () => i18next.t("common:errors.signInBesideTitle");
  /** The newest message, which covers the rest, once it is the offer. */
  const offerOnTop = () =>
    vi.waitFor(() => {
      expect(messages().at(-1)?.title).toBe(offerTitle());
      return messages().at(-1)!;
    });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    refreshes = 0;
    saved = [];
    answer = owed;
    server.use(
      http.all("*/api/v1/categories", async ({ request }) => {
        const bearer = request.headers.get("Authorization");
        if (!bearer || bearer === `Bearer ${tokenOf("anna")}`) {
          return HttpResponse.json({ detail: "stale token" }, { status: 401 });
        }
        if (request.method === "POST") {
          saved.push([bearer, await request.json()]);
        }
        return HttpResponse.json({});
      }),
      http.post("*/api/v1/auth/refresh", () => {
        refreshes += 1;
        return answer();
      }),
    );
    vi.stubGlobal("location", { ...window.location, replace });
    window.addEventListener("auth:logout", signOut);
    tokenStore.set(tokenOf("anna"));
    useFormGuardStore.getState().setDirtyForm("New product");
  });

  afterEach(() => {
    window.removeEventListener("auth:logout", signOut);
    useFormGuardStore.getState().setDirtyForm(null);
    tokenStore.clear();
    toast.dismiss();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("stays, and offers the sign-in in a new tab for as long as it takes", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);

    expect(await save()).toBe(notSavedYet());

    expect(replace).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    // Nothing was lost, so no later page may say that it was.
    expect(takeUnsavedNote()).toBe(false);
    const shown = await offerOnTop();
    expect(shown.duration).toBe(Infinity);
    const press = { preventDefault: vi.fn() };
    (shown.action as { onClick: (event: unknown) => void }).onClick(press);
    expect(open).toHaveBeenCalledExactlyOnceWith(START, "_blank", "noopener");
    expect(press.preventDefault).toHaveBeenCalledOnce();
  });

  it("saves the form once somebody has signed in beside it", async () => {
    await save();
    await offerOnTop();
    // Pressed again too early: the offer comes back over the save's message.
    expect(await save()).toBe(notSavedYet());
    toast.error(notSavedYet());
    await offerOnTop();
    expect(messages().map((shown) => shown.title)).toEqual([
      notSavedYet(),
      offerTitle(),
    ]);

    answer = signedIn("anna");
    expect(await save()).toBeNull();

    expect(saved).toEqual([
      [`Bearer ${tokenOf("anna", 2)}`, { name: "Flour" }],
    ]);
    expect(messages().map((shown) => shown.title)).toEqual([notSavedYet()]);
  });

  it("does not save the form in the name of somebody else", async () => {
    await save();
    answer = signedIn("bob");

    expect(await save()).toBe(notSavedYet());

    expect(saved).toEqual([]);
    expect(tokenStore.get()).toBeNull();
    // Signing out here would end the session Bob has just opened.
    expect(signOut).not.toHaveBeenCalled();
    await offerOnTop();
  });

  it("goes to the provider once the form has been given up", async () => {
    await save();
    useFormGuardStore.getState().setDirtyForm(null);

    await read();
    await read();

    expect(replace).toHaveBeenCalledOnce();
  });

  it("asks for a read only now and then, and for a save every time", async () => {
    await read();
    await read();
    expect(refreshes).toBe(1);

    await save();
    expect(refreshes).toBe(2);

    vi.setSystemTime(Date.now() + 10_000);
    answer = signedIn("anna");
    await read();
    expect(refreshes).toBe(3);
    expect(tokenStore.get()).toBe(tokenOf("anna", 2));
  });

  it("keeps the form when the server refuses the pace of the asking", async () => {
    await save();
    answer = () => HttpResponse.json({ detail: "Slow down." }, { status: 429 });

    await save();

    expect(signOut).not.toHaveBeenCalled();
    answer = signedIn("anna");
    expect(await save()).toBeNull();
  });
});
