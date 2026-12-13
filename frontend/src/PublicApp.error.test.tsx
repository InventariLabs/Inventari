/**
 * The public tree's error screen, reached the way a visitor reaches it: a
 * route that fails to render, under `PublicApp`'s own data router.
 *
 * `ErrorPage` is shared with the application. In this tree a client-side link
 * to `/` has no route to land on — the attestation page is the only one — and
 * the visitor gets this tree's own 404. The screen is what the visitor sees
 * when a deploy behind an open tab loses a chunk, so every action it offers
 * must do what it says.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PublicApp from "./PublicApp";

// The route's screen fails the way a broken screen fails: at render.
vi.mock("@/modules/equipment/pages/AttestationPublicPage", () => ({
  default: () => {
    throw new Error("planted: the attestation screen broke");
  },
}));

function renderFailingPublicTree() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PublicApp initialEntries={["/public/attestation/tok-1"]} />
    </QueryClientProvider>,
  );
}

describe("the public tree's error screen", () => {
  // The throw above is planted on purpose, so the console gate — which fails
  // a test on any unexpected `console.error` — is told the one call site this
  // test creates is the test's own.
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("reloads the page when the reader follows Reload", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });

    renderFailingPublicTree();

    fireEvent.click(await screen.findByRole("button", { name: "Reload Page" }));

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("hands Home to the application as a page load, not to this tree's 404", async () => {
    renderFailingPublicTree();

    const home = await screen.findByRole("link", { name: "Go Home" });
    expect(home).toHaveAttribute("href", "/");

    // Read the click after the router had its chance. A router link would
    // have called `preventDefault` and pushed `/`, painting the 404 this
    // screen is not allowed to offer. A real page load is not prevented; the
    // observer stops it afterwards because jsdom implements no navigation.
    let preventedByRouter = true;
    const observe = (event: MouseEvent) => {
      preventedByRouter = event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener("click", observe);
    try {
      fireEvent.click(home);
    } finally {
      document.removeEventListener("click", observe);
    }

    expect(screen.queryByText("404 Not Found")).toBeNull();
    expect(preventedByRouter).toBe(false);
  });
});
