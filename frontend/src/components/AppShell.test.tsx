import "@/modules/shopping_lists/module";
import "@/modules/stock_takes/module";
import "@/modules/equipment/module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "@testing-library/react";
import { toast } from "sonner";

import AppShell from "./AppShell";
import ModuleShell from "./ModuleShell";
import "@/modules/warehouse/module";
import "@/modules/inventory/module";
import "@/modules/spaces/module";
import { useActionBarStore } from "@/store/actionBarStore";
import { useFormGuardStore } from "@/store/formGuardStore";
import { SessionEndedError, extractApiError } from "@/lib/errors";
import { noteUnsavedWork } from "@/lib/signInAgain";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";

/**
 * The header is one of the persistent exits a dirty form has to survive.
 * The module tabs ask, the module switcher asks, and so must the logo and the
 * settings link: clicking the very same address there may not throw the work
 * away without a word.
 */

/** The module set the shell resolves against. A test that needs the module
 *  header turns one on for its own render and the reset below puts it back. */
const modulesState: {
  enabledModules: string[];
  focusModule: string | null;
  focusStatus: "loading" | "failed" | "ready";
} = {
  enabledModules: [],
  focusModule: null,
  focusStatus: "ready",
};

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: modulesState.enabledModules,
    hiddenModules: [],
    focusModule: modulesState.focusModule,
    focusStatus: modulesState.focusStatus,
    isModuleEnabled: (name: string) =>
      modulesState.enabledModules.includes(name),
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

const authState = { role: "user", logout: vi.fn() };

vi.mock("@/store/authStore", () => ({
  useAuthStore: (select?: (state: unknown) => unknown) => {
    const state = {
      user: {
        id: "user-1",
        email: "reader@example.com",
        full_name: "Reader",
        role: authState.role,
        permissions: ["warehouse:read"],
        organization_id: "org-1",
        is_superuser: false,
      },
      logout: authState.logout,
    };
    return select ? select(state) : state;
  },
}));

vi.mock("@/hooks/useActiveProfile", () => ({
  useActiveProfile: () => ({
    id: "food_home",
    branding: { subtitle_key: "profiles.food_home.subtitle" },
  }),
}));

