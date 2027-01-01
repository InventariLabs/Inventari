import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";

import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { renderRouted, screen, waitFor, within } from "@/test/utils";
import type { Partner } from "@/types";
import type { components } from "@/types/api-generated";

import "../module";
import { PartnerOrderLink } from "../components/PartnerOrderLink";
import LinksPage from "../pages/LinksPage";
import SettingsPage from "../pages/SettingsPage";

vi.mock("@/contexts/ModulesContext", async (original) => ({
  ...(await original<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({ isModuleEnabled: () => true, isLoading: false }),
}));

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: toastError },
  Toaster: () => null,
}));

// A company far from any test machine's clock.
vi.mock("@/hooks/useOrganizationTimezone", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useOrganizationTimezone: () => "Pacific/Kiritimati",
}));

vi.mock("@/hooks/useHasPermission", () => ({
  useHasPermission: () => true,
}));

type PartnerLink = components["schemas"]["PartnerLink"];
type Settings = components["schemas"]["OrderLinkSettingsOut"];

afterEach(() => {
  vi.useRealTimers();
});

const partner: Partner = {
  id: "partner-1",
  organization_id: "org-1",
  name: "Corner Cafe",
  code: "CUS-001",
  type: "CUSTOMER",
  tax_id: null,
  is_consumer: false,
  email: null,
  phone: null,
  website: null,
  contact_person: null,
  address: null,
  notes: null,
  is_active: true,
  created_by: null,
  created_at: "2026-11-01T10:00:00Z",
  updated_at: "2026-11-01T10:00:00Z",
  document_count: 0,
  purchase_order_count: 0,
};

function tab(answer: PartnerLink) {
  server.use(
    http.get("*/order-link/partners/partner-1/link", () =>
      HttpResponse.json(answer),
    ),
  );
  return renderRouted(<PartnerOrderLink data={{ partner }} />);
}

const none: PartnerLink = {
  link: null,
  send_blocked: null,
  partner_active: true,
  offer_empty: false,
  orders: [],
  history: [],
};

const link: NonNullable<PartnerLink["link"]> = {
  state: "active",
  issued_at: "2026-11-20T10:00:00Z",
  issued_by: "Dorota",
  ended_at: null,
  ended_by: null,
  last_opened_at: null,
  last_used_at: null,
  last_order_number: null,
  sent_to: null,
  masked_url: "https://shop.example/public/order#Hq7c••••••••",
  waiting: 1,
};

const NOTHING_TO_ORDER = /This customer has nothing to order/;

