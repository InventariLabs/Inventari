import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { components } from "@/types/api-generated";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { withModules } from "@/test/moduleList";
import { useFormGuardStore } from "@/store/formGuardStore";
import { catalogueOf, modelEntry, unit } from "@/test/factories/catalogue";
import { renderRouted, renderWithProviders } from "@/test/utils";

import CataloguePublicPage from "../pages/CataloguePublicPage";
import CustomerPagePage from "../pages/CustomerPagePage";
import NewBookingPage from "../pages/NewBookingPage";
import RequestPublicPage from "../pages/RequestPublicPage";
import RequestsPage from "../pages/RequestsPage";

vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => ({ setHeader: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

type Schemas = components["schemas"];

const THING_ID = "11111111-1111-4111-8111-111111111111";
const REQUEST_ID = "22222222-2222-4222-8222-222222222222";
const CLIENT_ID = "33333333-3333-4333-8333-333333333333";
const BOOKING_ID = "44444444-4444-4444-8444-444444444444";

const owner: Schemas["PublicPageOwner"] = {
  name: "Majster",
  theme: null,
  logo_url: null,
  address: null,
};

const thing: Schemas["PublicThing"] = {
  id: THING_ID,
  name: "Wiertarka",
  category_code: null,
  category_name: null,
  units: 3,
  free_today: 2,
  back_on: null,
  price_from: "60.00",
  priced: true,
  picture_url: null,
};

const catalogue: Schemas["PublicCatalogue"] = {
  owner,
  phone: "600 700 800",
  opening_hours: "Mon-Fri 8-16",
  show_prices: true,
  delivery_offered: true,
  currency: "PLN",
  today: "2026-03-02",
  terms: "<p>Return it clean.</p>",
  things: [thing],
};

const estimate: Schemas["Estimate"] = {
  partly_priced: false,
  days: 1,
  currency: "PLN",
  total: "100.00",
  deposit: "200.00",
  lines: [{ thing_id: THING_ID, free: 3, amount: "100.00" }],
};

const detail: Schemas["PublicThingDetail"] = {
  ...thing,
  description: "Drills concrete.",
  prices: {
    hour: null,
    day: "100.00",
    extra_day: "60.00",
    week: null,
    month: null,
    deposit_amount: "200.00",
    deposit_percent: null,
  },
  taken: ["2026-03-10"],
};

const sent: Schemas["PublicRequest"] = {
  partly_priced: false,
  owner,
  phone: "600 700 800",
  status: "WAITING",
  name: "Jan Kowalski",
  start_date: "2026-03-03",
  end_date: "2026-03-04",
  delivery: false,
  delivery_address: null,
  lines: [{ name: "Wiertarka", quantity: 1 }],
  currency: "PLN",
  total: "100.00",
  deposit: "200.00",
  answer_to: null,
  agreement_sent_to: null,
};

const waiting: Schemas["RentalRequestSchema"] = {
  id: REQUEST_ID,
  status: "WAITING",
  is_company: false,
  name: "Jan Kowalski",
  tax_id: null,
  phone: "501 502 503",
  email: null,
  start_date: "2026-03-03",
  end_date: "2026-03-04",
  delivery: false,
  delivery_address: null,
  note: null,
  lines: [
    { name: "Wiertarka", quantity: 2, model: "Wiertarka", item_id: null },
  ],
  currency: "PLN",
  total: "200.00",
  deposit: "400.00",
  clashes: [],
  booking_id: null,
  created_at: "2026-03-01T09:00:00Z",
  closed_at: null,
};

function Where() {
  const { pathname, hash } = useLocation();
  return <p>{`at ${pathname}${hash}`}</p>;
}

/** The public catalogue at its link, with the request page as a marker. */
function openCatalogue(shop: Schemas["PublicCatalogue"] = catalogue) {
  server.use(
    http.get("/public/rentals/catalogue", () => HttpResponse.json(shop)),
    http.get("/public/rentals/catalogue/things/:id", () =>
      HttpResponse.json(
        shop.show_prices ? detail : { ...detail, prices: null },
      ),
    ),
    http.post("/public/rentals/catalogue/estimate", () =>
      HttpResponse.json(
        shop.show_prices
          ? estimate
          : {
              ...estimate,
              total: null,
              deposit: null,
              lines: [{ thing_id: THING_ID, free: 3, amount: null }],
            },
      ),
    ),
  );
  renderRouted(
    <Routes>
      <Route
        path="/public/rentals/catalogue"
        element={<CataloguePublicPage />}
      />
      <Route path="/public/rentals/request" element={<Where />} />
    </Routes>,
    { address: "/public/rentals/catalogue#shop-token" },
  );
}

describe("the customer's page", () => {
  afterEach(() => localStorage.clear());

  it("narrows the list by the organization's own categories", async () => {
    openCatalogue({
      ...catalogue,
      things: [
        { ...thing, category_name: "Power tools" },
        { ...thing, id: CLIENT_ID, name: "Tent", category_name: "Camping" },
      ],
    });
    const user = userEvent.setup();

    await user.selectOptions(
      await screen.findByLabelText("Category"),
      "Camping",
    );

    expect(screen.getByText("Tent")).toBeVisible();
    expect(screen.queryByText("Wiertarka")).not.toBeInTheDocument();
  });

  it("takes a thing from the list to a sent request", async () => {
    let body: unknown;
    let token: string | null = null;
    server.use(
      http.post("/public/rentals/catalogue/requests", async ({ request }) => {
        body = await request.json();
        token = request.headers.get("X-Public-Link");
        return HttpResponse.json({ token: "request-token" });
      }),
    );
    openCatalogue();
    const user = userEvent.setup();

    expect(await screen.findByText("2 of 3 free today")).toBeVisible();
    expect(screen.getByText(/from .*60\.00 for 1 day/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Days of Wiertarka" }));
    expect(await screen.findByText("Drills concrete.")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "March 10, taken" }),
    ).toBeDisabled();
    const add = screen.getByRole("button", { name: "Add to the request" });
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);
    await user.click(
      (await screen.findAllByRole("button", { name: "Your request" }))[0],
    );
    const next = await screen.findByRole("button", {
      name: "Next: your details",
    });
    await waitFor(() => expect(next).toBeEnabled());
    await user.click(next);
    await user.type(await screen.findByLabelText(/Full name/), "Jan");
    await user.type(screen.getByLabelText(/^Phone/), "501502503");

    // A step back to the list and forward again loses nothing typed.
    await user.click(screen.getByRole("button", { name: "Your request" }));
    await user.click(
      await screen.findByRole("button", { name: "Next: your details" }),
    );
    expect(screen.getByLabelText(/Full name/)).toHaveValue("Jan");
    await user.click(screen.getByRole("button", { name: "Send the request" }));

    expect(
      await screen.findByText("at /public/rentals/request#request-token"),
    ).toBeVisible();
    expect(token).toBe("shop-token");
    expect(body).toMatchObject({
      name: "Jan",
      phone: "501502503",
      company: false,
      delivery: false,
      start_date: "2026-03-03",
      end_date: "2026-03-04",
      lines: [{ thing_id: THING_ID, quantity: 1 }],
      submission_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(localStorage.getItem("rentals-request:shop-token")).toBe(
      "request-token",
    );
  });

  it("shows no sum where the organization hides prices", async () => {
    openCatalogue({
      ...catalogue,
      show_prices: false,
      things: [{ ...thing, price_from: null }],
    });
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole("button", { name: "Days of Wiertarka" }),
    );
    const add = await screen.findByRole("button", {
      name: "Add to the request",
    });
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);
    await user.click(
      (await screen.findAllByRole("button", { name: "Your request" }))[0],
    );

    expect(
      await screen.findByText(
        "The price and the deposit come with the answer.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Next: ask for a quote" }),
    ).toBeVisible();
    expect(screen.queryByText(/PLN/)).not.toBeInTheDocument();
  });
});