// jsdom has no scrolling; the shell resets the position on a new screen.
beforeEach(() => {
  window.scrollTo = vi.fn();
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="path">{location.pathname}</div>;
}

function renderShell(initialPath = "/equipment", state?: unknown) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[{ pathname: initialPath, state }]}>
        <Routes>
          <Route path="*" element={<AppShell />}>
            <Route path="*" element={<LocationProbe />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("AppShell — the header's exits walk the same gate as the module tabs", () => {
  beforeEach(() => {
    useFormGuardStore.getState().setDirtyForm(null);
    modulesState.enabledModules = [];
    modulesState.focusModule = null;
  });

  it("navigates without asking when nothing is dirty", async () => {
    const user = userEvent.setup();
    renderShell();

    await user.click(screen.getByLabelText("Settings"));

    expect(screen.getByTestId("path")).toHaveTextContent("/settings");
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("asks before the settings link leaves a dirty form behind", async () => {
    const user = userEvent.setup();
    useFormGuardStore.getState().setDirtyForm("The asset form");
    renderShell();

    await user.click(screen.getByLabelText("Settings"));

    expect(screen.getByTestId("path")).toHaveTextContent("/equipment");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(
      screen.getByText(
        "The asset form: you have unsaved changes. Leave anyway?",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Leave anyway" }));

    // The navigation lands a tick after the click resolves; reading the
    // path immediately races the router and loses under load.
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent("/settings"),
    );
  });

  it("gives the same answer for the same address whichever control carries it", async () => {
    const user = userEvent.setup();
    useFormGuardStore.getState().setDirtyForm("The asset form");
    renderShell();

    // The logo goes to /launcher, the settings link to /settings — both are
    // exits, and neither may be the quiet one.
    await user.click(screen.getByRole("link", { name: /^Inventari/ }));
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByLabelText("Settings"));
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByTestId("path")).toHaveTextContent("/equipment");
  });
});

describe("AppShell — a session that ends under a form holding work says so", () => {
  beforeEach(() => {
    useFormGuardStore.getState().setDirtyForm(null);
    modulesState.enabledModules = [];
    modulesState.focusModule = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("tells the sign-in screen that the server ended the session", () => {
    authState.logout.mockClear();
    renderShell();

    act(() => {
      window.dispatchEvent(new CustomEvent("auth:logout"));
    });

    expect(authState.logout).toHaveBeenCalledWith("sessionEnded");
  });

  it("says on the way back from the provider that a change was not saved", () => {
    const error = vi.spyOn(toast, "error").mockReturnValue("id");
    noteUnsavedWork();
    renderShell().unmount();
    renderShell();

    expect(error).toHaveBeenCalledExactlyOnceWith(
      "You were signed in again. Check your last change: it was not saved.",
      expect.anything(),
    );
  });

  it("says the work was not kept when no toast carried the news", () => {
    vi.useFakeTimers();
    const error = vi.spyOn(toast, "error").mockReturnValue("id");
    useFormGuardStore.getState().setDirtyForm("The document form");
    renderShell();

    act(() => {
      window.dispatchEvent(new CustomEvent("auth:logout"));
      // A caller that puts the sentence into its own state (a picker's inline
      // error) reads it, but nothing on screen shows it after /login mounts.
      extractApiError(new SessionEndedError("Your session has ended."), "x");
      vi.advanceTimersByTime(1000);
    });

    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      "Your session has ended, so what you entered on this screen was not kept. Sign in again and start over.",
      expect.objectContaining({ id: "session-ended-unsaved" }),
    );
  });

  it("leaves the news to a toast that already carries it", () => {
    vi.useFakeTimers();
    const error = vi.spyOn(toast, "error").mockReturnValue("id");
    vi.spyOn(toast, "getToasts").mockReturnValue([
      {
        id: 1,
        title:
          "Your session has ended, so this was not saved. Sign in again and start over.",
      },
    ]);
    useFormGuardStore.getState().setDirtyForm("The document form");
    renderShell();

    act(() => {
      window.dispatchEvent(new CustomEvent("auth:logout"));
      vi.advanceTimersByTime(1000);
    });

    expect(error).not.toHaveBeenCalled();
  });

  it("does not take the plain session-end sentence for the news", () => {
    vi.useFakeTimers();
    const error = vi.spyOn(toast, "error").mockReturnValue("id");
    vi.spyOn(toast, "getToasts").mockReturnValue([
      { id: 1, title: "Your session has ended. Sign in again." },
    ]);
    useFormGuardStore.getState().setDirtyForm("The document form");
    renderShell();

    act(() => {
      window.dispatchEvent(new CustomEvent("auth:logout"));
      vi.advanceTimersByTime(1000);
    });

    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("was not kept"),
      expect.objectContaining({ id: "session-ended-unsaved" }),
    );
  });

  it("stays quiet when nothing on screen holds work", () => {
    vi.useFakeTimers();
    const error = vi.spyOn(toast, "error").mockReturnValue("id");
    renderShell();

    act(() => {
      window.dispatchEvent(new CustomEvent("auth:logout"));
      vi.advanceTimersByTime(1000);
    });

    expect(error).not.toHaveBeenCalled();
  });
});

/**
 * A control whose `aria-label` leaves out the words it shows cannot be called
 * by those words: a voice user says "click Search or jump to" and nothing
 * answers, because the button is named "Command palette" (WCAG 2.5.3, axe
 * `label-content-name-mismatch`). The words on screen are part of the name.
 */
describe("AppShell — header controls are named by the words they show", () => {
  beforeEach(() => {
    modulesState.enabledModules = [];
    modulesState.focusModule = null;
  });

  /** The text a sighted reader sees: hidden and screen-reader-only parts out. */
  const shownText = (el: Element): string =>
    Array.from(el.childNodes)
      .map((node) => {
        if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
        if (!(node instanceof Element)) return "";
        if (node.getAttribute("aria-hidden") === "true") return "";
        if (node.classList.contains("sr-only")) return "";
        return ` ${shownText(node)} `;
      })
      .join("")
      .replace(/\s+/g, " ")
      .trim();

  it.each(["/settings", "/equipment/assets"])(
    "keeps every label on %s a superset of what it shows",
    (path) => {
      modulesState.enabledModules = ["equipment"];
      renderShell(path);

      const header = document.querySelector("header")!;
      const labelled = header.querySelectorAll("[aria-label]");
      expect(labelled.length).toBeGreaterThan(0);
      for (const el of labelled) {
        const shown = shownText(el).toLowerCase();
        if (!shown) continue;
        expect(el.getAttribute("aria-label")!.toLowerCase()).toContain(shown);
      }
    },
  );

  it("sends the phone Back to the screen that linked here, else to the module's root", async () => {
    const user = userEvent.setup();
    useFormGuardStore.getState().setDirtyForm(null);
    modulesState.enabledModules = ["equipment"];
    const { unmount } = renderShell("/equipment/assets", {
      backTo: "/warehouse/todo",
    });
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent("/warehouse/todo"),
    );
    unmount();

    // Entered by a direct link there is nothing to go back to: the parent.
    renderShell("/equipment/assets/a1");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent(
        /^\/equipment\/assets$/,
      ),
    );
  });

  it("climbs past a path segment that is no screen, the way a receipt opened by link does", async () => {
    // A phone's receiving sheet opens on `/warehouse/documents/<id>#receive`;
    // its own Back closes onto the document, and the header's is the way out
    // of it. The segment above a document — `/warehouse/documents` — names no
    // screen, and the module root above it only redirects to History, so the
    // way out is home.
    const user = userEvent.setup();
    useFormGuardStore.getState().setDirtyForm(null);
    modulesState.enabledModules = ["warehouse"];
    renderShell("/warehouse/documents/d1");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent("/launcher"),
    );
  });

  it("leads home from History opened by a link instead of into the root that redirects back", async () => {
    const user = userEvent.setup();
    useFormGuardStore.getState().setDirtyForm(null);
    modulesState.enabledModules = ["warehouse"];
    renderShell("/warehouse/history");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent("/launcher"),
    );
  });

  it("climbs from a location zone to the locations list, not to an id called zone", async () => {
    const user = userEvent.setup();
    useFormGuardStore.getState().setDirtyForm(null);
    modulesState.enabledModules = ["inventory", "spaces"];
    renderShell("/inventory/locations/zone/z1");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent(
        /^\/inventory\/locations$/,
      ),
    );
  });

  it("leaves the module only from its root", async () => {
    const user = userEvent.setup();
    modulesState.enabledModules = ["equipment"];
    renderShell("/equipment");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent("/launcher"),
    );
  });

  it("sends the phone Back to the previous screen, not out of the module", async () => {
    const user = userEvent.setup();
    modulesState.enabledModules = ["equipment"];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter
          initialEntries={["/equipment/assets", "/equipment/assets/a1"]}
          initialIndex={1}
        >
          <Routes>
            <Route path="*" element={<AppShell />}>
              <Route path="*" element={<LocationProbe />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent(
        /^\/equipment\/assets$/,
      ),
    );
  });

  it("climbs to the parent when a replaced screen has no earlier entry", async () => {
    // A `replace` gives the screen a fresh key without adding history, so the
    // key alone says "there is something behind" where there is nothing: the
    // browser's own entry count (idx 0) is the truth, so Back climbs to the parent.
    window.history.replaceState({ idx: 0, key: "fresh" }, "");
    const user = userEvent.setup();
    modulesState.enabledModules = ["equipment"];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter
          initialEntries={["/equipment", "/equipment/assets/a1"]}
          initialIndex={1}
        >
          <Routes>
            <Route path="*" element={<AppShell />}>
              <Route path="*" element={<LocationProbe />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Back" }));
    window.history.replaceState(null, "");
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent(
        /^\/equipment\/assets$/,
      ),
    );
  });

  it("names the home link by the wordmark it shows", () => {
    renderShell();

    expect(
      screen.getByRole("link", { name: "Inventari for Home" }),
    ).toHaveAttribute("href", "/launcher");
  });

  it("names the search button by its placeholder, not by the feature", () => {
    renderShell();

    const search = screen.getAllByRole("button", {
      name: "Search or jump to…",
    });
    // The wide button and the icon-only one below `sm:` open the same palette
    // and carry the same name.
    expect(search).toHaveLength(2);
    expect(search[0]).toHaveAttribute("aria-keyshortcuts", "Control+K Meta+K");
  });
});

