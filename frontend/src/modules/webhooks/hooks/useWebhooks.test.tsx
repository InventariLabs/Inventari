import React from "react";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  useWebhooks,
  useCreateWebhook,
  useDeleteWebhook,
  useTestWebhook,
  useUpdateWebhook,
  useWebhookAvailableEvents,
  useWebhookDeliveries,
} from "./useWebhooks";
import i18n from "i18next";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import * as modulesCtx from "@/contexts/ModulesContext";
import { useToggleModule } from "@/modules/settings/hooks/useModules";
import { onePage } from "@/test/mocks/page";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

beforeEach(() => {
  vi.spyOn(modulesCtx, "useModules").mockReturnValue({
    enabledModules: ["webhooks"],
    isModuleEnabled: (name: string) => name === "webhooks",
    isLoading: false,
    refreshModules: vi.fn(),
    focusModule: null,
    hiddenModules: [],
  });
});

const mockWebhook = {
  id: "wh1",
  url: "https://example.com/hook",
  events: ["item.created"],
  is_active: true,
  created_at: new Date().toISOString(),
};

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>{children}</BrowserRouter>
    </QueryClientProvider>
  );
};

/** The application's own query defaults: a fresh answer stays fresh for five
 * minutes, and no window-focus refetch pulls it forward. The suite's
 * QueryClient mock zeroes staleTime and gcTime to keep tests isolated, so
 * they are restored here for a test about a cached answer. */
const createStaleWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setDefaultOptions({
    queries: { retry: false, staleTime: 5 * 60 * 1000, gcTime: 5 * 60 * 1000 },
    mutations: { retry: false },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>{children}</BrowserRouter>
    </QueryClientProvider>
  );
};

