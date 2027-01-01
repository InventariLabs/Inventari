import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, it, expect, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import SettingsEmailTab from "./SettingsEmailTab";
import { toast } from "sonner";
import { queryKeys } from "@/hooks/queries/keys";
import { useFormGuardStore } from "@/store/formGuardStore";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

const baseOrg = {
  id: "org-1",
  name: "Test Org",
  currency: "PLN",
  created_at: "2026-01-01T00:00:00Z",
  created_by: null,
  enabled_modules: ["core", "items"],
};

function mockSmtp(smtp: Record<string, unknown>) {
  server.use(
    http.get("*/organizations/my", () =>
      HttpResponse.json({
        ...baseOrg,
        can_send_email: true,
        settings: { smtp },
      }),
    ),
  );
}

async function renderExpanded() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <SettingsEmailTab />
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByText("Email Server (SMTP)"));
  return { ...utils, queryClient };
}

describe("SettingsEmailTab", () => {
  it("reads the encryption of a configuration saved before the field existed", async () => {
    // The stored port resolves to the transport it implies (465 is TLS from the
    // first byte), and the screen says which one that is.
    mockSmtp({ host: "smtp.example.com", port: 465, user: "u", password: "p" });
    await renderExpanded();

    await waitFor(() =>
      expect(
        screen.getByText("SSL/TLS (usually port 465)"),
      ).toBeInTheDocument(),
    );
  });

  it("warns when the administrator chooses no encryption at all", async () => {
    mockSmtp({
      host: "smtp.example.com",
      port: 25,
      user: "u",
      password: "p",
      encryption: "none",
    });
    await renderExpanded();

    await waitFor(() =>
      expect(
        screen.getByText(
          "Without encryption the username, password and message travel in plain text.",
        ),
      ).toBeInTheDocument(),
    );
  });

  it("keeps the test button's label while the test is running", async () => {
    mockSmtp({ host: "smtp.example.com", port: 587, user: "u", password: "p" });
    server.use(
      http.post(
        "*/organizations/my/test-email",
        () => new Promise(() => undefined),
      ),
    );
    await renderExpanded();

    const testButton = await screen.findByRole("button", {
      name: /Send Test Email/,
    });
    await userEvent.click(testButton);

    // The connection can take as long as the SMTP timeout allows; a button
    // that becomes a bare spinner stops saying what is being waited on.
    await waitFor(() =>
      expect(testButton.querySelector(".animate-spin")).toBeInTheDocument(),
    );
    expect(testButton).toBeDisabled();
    expect(screen.getByText("Send Test Email")).toBeInTheDocument();
  });
});

describe("SettingsEmailTab — a field reported wrong", () => {
  it("stops being reported once it is edited", async () => {
    mockSmtp({ port: 587 });
    await renderExpanded();

    await userEvent.click(
      await screen.findByRole("button", { name: /Save Email Settings/ }),
    );
    expect(await screen.findByText(/host is required/i)).toBeInTheDocument();

    await userEvent.type(
      screen.getByLabelText(/SMTP Host/i),
      "smtp.example.com",
    );

    expect(screen.queryByText(/host is required/i)).not.toBeInTheDocument();
  });

  it("offers the organization's name as the sender when none is chosen", async () => {
    mockSmtp({ host: "smtp.example.com", port: 587 });
    await renderExpanded();

    const sender = await screen.findByLabelText("Sender Name");
    expect(sender).toHaveValue("");
    expect(sender).toHaveAttribute("placeholder", "Test Org");
  });
});

describe("SettingsEmailTab — saving", () => {
  it("says which settings were saved", async () => {
    mockSmtp({ host: "relay.internal", port: 25, user: "", password: "" });
    server.use(
      http.put("*/api/v1/organizations", () => HttpResponse.json(baseOrg)),
    );
    await renderExpanded();

    await userEvent.click(
      await screen.findByRole("button", { name: /Save Email Settings/ }),
    );

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Mail server settings saved"),
    );
  });
});