/**
 * At 390px the wordmark link measured 151x24 wherever the header
 * shows it: the wordmark's own line box, with nothing around it to tap. The
 * hit area grows; the glyphs do not. jsdom has no layout, so these pin the
 * classes; the measurement comes from a real 390px screen.
 */
describe("AppShell — the wordmark link is a 44px target", () => {
  beforeEach(() => {
    modulesState.enabledModules = [];
  });

  it("pads the home link instead of growing the wordmark", () => {
    renderShell();

    const home = screen.getByRole("link", { name: /^Inventari/ });
    // 24px of line box between 10px of padding top and bottom = the 44px floor
    // below `md`, where a thumb asks. Above it the header stays as dense.
    expect(home.className).toContain("py-2.5");
    expect(home.querySelector("span")?.className).toContain("text-base");
  });

  it("carries it in the module header, where the logo shares the row", () => {
    modulesState.enabledModules = ["equipment"];
    renderShell("/equipment/assets");

    // Both header layouts wrap the same wordmark in the same link — one is
    // hidden below `md`, the other on every module route — so a hit area
    // added to one and not the other is half the app.
    expect(
      screen.getByRole("link", { name: /^Inventari/ }).className,
    ).toContain("py-2.5");
  });
});

/**
 * `overflow-x-hidden` on the root made it a scroll container that never
 * scrolls, so every `sticky` element below it — the module nav, the footer of
 * a full-page form — stuck to that box and scrolled away with the page. jsdom
 * has no layout, so this pins the class; the measurement is a real screen
 * scrolled past the first fold.
 */
