import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/test/mocks/server";
import { nextTurn } from "@/test/time";

/**
 * Which translations a page asks for before it renders.
 *
 * A sign-in page reads the core's first-paint namespaces alone; the signed-in
 * application waits for the rest of the core's and those of the modules
 * switched on. Both run under the
 * app's own i18n configuration, on an i18next instance of their own: the rest
 * of the suite shares one that `test/mocks/i18n` has filled with every catalog.
 */
const CORE = Object.keys(import.meta.glob("./i18n/locales/en/*.json"))
  .map((path) => path.match(/(\w+)\.json$/)![1])
  .sort();

/** What a page without an account may ask for of the core: a name more here is
 *  bytes on a phone. */
const SIGN_IN = ["auth", "categories", "common"];

const WAREHOUSE = "./modules/warehouse/i18n/en.json";
const WEBHOOKS = "./modules/webhooks/i18n/en.json";

/** What GET /modules/my answers; a test switches a module on by adding it. */
let switchedOn: string[] = [];

/** A catalog import that does not finish until `release` is called. */
function holdCatalog(path: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.doMock(path, async (importOriginal) => {
    await held;
    return importOriginal();
  });
  return () => release();
}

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
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <App initialEntries={[path]} />
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

beforeEach(() => {
  vi.resetModules();
  vi.doUnmock("./i18n/config");
  vi.doMock("i18next", async (importOriginal) => {
    const actual = await importOriginal<typeof import("i18next")>();
    return { ...actual, default: actual.default.createInstance() };
  });
  window.localStorage.setItem("i18nextLng", "en");
  switchedOn = ["core"];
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
    http.get("*/api/v1/modules/my", () => HttpResponse.json(switchedOn)),
    http.get("*/api/v1/about", () =>
      HttpResponse.json({ version: "1.0.0", source_code_url: null }),
    ),
  );
});

afterEach(() => {
  vi.doUnmock("i18next");
  vi.doUnmock(WAREHOUSE);
  vi.doUnmock(WEBHOOKS);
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
    ["/privacy", "auth:privacy.intro"],
  ])("renders %s from the sign-in translations alone", async (path, key) => {
    const { i18n, arrived } = await start();
    const text = i18n.t(key);
    expect(i18n.exists(key)).toBe(true);

    await renderApp(path, false);

    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    await act(() => nextTurn(2));
    // A namespace a component asked for is added to this list as it asks,
    // whether or not the file has arrived yet.
    expect([...(i18n.options.ns as string[])].sort()).toEqual(SIGN_IN);
    expect([...arrived].sort()).toEqual(SIGN_IN);
  });
});

describe("the signed-in application", () => {
  it("waits for the catalogs of the modules switched on, and for no others", async () => {
    switchedOn = ["core", "items", "settings", "warehouse"];
    const release = holdCatalog(WAREHOUSE);
    const { i18n } = await start();

    const page = i18n.t("common:settings.about.free_software");

    await renderApp("/settings/about", true);
    // Everything but the held catalog is in by now, the module list included.
    await waitFor(() =>
      expect(i18n.hasResourceBundle("en", "launcher")).toBe(true),
    );
    await act(() => nextTurn(5));
    expect(screen.queryByText(page)).not.toBeInTheDocument();

    release();

    expect(await screen.findByText(page)).toBeInTheDocument();
    // The launcher is the home screen's, which no module list names.
    expect([...(i18n.options.ns as string[])].sort()).toEqual(
      [...CORE, "launcher", "warehouse"].sort(),
    );
    expect(i18n.hasResourceBundle("en", "warehouse")).toBe(true);
    expect(i18n.hasResourceBundle("en", "webhooks")).toBe(false);
  });

  it("waits for the rest of the core's catalogs before it draws", async () => {
    const release = holdCatalog("./i18n/locales/en/items.json");
    const { i18n } = await start();
    const page = i18n.t("common:settings.about.free_software");

    await renderApp("/settings/about", true);
    await waitFor(() =>
      expect(i18n.hasResourceBundle("en", "launcher")).toBe(true),
    );
    await act(() => nextTurn(5));
    expect(screen.queryByText(page)).not.toBeInTheDocument();

    release();

    expect(await screen.findByText(page)).toBeInTheDocument();
    expect(i18n.hasResourceBundle("en", "items")).toBe(true);
  });

  it("loads a module switched on in a running session before its screen opens", async () => {
    const release = holdCatalog(WEBHOOKS);
    const { i18n } = await start();
    const queryClient = await renderApp("/settings/webhooks", true);
    await waitFor(() =>
      expect(i18n.hasResourceBundle("en", "launcher")).toBe(true),
    );
    expect(i18n.options.ns).not.toContain("webhooks");

    switchedOn = ["core", "webhooks"];
    const { queryKeys } = await import("./hooks/queries/keys");
    await act(() =>
      queryClient.invalidateQueries({ queryKey: queryKeys.modules.my }),
    );
    // The module's code is in and its catalog is not: nothing of its screen
    // is drawn, so nothing of it can be drawn in keys.
    await waitFor(() => expect(i18n.options.ns).toContain("webhooks"));
    await act(() => nextTurn(5));
    expect(document.body.textContent).not.toMatch(/Webhooks|addWebhook/);

    release();

    const add = await screen.findByTestId("webhooks-add-btn");
    expect(add).toHaveTextContent("Add webhook");
    expect(i18n.t("webhooks:addWebhook")).toBe("Add webhook");
    expect(document.body.textContent).not.toMatch(/webhooks\.|addWebhook/);
  });

  it("says part of it did not load when a module's translations did not", async () => {
    switchedOn = ["core", "warehouse"];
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

  it("renders from the sign-in translations and the equipment module's", async () => {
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
      [...SIGN_IN, "equipment"].sort(),
    );
  });
});
