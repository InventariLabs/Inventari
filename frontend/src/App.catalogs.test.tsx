import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/test/mocks/server";
import { nextTurn } from "@/test/time";

/**
 * Which translations a page asks for before it renders.
 *
 * A page reached without an account reads the core's alone; the signed-in
 * application waits for every module's. Both run under the app's own i18n
 * configuration, on an i18next instance of their own: the rest of the suite
 * shares one that `test/mocks/i18n` has filled with every catalog.
 */
const CORE = Object.keys(import.meta.glob("./i18n/locales/en/*.json"))
  .map((path) => path.match(/(\w+)\.json$/)![1])
  .sort();

const WAREHOUSE = "./modules/warehouse/i18n/en.json";

/** The application, started as `main.tsx` starts it. */
async function start() {
  const config = await import("./i18n/config");
  const arrived: string[] = [];
  config.onCatalogLoaded((_language, namespace) => arrived.push(namespace));
  const i18n = await config.initI18n();
  return { i18n, arrived, served: config.servedNamespaces() };
}

async function renderApp(path: string, signedIn: boolean) {
  const { useAuthStore } = await import("./store/authStore");
  useAuthStore.setState({
    user: signedIn
      ? {
          id: "1",
          full_name: "Test User",
          email: "test@example.com",
          preferred_language: "en",
          role: "admin",
          is_active: true,
          is_superuser: false,
          is_blocked: false,
          permissions: [],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }
      : null,
    isAuthenticated: signedIn,
    isLoading: false,
    authUnavailable: false,
    checkAuth: vi.fn(),
  });
  const { ModulesProvider } = await import("./contexts/ModulesContext");
  const { default: App } = await import("./App");
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ModulesProvider>
        <App initialEntries={[path]} />
      </ModulesProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetModules();
  vi.doUnmock("./i18n/config");
  vi.doMock("i18next", async (importOriginal) => {
    const actual = await importOriginal<typeof import("i18next")>();
    return { ...actual, default: actual.default.createInstance() };
  });
  window.localStorage.setItem("i18nextLng", "en");
  server.use(
    http.get("*/api/v1/auth/init-status", () =>
      HttpResponse.json({ is_initialized: true }),
    ),
    http.post("*/api/v1/auth/password-reset/check", () =>
      HttpResponse.json({}),
    ),
    // A spent invitation: the page that answers it is the join page itself,
    // where a live one moves on to registration.
    http.get("*/public/invitation/*", () =>
      HttpResponse.json({ detail: "Not found" }, { status: 404 }),
    ),
    http.get("*/api/v1/modules/my", () => HttpResponse.json(["core"])),
    http.get("*/api/v1/about", () =>
      HttpResponse.json({ version: "1.0.0", source_code_url: null }),
    ),
  );
});

afterEach(() => {
  vi.doUnmock("i18next");
  vi.doUnmock(WAREHOUSE);
  window.localStorage.removeItem("i18nextLng");
});

describe("a page reached without an account", () => {
  it.each([
    ["/login", "auth:login.title"],
    ["/register", "auth:requestAccess"],
    ["/join?code=ABC123", "common:settings.organization.linkNotFound"],
    ["/join/ABC123", "common:settings.organization.linkNotFound"],
    ["/forgot-password", "auth:reset.title"],
    ["/reset-password/a-token", "auth:reset.title"],
  ])("renders %s from the core's translations alone", async (path, key) => {
    const { i18n, arrived } = await start();
    const text = i18n.t(key);
    expect(i18n.exists(key)).toBe(true);

    await renderApp(path, false);

    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    await act(() => nextTurn(2));
    // A namespace a component asked for is added to this list as it asks,
    // whether or not the file has arrived yet.
    expect([...(i18n.options.ns as string[])].sort()).toEqual(CORE);
    expect([...arrived].sort()).toEqual(CORE);
  });
});

describe("the signed-in application", () => {
  it("renders only once every module's translations have arrived", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.doMock(WAREHOUSE, async (importOriginal) => {
      await held;
      return importOriginal();
    });
    const { i18n, served } = await start();

    const page = i18n.t("common:settings.about.free_software");

    await renderApp("/settings/about", true);
    // Everything but the held catalog is in by now, the module list included.
    await waitFor(() =>
      expect(i18n.hasResourceBundle("en", "webhooks")).toBe(true),
    );
    await act(() => nextTurn(5));
    expect(screen.queryByText(page)).not.toBeInTheDocument();

    release();

    expect(await screen.findByText(page)).toBeInTheDocument();
    expect(
      [...served].filter((ns) => !i18n.hasResourceBundle("en", ns)),
    ).toEqual([]);
  });

  it("says part of it did not load when a module's translations did not", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.doMock(WAREHOUSE, () => {
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    await start();

    await renderApp("/settings/about", true);

    expect(
      await screen.findByText("Part of the application did not load"),
    ).toBeInTheDocument();
  });
});

describe("the attestation link", () => {
  afterEach(() => {
    window.location.pathname = "/";
  });

  it("renders from the core's translations and the equipment module's", async () => {
    const { i18n } = await start();
    window.location.pathname = "/public/attestation/a-token";
    const { default: Root } = await import("./Root");

    render(<Root />);

    // The tree is not drawn before its catalog is in.
    await waitFor(() =>
      expect(document.title).toContain(
        i18n.t("equipment:attestation.public.pageTitle"),
      ),
    );
    expect(i18n.exists("equipment:attestation.public.pageTitle")).toBe(true);
    expect([...(i18n.options.ns as string[])].sort()).toEqual(
      [...CORE, "equipment"].sort(),
    );
  });
});