describe("AppShell — the root clips the side without becoming a scroll container", () => {
  it("clips with overflow-x-clip, which leaves sticky children pinned to the window", () => {
    modulesState.enabledModules = [];
    const { container } = renderShell();

    const root = container.querySelector("div.min-h-dvh");
    expect(root?.className).toContain("overflow-x-clip");
    expect(root?.className).not.toContain("overflow-x-hidden");
  });
});

/**
 * The strip under the top bar (the demo notice and whatever a module puts in
 * `global_notifications`) paints in the layer system, below the bar.
 *
 * It sat on the bar's own tier and later in the document, so it painted over
 * everything the bar opens: the first entries of the theme, language and
 * account menus ended up underneath it, visible in the tree and impossible to
 * click.
 */
describe("AppShell — the line under the top bar", () => {
  it("gives way to the one under a module's menu, and stays without a menu", () => {
    const { container } = renderShell();
    const header = container.querySelector("header")!;
    const rule = /md:has-\[(\S+)\]:border-b-transparent/.exec(
      header.className,
    )?.[1];
    // Tailwind writes a space of a selector as `_`.
    const menuDrawn = `:has(${rule?.replace(/_/g, " ")})`;

    expect(header).toHaveClass("border-b", "border-border");
    expect(header.matches(menuDrawn)).toBe(false);

    const menu = document.createElement("nav");
    menu.dataset.moduleNav = "";
    screen.getByTestId("path").append(menu);
    expect(header.matches(menuDrawn)).toBe(true);
  });
});