describe("the customer's order link tab", () => {
  it.each([
    ["before a link is issued", none],
    ["beside a working link", { ...none, link }],
  ])("warns of an empty offer %s and leads to the prices", async (_, state) => {
    tab({ ...state, offer_empty: true });

    expect(await screen.findByText(NOTHING_TO_ORDER)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Set prices" })).toHaveAttribute(
      "href",
      "/sales/prices",
    );
  });

  it("warns of no empty offer with something to order, or a customer switched off", async () => {
    const { unmount } = tab({ ...none, link });
    await screen.findByText(link.masked_url);
    expect(screen.queryByText(NOTHING_TO_ORDER)).not.toBeInTheDocument();
    unmount();

    tab({ ...none, link, partner_active: false, offer_empty: true });
    await screen.findByText(/so their link does not work/);
    expect(screen.queryByText(NOTHING_TO_ORDER)).not.toBeInTheDocument();
  });

  it("is on the partner page for who may manage links", () => {
    const tabs = moduleRegistry.getSlotContributions("partner_tab", [
      "order_link",
    ]);

    expect(tabs.find((c) => c.tab?.key === "order_link")?.tab).toMatchObject({
      label: "order_link:tab.title",
      permission: "order_link:manage",
    });
  });

  it("drops the warning when the seller comes back from setting prices", async () => {
    // As the application's client: an answer stays fresh for five minutes.
    // Set afterwards, because the test setup drops it from the constructor.
    const client = new QueryClient();
    client.setDefaultOptions({ queries: { retry: false, staleTime: 300_000 } });
    const visit = (offer_empty: boolean) => {
      server.use(
        http.get("*/order-link/partners/partner-1/link", () =>
          HttpResponse.json({ ...none, link, offer_empty }),
        ),
      );
      return renderRouted(
        <QueryClientProvider client={client}>
          <PartnerOrderLink data={{ partner }} />
        </QueryClientProvider>,
      );
    };
    const { unmount } = visit(true);
    await screen.findByText(NOTHING_TO_ORDER);
    unmount();

    visit(false);
    await waitFor(() =>
      expect(screen.queryByText(NOTHING_TO_ORDER)).not.toBeInTheDocument(),
    );
    expect(screen.getByText(link.masked_url)).toBeInTheDocument();
  });

  it("says why a link cannot be sent to a customer without an address", async () => {
    tab({ ...none, send_blocked: "no_email" });

    expect(
      await screen.findByRole("button", { name: "Issue and send" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Issue and copy" }),
    ).toBeEnabled();
    expect(
      screen.getByText(/the customer has no e-mail address/),
    ).toBeInTheDocument();
  });

  it("shows a working link with its address masked and its four actions", async () => {
    tab({ ...none, link });

    expect(await screen.findByText(link.masked_url)).toBeInTheDocument();
    expect(screen.getByText("Waiting for confirmation")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
    for (const name of ["Switch off", "New link", "Copy link", "Send link"]) {
      expect(screen.getByRole("button", { name })).toBeEnabled();
    }
  });

  it("keeps the last order's number whole in the last used fact", async () => {
    tab({
      ...none,
      link: {
        ...link,
        last_used_at: "2026-11-24T09:30:00Z",
        last_order_number: "ZK/2026/12/0009",
      },
    });

    const number = await screen.findByText("ZK/2026/12/0009");
    expect(number).toHaveClass("whitespace-nowrap");
    expect(number.closest("dd")).toHaveClass("break-words");
    expect(number.closest("dd")).not.toHaveClass("break-all");
  });

  it.each([
    ["without the year in the same year", "2026-11-24T23:30:00Z", undefined],
    ["with the year in a later one", "2025-11-24T23:30:00Z", "numeric"],
  ] as const)(
    "stamps a use on the reader's clock %s",
    async (_case, used, year) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
      tab({ ...none, link: { ...link, last_used_at: used } });

      const reader = new Intl.DateTimeFormat("en", {
        day: "numeric",
        month: "short",
        year,
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(used));
      expect(await screen.findByText(reader)).toBeInTheDocument();
    },
  );

  it("offers only a new link once one is switched off", async () => {
    tab({
      ...none,
      link: { ...link, state: "off", ended_at: "2026-11-25T10:00:00Z" },
    });

    expect(
      await screen.findByRole("button", { name: "Issue a new link" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Copy link" }),
    ).not.toBeInTheDocument();
  });
});

const settings: Settings = {
  lead_days: 1,
  cutoff_hour: 12,
  delivery_days: [0, 1, 2, 3, 4],
  availability: "words",
  seller_email: null,
  seller_email_language: "en",
  contact_phone: null,
  contact_email: null,
  timezone: "Europe/Warsaw",
  today: "2026-11-28",
  earliest_before_cutoff: "2026-11-30",
  earliest_after_cutoff: "2026-12-01",
  public_address: "http://192.168.1.20:8080",
  private_address: true,
};

describe("the order links screen", () => {
  it("pads the issue-a-link dialog so the field does not touch the screen edge", async () => {
    server.use(
      http.get("*/order-link/links", () => HttpResponse.json(onePage([]))),
    );
    const user = userEvent.setup();
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <LinksPage />
      </PageHeaderContext.Provider>,
    );

    await user.click(
      await screen.findByRole("button", { name: "Issue a link" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Issue a link",
    });
    const body = dialog.querySelector(".overflow-y-auto");
    expect(body).not.toBeNull();
    expect(body).toHaveClass("p-5");
  });

  it("names what failed when the list cannot be read", async () => {
    server.use(
      http.get(
        "*/order-link/links",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <LinksPage />
      </PageHeaderContext.Provider>,
    );

    expect(
      await screen.findByText("Could not load the order links."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
  });

  it("points no tab of its filter at a panel that is not drawn", async () => {
    server.use(
      http.get("*/order-link/links", () => HttpResponse.json(onePage([]))),
    );
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <LinksPage />
      </PageHeaderContext.Provider>,
    );

    for (const tab of await screen.findAllByRole("tab")) {
      expect(tab).not.toHaveAttribute("aria-controls");
    }
  });

  it("issues and copies the link from the dialog for a customer without one", async () => {
    const issued: unknown[] = [];
    server.use(
      http.get("*/order-link/links", () => HttpResponse.json(onePage([]))),
      http.get("*/partners", () => HttpResponse.json(onePage([partner]))),
      http.get("*/order-link/partners/partner-1/link", () =>
        HttpResponse.json(none),
      ),
      http.post("*/order-link/partners/partner-1/link", async ({ request }) => {
        issued.push(await request.json());
        return HttpResponse.json({
          url: "https://shop.example/public/order#abc",
        });
      }),
    );
    const user = userEvent.setup();
    const { search } = renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <LinksPage />
      </PageHeaderContext.Provider>,
    );
    const copied = vi.spyOn(navigator.clipboard, "writeText");

    await user.click(
      await screen.findByRole("button", { name: "Issue a link" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Issue a link",
    });
    await user.click(
      within(dialog).getByRole("combobox", { name: "Customer" }),
    );
    await user.click(await screen.findByText("Corner Cafe"));
    await user.click(
      await within(dialog).findByRole("button", { name: "Issue and copy" }),
    );

    await waitFor(() =>
      expect(copied).toHaveBeenCalledWith(
        "https://shop.example/public/order#abc",
      ),
    );
    expect(issued).toEqual([{ send: false }]);
    expect(search()).toContain("tab=");
  });

  it("warns in the dialog, before issuing, that the customer has nothing to order", async () => {
    server.use(
      http.get("*/order-link/links", () => HttpResponse.json(onePage([]))),
      http.get("*/partners", () => HttpResponse.json(onePage([partner]))),
      http.get("*/order-link/partners/partner-1/link", () =>
        HttpResponse.json({ ...none, offer_empty: true }),
      ),
    );
    const user = userEvent.setup();
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <LinksPage />
      </PageHeaderContext.Provider>,
    );

    await user.click(
      await screen.findByRole("button", { name: "Issue a link" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Issue a link" });
    expect(
      within(dialog).queryByText(NOTHING_TO_ORDER),
    ).not.toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("combobox", { name: "Customer" }),
    );
    await user.click(await screen.findByText("Corner Cafe"));

    expect(
      await within(dialog).findByText(NOTHING_TO_ORDER),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("link", { name: "Set prices" }),
    ).toHaveAttribute("href", "/sales/prices");
    expect(
      within(dialog).getByRole("button", { name: "Issue and copy" }),
    ).toBeEnabled();
  });

  it("adds a customer in the dialog, then issues and copies their link there", async () => {
    server.use(
      http.get("*/order-link/links", () => HttpResponse.json(onePage([]))),
      http.get("*/partners", () => HttpResponse.json(onePage([]))),
      http.get("*/partners/partner-1", () => HttpResponse.json(partner)),
      http.post("*/partners", () =>
        HttpResponse.json(partner, { status: 201 }),
      ),
      http.get("*/order-link/partners/partner-1/link", () =>
        HttpResponse.json(none),
      ),
      http.post("*/order-link/partners/partner-1/link", () =>
        HttpResponse.json({ url: "https://shop.example/public/order#new" }),
      ),
    );
    const user = userEvent.setup();
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <LinksPage />
      </PageHeaderContext.Provider>,
    );
    const copied = vi.spyOn(navigator.clipboard, "writeText");
    await user.click(
      await screen.findByRole("button", { name: "Issue a link" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Issue a link" });
    expect(
      within(dialog).getByRole("button", { name: "Issue and copy" }),
    ).toBeDisabled();
    const openAdding = async () => {
      await user.click(
        within(dialog).getByRole("combobox", { name: "Customer" }),
      );
      await user.click(
        await screen.findByRole("button", { name: "Add customer" }),
      );
    };

    // Escape closes the form inside the dialog first, not the dialog.
    await openAdding();
    expect(
      within(dialog).getByRole("textbox", { name: "Name" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(
      within(dialog).queryByRole("textbox", { name: "Name" }),
    ).not.toBeInTheDocument();
    expect(dialog).toBeInTheDocument();

    await openAdding();
    await user.type(
      within(dialog).getByRole("textbox", { name: "Name" }),
      partner.name,
    );
    await user.click(
      within(dialog).getByTestId("partner-inline-create-submit"),
    );
    await user.click(
      await within(dialog).findByRole("button", { name: "Issue and copy" }),
    );

    await waitFor(() =>
      expect(copied).toHaveBeenCalledWith(
        "https://shop.example/public/order#new",
      ),
    );
  });

  it("says no customer matches, not no link matches, in the issue-a-link customer picker", async () => {
    server.use(
      http.get("*/order-link/links", () => HttpResponse.json(onePage([]))),
      http.get("*/partners", () => HttpResponse.json(onePage([]))),
    );
    const user = userEvent.setup();
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <LinksPage />
      </PageHeaderContext.Provider>,
    );

    await user.click(
      await screen.findByRole("button", { name: "Issue a link" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Issue a link",
    });
    await user.click(
      within(dialog).getByRole("combobox", { name: "Customer" }),
    );
    await user.type(
      within(dialog).getByRole("combobox", { name: "Search customer" }),
      "zzq",
    );

    expect(
      await screen.findByText(
        "No such customer — only active partners of type Customer or Supplier & Customer appear in this list.",
        {},
        { timeout: 3000 },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("No link matches")).not.toBeInTheDocument();
  });

  it("holds the list's search to the length the server accepts", async () => {
    server.use(
      http.get("*/order-link/links", () => HttpResponse.json(onePage([]))),
    );
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <LinksPage />
      </PageHeaderContext.Provider>,
    );
    expect(
      await screen.findByRole("searchbox", { name: "Search customer" }),
    ).toHaveAttribute("maxlength", "100");
  });

  it("aligns the actions heading over the row's action button", async () => {
    server.use(
      http.get("*/order-link/links", () =>
        HttpResponse.json(
          onePage([
            {
              partner_id: "partner-1",
              partner_name: "Corner Cafe",
              state: "active",
              issued_at: "2026-11-20T10:00:00Z",
              last_opened_at: null,
              last_used_at: null,
              waiting: 1,
            },
          ]),
        ),
      ),
    );
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <LinksPage />
      </PageHeaderContext.Provider>,
    );

    const heading = await screen.findByRole("columnheader", {
      name: "Actions",
    });
    expect(heading).toHaveClass("text-right");
    const open = within(heading.closest("table") as HTMLElement).getByRole(
      "link",
      { name: /Corner Cafe/ },
    );
    expect(open.closest("td")).toHaveClass("text-right");
  });
});

describe("the order link settings", () => {
  it("saves the whole page at once and warns about a home address", async () => {
    const saved: unknown[] = [];
    server.use(
      http.get("*/order-link/settings", () => HttpResponse.json(settings)),
      http.put("*/order-link/settings", async ({ request }) => {
        saved.push(await request.json());
        return HttpResponse.json(settings);
      }),
    );
    const user = userEvent.setup();
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <SettingsPage />
      </PageHeaderContext.Provider>,
    );

    expect(
      await screen.findByText(/will not open such a link/),
    ).toBeInTheDocument();
    expect(screen.getByText(/company's clock: Europe\/Warsaw/)).toBeVisible();
    const cards = document.querySelector('[class*="xl:grid-cols-2"]');
    expect(cards).not.toBeNull();
    expect(cards).not.toHaveClass("items-start");
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Exact free/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({
      availability: "exact",
      lead_days: 1,
      cutoff_hour: 12,
      delivery_days: [0, 1, 2, 3, 4],
    });
  });

  it("does not save an emptied number of days as zero", async () => {
    let saved = 0;
    server.use(
      http.get("*/order-link/settings", () => HttpResponse.json(settings)),
      http.put("*/order-link/settings", () => {
        saved += 1;
        return HttpResponse.json(settings);
      }),
    );
    const user = userEvent.setup();
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
        <SettingsPage />
      </PageHeaderContext.Provider>,
    );

    const days = await screen.findByLabelText("Days to prepare");
    await user.clear(days);
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(days).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(days).toHaveFocus());
    expect(saved).toBe(0);
  });

  it.each([
    {
      field: "seller_email",
      label: /E-mail to/i,
      other: /E-mail on the page/i,
      named: "E-mail to",
    },
    {
      field: "contact_email",
      label: /E-mail on the page/i,
      other: /E-mail to/i,
      named: "E-mail on the page",
    },
  ])(
    "marks the $field field the server refused and names it in the toast",
    async ({ field, label, other, named }) => {
      server.use(
        http.get("*/order-link/settings", () => HttpResponse.json(settings)),
        http.put("*/order-link/settings", () =>
          HttpResponse.json(
            {
              detail: [
                {
                  loc: ["body", field],
                  msg: "Not a valid e-mail address",
                  type: "value_error",
                  code: "VALIDATION_EMAIL",
                },
              ],
            },
            { status: 422 },
          ),
        ),
      );
      const user = userEvent.setup();
      renderRouted(
        <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
          <SettingsPage />
        </PageHeaderContext.Provider>,
      );

      const wrong = await screen.findByLabelText(label);
      const right = screen.getByLabelText(other);
      await user.type(wrong, "nie-adres");
      await user.click(screen.getByRole("button", { name: "Save" }));

      expect(
        await screen.findByText("Not a valid e-mail address"),
      ).toBeInTheDocument();
      expect(wrong).toHaveAttribute("aria-invalid", "true");
      expect(wrong).toHaveFocus();
      expect(right).not.toHaveAttribute("aria-invalid");
      expect(toastError).toHaveBeenCalledWith(
        `${named}: Not a valid e-mail address`,
      );

      await user.type(wrong, "x");
      await waitFor(() => expect(wrong).not.toHaveAttribute("aria-invalid"));
    },
  );
});
