/**
 * A settings control sends what the reader changed and nothing else, so a
 * screen opened before somebody else's save cannot write it back.
 *
 * The first case reads the source tree for the controls, so a new one has to be
 * driven here too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { signInWith, signOut } from "@/test/auth";
import { ModuleSettingsForm } from "@/modules/settings/components/ModuleSettingsForm";
import ModuleDataVisibilitySettings from "@/modules/settings/components/ModuleDataVisibilitySettings";
import OrganizationSettings from "@/modules/settings/components/OrganizationSettings";
import PermanentDeleteSettings from "@/modules/settings/components/PermanentDeleteSettings";
import SettingsEmailTab from "@/modules/settings/components/SettingsEmailTab";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));
vi.mock("@/components/Slot", () => ({ Slot: () => null }));

/** Every source file that saves the organization or a module's settings. */
const WRITE =
  /\b(useUpdateOrganization|useUpdateModuleSettings)\(|\b(organizationsApi\.update|modulesApi\.updateSettings)\(/;
/** The two hooks' own files declare the calls, and are not controls. */
const HOOKS = [
  "modules/settings/hooks/useOrganization.ts",
  "modules/settings/hooks/useModuleSettings.ts",
];
const DRIVEN = [
  "modules/settings/components/ModuleDataVisibilitySettings.tsx",
  "modules/settings/components/ModuleSettingsForm.tsx",
  "modules/settings/components/OrganizationSettings.tsx",
  "modules/settings/components/PermanentDeleteSettings.tsx",
  "modules/settings/components/SettingsEmailTab.tsx",
];

const stored = {
  id: "org-1",
  name: "Test Org",
  currency: "PLN",
  timezone: "UTC",
  country: "PL",
  tax_id: "123",
  address: { street: "Old Street 1", city: "Warsaw", postal_code: "00-001" },
  created_at: "2026-01-01T00:00:00Z",
  enabled_modules: ["core", "items"],
  can_send_email: false,
  settings: {
    allow_permanent_delete: true,
    show_module_data: false,
    smtp: { host: "smtp.example.com", port: 587, user: "", password: "" },
  },
};

let sent: unknown[] = [];

beforeEach(() => {
  sent = [];
  signInWith(["admin:access"], { role: "admin" });
  const record = async ({ request }: { request: Request }) => {
    sent.push(await request.json());
    return HttpResponse.json(stored);
  };
  server.use(
    http.get("*/organizations/my", () => HttpResponse.json(stored)),
    http.get("*/organizations/my/invitations", () =>
      HttpResponse.json(onePage([])),
    ),
    http.get("*/organizations/my/members", () =>
      HttpResponse.json(onePage([])),
    ),
    http.get("*/auth/registration-requests", () =>
      HttpResponse.json(onePage([])),
    ),
    http.put("*/organizations", record),
    http.put("*/modules/:name/settings", record),
  );
});
afterEach(signOut);

function show(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

async function saveMail() {
  await userEvent.click(
    screen.getByRole("button", { name: "Save Email Settings" }),
  );
}

/** The mail server form over *smtp* as the organization stores it. */
async function showMailServer(smtp: Record<string, unknown> | undefined) {
  server.use(
    http.get("*/organizations/my", () =>
      HttpResponse.json({ ...stored, settings: { smtp } }),
    ),
  );
  show(<SettingsEmailTab />);
  // The card opens once the organization is read.
  await screen.findByRole("button", { name: "Save Email Settings" });
}

async function onlyBody() {
  await waitFor(() => expect(sent).toHaveLength(1));
  return sent[0];
}

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourcesUnder(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

describe("every settings save", () => {
  it("comes from a control driven below", () => {
    const writers = sourcesUnder("src")
      .filter((path) => WRITE.test(readFileSync(path, "utf8")))
      .map((path) => path.slice("src/".length))
      .filter((path) => !HOOKS.includes(path));

    expect(writers.sort()).toEqual(DRIVEN);
  });

  it("the module-data switch sends its own key", async () => {
    show(<ModuleDataVisibilitySettings />);
    const box = await screen.findByTestId("module-data-toggle");
    await waitFor(() => expect(box).toBeEnabled());
    await userEvent.click(box);

    expect(await onlyBody()).toEqual({
      settings: { show_module_data: true },
    });
  });

  it("the permanent-delete switch sends its own key", async () => {
    show(<PermanentDeleteSettings />);
    const box = await screen.findByTestId("permanent-delete-toggle");
    await waitFor(() => expect(box).toBeChecked());
    await userEvent.click(box);

    expect(await onlyBody()).toEqual({
      settings: { allow_permanent_delete: false },
    });
  });

  const mail = {
    host: "smtp.example.com",
    port: 587,
    encryption: "starttls",
    user: "mailer",
    password: "**********",
    from_email: "office@example.com",
    from_name: "Office",
  };

  it("the mail server form sends the one field changed", async () => {
    await showMailServer(mail);
    await userEvent.type(screen.getByLabelText(/^Host|SMTP host/i), ".pl");
    await saveMail();

    expect(await onlyBody()).toEqual({
      settings: { smtp: { host: "smtp.example.com.pl" } },
    });
  });

  it("a form read before a password was stored does not send one", async () => {
    await showMailServer({ host: "smtp.example.com", port: 587 });
    await userEvent.type(screen.getByLabelText(/^Host|SMTP host/i), ".pl");
    await saveMail();

    expect(await onlyBody()).toEqual({
      settings: { smtp: { host: "smtp.example.com.pl" } },
    });
  });

  it("a new mail server is what was typed", async () => {
    await showMailServer(undefined);
    await userEvent.type(
      screen.getByLabelText(/^Host|SMTP host/i),
      "mail.example.org",
    );
    await saveMail();

    expect(await onlyBody()).toEqual({
      settings: { smtp: { host: "mail.example.org" } },
    });
  });

  it("an emptied sender address is removed", async () => {
    await showMailServer(mail);
    await userEvent.clear(screen.getByDisplayValue("office@example.com"));
    await saveMail();

    expect(await onlyBody()).toEqual({
      settings: { smtp: { from_email: null } },
    });
  });

  it.each([
    ["Organization name", " 2", { name: "Test Org 2" }],
    ["Tax ID (VAT/NIP)", "4", { tax_id: "1234" }],
    ["City", " North", { address: { city: "Warsaw North" } }],
    ["Street", "0", { address: { street: "Old Street 10" } }],
  ])("the %s field is all its save sends", async (label, typed, body) => {
    show(<OrganizationSettings />);
    const field = await screen.findByLabelText(label);
    await userEvent.type(field, typed);
    const saves = screen.getAllByRole("button", { name: "Save" });
    await userEvent.click(
      saves.find((button) => !button.hasAttribute("disabled"))!,
    );

    expect(await onlyBody()).toEqual(body);
  });

  it("a module's form sends the settings the reader changed", async () => {
    show(
      <ModuleSettingsForm
        moduleName="warehouse"
        schema={{
          type: "object",
          required: ["idle_minutes"],
          properties: {
            tolerance: { type: "integer", title: "Tolerance", default: 0 },
            idle_minutes: { type: "integer", title: "Idle", default: 30 },
            limits: {
              type: "object",
              properties: {
                low: { type: "integer", title: "Low", default: 1 },
                high: { type: "integer", title: "High", default: 9 },
              },
            },
          },
        }}
        initialValues={{ tolerance: 5, idle_minutes: 10 }}
      />,
    );
    await userEvent.type(screen.getByTestId("field-limits.high"), "9");
    await userEvent.click(screen.getByRole("button", { name: /save/i }));

    expect(await onlyBody()).toEqual({ limits: { high: 99 } });
  });
});