describe("AppShell — the notification strip stays under the top bar", () => {
  // Comments stripped: a token or rule that is commented out must not answer.
  const INDEX_CSS = readFileSync(
    join(__dirname, "..", "index.css"),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const tier = (token: string) =>
    Number(new RegExp(`${token}:\\s*(\\d+)`).exec(INDEX_CSS)?.[1]);
  const tierOf = (el: Element) => {
    const token = /z-\[var\((--z-[\w-]+)\)\]/.exec(el.className)?.[1];
    return token ? tier(token) : NaN;
  };

  it("carries the demo notice on a demo instance", async () => {
    server.use(
      http.get("*/api/v1/auth/init-status", () =>
        HttpResponse.json({ initialized: true, is_demo: true }),
      ),
    );
    const { container } = renderShell();

    const notice = await screen.findByText(/no real data/i);
    expect(container.querySelector("main > div.sticky")).toContainElement(
      notice,
    );
  });

  it("takes a tier from the layer system that is lower than the bar's", () => {
    const { container } = renderShell();

    const bar = container.querySelector("header");
    const strip = container.querySelector("main > div.sticky");
    expect(bar).not.toBeNull();
    expect(strip).not.toBeNull();
    // A hard-coded value (z-50) has no token and reads as NaN here.
    expect(tierOf(strip!)).toBeLessThan(tierOf(bar!));
    expect(tierOf(strip!)).toBeGreaterThan(tier("--z-sticky") - 1);
  });
});

describe("AppShell — the sticky bars below the strip stack under it", () => {
  const observers: Array<() => void> = [];
  const realObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    observers.length = 0;
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        observers.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = realObserver;
  });

  const wideScreen = (matches: boolean) =>
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches,
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    );

  it("publishes nothing for a strip that scrolls away on a phone", () => {
    wideScreen(false);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        return {
          height: this.matches("main > div.sticky") ? 40 : 0,
        } as DOMRect;
      },
    );
    renderShell();
    expect(
      document.documentElement.style.getPropertyValue("--app-notice-height"),
    ).toBe("0px");
    vi.restoreAllMocks();
  });

  it("publishes the strip's height, and follows it when it changes", () => {
    wideScreen(true);
    let height = 0;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const strip = this.matches("main > div.sticky");
        return { height: strip ? height : 0 } as DOMRect;
      },
    );
    renderShell();
    // On the root element, where the page's scroll padding reads it too.
    const root = document.documentElement;

    // No notice: the module nav sticks right under the bar.
    expect(root.style.getPropertyValue("--app-notice-height")).toBe("0px");

    // The demo notice arrives.
    height = 40;
    observers.forEach((notify) => notify());
    expect(root.style.getPropertyValue("--app-notice-height")).toBe("40px");
    vi.restoreAllMocks();
  });

  it("marks the root for the scroll padding only while the shell is mounted", () => {
    const { unmount } = renderShell();
    const root = document.documentElement;

    expect(root.classList.contains("app-shell")).toBe(true);
    unmount();
    expect(root.classList.contains("app-shell")).toBe(false);
  });
});

describe("AppShell — work mode narrows the header's identity", () => {
  beforeEach(() => {
    modulesState.enabledModules = [];
    modulesState.focusModule = null;
    modulesState.focusStatus = "ready";
  });

  it("claims no profile while the focus state is unknown", () => {
    for (const status of ["loading", "failed"] as const) {
      modulesState.focusStatus = status;
      const { unmount } = renderShell();
      expect(screen.queryByText("for Home")).not.toBeInTheDocument();
      unmount();
    }
  });

  it("shows the profile label outside work mode", () => {
    renderShell();
    expect(screen.getByText("for Home")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Inventari/ })).toHaveAttribute(
      "href",
      "/launcher",
    );
  });

  it("drops the profile label and the launcher link in work mode", () => {
    modulesState.focusModule = "equipment";
    renderShell();
    expect(screen.queryByText("for Home")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Inventari/ })).toHaveAttribute(
      "href",
      "/",
    );
  });
});

