import { render, screen } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { useAuthStore } from "@/store/authStore";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { tokenStore } from "@/lib/api/client";
import App from "./App";

describe("the list of enabled modules cannot be read", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    tokenStore.set("test-token");
    useAuthStore.setState({
      user: {
        id: "1",
        full_name: "Test User",
        email: "test@example.com",
        preferred_language: "en" as const,
        role: "admin",
        is_active: true,
        is_superuser: false,
        is_blocked: false,
        permissions: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      isAuthenticated: true,
      isLoading: false,
      authUnavailable: false,
      checkAuth: vi.fn(),
    });
    server.use(
      http.get("*/api/v1/modules/my", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
    );
  });

  it("says so inside the application shell, with a way to ask again", async () => {
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ModulesProvider>
          <App initialEntries={["/apps"]} />
        </ModulesProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("The module list could not be read"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toContainElement(
      screen.getByRole("button", { name: "Try again" }),
    );
    expect(screen.queryByText("Page Not Found")).not.toBeInTheDocument();
  });
});
