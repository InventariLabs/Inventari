import { StrictMode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import JoinOrganizationPage from "./JoinOrganizationPage";
import { logger } from "@/utils/logger";
import { useAuthStore } from "@/store/authStore";
import type { AuthState } from "@/store/authStore";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import userEvent from "@testing-library/user-event";
import { fakeClock, nextTurn, settle, turns } from "@/test/time";
import { queryKeys } from "@/hooks/queries/keys";

/**
 * The join link is the one door into an existing organization for somebody
 * without an account, so what this page does with a dead code decides
 * whether the visitor ends up in the inviting organization or — the trap —
 * in one they minted themselves from /register.
 */

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const INVALID_LINK =
  "This invitation link is missing its invite code. Ask for a new invitation and open the full link.";

function renderJoin(initialPath: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/join" element={<JoinOrganizationPage />} />
          <Route path="/join/:token" element={<JoinOrganizationPage />} />
          <Route
            path="/register"
            element={<div data-testid="register-landing" />}
          />
          <Route path="/login" element={<div data-testid="login-landing" />} />
          <Route path="/" element={<div>home-stub</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("JoinOrganizationPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ isAuthenticated: false, isLoading: false });
  });

  it("shows the written message instead of the silent login redirect when the link carries no code", () => {
    // No code at all is a malformed link, and the page answers it with the
    // same broken-link card a dead code gets: the card names the problem, not
    // the generic error heading with a house icon, and it offers the way on.
    renderJoin("/join");

    expect(screen.getByText("Link Not Found")).toBeInTheDocument();
    expect(screen.getByText(INVALID_LINK)).toBeVisible();
    expect(screen.queryByText("An error occurred")).not.toBeInTheDocument();
    expect(screen.queryByText("home-stub")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Go to login" }),
    ).toBeInTheDocument();
  });

  it("keeps a link that carries a live code out of the invalid-link card", async () => {
    server.use(
      http.get("/public/invitation/INVITE-123", () =>
        HttpResponse.json({ valid: true }),
      ),
    );

    renderJoin("/join?code=INVITE-123");

    // A code that checks out live never reads as an invalid link — and a
    // signed-out reader with a working invite is on their way to register.
    expect(screen.queryByText(INVALID_LINK)).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("register-landing")).toBeInTheDocument();
    });
  });

  it("does not ask a signed-out visitor's organization on the way to registration", async () => {
    // The organization is read only to tell "already a member" from "joined",
    // which needs a session. Asked without one, it is refused with a 401 — an
    // error in the console and a token refresh for a visitor who has none.
    const organizationAsked = vi.fn();
    server.use(
      http.get("/api/v1/organizations/my", () => {
        organizationAsked();
        return HttpResponse.json({}, { status: 401 });
      }),
      http.get("/public/invitation/SIGNEDOUT1", () =>
        HttpResponse.json({ valid: true }),
      ),
    );

    renderJoin("/join/SIGNEDOUT1");

    await waitFor(() => {
      expect(screen.getByTestId("register-landing")).toBeInTheDocument();
    });
    expect(organizationAsked).not.toHaveBeenCalled();
  });

  it("tells the reader a dead path-form link is dead instead of redirecting", async () => {
    // A dead link such as /join/QACFAKETOKEN123 must not fall through the
    // catch-all to "/" and, signed out, silently on to /login — where
    // registering mints an organization of one's own instead of joining.
    server.use(
      http.get("/public/invitation/QACFAKETOKEN123", () =>
        HttpResponse.json(
          { detail: "Invalid organization invitation" },
          { status: 404 },
        ),
      ),
    );

    renderJoin("/join/QACFAKETOKEN123");

    expect(
      await screen.findByText(
        "This invitation link is invalid or has already expired.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Link Not Found")).toBeInTheDocument();
    // Who issues the new link is named as whoever sent the invitation, not
    // as "your organization" before the visitor belongs to one.
    expect(
      screen.getByText("Ask whoever sent you the invitation for a fresh link."),
    ).toBeInTheDocument();
  });

  it("offers the sign-in form from a dead invitation to a signed-out visitor", async () => {
    server.use(
      http.get("/public/invitation/DEADCODE", () =>
        HttpResponse.json(
          { detail: "Invalid organization invitation" },
          { status: 404 },
        ),
      ),
    );

    renderJoin("/join/DEADCODE");

    expect(await screen.findByText("Link Not Found")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Go to login" }));
    expect(screen.getByTestId("login-landing")).toBeInTheDocument();
  });

  it("offers the way back to the app from a dead invitation when signed in", async () => {
    useAuthStore.setState({ isAuthenticated: true, isLoading: false });
    vi.spyOn(logger, "error").mockImplementation(() => {});
    server.use(
      http.post("/api/v1/organizations/join", () =>
        HttpResponse.json(
          { detail: "Organization not found" },
          { status: 404 },
        ),
      ),
    );

    renderJoin("/join?code=DEADCODE");

    expect(await screen.findByText("Link Not Found")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByText("home-stub")).toBeInTheDocument();
  });

  it("keeps the product shell and the language choice on a broken link", async () => {
    server.use(
      http.get("/public/invitation/DEADCODE", () =>
        HttpResponse.json(
          { detail: "Invalid organization invitation" },
          { status: 404 },
        ),
      ),
    );

    renderJoin("/join/DEADCODE");

    expect(await screen.findByText("Link Not Found")).toBeInTheDocument();
    expect(screen.getAllByText("Inventari").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: /Language/ }),
    ).toBeInTheDocument();
  });

  it("keeps a live path-form link working: on to registration with the code", async () => {
    server.use(
      http.get("/public/invitation/GOODCODE", () =>
        HttpResponse.json({ valid: true }),
      ),
    );

    renderJoin("/join/GOODCODE");

    await waitFor(() => {
      expect(screen.getByTestId("register-landing")).toBeInTheDocument();
    });
  });

  it("still reads the code from the query the invitation mail sends", async () => {
    server.use(
      http.get("/public/invitation/QUERYCODE1", () =>
        HttpResponse.json({ valid: true }),
      ),
    );

    renderJoin("/join?code=QUERYCODE1");

    await waitFor(() => {
      expect(screen.getByTestId("register-landing")).toBeInTheDocument();
    });
  });

  it("answers a signed-in 404 with the card and exactly one join attempt", async () => {
    useAuthStore.setState({ isAuthenticated: true, isLoading: false });
    // The page logs the refusal before it classifies it; the log line is not
    // what this test is about, and the console gate is.
    vi.spyOn(logger, "error").mockImplementation(() => {});
    let joinAttempts = 0;
    server.use(
      http.post("/api/v1/organizations/join", async () => {
        joinAttempts += 1;
        await nextTurn(2);
        return HttpResponse.json(
          { detail: "Organization not found" },
          { status: 404 },
        );
      }),
    );

    renderJoin("/join?code=STALECOD");

    expect(await screen.findByText("Link Not Found")).toBeInTheDocument();
    expect(
      screen.getByText("Ask whoever sent you the invitation for a fresh link."),
    ).toBeInTheDocument();
    // The refusal is final: nothing behind the card asks again, or the
    // endpoint's rate limit locks the reader out for an hour. A join effect
    // dependency that changes with the mutation's state loops here; the
    // handler answering turns later keeps pending and refused in separate
    // React commits, so that such a change is seen.
    await turns(50);
    expect(joinAttempts).toBe(1);
  });

  it("tells a signed-in stranger the live link is for another address and offers both ways out", async () => {
    useAuthStore.setState({ isAuthenticated: true, isLoading: false });
    useAuthStore.setState({
      user: { email: "admin@example.com" } as AuthState["user"],
    });
    vi.spyOn(logger, "error").mockImplementation(() => {});
    const logout = vi.fn().mockResolvedValue(undefined);
    useAuthStore.setState({ logout });
    server.use(
      http.post("/api/v1/organizations/join", () =>
        HttpResponse.json(
          {
            detail: {
              code: "INVITATION_OTHER_ADDRESS",
              message:
                "This invitation was issued for a different email address",
            },
          },
          { status: 409 },
        ),
      ),
    );

    renderJoin("/join?code=LIVECODE");

    expect(
      await screen.findByText("This link is for another address"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Link Not Found")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "You are signed in as admin@example.com. This invitation was written for a different address. Sign out to accept it as the invited person.",
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Inventari").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("button", { name: /Language/ }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(logout).toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "Back to the app" }),
    );
    expect(screen.getByText("home-stub")).toBeInTheDocument();
  });

  it("answers a failed join with one message and a retry, not the bare title twice", async () => {
    useAuthStore.setState({ isAuthenticated: true, isLoading: false });
    vi.spyOn(logger, "error").mockImplementation(() => {});
    server.use(
      http.post("/api/v1/organizations/join", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );

    renderJoin("/join?code=LIVECODE");

    expect(
      await screen.findByText(/cannot tell whether the invitation was used/),
    ).toBeInTheDocument();
    expect(screen.getAllByText("An error occurred")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("spends a code on one attempt even under StrictMode's double effect-invoke", async () => {
    // The app mounts inside React.StrictMode (main.tsx), which invokes the
    // effect twice in the mount commit, before any state has moved. The join
    // is sent from that commit when the organization is already cached, so
    // only a latch that holds between the two invocations keeps it to one
    // POST; a second one is judged dead and calls a working link invalid.
    useAuthStore.setState({ isAuthenticated: true, isLoading: false });
    vi.spyOn(logger, "error").mockImplementation(() => {});
    let joinAttempts = 0;
    const own = { id: "org-own", name: "Own Org" };
    server.use(
      http.get("/api/v1/organizations/my", () => HttpResponse.json(own)),
      http.post("/api/v1/organizations/join", async () => {
        joinAttempts += 1;
        await nextTurn(2);
        return HttpResponse.json(
          { detail: "Organization not found" },
          { status: 404 },
        );
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(queryKeys.organization.detail, own);
    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={["/join?code=STRICTCODE1"]}>
            <Routes>
              <Route path="/join" element={<JoinOrganizationPage />} />
              <Route path="/join/:token" element={<JoinOrganizationPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>,
    );

    expect(await screen.findByText("Link Not Found")).toBeInTheDocument();
    await turns(50);
    expect(joinAttempts).toBe(1);
  });

  it("spends a code once when joining moves the reader to another organization", async () => {
    // A successful join refreshes the organization, which the join effect
    // reads: the same code must not be sent again, or its answer ("you are
    // already in") is announced over the arrival. The fake clock keeps the
    // page reload scheduled after the arrival from firing.
    fakeClock();
    useAuthStore.setState({ isAuthenticated: true, isLoading: false });
    const joined = { id: "org-new", name: "New Org" };
    let current = { id: "org-old", name: "Old Org" };
    let joinAttempts = 0;
    server.use(
      http.get("/api/v1/organizations/my", () => HttpResponse.json(current)),
      http.post("/api/v1/organizations/join", () => {
        joinAttempts += 1;
        current = joined;
        return HttpResponse.json(joined);
      }),
    );

    renderJoin("/join?code=NEWCODE1");

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await settle();
    expect(joinAttempts).toBe(1);
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("says the reader is already a member when the link is for their own organization", async () => {
    // The endpoint answers 200 either way (nothing is written and the code
    // stays unspent for a member), so the page compares the organization it
    // gets back with the one the reader already had.
    useAuthStore.setState({ isAuthenticated: true, isLoading: false });
    const own = { id: "org-own", name: "Own Org" };
    server.use(
      http.get("/api/v1/organizations/my", () => HttpResponse.json(own)),
      http.post("/api/v1/organizations/join", () => HttpResponse.json(own)),
    );

    renderJoin("/join?code=OWNCODE1");

    expect(await screen.findByText("home-stub")).toBeInTheDocument();
    expect(toast.info).toHaveBeenCalledWith(
      "You are already a member of this organization",
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});