describe("AppShell — the phone Back in a workspace that shows one module", () => {
  beforeEach(() => {
    useFormGuardStore.getState().setDirtyForm(null);
    modulesState.enabledModules = ["equipment"];
    modulesState.focusModule = "equipment";
    modulesState.focusStatus = "ready";
  });

  afterEach(() => {
    modulesState.focusModule = null;
  });

  it("offers no Back at the module's root, where home is that same screen", () => {
    renderShell("/equipment");
    expect(
      screen.queryByRole("button", { name: "Back" }),
    ).not.toBeInTheDocument();
  });

  it("keeps Back one level down, and it leads to the root", async () => {
    const user = userEvent.setup();
    renderShell("/equipment/assets");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(screen.getByTestId("path")).toHaveTextContent(/^\/equipment$/),
    );
  });
});

describe("AppShell — the phone bar on a tab the reader is not shown", () => {
  afterEach(() => {
    modulesState.enabledModules = [];
  });

  it("marks no other tab as the current page", () => {
    modulesState.enabledModules = ["equipment"];
    renderShell("/equipment/settings");

    const bar = screen.getByRole("navigation", { name: /module/i });
    expect(within(bar).getAllByRole("link").length).toBeGreaterThan(1);
    expect(bar.querySelectorAll('[aria-current="page"]')).toHaveLength(0);
  });
});

describe("AppShell — the phone bar in a workspace that shows one module", () => {
  afterEach(() => {
    modulesState.enabledModules = [];
    modulesState.focusModule = null;
  });

  const barPaths = () =>
    within(screen.getByRole("navigation", { name: /module/i }))
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));

  it("keeps scanning and moves the module's last tab under More", async () => {
    modulesState.enabledModules = ["equipment", "inventory"];
    modulesState.focusModule = "equipment";
    renderShell("/equipment");

    expect(barPaths()).toHaveLength(4);
    expect(barPaths()).toContain("/inventory/scan");
    expect(barPaths()).not.toContain("/equipment/locations");

    await userEvent.setup().click(screen.getByRole("button", { name: "More" }));
    expect(barPaths()).toContain("/equipment/locations");
  });
});

describe("AppShell — the header says the workspace shows one module", () => {
  beforeEach(() => {
    modulesState.enabledModules = [];
    modulesState.focusModule = "equipment";
    modulesState.focusStatus = "ready";
    authState.role = "user";
  });

  it("shows a member a label without an action", () => {
    renderShell();
    const note = screen.getByText(/^Set by an admin$/);
    expect(note.closest("a")).toBeNull();
    // The module name is its own visible text, so a narrow header cannot
    // truncate it away behind the sentence.
    expect(note.previousElementSibling).toHaveTextContent(/\S/);
  });

  it("leads an admin to Settings -> Workspace mode", () => {
    authState.role = "admin";
    renderShell();
    // Named by the words on it, so a voice command that reads them reaches it.
    const link = screen.getByRole("link", {
      name: /^\S.*\. Only this module$/,
    });
    expect(link).toHaveAttribute("href", "/settings/my-modules");
  });

  it("is absent when every module is showing and while the focus state is unknown", () => {
    modulesState.focusModule = null;
    const { unmount } = renderShell();
    expect(
      screen.queryByRole("link", { name: /Only this module$/ }),
    ).not.toBeInTheDocument();
    unmount();

    modulesState.focusModule = "equipment";
    for (const status of ["loading", "failed"] as const) {
      modulesState.focusStatus = status;
      const { unmount: again } = renderShell();
      expect(
        screen.queryByRole("link", { name: /Only this module$/ }),
      ).not.toBeInTheDocument();
      again();
    }
  });
});

/**
 * The phone keeps the three working tabs in its bottom bar and puts the rest
 * one entry away. Mirroring the desktop bar exactly would let configuration
 * screens reach the phone, and the board with them.
 */
