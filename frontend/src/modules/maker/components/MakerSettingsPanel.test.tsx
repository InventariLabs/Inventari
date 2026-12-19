import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { MakerSettingsPanel } from "./MakerSettingsPanel";

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// The settings query is gated on the module being enabled; only the reader is
// faked, so the real provider is not needed to answer that.
vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({
    enabledModules: ["maker"],
    isModuleEnabled: (name: string) => name === "maker",
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

/**
 * A read-only account sees a refusal, not the panel: no switch, and no line
 * promising a save it cannot make. The neighbouring module shows such an
 * account the same refusal: /recipes/settings shows it no switches at all.
 */
function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MakerSettingsPanel />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  server.resetHandlers();
  server.use(
    http.get("/api/v1/maker/settings", () =>
      HttpResponse.json({
        reference_direction: "SAVINGS",
        allow_overproduction: true,
        availability_check_scope: "GLOBAL",
        create_on_shortage_strategy: "ALLOW",
        labor_hourly_rate: "0",
      }),
    ),
  );
});

afterEach(() => {
  signOut();
});

describe("MakerSettingsPanel", () => {
  it("tells a reader it can only view, not that it can use, the module", async () => {
    signInWith(["maker:read"]);
    renderPanel();

    // A viewer cannot write in the module either, so "you can use this, not
    // reconfigure it" promises more than the account holds.
    expect(
      await screen.findByText(/you can view this, not change it/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/you can use this, not reconfigure it/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /margin/i }),
    ).not.toBeInTheDocument();
    // The promise that every choice saves itself belongs with the choices.
    expect(screen.queryByText(/there is no undo/i)).not.toBeInTheDocument();
  });

  it("tells a floor worker with write rights that the manager changes the settings", async () => {
    // maker:write is the floor's right — it runs production. The notice used
    // to ask about it, found it granted and drew nothing, so the page was a
    // heading and white space.
    signInWith(["maker:read", "maker:write"]);
    renderPanel();

    expect(
      await screen.findByText(/you can use this, not reconfigure it/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /margin/i }),
    ).not.toBeInTheDocument();
  });

  it("shows the switches to an account that may move them", async () => {
    // Settings are the manager's: a shortage strategy decides what
    // production does to stock, so the panel sits behind maker:manage.
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    renderPanel();

    expect(
      await screen.findByRole("button", { name: /margin/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/you can view this, not change it/i),
    ).not.toBeInTheDocument();
  });

  /**
   * The rules for shortages and overproduction have defaults that suit a
   * small workshop. Drawn at the weight of the result's name, they read as a
   * form to fill in before the first order; they now wait under Advanced.
   */
  it("keeps the policy switches under Advanced until asked for", async () => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    renderPanel();

    // The result's name and what it means are on the first screen.
    expect(
      await screen.findByRole("button", { name: "Savings vs shop price" }),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("maker-settings-result-definition"),
    ).toHaveTextContent("Shop price minus the cost to make it");
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByText("Shortage strategy on create")).toBeNull();

    const advanced = screen.getByRole("button", { name: /advanced/i });
    expect(advanced).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(advanced);
    expect(advanced).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("switch")).toBeInTheDocument();
    expect(screen.getByText("Shortage strategy on create")).toBeInTheDocument();
    expect(screen.getByText("Availability check scope")).toBeInTheDocument();
  });

  /**
   * The switch drew as a 44×24 BUTTON with no text and no
   * aria-label — its name lived only in the heading beside it, so a screen
   * reader landed on an unnamed "switch" between unnamed neighbours.
   */
  it("gives the overproduction switch a name", async () => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    renderPanel();

    fireEvent.click(
      await screen.findByRole("button", { name: /advanced/i, expanded: false }),
    );
    const toggle = await screen.findByRole("switch", {
      name: /allow overproduction/i,
    });
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  /**
   * The three choice groups draw the picked option by colour alone, so each
   * button carries the state for assistive technology.
   */
  it("marks the picked option of every choice group as pressed", async () => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    renderPanel();

    const savings = await screen.findByTestId("maker-settings-savings-btn");
    expect(savings).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("maker-settings-margin-btn")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    fireEvent.click(screen.getByRole("button", { name: /advanced/i }));
    for (const id of [
      "maker-settings-scope-global",
      "maker-settings-scope-per-location",
      "maker-settings-strategy-allow",
      "maker-settings-strategy-warn",
      "maker-settings-strategy-block",
    ]) {
      expect(screen.getByTestId(id)).toHaveAttribute("aria-pressed");
    }
    expect(screen.getByTestId("maker-settings-strategy-allow")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("maker-settings-strategy-warn")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("stacks the availability check choices on a phone", async () => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    renderPanel();

    fireEvent.click(
      await screen.findByRole("button", { name: /advanced/i, expanded: false }),
    );
    const global = screen.getByTestId("maker-settings-scope-global");
    const perLocation = screen.getByTestId("maker-settings-scope-per-location");
    expect(global.parentElement).toBe(perLocation.parentElement);
    expect(global.parentElement).toHaveClass("flex-col", "sm:flex-row");
  });
});

describe("MakerSettingsPanel — the rate the timed steps cost", () => {
  it("keeps the rate out of the Advanced shortage rules and saves it on leaving the field", async () => {
    // The rate prices every formula, so it is not a shortage rule; it sat in
    // the collapsed Advanced section, which sent a reader with timed steps
    // and a zero rate looking for it in the wrong place. It also had a Save
    // of its own beside controls that save as they are used — two save
    // models on one page. It now saves when the field is left.
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    let sent: Record<string, unknown> | null = null;
    server.use(
      http.patch("/api/v1/maker/settings", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          reference_direction: "SAVINGS",
          allow_overproduction: true,
          availability_check_scope: "GLOBAL",
          create_on_shortage_strategy: "ALLOW",
          labor_hourly_rate: "30.00",
        });
      }),
    );
    renderPanel();

    const rate = await screen.findByTestId("maker-settings-labor-rate");
    expect(rate).toBeVisible();
    expect(screen.getByText("PLN / hour")).toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-settings-labor-rate-save"),
    ).not.toBeInTheDocument();

    fireEvent.change(rate, { target: { value: "30" } });
    fireEvent.blur(rate);

    await waitFor(() => expect(sent).toEqual({ labor_hourly_rate: "30" }));
  });
});