describe("the page of a sent request", () => {
  it("says a request books nothing only while it waits for its answer", async () => {
    const pageOf = (status: Schemas["PublicRequest"]["status"]) => {
      server.use(
        http.get("/public/rentals/request", () =>
          HttpResponse.json({ ...sent, status }),
        ),
      );
      return renderRouted(<RequestPublicPage />, {
        address: "/public/rentals/request#request-token",
      });
    };

    const waiting = pageOf("WAITING");
    expect(await screen.findByText(/books nothing until/)).toBeVisible();
    waiting.unmount();

    pageOf("ACCEPTED");
    expect(await screen.findByText(/deleted 30 days after/)).toBeVisible();
    expect(screen.queryByText(/books nothing until/)).not.toBeInTheDocument();
  });

  it("withdraws it only after a second press", async () => {
    let withdrawn = 0;
    server.use(
      http.get("/public/rentals/request", () => HttpResponse.json(sent)),
      http.post("/public/rentals/request/withdraw", () => {
        withdrawn += 1;
        return HttpResponse.json({
          ...sent,
          status: "WITHDRAWN",
          name: null,
        });
      }),
    );
    renderRouted(<RequestPublicPage />, {
      address: "/public/rentals/request#request-token",
    });
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole("button", { name: "Withdraw the request" }),
    );
    expect(withdrawn).toBe(0);
    await user.click(
      screen.getByRole("button", { name: "Withdraw the request" }),
    );

    expect(await screen.findByText("Withdrawn")).toBeVisible();
    expect(withdrawn).toBe(1);
    expect(
      screen.queryByRole("button", { name: "Withdraw the request" }),
    ).not.toBeInTheDocument();
  });
});