describe("AppShell — the phone's bar is the module's three working tabs", () => {
  beforeEach(() => {
    modulesState.focusModule = null;
    modulesState.focusStatus = "ready";
  });

  function bar() {
    return screen.getByRole("navigation", { name: "Module navigation" });
  }

  async function openMore() {
    await userEvent.click(within(bar()).getByRole("button", { name: "More" }));
  }

  it("shows Start, Document and History in the bar and Configuration under More", async () => {
    modulesState.enabledModules = ["warehouse"];
    renderShell("/warehouse/todo");
    const labels = within(bar())
      .getAllByRole("link")
      .map((link) => link.textContent);
    // The document scan under its phone name, short enough not to be cut.
    expect(labels).toEqual(["Start", "Document", "History"]);
    await openMore();
    expect(within(bar()).getByText("Configuration")).toBeInTheDocument();
    // Desk views are not phone tabs.
    expect(within(bar()).queryByText("Board")).not.toBeInTheDocument();
    expect(within(bar()).queryByText("Register")).not.toBeInTheDocument();
  });

  it("puts the approvals count on Start, not a tab of its own", async () => {
    modulesState.enabledModules = ["warehouse", "approvals"];
    server.use(
      http.get("/api/v1/warehouse/awaiting-my-approval", () =>
        HttpResponse.json({ items: [], total: 2 }),
      ),
    );
    renderShell("/warehouse/todo");
    const start = within(bar()).getByRole("link", { name: /Start/ });
    await waitFor(() =>
      expect(within(start).getByText("2")).toBeInTheDocument(),
    );
    await openMore();
    expect(within(bar()).queryByText("Approvals")).not.toBeInTheDocument();
  });
});

/**
 * The phone's module bar carries the same answer as the desktop tabs: the
 * add form lives outside the assets list's path and is still the list's work,
 * so the bar names Assets rather than leaving the section unmarked.
 */
