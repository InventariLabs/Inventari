import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AssistantsSection from "../components/AssistantsSection";
import { server } from "@/test/mocks/server";
import { signInWith } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { moduleRegistry } from "@/lib/moduleRegistry";
import "../module";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

const key = {
  id: "key-1",
  name: "n8n",
  key_prefix: "inv_live_abcd",
  is_active: true,
  revoked_at: null,
  last_used_at: null,
  expires_at: "2099-01-01T00:00:00Z",
  created_at: "2026-08-01T10:00:00Z",
  created_by_email: null,
  assistant_name: "n8n (assistant)",
  permissions: ["items:read"],
  scopes: [],
};

const assistant = {
  id: "as-1",
  name: "n8n",
  display_name: "n8n (assistant)",
  is_active: true,
  role: "viewer",
  role_id: null,
  role_name: null,
  ignored_permissions: [],
  created_at: "2026-08-01T10:00:00Z",
  keys: [key],
};

const choices = {
  levels: ["viewer", "user"],
  roles: [{ id: "role-1", name: "Counter" }],
};

const created = {
  id: "key-2",
  name: "n8n",
  key_prefix: "inv_live_efgh",
  raw_key: "inv_live_shown_once",
  expires_at: null,
  created_at: "2026-08-02T10:00:00Z",
  permissions: [],
  scopes: [],
};

/** What the screen sent, one entry per writing request. */
let sent: { method: string; path: string; body: unknown }[] = [];

async function record(request: Request) {
  sent.push({
    method: request.method,
    path: new URL(request.url).pathname.replace("/api/v1", ""),
    body: request.method === "DELETE" ? null : await request.json(),
  });
}

function serve(assistants: unknown[] = [assistant]) {
  server.use(
    http.get("/api/v1/api-keys/assistants", () =>
      HttpResponse.json(onePage(assistants)),
    ),
    http.get("/api/v1/api-keys/assistants/choices", () =>
      HttpResponse.json(choices),
    ),
    http.get("/api/v1/api-keys/capabilities", () =>
      HttpResponse.json({
        catalog: [
          {
            key: "documents:approve",
            label_key: "Approve documents",
            description_key: null,
          },
        ],
        scopes: [],
      }),
    ),
    http.post("/api/v1/api-keys/assistants", async ({ request }) => {
      await record(request);
      return HttpResponse.json({ assistant, key: created }, { status: 201 });
    }),
    http.patch("/api/v1/api-keys/assistants/as-1", async ({ request }) => {
      await record(request);
      return HttpResponse.json(assistant);
    }),
    http.post("/api/v1/api-keys/assistants/as-1/keys", async ({ request }) => {
      await record(request);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch(
      "/api/v1/organizations/my/members/as-1/role",
      async ({ request }) => {
        await record(request);
        return HttpResponse.json({});
      },
    ),
    http.delete("/api/v1/api-keys/key-1", async ({ request }) => {
      await record(request);
      return new HttpResponse(null, { status: 204 });
    }),
  );
}

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AssistantsSection />
    </QueryClientProvider>,
  );
}

const row = () => screen.findByTestId("assistant-row");