const stored: Schemas["CatalogueSettings"] = {
  show_prices: true,
  delivery_offered: false,
  phone: null,
  opening_hours: null,
};
const rows: Schemas["CatalogueThings"] = {
  currency: "PLN",
  things: [
    {
      key: "m:wiertarka",
      name: "Wiertarka",
      category_code: null,
      category_name: null,
      units: 3,
      price_from: "60.00",
      description: null,
      image_url: null,
      shown: true,
    },
  ],
};

/** What the booking form finds to book. */
const offered = catalogueOf([
  modelEntry("Wiertarka", [
    unit("55555555-5555-4555-8555-555555555551", "Wiertarka #1"),
    unit("55555555-5555-4555-8555-555555555552", "Wiertarka #2"),
  ]),
]);

describe("the organization's side", () => {
  beforeEach(() => {
    signInWith(["rentals:read", "rentals:write"], { role: "admin" });
    withModules("rentals");
  });
  afterEach(() => signOut());

  it("declines a request and hands over the answer to pass on", async () => {
    let declined = false;
    server.use(
      http.get("/api/v1/rentals/requests", ({ request }) => {
        const closed = new URL(request.url).searchParams.get("closed");
        return HttpResponse.json(
          onePage(closed === "false" && !declined ? [waiting] : []),
        );
      }),
      http.post("/api/v1/rentals/requests/:id/decline", () => {
        declined = true;
        return HttpResponse.json({
          emailed: false,
          name: "Jan Kowalski",
          email: null,
          phone: "501 502 503",
          message: "We cannot lend it on those days.",
        });
      }),
    );
    renderWithProviders(<RequestsPage />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Decline" }));
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Decline" }));

    expect(
      await screen.findByDisplayValue("We cannot lend it on those days."),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Call" })).toHaveAttribute(
      "href",
      "tel:501502503",
    );
  });

  it("saves what the page offers and switches a thing off", async () => {
    let settings: unknown;
    let update: unknown;
    server.use(
      http.get("/api/v1/rentals/catalogue/settings", () =>
        HttpResponse.json(stored),
      ),
      http.put("/api/v1/rentals/catalogue/settings", async ({ request }) => {
        settings = await request.json();
        return HttpResponse.json(settings as object);
      }),
      http.get("/api/v1/rentals/catalogue/things", () =>
        HttpResponse.json(rows),
      ),
      http.put("/api/v1/rentals/catalogue/things", async ({ request }) => {
        update = await request.json();
        return HttpResponse.json(rows);
      }),
      http.get("/api/v1/rentals/catalogue/public-link", () =>
        HttpResponse.json({ state: "none", url: null }),
      ),
    );
    renderWithProviders(<CustomerPagePage />);
    const user = userEvent.setup();

    await user.type(
      await screen.findByLabelText("Phone for customers"),
      "600 700 800",
    );
    await user.click(screen.getByLabelText("Offer delivery"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(settings).toMatchObject({
        phone: "600 700 800",
        delivery_offered: true,
      }),
    );
    await user.click(
      await screen.findByRole("switch", {
        name: "Show Wiertarka on the page",
      }),
    );

    await waitFor(() =>
      expect(update).toMatchObject({ keys: ["m:wiertarka"], shown: false }),
    );
  });

  it("shows the settings to who may not change them, without Save", async () => {
    signInWith(["rentals:read", "rentals:write"]);
    server.use(
      http.get("/api/v1/rentals/catalogue/settings", () =>
        HttpResponse.json(stored),
      ),
      http.get("/api/v1/rentals/catalogue/things", () =>
        HttpResponse.json(rows),
      ),
      http.get("/api/v1/rentals/catalogue/public-link", () =>
        HttpResponse.json({ state: "none", url: null }),
      ),
    );
    renderWithProviders(<CustomerPagePage />);

    expect(await screen.findByLabelText("Phone for customers")).toBeDisabled();
    expect(screen.getByLabelText("Show prices")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("You can use this, not reconfigure it"),
    ).toBeVisible();
    // What is on the page is everyday work, open to who writes in Rentals.
    expect(
      await screen.findByRole("switch", { name: "Show Wiertarka on the page" }),
    ).toBeEnabled();
  });

  it("offers a client the register lacks, filled in from the request", async () => {
    server.use(
      http.get("/api/v1/rentals/requests/:id", () =>
        HttpResponse.json({
          ...waiting,
          client_id: null,
          delivery: true,
          delivery_address: "Długa 5",
          note: "Call first",
        }),
      ),
      http.get("/api/v1/rentals/catalogue", () => HttpResponse.json(offered)),
      http.get("/api/v1/partners", () => HttpResponse.json(onePage([]))),
      http.get("/api/v1/users/org-members", () =>
        HttpResponse.json(onePage([])),
      ),
      http.get("/api/v1/rentals/buffer-rules", () => HttpResponse.json([])),
      http.post("/api/v1/rentals/bookings/check", () =>
        HttpResponse.json({ ok: true, lines: [], prices: null }),
      ),
    );
    renderRouted(<NewBookingPage />, {
      address: `/rentals/bookings/new?request=${REQUEST_ID}`,
    });
    const user = userEvent.setup();

    const box = within(
      await screen.findByRole("group", { name: "New client" }),
    );
    expect(box.getByLabelText(/^Name/)).toHaveValue("Jan Kowalski");
    expect(box.getByLabelText("Phone")).toHaveValue("501 502 503");
    expect(screen.getByLabelText("Note (optional)")).toHaveValue(
      "Delivery: Długa 5. Call first",
    );
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();

    await user.click(box.getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByRole("group", { name: "New client" }),
    ).not.toBeInTheDocument();
  });

  it.each([false, true])(
    "accepts a request by saving the booking it filled (e-mailed: %s)",
    async (emailed) => {
      let posted: unknown;
      server.use(
        http.get("/api/v1/rentals/requests/:id", () =>
          HttpResponse.json({ ...waiting, client_id: CLIENT_ID }),
        ),
        http.get("/api/v1/rentals/requests/:id/answer", () =>
          HttpResponse.json({
            emailed,
            name: "Jan Kowalski",
            email: emailed ? "jan@example.com" : null,
            phone: "501 502 503",
            message: "It is yours on those days.",
          }),
        ),
        http.get("/api/v1/rentals/catalogue", () => HttpResponse.json(offered)),
        http.get("/api/v1/rentals/buffer-rules", () => HttpResponse.json([])),
        http.get("/api/v1/partners", () =>
          HttpResponse.json(onePage([{ id: CLIENT_ID, name: "Jan Kowalski" }])),
        ),
        http.get("/api/v1/users/org-members", () =>
          HttpResponse.json(onePage([])),
        ),
        http.post("/api/v1/rentals/bookings/check", () =>
          HttpResponse.json({ ok: true, lines: [], prices: null }),
        ),
        http.post("/api/v1/rentals/bookings", async ({ request }) => {
          posted = await request.json();
          return HttpResponse.json({ id: BOOKING_ID });
        }),
      );
      renderRouted(
        <Routes>
          <Route path="/rentals/bookings/new" element={<NewBookingPage />} />
          <Route path="/rentals/bookings/:id" element={<Where />} />
        </Routes>,
        { address: `/rentals/bookings/new?request=${REQUEST_ID}` },
      );
      const user = userEvent.setup();

      expect(
        await screen.findByText(/From Jan Kowalski’s request/),
      ).toBeVisible();
      const save = screen.getByRole("button", { name: "Book" });
      await waitFor(() => expect(save).toBeEnabled());
      await user.click(save);

      if (!emailed) {
        expect(
          await screen.findByDisplayValue("It is yours on those days."),
        ).toBeVisible();
        await user.click(screen.getByRole("button", { name: "Close" }));
      }
      expect(
        await screen.findByText(`at /rentals/bookings/${BOOKING_ID}`),
      ).toBeVisible();
      expect(posted).toMatchObject({
        request_id: REQUEST_ID,
        borrower_partner_id: CLIENT_ID,
        lines: [{ model: "Wiertarka", quantity: 2 }],
        starts_at: expect.stringMatching(/^2026-03-03T/),
        ends_at: expect.stringMatching(/^2026-03-04T/),
      });
    },
  );
});