describe("AppShell — the phone's module bar names the section", () => {
  it("keeps Assets active on the add form", () => {
    useFormGuardStore.getState().setDirtyForm(null);
    modulesState.enabledModules = ["equipment"];
    modulesState.focusModule = null;
    renderShell("/equipment/add");

    expect(screen.getByRole("link", { name: "Assets" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

describe("AppShell — the bottom of a phone's screen", () => {
  it("gives the module bar's place to the page's due step while there is one", () => {
    modulesState.enabledModules = ["equipment"];
    modulesState.focusModule = null;
    renderShell("/equipment/assets");
    const moduleBar = () =>
      screen.queryByRole("navigation", { name: "Module navigation" });
    expect(moduleBar()).toBeInTheDocument();

    const { claim, release } = useActionBarStore.getState();
    act(() => claim({ id: "due", origin: "header" }));
    expect(moduleBar()).not.toBeInTheDocument();

    act(() => release("due"));
    expect(moduleBar()).toBeInTheDocument();
  });
});

describe("AppShell — a new screen opens at its top", () => {
  beforeEach(() => {
    modulesState.enabledModules = ["equipment"];
    modulesState.focusModule = null;
  });

  function renderWithLinks(initial = "/equipment/assets") {
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[initial]}>
          <Routes>
            <Route path="*" element={<AppShell />}>
              <Route
                path="*"
                element={
                  <>
                    <LocationProbe />
                    <Link to="/equipment/assets/a1">detail</Link>
                    <Link to="/equipment/assets?q=x">filter</Link>
                  </>
                }
              />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("scrolls to the top when a link changes the screen", async () => {
    const scrollTo = vi.mocked(window.scrollTo);
    const user = userEvent.setup();
    renderWithLinks();
    scrollTo.mockClear();

    await user.click(screen.getByRole("link", { name: "detail" }));

    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 0));
  });

  it("leaves the position alone when only the query string changes", async () => {
    const scrollTo = vi.mocked(window.scrollTo);
    const user = userEvent.setup();
    renderWithLinks();
    scrollTo.mockClear();

    await user.click(screen.getByRole("link", { name: "filter" }));

    expect(screen.getByTestId("path")).toHaveTextContent("/equipment/assets");
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

/**
 * The shell and the module shell above the scanner hand it a definite height:
 * the panel takes what the app bar, the module tabs and the page title leave,
 * so at 1920x1080 it ends at the fold. jsdom has no layout, so this pins the
 * chain that gives it the room left — the measurement comes from a real
 * window.
 */
describe("AppShell — the scanner takes the room left under the page title", () => {
  const realObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    // The module tabs measure their scroller; jsdom has no ResizeObserver.
    globalThis.ResizeObserver = class implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    modulesState.enabledModules = ["inventory"];
    modulesState.focusModule = null;
    modulesState.focusStatus = "ready";
  });

  afterEach(() => {
    globalThis.ResizeObserver = realObserver;
  });

  function renderScanRoute() {
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/inventory/scan"]}>
          <Routes>
            <Route path="*" element={<AppShell />}>
              <Route path="*" element={<ModuleShell moduleName="inventory" />}>
                <Route path="*" element={<div data-testid="scan-page" />} />
              </Route>
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("sizes the page from the window minus the app bar and the notice strip", () => {
    const { container } = renderScanRoute();

    const shellContent = container.querySelector("main > div:last-child");
    expect(shellContent?.className).toContain(
      "lg:h-[calc(100dvh-var(--app-bar-height)-var(--app-notice-height,0px)-env(safe-area-inset-bottom,0px))]",
    );
    expect(shellContent?.className).toContain("lg:flex");
    expect(shellContent?.className).toContain("lg:flex-col");
  });

  it("keeps the top bar's controls below a phone's status bar", () => {
    const { container } = renderScanRoute();

    expect(container.querySelector("header")).toHaveClass(
      "h-[var(--app-bar-height)]",
      "pt-[env(safe-area-inset-top,0px)]",
    );
  });

  it("lets the module's content grow into what is left, without shrinking", () => {
    renderScanRoute();

    const moduleContent = screen.getByTestId("scan-page").parentElement;
    expect(moduleContent?.className).toContain("lg:flex-1");
    expect(moduleContent?.className).toContain("lg:min-h-0");
    expect(moduleContent?.className).toContain("lg:w-full");
  });

  it("leaves another page on its viewport minimum", () => {
    modulesState.enabledModules = ["equipment"];
    const { container } = renderShell("/equipment/assets");

    const shellContent = container.querySelector("main > div:last-child");
    expect(shellContent?.className).toContain(
      "md:min-h-[calc(100dvh-var(--app-bar-height)-env(safe-area-inset-bottom,0px))]",
    );
    expect(shellContent?.className).not.toContain(
      "lg:h-[calc(100dvh-var(--app-bar-height)",
    );
  });
});

/**
 * The phone's module bar carries the same answer as the desktop tabs: an
 * asset card lives at /equipment/:id, outside the assets list's path, and the
 * bar still names Assets rather than leaving the section unmarked.
 */
describe("AppShell — the phone's module bar names the section", () => {
  it("keeps Assets active on an asset card", () => {
    useFormGuardStore.getState().setDirtyForm(null);
    modulesState.enabledModules = ["equipment"];
    modulesState.focusModule = null;
    renderShell("/equipment/unknown-id");

    expect(screen.getByRole("link", { name: "Assets" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

describe("AppShell — a route change is heard and focus follows it", () => {
  beforeEach(() => {
    useFormGuardStore.getState().setDirtyForm(null);
    modulesState.enabledModules = [];
    modulesState.focusModule = null;
  });

  it("puts focus in the new page and reads out its title", async () => {
    const user = userEvent.setup();
    document.title = "Equipment";
    renderShell();
    const announcement = screen.getByTestId("route-announcement");
    expect(announcement).toHaveAttribute("aria-live", "polite");
    expect(announcement).toBeEmptyDOMElement();

    screen.getByLabelText("Settings").focus();
    await user.keyboard("{Enter}");
    // A page may title itself after it has been shown.
    document.title = "Settings | Inventari";

    expect(screen.getByRole("main")).toHaveFocus();
    await waitFor(() =>
      expect(announcement).toHaveTextContent("Settings | Inventari"),
    );
  });
});