describe("AssistantsSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sent = [];
    serve();
    signInWith(["admin:access", "org:settings:write"]);
  });

  it("is contributed to the people of the organization by the keys module", () => {
    expect(
      moduleRegistry.getSlotComponents("organization_people", ["api_keys"]),
    ).toHaveLength(1);
  });

  it.each([["admin:access"], ["org:settings:write"]])(
    "shows nothing to a reader who holds only %s",
    (only) => {
      signInWith([only]);
      const { container } = renderSection();
      expect(container).toBeEmptyDOMElement();
    },
  );

  it("adds one with a name and what it may do, and shows the key once", async () => {
    const user = userEvent.setup();
    serve([]);
    renderSection();
    expect(await screen.findByText("No assistants yet")).toBeInTheDocument();

    const add = screen.getByRole("button", { name: "Add assistant" });
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);
    const sheet = screen.getByRole("dialog", { name: "Add an assistant" });
    // Nothing above what an assistant may hold is there to be picked.
    expect(
      within(sheet)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Viewer", "Member", "Counter"]);
    await user.type(within(sheet).getByRole("textbox"), "  n8n  ");
    await user.click(
      within(sheet).getByRole("button", { name: "Add assistant" }),
    );

    expect(await screen.findByText("inv_live_shown_once")).toBeInTheDocument();
    expect(sent).toEqual([
      {
        method: "POST",
        path: "/api-keys/assistants",
        body: { name: "n8n", role: "viewer" },
      },
    ]);
    await user.click(screen.getByTestId("api-key-dialog-close"));
    expect(screen.queryByText("inv_live_shown_once")).not.toBeInTheDocument();
  });

  it("switches one off with one press", async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(
      within(await row()).getByRole("button", { name: "Switch off n8n" }),
    );
    await waitFor(() =>
      expect(sent).toEqual([
        {
          method: "PATCH",
          path: "/api-keys/assistants/as-1",
          body: { is_active: false },
        },
      ]),
    );
  });

  it("offers no new key for one that is switched off", async () => {
    serve([{ ...assistant, is_active: false }]);
    renderSection();
    const listed = within(await row());
    expect(listed.getByText("Switched off")).toBeInTheDocument();
    expect(
      listed.getByRole("button", { name: "Switch on n8n" }),
    ).toBeInTheDocument();
    expect(
      listed.queryByRole("button", { name: /^New key/ }),
    ).not.toBeInTheDocument();
    expect(
      listed.queryByRole("button", { name: /^Replace/ }),
    ).not.toBeInTheDocument();
  });

  it("changes what it may do where every member's role is set", async () => {
    const user = userEvent.setup();
    renderSection();
    const select = within(await row()).getByRole("combobox", {
      name: "What n8n may do",
    });
    await waitFor(() => expect(select).toBeEnabled());
    await user.selectOptions(select, "Counter");
    await waitFor(() =>
      expect(sent).toEqual([
        {
          method: "PATCH",
          path: "/organizations/my/members/as-1/role",
          body: { role_id: "role-1" },
        },
      ]),
    );
  });

  it("says what its widened role grants to no effect", async () => {
    serve([
      {
        ...assistant,
        role_id: "role-9",
        role_name: "Shift lead",
        ignored_permissions: ["documents:approve"],
      },
    ]);
    renderSection();
    const listed = within(await row());
    expect(
      await listed.findByText(
        /this has no effect: .*(Approve documents|documents:approve)/,
      ),
    ).toBeInTheDocument();
    // The role it holds is named although it is not among those offered.
    expect(listed.getByRole("option", { name: "Shift lead" })).toBeDisabled();
  });

  it("replaces a key once confirmed, keeping the date it ends on", async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(
      within(await row()).getByRole("button", { name: /^Replace n8n/ }),
    );
    expect(sent).toEqual([]);
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Replace",
      }),
    );
    expect(await screen.findByText("inv_live_shown_once")).toBeInTheDocument();
    expect(sent).toEqual([
      {
        method: "POST",
        path: "/api-keys/assistants/as-1/keys",
        body: {
          name: "n8n",
          expires_at: "2099-01-01T00:00:00Z",
          replaces: "key-1",
        },
      },
    ]);
  });

  it("revokes a key once confirmed", async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(
      within(await row()).getByRole("button", { name: /^Revoke n8n/ }),
    );
    expect(sent).toEqual([]);
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Revoke",
      }),
    );
    await waitFor(() =>
      expect(sent).toEqual([
        { method: "DELETE", path: "/api-keys/key-1", body: null },
      ]),
    );
  });

  it("says why the server refused a change", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/v1/api-keys/assistants/as-1/keys", () =>
        HttpResponse.json(
          { detail: { code: "REFUSED", message: "Not for this account" } },
          { status: 403 },
        ),
      ),
    );
    renderSection();
    await user.click(
      within(await row()).getByRole("button", { name: "New key for n8n" }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Not for this account"),
    );
  });

  describe("when something cannot be read", () => {
    const failing = () => new HttpResponse(null, { status: 500 });

    it("says so once, and one retry reads both again", async () => {
      const user = userEvent.setup();
      server.use(
        http.get("/api/v1/api-keys/assistants", failing),
        http.get("/api/v1/api-keys/assistants/choices", failing),
      );
      renderSection();

      expect(
        await screen.findByText("Could not load the assistants."),
      ).toBeInTheDocument();
      expect(screen.getAllByRole("alert")).toHaveLength(1);

      serve();
      await user.click(screen.getByRole("button", { name: "Try again" }));

      expect(await row()).toBeInTheDocument();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Add assistant" }),
        ).toBeEnabled(),
      );
    });

    it("names the roles when they alone are missing", async () => {
      server.use(http.get("/api/v1/api-keys/assistants/choices", failing));
      renderSection();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Could not load the roles an assistant can have, so no assistant can be added.",
      );
      expect(await row()).toBeInTheDocument();
    });
  });
});