describe("useWebhooks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    server.use(
      http.get("/api/v1/webhooks/endpoints", () =>
        HttpResponse.json(onePage([mockWebhook])),
      ),
    );
  });

  it("returns webhook list on success", async () => {
    const { result } = renderHook(() => useWebhooks(), {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0].url).toBe("https://example.com/hook");
  });

  it("returns error on API failure", async () => {
    server.use(
      http.get("/api/v1/webhooks/endpoints", () =>
        HttpResponse.json({ detail: "Unauthorized" }, { status: 401 }),
      ),
    );
    const { result } = renderHook(() => useWebhooks(), {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it("asks the server again when the page is reopened", async () => {
    let asked = 0;
    server.use(
      http.get("/api/v1/webhooks/endpoints", () => {
        asked += 1;
        return HttpResponse.json(onePage([mockWebhook]));
      }),
    );
    const wrapper = createStaleWrapper();
    const first = renderHook(() => useWebhooks(), { wrapper });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    first.unmount();

    renderHook(() => useWebhooks(), { wrapper });
    await waitFor(() => expect(asked).toBe(2));
  });
});

describe("useWebhookAvailableEvents", () => {
  it("asks again in the new language when the reader switches it", async () => {
    // The sentences are composed on the server in the request's language.
    // The key had no language and the answer stayed fresh for the session,
    // so switching the header PL→EN and reopening the form within it kept
    // the Polish sentence beside English labels — the base form translated
    // per render, and this is the regression that made the catalog's text
    // stop following the header.
    const asked: string[] = [];
    server.use(
      http.get("/api/v1/webhooks/events", ({ request }) => {
        const language = request.headers.get("Accept-Language") ?? "en";
        asked.push(language);
        return HttpResponse.json([
          {
            event_type: "category.created",
            description: language.startsWith("pl")
              ? "Kategoria została utworzona"
              : "A category was created",
            available: true,
            source_module: null,
          },
        ]);
      }),
    );

    const wrapper = createStaleWrapper();
    const { result } = renderHook(() => useWebhookAvailableEvents(), {
      wrapper,
    });
    await waitFor(() =>
      expect(result.current.data?.[0].description).toBe(
        "A category was created",
      ),
    );

    await act(async () => {
      await i18n.changeLanguage("pl");
    });
    try {
      await waitFor(() =>
        expect(result.current.data?.[0].description).toBe(
          "Kategoria została utworzona",
        ),
      );
      expect(asked).toHaveLength(2);
    } finally {
      await act(async () => {
        await i18n.changeLanguage("en");
      });
    }
  });

  it("asks again after a module is switched off, so a form reopened in the same session marks its events", async () => {
    // Which events can fire follows the enabled modules, and the catalogue
    // answers for the whole session (`staleTime: Infinity`). The module
    // toggle invalidated the module list alone, so the Add webhook form
    // reopened after switching Warehouse off still offered `document.*` as
    // available, and only a reload said the event needs that module.
    let calls = 0;
    server.use(
      http.get("/api/v1/webhooks/events", () => {
        calls += 1;
        return HttpResponse.json([
          {
            event_type: "document.created",
            description: "A document was created",
            source_module: "warehouse",
            available: calls === 1,
          },
        ]);
      }),
      http.post("/api/v1/modules/toggle", () =>
        HttpResponse.json({ enabled: false }),
      ),
    );

    const wrapper = createStaleWrapper();
    const open = renderHook(() => useWebhookAvailableEvents(), { wrapper });
    await waitFor(() =>
      expect(open.result.current.data?.[0].available).toBe(true),
    );
    open.unmount();

    // The switch sits on another screen: the form is closed while it flips,
    // and reopened afterwards.
    const toggle = renderHook(() => useToggleModule(), { wrapper });
    await act(async () => {
      await toggle.result.current.mutateAsync({
        moduleName: "warehouse",
        enabled: false,
      });
    });

    const reopened = renderHook(() => useWebhookAvailableEvents(), { wrapper });
    await waitFor(() =>
      expect(reopened.result.current.data?.[0].available).toBe(false),
    );
    expect(calls).toBe(2);
  });
});

describe("useWebhookDeliveries", () => {
  it("asks the server again each time the log opens, not once per five minutes", async () => {
    let calls = 0;
    server.use(
      http.get("/api/v1/webhooks/endpoints/wh1/deliveries", () => {
        calls += 1;
        return HttpResponse.json({
          items: [
            {
              id: `d-${calls}`,
              event_type: calls === 1 ? "item.updated" : "webhook.test",
              payload_json: {},
              status_code: 500,
              response_body: null,
              error_message: "boom",
              attempt_number: 1,
              delivery_status: "failed",
              created_at: "2026-08-20T20:34:11Z",
            },
          ],
          next_cursor: null,
          has_more: false,
        });
      }),
    );

    const wrapper = createStaleWrapper();
    const first = renderHook(() => useWebhookDeliveries("wh1"), { wrapper });
    await waitFor(() =>
      expect(first.result.current.data?.items[0].event_type).toBe(
        "item.updated",
      ),
    );
    first.unmount();

    // The reader closes the log, a test delivery lands, and the log opens
    // again — the second open is a new question to the server.
    const second = renderHook(() => useWebhookDeliveries("wh1"), { wrapper });
    await waitFor(() =>
      expect(second.result.current.data?.items[0].event_type).toBe(
        "webhook.test",
      ),
    );
    expect(calls).toBe(2);
  });
});

describe("useCreateWebhook", () => {
  beforeEach(() => {
    server.use(
      http.post("/api/v1/webhooks/endpoints", async ({ request }) => {
        const data = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "wh-new", ...data }, { status: 201 });
      }),
      http.get("/api/v1/webhooks/endpoints", () =>
        HttpResponse.json(onePage([mockWebhook])),
      ),
    );
  });

  it("creates a webhook successfully", async () => {
    const { result } = renderHook(() => useCreateWebhook(), {
      wrapper: createWrapper(),
    });
    act(() =>
      result.current.mutate({
        name: "Test Hook",
        url: "https://new.example.com/hook",
        event_types: ["item.created"],
        is_active: true,
      }),
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("fails on validation error", async () => {
    server.use(
      http.post("/api/v1/webhooks/endpoints", () =>
        HttpResponse.json({ detail: "Invalid URL" }, { status: 422 }),
      ),
    );
    const { result } = renderHook(() => useCreateWebhook(), {
      wrapper: createWrapper(),
    });
    act(() =>
      result.current.mutate({
        name: "Bad Hook",
        url: "not-a-url",
        event_types: [],
        is_active: false,
      }),
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe("useDeleteWebhook", () => {
  beforeEach(() => {
    server.use(
      http.delete(
        "/api/v1/webhooks/endpoints/:id",
        () => new HttpResponse(null, { status: 204 }),
      ),
      http.get("/api/v1/webhooks/endpoints", () =>
        HttpResponse.json(onePage([])),
      ),
    );
  });

  it("deletes a webhook successfully", async () => {
    const { result } = renderHook(() => useDeleteWebhook(), {
      wrapper: createWrapper(),
    });
    act(() => result.current.mutate("wh1"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });
});

describe("useTestWebhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refreshes the endpoint the test just changed", async () => {
    // A test *is* a delivery: it moves `last_status_code` and
    // `consecutive_failures`. The hook passed an empty invalidation, so after
    // four failing tests the card still showed "never" and a green dot.
    let listCalls = 0;
    server.use(
      http.get("/api/v1/webhooks/endpoints", () => {
        listCalls += 1;
        return HttpResponse.json(onePage([{ ...mockWebhook }]));
      }),
      http.post("/api/v1/webhooks/endpoints/:id/test", () =>
        HttpResponse.json({
          success: false,
          status_code: 405,
          error: "Method Not Allowed",
          delivery_id: "d-1",
        }),
      ),
    );

    const wrapper = createWrapper();
    const list = renderHook(() => useWebhooks(), { wrapper });
    await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
    const callsBeforeTest = listCalls;

    const test = renderHook(() => useTestWebhook(), { wrapper });
    await act(async () => {
      await test.result.current.mutateAsync("wh1");
    });

    await waitFor(() => expect(listCalls).toBeGreaterThan(callsBeforeTest));
  });
});

describe("useUpdateWebhook", () => {
  it("puts the changes on the endpoint that was edited and refreshes the list, so the card shows the new name", async () => {
    let listCalls = 0;
    let put: { path: string; body: unknown } | null = null;
    server.use(
      http.get("/api/v1/webhooks/endpoints", () => {
        listCalls += 1;
        return HttpResponse.json(onePage([mockWebhook]));
      }),
      http.put("/api/v1/webhooks/endpoints/:id", async ({ request }) => {
        put = {
          path: new URL(request.url).pathname,
          body: await request.json(),
        };
        return HttpResponse.json({ ...mockWebhook, name: "Renamed" });
      }),
    );

    const wrapper = createWrapper();
    const list = renderHook(() => useWebhooks(), { wrapper });
    await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
    const callsBefore = listCalls;

    const update = renderHook(() => useUpdateWebhook(), { wrapper });
    await act(async () => {
      await update.result.current.mutateAsync({
        id: "wh1",
        data: { name: "Renamed" },
      });
    });

    expect(put).toEqual({
      path: "/api/v1/webhooks/endpoints/wh1",
      body: { name: "Renamed" },
    });
    await waitFor(() => expect(listCalls).toBeGreaterThan(callsBefore));
  });
});
