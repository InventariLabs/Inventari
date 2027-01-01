import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useFormGuardStore } from "@/store/formGuardStore";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import SettingsShell from "./SettingsShell";
import {
  useModulePageHeader,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { useEffect } from "react";

// Registering the two modules whose settings screens belong in the sidebar:
// it builds its module entries from the manifests' settingsSections.
import "@/modules/approvals/module";
import "@/modules/stats/module";
// Modules whose settings sections name a key of their own.
import "@/modules/api_keys/module";
import "@/modules/maker/module";
import "@/modules/mcp_server/module";

const authState: {
  user: { role: string; is_superuser: boolean; permissions: string[] } | null;
  isAuthenticated: boolean;
  isLoading: boolean;
} = {
  user: { role: "manager", is_superuser: false, permissions: [] },
  isAuthenticated: true,
  isLoading: false,
};

vi.mock("@/store/authStore", () => ({
  useAuthStore: (selector?: (s: typeof authState) => unknown) =>
    selector ? selector(authState) : authState,
}));

const modulesState: { enabledModules: string[] } = {
  enabledModules: ["core", "items"],
};

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: modulesState.enabledModules,
    isModuleEnabled: (name: string) =>
      modulesState.enabledModules.includes(name),
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

let headerExtras: PageHeaderData = {};

/** A module's settings page: it names itself through the shell's header. */
function NamedModulePage() {
  const { setHeader } = useModulePageHeader();
  useEffect(() => {
    setHeader({ title: "Webhooks", ...headerExtras });
  }, [setHeader]);
  return <div>module settings body</div>;
}

/** `matchMedia` as a phone answers it. */
const phoneMedia = (query: string) => ({
  matches: query.includes("max-width"),
  media: query,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
});

function renderAt(path: string, role: string, permissions: string[] = []) {
  authState.user = { role, is_superuser: false, permissions };
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/settings" element={<SettingsShell />}>
          <Route index element={<div>general body</div>} />
          <Route path="audit-log" element={<div>audit log body</div>} />
          <Route path="ai" element={<div>ai connections body</div>} />
          <Route path="roles" element={<div>roles body</div>} />
          <Route path="api-keys" element={<div>api keys body</div>} />
          <Route path="modules/:name" element={<NamedModulePage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("SettingsShell and the settings of the installation", () => {
  it.each([
    ["Sign-in", "/settings/sign-in"],
    ["Backups", "/settings/backups"],
  ])("lists %s for the installation's administrator alone", (name, path) => {
    const { rerender } = renderAt("/settings", "admin", ["admin:manage"]);
    expect(screen.queryByRole("link", { name })).toBeNull();

    authState.user = { role: "admin", is_superuser: true, permissions: [] };
    rerender(
      <MemoryRouter key="superuser" initialEntries={["/settings"]}>
        <Routes>
          <Route path="/settings" element={<SettingsShell />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link", { name })[0]).toHaveAttribute(
      "href",
      path,
    );
  });
});

describe("SettingsShell access", () => {
  it.each(["manager", "viewer"])(
    "answers %s with a sentence instead of the audit log",
    (role) => {
      // The screen is protected by its own check, not by hiding its sidebar
      // link: typing the address must not render it in full.
      renderAt("/settings/audit-log", role);

      expect(screen.queryByText("audit log body")).not.toBeInTheDocument();
      expect(
        screen.getByText(/needs the permission “Administration”/),
      ).toBeInTheDocument();
    },
  );

  it("closes the child route that used to walk past its parent", () => {
    renderAt("/settings/modules/equipment", "manager");

    expect(screen.queryByText("module settings body")).not.toBeInTheDocument();
    expect(
      screen.getByText(/needs the permission “Administration”/),
    ).toBeInTheDocument();
  });

  it("leaves the general section to every member", () => {
    renderAt("/settings", "viewer");

    expect(screen.getByText("general body")).toBeInTheDocument();
  });

  it("links every member to their own profile from the sidebar", () => {
    renderAt("/settings", "viewer");

    const links = screen.getAllByRole("link", { name: "My profile" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/settings/profile");
    }
  });

  it("lists the people section in the sidebar and marks it current instead of General", () => {
    // Inviting a colleague was reachable only by scrolling General past the
    // currency and the time-zone list.
    renderAt("/settings#people", "viewer");

    const people = screen.getAllByRole("link", { name: "People" });
    expect(people.length).toBeGreaterThan(0);
    for (const link of people) {
      expect(link).toHaveAttribute("href", "/settings#people");
    }
    const [desktop] = screen.getAllByRole("link", { name: "General" });
    expect(desktop.className).not.toContain("font-semibold");
    expect(people[0].className).toContain("font-semibold");
    // A screen reader hears one current page, not two.
    expect(desktop).not.toHaveAttribute("aria-current", "page");
    expect(people[0]).toHaveAttribute("aria-current", "page");
  });

  it("shows a long section name whole in the sidebar", () => {
    // Cut to "Organization mod…" it read like the "Modules" entry below it.
    renderAt("/settings", "admin");

    const [desktop] = screen.getAllByRole("link", {
      name: "Workspace mode",
    });
    expect(within(desktop).getByText("Workspace mode")).not.toHaveClass(
      "truncate",
    );
  });

  it("lets an administrator through", () => {
    renderAt("/settings/audit-log", "admin");

    expect(screen.getByText("audit log body")).toBeInTheDocument();
  });

  it("opens the AI connections to a custom role that may change them", () => {
    // The role holds the key the API asks for its five writes. The screen
    // asked for `admin:access` instead, so the grant worked only by API.
    renderAt("/settings/ai", "manager", ["org:settings:write"]);

    expect(screen.getByText("ai connections body")).toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: "AI connections" });
    expect(links.length).toBeGreaterThan(0);
    // The rest of the administration stays closed to that role.
    expect(screen.queryByRole("link", { name: "Audit Log" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Email" })).toBeNull();
  });

  it("keeps the AI connections from a custom role the API refuses", () => {
    // `admin:access` alone: every save on that screen answers 403.
    renderAt("/settings/ai", "manager", ["admin:access"]);

    expect(screen.queryByText("ai connections body")).not.toBeInTheDocument();
    // The role holds the administration key, so the sentence names the other.
    expect(
      screen.getByText("You do not have access to this"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/“Change organization settings”/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "AI connections" })).toBeNull();
    expect(
      screen.getAllByRole("link", { name: "Audit Log" }).length,
    ).toBeGreaterThan(0);
  });

  it("names the key the role catalogue asks of a role without it", () => {
    renderAt("/settings/roles", "manager", ["admin:access"]);

    expect(screen.queryByText("roles body")).not.toBeInTheDocument();
    expect(
      screen.getByText("You do not have access to this"),
    ).toBeInTheDocument();
    expect(screen.getByText(/“System configuration”/)).toBeInTheDocument();
  });

  it("opens the role catalogue to a custom role holding its key", () => {
    renderAt("/settings/roles", "manager", ["system:config:write"]);

    expect(screen.getByText("roles body")).toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: "Access & Roles" }).length,
    ).toBeGreaterThan(0);
  });

  it("opens a module section with the key the module names", () => {
    modulesState.enabledModules = ["core", "items", "api_keys"];
    try {
      renderAt("/settings/api-keys", "manager", ["org:settings:write"]);

      expect(screen.getByText("api keys body")).toBeInTheDocument();
      expect(
        screen.getAllByRole("link", { name: "API Keys" }).length,
      ).toBeGreaterThan(0);
    } finally {
      modulesState.enabledModules = ["core", "items"];
    }
  });

  it("links the approvals and stats settings screens from the sidebar", () => {
    // Both screens declare a settings schema, and the settings sidebar builds
    // its module entries from the manifests, so both are listed there.
    modulesState.enabledModules = ["core", "items", "approvals", "stats"];
    try {
      renderAt("/settings", "admin", ["admin:access"]);

      const approvals = screen.getByRole("link", { name: "Approvals" });
      expect(approvals).toHaveAttribute("href", "/settings/modules/approvals");
      const stats = screen.getByRole("link", { name: "Statistics" });
      expect(stats).toHaveAttribute("href", "/settings/modules/stats");
      // Approvals and Statistics are not integrations: the group that
      // holds module settings says what it holds.
      expect(screen.queryByText(/integrations/i)).toBeNull();
      expect(screen.getByText("Module settings")).toBeInTheDocument();
    } finally {
      modulesState.enabledModules = ["core", "items"];
    }
  });

  it("marks the MCP Server entry, and no other, on its settings screen", () => {
    modulesState.enabledModules = ["core", "items", "api_keys", "mcp_server"];
    try {
      renderAt("/settings/modules/mcp_server", "admin", ["admin:access"]);

      const current = screen
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page");
      expect(current.map((link) => link.textContent)).toEqual(["MCP Server"]);
      expect(current[0]).toHaveAttribute(
        "href",
        "/settings/modules/mcp_server",
      );
      expect(
        screen.getByRole("link", { name: "Access & Roles" }).className,
      ).not.toContain("font-semibold");
    } finally {
      modulesState.enabledModules = ["core", "items"];
    }
  });

  it("hides those settings entries when the module is off", () => {
    renderAt("/settings", "admin", ["admin:access"]);

    expect(screen.queryByRole("link", { name: "Approvals" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Analytics" })).toBeNull();
  });

  it("names the mobile section picker with the section it shows", () => {
    renderAt("/settings", "admin", ["admin:access"]);

    // The picker's visible text is the active section's name. A fixed
    // "Settings" aria-label did not contain it, which fails WCAG 2.5.3
    // (label in name) for anyone who says what they see.
    const picker = screen.getByRole("button", { name: "General" });

    expect(picker).toHaveTextContent("General");
    expect(picker).not.toHaveAttribute("aria-label");
  });

  it("names a module's settings page in the phone picker, not General", () => {
    // /settings/modules/:name is no entry of the list: the bar names the page
    // by its own header, and never claims the first entry, General.
    renderAt("/settings/modules/webhooks", "admin", ["admin:access"]);

    const picker = screen.getByRole("button", { name: "Webhooks" });

    expect(picker).toHaveTextContent("Webhooks");
    expect(
      screen.queryByRole("button", { name: "General" }),
    ).not.toBeInTheDocument();
  });

  it("names the level above a module's settings page as its own list does", () => {
    headerExtras = { backTo: "/apps" };
    try {
      renderAt("/settings/modules/webhooks", "admin", ["admin:access"]);
      expect(
        screen.getByRole("link", { name: /^Back:\s*Modules$/ }),
      ).toHaveAttribute("href", "/apps");
    } finally {
      headerExtras = {};
    }
  });

  it("makes the phone picker the page's title, and draws no second one", () => {
    const wide = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation(phoneMedia);
    try {
      renderAt("/settings/modules/webhooks", "admin", ["admin:access"]);

      const title = screen.getByRole("heading", { level: 1 });
      expect(title).toHaveAccessibleName("Webhooks");
      expect(title).toContainElement(
        screen.getByRole("button", { name: "Webhooks" }),
      );
    } finally {
      window.matchMedia = wide;
    }
  });

  it("draws one page title from `md` up, the page header's", () => {
    renderAt("/settings/modules/webhooks", "admin", ["admin:access"]);

    const title = screen.getByRole("heading", { level: 1 });
    expect(title).toHaveTextContent("Webhooks");
    expect(title.closest("[data-page-header]")).not.toBeNull();
  });

  it("draws a page's three dots in the phone bar when the page asks, and once", () => {
    const wide = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation(phoneMedia);
    try {
      for (const actionsInPhoneBar of [true, false]) {
        headerExtras = { actions: <button>More</button>, actionsInPhoneBar };
        const { unmount } = renderAt("/settings/modules/webhooks", "admin", [
          "admin:access",
        ]);
        const bar = screen
          .getByRole("button", { name: "Webhooks" })
          .closest("div") as HTMLElement;
        const more = screen.getByRole("button", { name: "More" });
        expect(bar.contains(more)).toBe(actionsInPhoneBar);
        unmount();
      }
    } finally {
      headerExtras = {};
      window.matchMedia = wide;
    }
  });

  it("gives the mobile header's back control a 44px target", () => {
    renderAt("/settings", "admin", ["admin:access"]);

    // At 390px this one measured 28x44: the default size with its
    // padding cut to `p-1.5`, which leaves a 16px chevron in a 28px box. The
    // button takes its full width from `size="icon"` — the glyph stays 16px.
    // It sits immediately before the section picker, which is how the two
    // header bars are told apart here.
    const picker = screen.getByRole("button", { name: "General" });
    const back = within(picker.closest("div") as HTMLElement).getByLabelText(
      "Back",
    );

    expect(back.className).toContain("h-touch");
    expect(back.className).toContain("w-touch");
  });

  it("lines the phone header up with the cards below it", () => {
    renderAt("/settings/modules/webhooks", "admin", ["admin:access"]);

    // The app shell already gives the page its 12px phone gutter; another
    // `px-4` on the header put the title and action 16px further in than the
    // cards.
    const header = screen
      .getByRole("heading", { level: 1, name: "Webhooks" })
      .closest("div.pt-3") as HTMLElement;
    const classes = header.className.split(/\s+/);
    expect(classes).toContain("sm:px-4");
    expect(classes).not.toContain("px-4");
  });

  it("sticks under the notice strip, in a layer from the z-index system", () => {
    renderAt("/settings", "admin", ["admin:access"]);

    const bar = screen
      .getByRole("button", { name: "General" })
      .closest("div") as HTMLElement;
    expect(bar.className).toContain(
      "top-[calc(var(--app-bar-height)+var(--app-notice-height,0px))]",
    );
    expect(bar.className).toContain("z-[var(--z-module-nav)]");
    expect(bar.className).not.toMatch(/\bz-\d+\b/);
  });
});

describe("SettingsShell — the mobile nav sheet", () => {
  it("declares itself a dialog and closes on Escape", async () => {
    // The hand-rolled sheet answered no key and declared no role: Escape did
    // nothing and a screen reader met an unnamed surface. The shared Sheet
    // brings both, and the keyboard test is the proof it stayed wired.
    const user = userEvent.setup();
    renderAt("/settings", "admin", ["admin:access"]);

    await user.click(screen.getByRole("button", { name: "General" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("gives the sheet's close control a 44px target", async () => {
    // The drawer's X measured 28x44 — the same `p-1.5` idiom the header's
    // back button carried before its own fix. The sheet header renders the
    // close through `size="icon"`, and the size is what this pins.
    const user = userEvent.setup();
    renderAt("/settings", "admin", ["admin:access"]);

    await user.click(screen.getByRole("button", { name: "General" }));
    const close = within(screen.getByRole("dialog")).getByLabelText("Close");
    expect(close.className).toContain("h-touch");
    expect(close.className).toContain("w-touch");
  });
});

describe("SettingsShell — the mobile nav sheet marks and guards its entries", () => {
  it.each(["/settings", "/settings#people"])(
    "marks exactly one entry as the current page on %s",
    async (path) => {
      const user = userEvent.setup();
      renderAt(path, "admin", ["admin:access"]);

      await user.click(
        screen.getByRole("button", {
          name: path.endsWith("#people") ? "People" : "General",
        }),
      );

      const sheet = within(screen.getByRole("dialog"));
      const current = sheet
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page");
      expect(current).toHaveLength(1);
      expect(current[0]).toHaveAccessibleName(
        path.endsWith("#people") ? "People" : "General",
      );
    },
  );

  it("goes to the people section without asking while General holds unsaved work", async () => {
    // The section is on the page the reader is already on; nothing is left.
    const user = userEvent.setup();
    useFormGuardStore.setState({ dirtyForm: "Ustawienia organizacji" });
    renderAt("/settings", "admin", ["admin:access"]);

    await user.click(screen.getByRole("button", { name: "General" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("link", { name: "People" }),
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("general body")).toBeInTheDocument();
    // …and the picker now names the section the reader moved to.
    expect(screen.getByRole("button", { name: "People" })).toBeInTheDocument();

    useFormGuardStore.setState({ dirtyForm: null });
  });

  it("still asks before the sheet leaves the page for another", async () => {
    const user = userEvent.setup();
    useFormGuardStore.setState({ dirtyForm: "Ustawienia organizacji" });
    renderAt("/settings", "admin", ["admin:access"]);

    await user.click(screen.getByRole("button", { name: "General" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("link", {
        name: /poczta|email/i,
      }),
    );

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    useFormGuardStore.setState({ dirtyForm: null });
  });
});

describe("SettingsShell — the sidebar asks before throwing unsaved work away", () => {
  it("asks when a dirty form is registered and cancelling keeps the reader here", async () => {
    const user = userEvent.setup();
    useFormGuardStore.setState({ dirtyForm: "Ustawienia organizacji" });
    renderAt("/settings", "admin");

    await user.click(screen.getByRole("link", { name: /poczta|email/i }));

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toMatch(/Ustawienia organizacji/);

    await user.click(
      within(dialog).getByRole("button", { name: /anuluj|cancel/i }),
    );
    expect(screen.getByText("general body")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    useFormGuardStore.setState({ dirtyForm: null });
  });

  it("does not ask when nothing is dirty", async () => {
    const user = userEvent.setup();
    renderAt("/settings", "admin");

    await user.click(screen.getByRole("link", { name: /poczta|email/i }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("SettingsShell refusal of a module's own permission", () => {
  it("names the permission in words the module supplies, not as its key", () => {
    modulesState.enabledModules = ["core", "items", "maker"];
    renderAt("/settings/modules/maker", "viewer");

    const body = document.body;
    expect(screen.queryByText("module settings body")).not.toBeInTheDocument();
    expect(body).not.toHaveTextContent("maker:manage");
    expect(body).toHaveTextContent("Manage recipes and settings");
    modulesState.enabledModules = ["core", "items"];
  });
});