describe("SettingsEmailTab — the login", () => {
  it("names the missing password instead of saving half a login", async () => {
    mockSmtp({
      host: "relay.internal",
      port: 25,
      user: "mailer",
      password: "",
    });
    const saved = vi.fn();
    server.use(
      http.put("*/api/v1/organizations", () => {
        saved();
        return HttpResponse.json(baseOrg);
      }),
    );
    await renderExpanded();

    await userEvent.click(
      await screen.findByRole("button", { name: /Save Email Settings/ }),
    );

    expect(
      await screen.findByText(/Enter the password for this username/),
    ).toBeInTheDocument();
    expect(saved).not.toHaveBeenCalled();
  });

  it("lets a relay that asks for no login be tested", async () => {
    mockSmtp({ host: "relay.internal", port: 25, encryption: "none" });
    const tested = vi.fn();
    server.use(
      http.post("*/organizations/my/test-email", () => {
        tested();
        return HttpResponse.json({ message: "ok" });
      }),
    );
    await renderExpanded();

    await userEvent.click(
      await screen.findByRole("button", { name: /Send Test Email/ }),
    );

    await waitFor(() => expect(tested).toHaveBeenCalled());
  });
});

describe("SettingsEmailTab — the state, before anything is expanded", () => {
  function renderCollapsed(canSend: boolean) {
    server.use(
      http.get("*/organizations/my", () =>
        HttpResponse.json({ ...baseOrg, can_send_email: canSend }),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={queryClient}>
        <SettingsEmailTab />
      </QueryClientProvider>,
    );
  }

  it("opens by itself where the installation cannot send mail", async () => {
    renderCollapsed(false);

    expect(await screen.findByText("Not configured")).toBeInTheDocument();
    expect(await screen.findByLabelText(/SMTP Host/i)).toBeInTheDocument();
  });

  it("says it can, when the server can send", async () => {
    // Read from the server, not from the organization's own SMTP block: an
    // installation-wide mail server sends for organizations that have none.
    renderCollapsed(true);

    expect(await screen.findByText("Sends mail")).toBeInTheDocument();
    expect(screen.queryByLabelText(/SMTP Host/i)).not.toBeInTheDocument();
  });
});

describe("SettingsEmailTab — a failed organization read", () => {
  it("keeps the heading and says the mail server settings could not be loaded", async () => {
    server.use(
      http.get("*/organizations/my", () =>
        HttpResponse.json({ detail: "boom" }, { status: 500 }),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <SettingsEmailTab />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole("heading", { name: "Email Server (SMTP)" }),
    ).toBeInTheDocument();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the mail server settings.");
    expect(
      within(alert).getByRole("button", { name: /try again/i }),
    ).toBeInTheDocument();
  });
});

describe("SettingsEmailTab — on the public demo", () => {
  function renderDemo(initStatus: Record<string, unknown>) {
    server.use(
      http.get("*/auth/init-status", () => HttpResponse.json(initStatus)),
      http.get("*/organizations/my", () =>
        HttpResponse.json({ ...baseOrg, can_send_email: true }),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={queryClient}>
        <SettingsEmailTab />
      </QueryClientProvider>,
    );
  }

  it("says where mail is captured instead of offering the form", async () => {
    // A demo publishes its administrator login, so the form would let any
    // visitor aim the demo server at a host they choose. The backend refuses
    // the save and ignores stored settings; the screen says what happens
    // instead and where to read what the app would have sent.
    renderDemo({
      is_initialized: true,
      is_demo: true,
      demo_inbox_url: "https://demo.example/mailpit/",
    });

    expect(
      await screen.findByText(/the app sends no real email/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /open the demo inbox/i }),
    ).toHaveAttribute("href", "https://demo.example/mailpit/");
    // No accordion and no form: nothing here can be typed at, because nothing
    // here would take effect.
    expect(
      screen.queryByRole("button", { name: /Email Server/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("SMTP Host")).not.toBeInTheDocument();
  });

  it("says mail is captured even when the inbox URL is missing", async () => {
    // The marker and the URL are separate keys: a demo that forgot the URL
    // still refuses the settings, and the screen must not pretend otherwise
    // or render a dead link.
    renderDemo({ is_initialized: true, is_demo: true });

    expect(
      await screen.findByText(/the app sends no real email/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /open the demo inbox/i }),
    ).not.toBeInTheDocument();
  });
});

describe("SettingsEmailTab — the organization refetched under the form", () => {
  it("keeps the typed host and takes the new sender name", async () => {
    mockSmtp({ host: "old.example.com", port: 587 });
    const { queryClient } = await renderExpanded();
    const host = await screen.findByLabelText(/SMTP Host/i);
    await userEvent.clear(host);
    await userEvent.type(host, "new.example.com");

    mockSmtp({ host: "old.example.com", port: 587, from_name: "Office" });
    await queryClient.refetchQueries({
      queryKey: queryKeys.organization.detail,
    });

    await waitFor(() =>
      expect(screen.getByLabelText("Sender Name")).toHaveValue("Office"),
    );
    expect(host).toHaveValue("new.example.com");
  });

  it("starts from another organization's server", async () => {
    mockSmtp({ host: "old.example.com", port: 587 });
    const { queryClient } = await renderExpanded();
    const host = await screen.findByLabelText(/SMTP Host/i);
    await userEvent.type(host, ".pl");

    queryClient.setQueryData(queryKeys.organization.detail, {
      ...baseOrg,
      id: "org-2",
      settings: { smtp: { host: "other.example.com", port: 25 } },
    });

    await waitFor(() => expect(host).toHaveValue("other.example.com"));
  });

  it("asks before leaving with an unsaved change, until it is saved", async () => {
    mockSmtp({ host: "relay.internal", port: 25 });
    server.use(http.put("*/organizations", () => HttpResponse.json(baseOrg)));
    await renderExpanded();
    const dirtyForm = () => useFormGuardStore.getState().dirtyForm;
    expect(dirtyForm()).toBeNull();

    await userEvent.type(await screen.findByLabelText("Sender Name"), "Office");
    expect(dirtyForm()).toBe("The mail server settings");

    mockSmtp({ host: "relay.internal", port: 25, from_name: "Office" });
    await userEvent.click(
      screen.getByRole("button", { name: /Save Email Settings/ }),
    );
    await waitFor(() => expect(dirtyForm()).toBeNull());
  });
});

describe("SettingsEmailTab — the port", () => {
  it("can be emptied and typed again, and is saved as a number", async () => {
    mockSmtp({ host: "relay.internal", port: 587 });
    let saved: { settings?: { smtp?: { port?: unknown } } } = {};
    server.use(
      http.put("*/organizations", async ({ request }) => {
        saved = (await request.json()) as typeof saved;
        return HttpResponse.json(baseOrg);
      }),
    );
    await renderExpanded();
    const port = await screen.findByLabelText("SMTP Port");
    const save = screen.getByRole("button", { name: /Save Email Settings/ });

    await userEvent.clear(port);
    expect(port).toHaveValue(null);
    await userEvent.click(save);
    expect(port).toBeInvalid();
    expect(saved).toEqual({});

    await userEvent.type(port, "25");
    expect(port).toHaveValue(25);
    await userEvent.click(save);
    await waitFor(() => expect(saved.settings?.smtp?.port).toBe(25));
  });
});

describe("SettingsEmailTab — a refused sender address", () => {
  beforeEach(() => {
    vi.mocked(toast.error).mockClear();
  });

  const sender = async () => screen.findByLabelText("Sender Email");

  it("marks the field when the save is refused, until it is edited", async () => {
    const sentence =
      "The email server settings are not valid: The address needs an @ sign";
    mockSmtp({ host: "relay.internal", port: 587 });
    server.use(
      http.put("*/organizations", () =>
        HttpResponse.json(
          {
            detail: {
              code: "SMTP_CONFIG_INVALID",
              message: sentence,
              field: "from_email",
            },
          },
          { status: 400 },
        ),
      ),
    );
    await renderExpanded();
    await userEvent.type(await sender(), "shop");
    await userEvent.click(
      screen.getByRole("button", { name: /Save Email Settings/ }),
    );

    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(await sender()).toBeInvalid();
    expect(toast.error).not.toHaveBeenCalled();

    await userEvent.type(await sender(), "@example.com");
    expect(await sender()).toBeValid();
  });

  it("marks the field when the test is refused", async () => {
    mockSmtp({ host: "relay.internal", port: 587 });
    server.use(
      http.post("*/organizations/my/test-email", () =>
        HttpResponse.json(
          {
            detail: [
              {
                loc: ["body", "from_email"],
                msg: "The address needs an @ sign",
                type: "value_error",
              },
            ],
          },
          { status: 422 },
        ),
      ),
    );
    await renderExpanded();
    await userEvent.type(await sender(), "shop");
    await userEvent.click(
      screen.getByRole("button", { name: /Send Test Email/ }),
    );

    expect(
      await screen.findByText("The address needs an @ sign"),
    ).toBeInTheDocument();
    expect(await sender()).toBeInvalid();
  });

  it("says the settings were not saved when the server fails", async () => {
    mockSmtp({ host: "relay.internal", port: 587 });
    server.use(
      http.put(
        "*/organizations",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    await renderExpanded();
    await userEvent.type(await sender(), "shop@example.com");
    await userEvent.click(
      screen.getByRole("button", { name: /Save Email Settings/ }),
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The mail server settings were not saved. Try again.",
      ),
    );
  });
});
