import { cleanup, render, screen, within } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { ModulesProvider } from "@/contexts/ModulesContext";
import type { InitStatus } from "@/lib/api/auth";
import App from "@/App";
import { useAuthStore } from "@/store/authStore";
import PrivacyPage from "./PrivacyPage";

/**
 * The privacy page: public, the same text on every install, and the one part
 * that differs — who runs it — read from the server's configuration.
 */
describe("PrivacyPage", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  });

  const serveStatus = (status: Partial<InitStatus>) =>
    server.use(
      http.get("/api/v1/auth/init-status", () =>
        HttpResponse.json({
          is_initialized: true,
          log_retention_days: 30,
          ...status,
        }),
      ),
    );

  const renderPage = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/privacy"]}>
          <PrivacyPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  describe("the way back", () => {
    const initial = useAuthStore.getState();
    afterEach(() => {
      // Unmount first: resetting the store under a mounted page is an update
      // outside act.
      cleanup();
      useAuthStore.setState(initial, true);
    });

    it("leads a visitor to the sign-in screen", async () => {
      serveStatus({});
      renderPage();

      expect(
        await screen.findByRole("link", { name: "Back to sign in" }),
      ).toHaveAttribute("href", "/login");
    });

    it("leads someone who is signed in back to the app", async () => {
      useAuthStore.setState({
        user: { email: "ola@example.com" } as ReturnType<
          typeof useAuthStore.getState
        >["user"],
      });
      serveStatus({ operator_name: "Example Foods Ltd" });
      renderPage();
      await screen.findByText("It is run by Example Foods Ltd.");

      expect(
        await screen.findByRole("link", { name: "Back to the app" }),
      ).toHaveAttribute("href", "/");
      expect(
        screen.queryByRole("link", { name: "Back to sign in" }),
      ).not.toBeInTheDocument();
    });
  });

  it("names the operator and links an email contact as a message", async () => {
    serveStatus({
      operator_name: "Example Foods Ltd",
      operator_contact: "privacy@example.com",
    });

    renderPage();

    expect(
      await screen.findByText("It is run by Example Foods Ltd."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "privacy@example.com" }),
    ).toHaveAttribute("href", "mailto:privacy@example.com");
    expect(
      screen.getByText(/Ask the operator of this installation \(see above\)/),
    ).toBeInTheDocument();
    // Configured, so no server setting is named anywhere.
    expect(
      screen.queryByText(/OPERATOR_NAME|OPERATOR_CONTACT/),
    ).not.toBeInTheDocument();
  });

  it("says plainly that an unconfigured install names nobody and still says who to ask", async () => {
    serveStatus({ operator_name: null, operator_contact: null });

    renderPage();

    expect(
      await screen.findByText("Its operator has not published their name."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "No contact has been published — ask whoever gave you access to it.",
      ),
    ).toBeInTheDocument();
    // The page is public: the server settings behind the missing name are
    // the administrator's business, not a visitor's.
    expect(
      screen.queryByText(/OPERATOR_NAME|OPERATOR_CONTACT/),
    ).not.toBeInTheDocument();
    // The request section points at the person the reader can actually ask,
    // not at an operator named above that the page never names.
    expect(
      screen.getByText(/Ask whoever gave you access to this installation/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Ask the operator of this installation \(see above\)/),
    ).not.toBeInTheDocument();
  });

  it("points at whoever gave access when a name is published without a contact", async () => {
    serveStatus({ operator_name: "Example Foods Ltd", operator_contact: null });

    renderPage();

    expect(
      await screen.findByText("It is run by Example Foods Ltd."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Ask whoever gave you access to this installation/),
    ).toBeInTheDocument();
  });

  it("opens a web-address contact and never puts another scheme in a link", async () => {
    serveStatus({
      operator_name: "Example",
      operator_contact: "https://example.com/contact",
    });
    const { unmount } = renderPage();

    expect(
      await screen.findByRole("link", { name: "https://example.com/contact" }),
    ).toHaveAttribute("href", "https://example.com/contact");
    unmount();

    queryClient.clear();
    serveStatus({
      operator_name: "Example",
      operator_contact: "javascript:alert(1)",
    });
    renderPage();

    expect(await screen.findByText("javascript:alert(1)")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "javascript:alert(1)" }),
    ).not.toBeInTheDocument();
  });

  it("tells an ordinary install's visitor how to ask for a copy or deletion", async () => {
    serveStatus({ is_demo: false });

    renderPage();

    expect(
      await screen.findByText(/for a copy of the data held about you/),
    ).toBeInTheDocument();
    // GDPR art. 13 asks for the storage period, and it is the operator's
    // configured one, not a number written into the page.
    expect(
      screen.getByText(/kept for 30 days and then deleted/),
    ).toBeInTheDocument();
    // Deletion rewrites the account, not what was written about it before:
    // the page says so rather than promising an anonymous history.
    expect(
      screen.getByText(/can remain in records written before the deletion/),
    ).toBeInTheDocument();
    // ...nor what the organization keeps about the person, which erasure
    // leaves to the organization on purpose.
    expect(
      screen.getByText(/the records the organization keeps about people/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/anonymous account/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "This is a public demo" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/a second cookie/)).not.toBeInTheDocument();
  });

  it("tells a demo visitor what the nightly wipe deletes and how long the server's logs are kept", async () => {
    serveStatus({ is_demo: true, log_retention_days: 7 });

    renderPage();

    const demo = (
      await screen.findByRole("heading", { name: "This is a public demo" })
    ).closest("section");
    expect(demo).not.toBeNull();
    expect(
      within(demo as HTMLElement).getByText(/Every night the whole demo/),
    ).toBeInTheDocument();
    expect(
      within(demo as HTMLElement).getByText(/one inbox that every visitor/),
    ).toBeInTheDocument();
    expect(screen.getByText(/a second cookie/)).toBeInTheDocument();
    // The retention is the demo's own seven days, from the server, not the
    // production default.
    expect(
      screen.getByText(/kept for 7 days and then deleted/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        /technical logs are not part of that wipe; they are kept/,
      ),
    ).not.toBeInTheDocument();
    // The way to the operator stays open for ordinary requests.
    expect(
      screen.getByText(/for a copy of the data held about you/),
    ).toBeInTheDocument();
  });

  it("does not claim an operator is unset when the server could not be asked", async () => {
    server.use(
      http.get(
        "/api/v1/auth/init-status",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );

    renderPage();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(
      screen.queryByText("Its operator has not published their name."),
    ).not.toBeInTheDocument();
  });

  it("is a route of the application that renders without a session", async () => {
    serveStatus({ operator_name: "Example Foods Ltd" });

    render(
      <QueryClientProvider client={queryClient}>
        <ModulesProvider>
          <App initialEntries={["/privacy"]} />
        </ModulesProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole("heading", { name: "Privacy", level: 2 }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("It is run by Example Foods Ltd."),
    ).toBeInTheDocument();
    // Still here, not sent on to the sign-in form.
    expect(
      screen.queryByRole("button", { name: /Sign in/i }),
    ).not.toBeInTheDocument();
  });
});
