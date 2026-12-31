import { render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { useAuthStore } from "@/store/authStore";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { tokenStore } from "@/lib/api/client";
import App from "./App";

/**
 * A boot whose session owes the sign-in provider a new sign-in: a protected
 * page goes there and back, and the sign-in screen, where a refusal at the
 * provider lands, stays put.
 */
describe("a boot that finds a session too old", () => {
  const replace = vi.fn();

  beforeEach(() => {
    tokenStore.clear();
    useAuthStore.setState({
      user: null,
      isAuthenticated: false,
      isLoading: true,
      authUnavailable: false,
      signInAgainAt: null,
    });
    server.use(
      http.post("*/api/v1/auth/refresh", () =>
        HttpResponse.json(
          {
            detail: {
              code: "SIGN_IN_AGAIN",
              message: "It is time to sign in again.",
              start_url: "/api/v1/auth/provider/start",
            },
          },
          { status: 401 },
        ),
      ),
    );
    vi.stubGlobal("location", {
      ...window.location,
      pathname: "/inventory",
      search: "",
      hash: "",
      replace,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const renderAt = (path: string) =>
    render(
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

  it("takes a protected page to the provider, to come back to it", async () => {
    renderAt("/inventory");

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith(
        "/api/v1/auth/provider/start?next=%2Finventory",
      );
    });
    expect(
      screen.queryByText("Sign in to your account"),
    ).not.toBeInTheDocument();
  });

  it("leaves the sign-in screen where it is", async () => {
    server.use(
      http.get("*/api/v1/auth/provider/refusal", () =>
        HttpResponse.json({ message: "The provider did not answer." }),
      ),
    );
    renderAt("/login?signInError=sign_in_issuer_unreachable");

    expect(
      await screen.findByText("Sign in to your account"),
    ).toBeInTheDocument();
    expect(useAuthStore.getState().signInAgainAt).not.toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });
});
