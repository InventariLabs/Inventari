import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, beforeAll } from "vitest";
import type { SignInProvider } from "@/lib/api/admin";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { useAuthStore } from "@/store/authStore";
import { useFormGuardStore } from "@/store/formGuardStore";
import { server } from "@/test/mocks/server";
import type { User } from "@/types";
import SettingsSignInSection from "./SettingsSignInSection";
import { loadCalendar } from "@/components/ui/DateCalendar";

// The calendar is fetched apart from the screen; these tests open it at once.
beforeAll(async () => {
  await loadCalendar();
});

const PATH = "/api/v1/admin/sign-in-provider";
const OWNER: User = {
  id: "1",
  email: "owner@example.com",
  role: "admin",
  is_active: true,
  is_superuser: true,
  is_blocked: false,
  permissions: [],
};

const SAVED: SignInProvider = {
  is_configured: true,
  name: "Company login",
  issuer: "https://sso.example.com",
  client_id: "inventari",
  has_client_secret: true,
  is_enabled: true,
  is_proved: true,
  passwords_enabled: true,
  creates_members: false,
  member_role: "user",
  member_domains: [],
  organization_name: "My Organization",
  people_not_connected: 3,
  redirect_uri: "https://app.example.com/api/v1/auth/provider/callback",
  start_url: "/api/v1/auth/provider/start",
  client_secret_expires_on: null,
};

const MICROSOFT = "https://login.microsoftonline.com/tenant-id/v2.0";

// Two days of one month still ahead, so the calendar opens on both.
const EXPIRY_YEAR = new Date().getFullYear() + 1;
const STORED_EXPIRY = `${EXPIRY_YEAR}-03-10`;

const NOTHING_YET: SignInProvider = {
  ...SAVED,
  is_configured: false,
  name: "",
  issuer: "",
  client_id: "",
  has_client_secret: false,
  is_enabled: false,
  is_proved: false,
};

/** Render over a server holding *saved*; every body it is sent lands in the list. */
function renderPage(saved: SignInProvider) {
  const sent: unknown[] = [];
  let held = saved;
  server.use(
    http.get(PATH, () => HttpResponse.json(held)),
    http.put(PATH, async ({ request }) => {
      const body = (await request.json()) as Partial<SignInProvider>;
      sent.push(body);
      held = { ...held, ...body, has_client_secret: true };
      return HttpResponse.json(held);
    }),
  );
  const router = createMemoryRouter(
    [{ path: "*", element: <SettingsSignInSection /> }],
    { initialEntries: ["/settings/sign-in"] },
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <RouterProvider router={router} />
      </PageHeaderContext.Provider>
    </QueryClientProvider>,
  );
  return sent;
}

const passwords = () =>
  screen.findByRole("switch", { name: "Allow signing in with a password" });
const save = () => screen.findByRole("button", { name: "Save" });
const expiry = () =>
  screen.findByRole("combobox", { name: "Secret expires on" });
const microsoftStep = () => screen.queryByText(/Microsoft needs one more step/);

