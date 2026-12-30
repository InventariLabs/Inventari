import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { Hexagon } from "lucide-react";
import { http, HttpResponse } from "msw";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FocusModeMarker } from "@/components/shell/FocusModeMarker";
import { ModulesProvider, useModules } from "@/contexts/ModulesContext";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { useAuthStore } from "@/store/authStore";
import { server } from "@/test/mocks/server";
import { PersonalFocusCard } from "./PersonalFocusCard";

/** What the server holds for this member, and every choice sent to it. */
let own: string | null;
let sent: (string | null)[];

beforeAll(() => {
  // A module from outside is offered by declaring that it can stand alone.
  moduleRegistry.register({
    name: "beekeeping",
    routes: [],
    launcher: {
      displayName: "Beekeeping",
      description: "Hives",
      icon: Hexagon,
      color: "bg-gray-500",
      category: "business",
      order: 1,
    },
    standalone: {
      coreSections: {
        labels: "renounce",
        scan: "renounce",
        stats: "renounce",
        stock_takes: "renounce",
        archive: "renounce",
      },
    },
  });
  moduleRegistry.register({ name: "categories", routes: [] });
});

beforeEach(() => {
  own = null;
  sent = [];
  useAuthStore.setState({
    user: {
      id: "user-1",
      email: "u@example.com",
      full_name: "Test",
      role: "manager",
      is_active: true,
      is_superuser: false,
      is_blocked: false,
      permissions: [],
      preferred_language: "en",
    },
    isAuthenticated: true,
  });
  server.use(
    http.get("*/api/v1/modules/my", () =>
      HttpResponse.json(["core", "categories", "beekeeping"]),
    ),
    http.get("*/api/v1/modules/focus/mine", () =>
      HttpResponse.json({ focus_module: own }),
    ),
    http.put("*/api/v1/modules/focus/mine", async ({ request }) => {
      const body = (await request.json()) as { focus_module: string | null };
      own = body.focus_module;
      sent.push(own);
      return HttpResponse.json(body);
    }),
  );
});

function Ready() {
  const { focusStatus, isLoading } = useModules();
  return focusStatus === "ready" && !isLoading ? <p>ready</p> : null;
}

function renderCard() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <ModulesProvider>
          <Ready />
          <FocusModeMarker />
          <PersonalFocusCard />
        </ModulesProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const choice = () => screen.findByRole("combobox", { name: "What to show" });

describe("PersonalFocusCard", () => {
  it("offers the whole app and the modules that can stand alone", async () => {
    renderCard();

    const select = await choice();
    expect(select).toHaveValue("");
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Whole app", "Beekeeping"]);
  });

  it("offers Rentals as a member's own view", async () => {
    await import("@/modules/rentals/module");
    server.use(
      http.get("*/api/v1/modules/my", () =>
        HttpResponse.json(["core", "equipment", "partners", "rentals"]),
      ),
    );
    renderCard();

    await userEvent.selectOptions(await choice(), "rentals");
    await waitFor(() => expect(sent).toEqual(["rentals"]));
  });

  it("applies a choice at once, and the header marker takes it back", async () => {
    const user = userEvent.setup();
    renderCard();

    await user.selectOptions(await choice(), "beekeeping");
    const exit = await screen.findByRole("button", {
      name: "Beekeeping only. Show all",
    });
    expect(sent).toEqual(["beekeeping"]);
    expect(await choice()).toHaveValue("beekeeping");

    await user.click(exit);

    await waitFor(() => expect(exit).not.toBeInTheDocument());
    expect(sent).toEqual(["beekeeping", null]);
    expect(await choice()).toHaveValue("");
  });

  it("is not offered while the organization shows one module", async () => {
    server.use(
      http.get("*/api/v1/modules/focus", () =>
        HttpResponse.json({
          applied: true,
          focus_module: "beekeeping",
          enabled_modules: [],
          diff: null,
        }),
      ),
    );
    renderCard();

    await screen.findByText("Set by an admin");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("says so when the choice cannot be read", async () => {
    // The provider logs the failed read on purpose; this test expects it.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    server.use(
      http.get("*/api/v1/modules/focus/mine", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );
    renderCard();

    expect(
      await screen.findByText("Could not read what you chose to see."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});
