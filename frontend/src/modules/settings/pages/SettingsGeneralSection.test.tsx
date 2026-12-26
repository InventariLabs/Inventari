import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { Link, MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import SettingsGeneralSection from "./SettingsGeneralSection";
import { onePage } from "@/test/mocks/page";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

const authState = {
  user: { role: "admin", is_superuser: false, permissions: [] as string[] },
  isAuthenticated: true,
  isLoading: false,
};

// What modules add under the member list needs the app's module list, which
// this page does not.
vi.mock("@/components/Slot", () => ({ Slot: () => null }));

vi.mock("@/store/authStore", () => ({
  useAuthStore: (selector?: (s: typeof authState) => unknown) =>
    selector ? selector(authState) : authState,
}));

function renderSection(entry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[entry]}>
          <SettingsGeneralSection />
        </MemoryRouter>
      </QueryClientProvider>
    </PageHeaderContext.Provider>,
  );
  return { ...view, queryClient };
}

describe("SettingsGeneralSection", () => {
  beforeEach(() => {
    server.use(
      http.get("*/organizations/my", () =>
        HttpResponse.json({
          id: "org-1",
          name: "Org",
          currency: "PLN",
          enabled_modules: ["core"],
          settings: {},
        }),
      ),
      // The sibling cards ask for these; the section is under test, not them.
      http.get("*/auth/registration-requests", () =>
        HttpResponse.json(onePage([])),
      ),
      http.get("*/organizations/my/invitations", () =>
        HttpResponse.json(onePage([])),
      ),
      http.get("*/organizations/data-export", () => HttpResponse.json(null)),
    );
  });

  it("scrolls the module-data switch into view when the deep link asks for it", async () => {
    // The "kept out of general lists" states across the app link to
    // /settings#module-data; the switch sits below the fold, so the section
    // brings it into view rather than leaving the reader at the page top.
    const scrollSpy = vi.spyOn(HTMLElement.prototype, "scrollIntoView");

    renderSection("/settings#module-data");

    expect(await screen.findByTestId("module-data-toggle")).toBeInTheDocument();
    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
  });

  it("scrolls the people section into view for the sidebar's People entry", async () => {
    const scrollSpy = vi.spyOn(HTMLElement.prototype, "scrollIntoView");

    renderSection("/settings#people");

    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
    expect(scrollSpy.mock.contexts[0]).toHaveProperty("id", "people");
  });

  it("scrolls again when the same entry is chosen a second time", async () => {
    const scrollSpy = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={["/settings#people"]}>
            <Link to="/settings#people">People entry</Link>
            <SettingsGeneralSection />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );
    await waitFor(() => expect(scrollSpy).toHaveBeenCalledTimes(1));

    await user.click(screen.getByText("People entry"));

    await waitFor(() => expect(scrollSpy).toHaveBeenCalledTimes(2));
  });

  it("stays put without the hash", async () => {
    const scrollSpy = vi.spyOn(HTMLElement.prototype, "scrollIntoView");

    renderSection("/settings");

    expect(await screen.findByTestId("module-data-toggle")).toBeInTheDocument();
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it("offers one retry, not one per card, when the organization cannot be read", async () => {
    const down = () => new HttpResponse(null, { status: 500 });
    server.use(
      http.get("*/organizations/my", down),
      http.get("*/organizations/my/members", down),
      http.get("*/auth/registration-requests", down),
      http.get("*/organizations/my/invitations", down),
    );

    renderSection("/settings");

    expect(
      await screen.findByText("Could not load the organization"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("module-data-toggle")).toBeNull();
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: /try again|retry/i }),
      ).toHaveLength(1),
    );
  });

  it("keeps its switches away when a later organization read fails", async () => {
    const down = () => new HttpResponse(null, { status: 500 });
    const { queryClient } = renderSection("/settings");
    expect(await screen.findByTestId("module-data-toggle")).toBeInTheDocument();

    server.use(
      http.get("*/organizations/my", down),
      http.get("*/organizations/my/members", down),
      http.get("*/auth/registration-requests", down),
      http.get("*/organizations/my/invitations", down),
    );
    await act(async () => {
      await queryClient.invalidateQueries();
    });

    expect(
      await screen.findByText(
        "The organization could not be refreshed. What you see may be out of date.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("module-data-toggle")).toBeNull();
    expect(
      screen.getAllByRole("button", { name: /try again|retry/i }),
    ).toHaveLength(1);
  });
});