describe("SettingsSignInSection", () => {
  beforeEach(() => {
    act(() => useAuthStore.setState({ user: OWNER, isAuthenticated: true }));
  });

  it("tells an organization's administrator whose it is", () => {
    act(() =>
      useAuthStore.setState({ user: { ...OWNER, is_superuser: false } }),
    );
    renderPage(SAVED);

    expect(
      screen.getByText(/only the administrator of the installation/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("points at what is missing before asking the server", async () => {
    const user = userEvent.setup();
    const sent = renderPage(NOTHING_YET);

    await user.type(await screen.findByLabelText(/Name on the button/), "SSO");
    await user.click(await save());

    expect(await screen.findAllByText("Fill this in.")).toHaveLength(3);
    expect(screen.getByLabelText(/Issuer address/)).toHaveFocus();
    expect(sent).toEqual([]);
  });

  it("tests the connection as typed and shows the refusal at its field", async () => {
    const user = userEvent.setup();
    const tried: unknown[] = [];
    server.use(
      http.post(`${PATH}/test`, async ({ request }) => {
        tried.push(await request.json());
        return HttpResponse.json(
          {
            detail: {
              code: "SIGN_IN_SECRET_REQUIRED",
              message: "Enter the client secret.",
              field: "client_secret",
            },
          },
          { status: 400 },
        );
      }),
    );
    renderPage(SAVED);

    const issuer = await screen.findByLabelText(/Issuer address/);
    await user.clear(issuer);
    await user.type(issuer, "https://other.example.com");
    await user.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() =>
      expect(
        screen.getByLabelText(/Client secret/),
      ).toHaveAccessibleDescription(/Enter the client secret/),
    );
    expect(tried).toEqual([
      {
        issuer: "https://other.example.com",
        client_id: "inventari",
        client_secret: null,
      },
    ]);
  });

  it("saves the domains as a list and keeps the stored secret", async () => {
    const user = userEvent.setup();
    const sent = renderPage(SAVED);

    await user.click(
      await screen.findByRole("switch", {
        name: "Create accounts for people nobody invited",
      }),
    );
    await user.type(
      screen.getByLabelText(/Email domains let in/),
      "one.test, two.test",
    );
    await user.click(await save());

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      client_secret: null,
      creates_members: true,
      member_role: "user",
      member_domains: ["one.test", "two.test"],
      passwords_enabled: true,
    });
  });

  it("keeps passwords on until the administrator has come in through it", async () => {
    renderPage({ ...SAVED, is_proved: false });

    expect(await passwords()).toBeDisabled();
    expect(
      screen.getByRole("link", { name: "Try it: sign in with Company login" }),
    ).toHaveAttribute(
      "href",
      "/api/v1/auth/provider/start?next=/settings/sign-in",
    );
  });

  it("says how soon somebody blocked at the provider is out", async () => {
    renderPage(SAVED);

    expect(
      await screen.findByText(/loses access here within 7 days/),
    ).toHaveTextContent(
      "To shut somebody out at once, block them in Inventari.",
    );
  });

  it("names the way back before passwords are turned off", async () => {
    const user = userEvent.setup();
    const sent = renderPage(SAVED);

    await user.click(await passwords());

    expect(screen.getByText(/yet: 3\./)).toBeInTheDocument();
    expect(
      screen.getByText(/manage\.py user allow-passwords/),
    ).toBeInTheDocument();
    await user.click(await save());
    await waitFor(() =>
      expect(sent).toEqual([
        expect.objectContaining({ passwords_enabled: false }),
      ]),
    );
  });

  it("says that a changed connection turns passwords back on", async () => {
    const user = userEvent.setup();
    const sent = renderPage({ ...SAVED, passwords_enabled: false });

    await user.type(await screen.findByLabelText(/Client ID/), "-new");

    expect(screen.getByText(/turns passwords back on/)).toBeInTheDocument();
    expect(await passwords()).toBeChecked();
    await user.click(await save());
    await waitFor(() =>
      expect(sent).toEqual([
        expect.objectContaining({ passwords_enabled: true }),
      ]),
    );
  });

  it("holds a way out of the page until what was typed is saved", async () => {
    const user = userEvent.setup();
    renderPage(SAVED);
    const id = await screen.findByLabelText(/Client ID/);
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();

    await user.type(id, "-new");
    expect(useFormGuardStore.getState().dirtyForm).toBe("Sign-in");

    await user.click(await save());
    await waitFor(() =>
      expect(useFormGuardStore.getState().dirtyForm).toBeNull(),
    );
  });

  it("says that Microsoft needs one more step while its address is typed", async () => {
    const user = userEvent.setup();
    const sent = renderPage(NOTHING_YET);
    const issuer = await screen.findByLabelText(/Issuer address/);
    expect(microsoftStep()).toBeNull();

    await user.type(issuer, MICROSOFT);

    expect(microsoftStep()).toHaveTextContent(/Secret expires on/);
    expect(issuer).toHaveAccessibleDescription(/Microsoft needs one more step/);
    expect(
      screen.getByRole("link", { name: "Set-up steps for Microsoft" }),
    ).toHaveAttribute(
      "href",
      expect.stringMatching(/SIGN_IN_PROVIDER\.md#microsoft-entra-id$/),
    );
    expect(sent).toEqual([]);
  });

  it.each([
    MICROSOFT,
    "https://login.microsoftonline.us/tenant-id/v2.0",
    "https://login.partner.microsoftonline.cn/tenant-id/v2.0",
  ])("says it for the stored address %s", async (issuer) => {
    renderPage({ ...SAVED, issuer });

    await screen.findByLabelText(/Issuer address/);
    expect(microsoftStep()).toBeInTheDocument();
  });

  it("says nothing of Microsoft to another provider", async () => {
    renderPage({
      ...SAVED,
      issuer: "https://sso.example.com/login.microsoftonline.com",
    });

    await screen.findByLabelText(/Issuer address/);
    expect(microsoftStep()).toBeNull();
  });

  it("saves the day the secret expires", async () => {
    const user = userEvent.setup();
    const sent = renderPage({
      ...SAVED,
      client_secret_expires_on: STORED_EXPIRY,
    });

    await user.click(await expiry());
    await user.click(
      screen.getByRole("gridcell", { name: `March 15, ${EXPIRY_YEAR}` }),
    );
    await user.click(await save());

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      client_secret_expires_on: `${EXPIRY_YEAR}-03-15`,
    });
  });

  it("takes the date away when it is cleared", async () => {
    const user = userEvent.setup();
    const sent = renderPage({
      ...SAVED,
      client_secret_expires_on: STORED_EXPIRY,
    });

    await user.click(await expiry());
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await user.click(await save());

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ client_secret_expires_on: null });
  });

  it("drops the old date from the field when a new secret is typed", async () => {
    const user = userEvent.setup();
    const sent = renderPage({
      ...SAVED,
      client_secret_expires_on: STORED_EXPIRY,
    });
    expect(await expiry()).toHaveTextContent(String(EXPIRY_YEAR));

    await user.type(screen.getByLabelText(/Client secret/), "fresh");

    expect(await expiry()).not.toHaveTextContent(String(EXPIRY_YEAR));
    await user.click(await save());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).not.toHaveProperty("client_secret_expires_on");
  });

  it("leaves the stored date alone when something else is saved", async () => {
    const user = userEvent.setup();
    const sent = renderPage({
      ...SAVED,
      client_secret_expires_on: STORED_EXPIRY,
    });

    await user.type(await screen.findByLabelText(/Name on the button/), " 2");
    await user.click(await save());

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).not.toHaveProperty("client_secret_expires_on");
  });
});
