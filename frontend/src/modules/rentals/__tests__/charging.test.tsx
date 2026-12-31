import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { components } from "@/types/api-generated";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { withModules } from "@/test/moduleList";
import { renderRouted, renderWithProviders } from "@/test/utils";
import { mockPhoneViewport } from "@/test/viewport";

import AgreementPublicPage from "../pages/AgreementPublicPage";
import { PriceListSection } from "../components/PriceListSection";
import { TermsEditor } from "../components/TermsEditor";
import BookingDetailPage from "../pages/BookingDetailPage";
import NewBookingPage from "../pages/NewBookingPage";
import { catalogueOf, modelEntry, unit } from "@/test/factories/catalogue";
import PickupPage from "../pages/PickupPage";
import { keepHeadingsInsidePoints, termsNodes } from "../lib/terms";

vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => ({ setHeader: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

type Schemas = components["schemas"];

const BOOKING_ID = "33333333-3333-4333-8333-333333333333";
const PARTNER_ID = "44444444-4444-4444-8444-444444444444";
const LINE_ID = "55555555-5555-4555-8555-555555555555";

const charges: Schemas["ChargesSchema"] = {
  currency: "PLN",
  lines: [
    {
      line_id: LINE_ID,
      name: "Rusztowanie",
      quantity: 2,
      counted: { months: 0, weeks: 0, days: 3, hours: 0, further: false },
      amount: "600.00",
    },
  ],
  days: 3,
  computed_total: "600.00",
  total: "600.00",
  due: "600.00",
  paid: false,
  quote_number: "W/2026/0001",
  agreement_number: "UW/2026/0001",
  issued_at: "2026-03-02T09:00:00Z",
  changed_since_confirmation: false,
};

const lateCharges: Schemas["ChargesSchema"] = {
  ...charges,
  due: "1170.00",
  late_fee: {
    amount: "570.00",
    days: 3,
    units: [
      {
        line_id: LINE_ID,
        name: "Rusztowanie #1",
        days: 3,
        per_day: "95.00",
        amount: "285.00",
      },
      {
        line_id: LINE_ID,
        name: "Rusztowanie #2",
        days: 3,
        per_day: "95.00",
        amount: "285.00",
      },
    ],
  },
};

function bookingWith(
  priced: Schemas["ChargesSchema"] | null,
  over: Record<string, unknown> = {},
) {
  return {
    id: BOOKING_ID,
    status: "PICKED_UP",
    is_late: false,
    late_minutes: 0,
    borrower_kind: "partner",
    borrower_partner_id: PARTNER_ID,
    borrower_user_id: null,
    borrower_name: "Firma Remontowa",
    borrower_email: null,
    starts_at: "2026-03-02T09:00:00Z",
    ends_at: "2026-03-05T09:00:00Z",
    note: null,
    lines: [
      {
        id: LINE_ID,
        item_id: null,
        item_name: null,
        model: "Rusztowanie",
        quantity: 2,
        resolved_count: 2,
        units: [],
      },
    ],
    created_at: "2026-03-01T09:00:00Z",
    created_by_name: "Marta",
    can_pickup: false,
    can_return: true,
    can_cancel: false,
    can_extend: true,
    handed_out_at: "2026-03-02T09:00:00Z",
    returned_at: null,
    charges: priced,
    money_events: [],
    ...over,
  };
}

function serveBooking(body: ReturnType<typeof bookingWith>) {
  server.use(
    http.get("/api/v1/rentals/bookings/:id", () => HttpResponse.json(body)),
  );
}

function renderDetail() {
  renderRouted(
    <Routes>
      <Route path="/rentals/bookings/:id" element={<BookingDetailPage />} />
    </Routes>,
    { address: `/rentals/bookings/${BOOKING_ID}` },
  );
  return userEvent.setup();
}

beforeEach(() => {
  signInWith(["rentals:read", "rentals:write", "partners:read"], {
    role: "admin",
  });
  withModules("rentals", "partners");
  server.use(
    http.get("/api/v1/rentals/models", () =>
      HttpResponse.json([{ model: "Rusztowanie", total_units: 4 }]),
    ),
    http.get("/api/v1/rentals/catalogue", () =>
      HttpResponse.json(
        catalogueOf([
          modelEntry("Rusztowanie", [unit(LINE_ID, "Rusztowanie #1")]),
        ]),
      ),
    ),
    http.get("/api/v1/rentals/assets", () => HttpResponse.json([])),
    http.get("/api/v1/rentals/calendar", () =>
      HttpResponse.json({
        starts_at: "2026-03-02T00:00:00Z",
        ends_at: "2026-03-06T00:00:00Z",
        groups: [],
      }),
    ),
    http.get("/api/v1/rentals/kits", () => HttpResponse.json([])),
    http.get("/api/v1/rentals/buffer-rules", () => HttpResponse.json([])),
    http.get("/api/v1/partners", () =>
      HttpResponse.json(onePage([{ id: PARTNER_ID, name: "Firma Remontowa" }])),
    ),
    http.get("/api/v1/users/org-members", () => HttpResponse.json(onePage([]))),
  );
});

afterEach(() => {
  signOut();
});

const checked = (prices: Schemas["CheckPrices"] | null) =>
  http.post("/api/v1/rentals/bookings/check", () =>
    HttpResponse.json({
      ok: true,
      lines: [
        {
          index: 0,
          ok: true,
          label: "Rusztowanie ×1",
          requested: 1,
          available: 4,
          conflicts: [],
          max_quantity: 4,
          nearest_window: null,
        },
      ],
      prices,
    }),
  );

async function fillBooking(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByLabelText("Client"));
  await user.click(
    await screen.findByRole("button", { name: "Firma Remontowa" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Add Rusztowanie" }),
  );
}

describe("the price of a booking being made", () => {
  it("is shown, and one set by hand is sent only with its reason", async () => {
    let posted: Record<string, unknown> | null = null;
    server.use(
      checked({
        currency: "PLN",
        lines: [
          {
            index: 0,
            counted: {
              months: 0,
              weeks: 0,
              days: 3,
              hours: 0,
              further: false,
            },
            amount: "300.00",
          },
        ],
        days: 3,
        total: "300.00",
        deposit: "0",
      }),
      http.post("/api/v1/rentals/bookings", async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(bookingWith(charges), { status: 201 });
      }),
    );
    renderWithProviders(<NewBookingPage />);
    const user = userEvent.setup();
    await fillBooking(user);

    await user.click(
      await screen.findByRole("button", { name: "Change price" }),
    );
    const book = screen.getByRole("button", { name: /^Book/ });
    // The one button carries the amount it books for.
    expect(book).toHaveTextContent("300.00");
    const price = screen.getByRole("textbox", { name: /^Rental price/ });
    await user.clear(price);
    await user.type(price, "250");
    expect(book).toBeDisabled();
    expect(book).toHaveTextContent("250.00");

    await user.type(
      screen.getByRole("textbox", { name: /^Reason for the change/ }),
      "Regular client",
    );
    await waitFor(() => expect(book).toBeEnabled());
    await user.click(book);

    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toMatchObject({
      manual_total: "250",
      manual_reason: "Regular client",
    });
  });

  it("stands in a phone's bar with the deposit before the client is asked for", async () => {
    mockPhoneViewport();
    server.use(
      checked({
        currency: "PLN",
        lines: [],
        days: 3,
        total: "300.00",
        deposit: "90.00",
      }),
    );
    renderWithProviders(<NewBookingPage />);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Add Rusztowanie" }),
    );

    const bar = screen.getByTestId("action-bar");
    await waitFor(() => expect(bar).toHaveTextContent(/1 thing.*300\.00/));
    expect(bar).toHaveTextContent(/Deposit.*90\.00/);
  });

  it("is not there at all while nothing has a price", async () => {
    server.use(checked(null));
    renderWithProviders(<NewBookingPage />);
    const user = userEvent.setup();
    await fillBooking(user);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Book" })).toBeEnabled(),
    );
    expect(screen.queryByRole("button", { name: "Change price" })).toBeNull();
    expect(screen.queryByText("Deposit")).toBeNull();
  });
});

describe("the money on a booking's page", () => {
  it("shows nothing of prices or papers on a booking without them", async () => {
    serveBooking(bookingWith(null));
    renderDetail();

    await screen.findByTestId("booking-return");
    for (const money of ["charges", "papers", "payment", "deposit"]) {
      expect(screen.queryByTestId(`booking-${money}`)).toBeNull();
    }
  });

  it("shows the late fee before the return and cancels it with a reason", async () => {
    let posted: { reason?: string } | null = null;
    serveBooking(bookingWith(lateCharges, { is_late: true }));
    server.use(
      http.post(
        "/api/v1/rentals/bookings/:id/late-fee/cancel",
        async ({ request }) => {
          posted = (await request.json()) as { reason?: string };
          return HttpResponse.json(bookingWith(charges));
        },
      ),
    );
    const user = renderDetail();

    const row = await screen.findByTestId("booking-late-fee");
    expect(row).toHaveTextContent("570.00");
    const payment = screen.getByTestId("booking-payment");
    expect(payment).toHaveTextContent("Payment PLN 1,170.00");
    await user.click(
      within(payment).getByRole("button", { name: "Cancel fee" }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "Cancelling the fee",
    });
    // Leaving the fee must not read like the action that cancels it.
    expect(
      within(sheet).getByRole("button", { name: "Keep the fee" }),
    ).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: "Cancel" })).toBeNull();
    const confirm = within(sheet).getByRole("button", { name: "Cancel fee" });
    expect(confirm).toBeDisabled();
    await user.type(
      within(sheet).getByRole("textbox", { name: /^Reason for cancelling/ }),
      "Car broke down",
    );
    await user.click(confirm);

    await waitFor(() => expect(posted).toEqual({ reason: "Car broke down" }));
  });

  it("offers nobody but an administrator to cancel the fee", async () => {
    signInWith(["rentals:read", "rentals:write"], { role: "user" });
    mockPhoneViewport();
    serveBooking(bookingWith(lateCharges, { is_late: true }));
    renderDetail();

    const row = await screen.findByTestId("booking-late-fee");
    expect(row).toHaveTextContent("3 started days × PLN 190.00");
    expect(screen.queryByRole("button", { name: "Cancel fee" })).toBeNull();
  });

  it("keeps the fee among the charges once everything is back", async () => {
    serveBooking(
      bookingWith(lateCharges, {
        status: "RETURNED",
        can_return: false,
        can_extend: false,
        returned_at: "2026-03-08T09:00:00Z",
      }),
    );
    renderDetail();

    const card = await screen.findByTestId("booking-charges");
    expect(within(card).getByTestId("booking-late-fee")).toHaveTextContent(
      "570.00",
    );
  });

  it("marks a booking paid", async () => {
    let marked = false;
    serveBooking(bookingWith(charges));
    server.use(
      http.post("/api/v1/rentals/bookings/:id/paid", () => {
        marked = true;
        return HttpResponse.json(bookingWith({ ...charges, paid: true }));
      }),
    );
    const user = renderDetail();

    const card = await screen.findByTestId("booking-charges");
    expect(card).toHaveTextContent("Unpaid");
    await user.click(
      within(screen.getByTestId("booking-payment")).getByRole("button", {
        name: "Mark as paid",
      }),
    );

    await waitFor(() => expect(marked).toBe(true));
  });
});

describe("a price set by hand and put aside", () => {
  it("is named in the history beside the computed one", async () => {
    serveBooking(
      bookingWith(charges, {
        money_events: [
          {
            at: "2026-03-02T10:00:00Z",
            kind: "PRICE",
            previous: "180.00",
            amount: "250.00",
          },
        ],
      }),
    );
    renderDetail();

    const line = await screen.findByText(/^Back to the computed price/);
    expect(line).toHaveTextContent("250.00");
    expect(line).toHaveTextContent(/set by hand before: .*180\.00/);
  });
});

describe("the price list on a phone", () => {
  it("names every price a rule holds, the late fee too", async () => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/rentals/price-rules", () =>
        HttpResponse.json({
          currency: "PLN",
          rules: [
            {
              id: LINE_ID,
              model: "Rusztowanie",
              hour: "12.00",
              day: "60.00",
              extra_day: "45.00",
              week: "270.00",
              month: "810.00",
              deposit_amount: "300.00",
              late_fee: "15.00",
            },
          ],
        }),
      ),
    );
    renderWithProviders(
      <PriceListSection models={[]} categories={[]} canWrite />,
    );

    const list = await screen.findByRole("list", { name: "Price list" });
    for (const price of [
      "hour 12.00",
      "day 60.00",
      "further day 45.00",
      "week 270.00",
      "month 810.00",
      "deposit 300.00",
      "late, per day 15.00",
    ]) {
      expect(list).toHaveTextContent(price);
    }
  });
});

describe("a numbered point made a heading", () => {
  afterEach(() => {
    Reflect.deleteProperty(document, "execCommand");
    Reflect.deleteProperty(document, "queryCommandValue");
  });

  it("stays in its list, so the numbering runs on", async () => {
    let written: string | undefined;
    // What a browser leaves behind: the point in a heading around a list of its own.
    document.execCommand = vi.fn((command: string) => {
      if (command === "formatBlock") {
        screen.getByRole("textbox", { name: "Terms" }).innerHTML =
          "<ol><li>A</li></ol><h3><ol><li>B</li></ol></h3><ol><li>C</li></ol>";
      }
      return true;
    });
    document.queryCommandValue = vi.fn(() => "");
    renderWithProviders(
      <TermsEditor
        label="Terms"
        initial="<ol><li>A</li><li>B</li><li>C</li></ol>"
        onChange={(html) => (written = html)}
      />,
    );

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Heading" }));

    expect(written).toBe("<ol><li>A</li><li><h3>B</h3></li><li>C</li></ol>");
  });

  it("leaves the cursor where it stood", () => {
    const box = document.createElement("div");
    box.innerHTML = "<h3><ul><li>Title</li></ul></h3>";
    document.body.append(box);
    // Past the point's words, as a browser may say it: by the point itself.
    window.getSelection()?.collapse(box.querySelector("li"), 1);

    keepHeadingsInsidePoints(box);

    expect(box.innerHTML).toBe("<ul><li><h3>Title</h3></li></ul>");
    expect(window.getSelection()?.anchorNode?.textContent).toBe("Title");
    expect(window.getSelection()?.anchorOffset).toBe("Title".length);
    box.remove();
  });
});

describe("the document number at pickup", () => {
  const reserved = {
    status: "RESERVED",
    can_pickup: true,
    can_return: false,
    handed_out_at: null,
    lines: [],
  };

  function renderPickup() {
    renderRouted(
      <Routes>
        <Route path="/rentals/bookings/:id/pickup" element={<PickupPage />} />
      </Routes>,
      { address: `/rentals/bookings/${BOOKING_ID}/pickup` },
    );
  }

  it("is asked for on a priced booking", async () => {
    serveBooking(bookingWith(charges, reserved));
    renderPickup();

    expect(await screen.findByLabelText(/^Document number/)).toBeVisible();
  });

  it("is not asked for on a booking without prices", async () => {
    serveBooking(bookingWith(null, reserved));
    renderPickup();

    await screen.findAllByText(/Firma Remontowa/);
    expect(screen.queryByLabelText(/^Document number/)).toBeNull();
  });
});

describe("the agreement a client opens by link", () => {
  const page: Schemas["AgreementPage"] = {
    shop_name: "Wypożyczalnia",
    number: "UW/2026/0001",
    things: [{ name: "Rusztowanie", quantity: 2 }],
    starts_at: "2026-03-02T09:00:00Z",
    ends_at: "2026-03-05T09:00:00Z",
    timezone: "Europe/Warsaw",
    currency: "PLN",
    total: "600.00",
    deposit: "0",
    late_fee_per_day: "95.00",
    terms: "<h3>Care</h3><p>Return it clean.</p>",
    additional_terms: "<ul><li>Delivery included</li></ul>",
  };

  it("shows the terms and takes the confirmation with the link's token", async () => {
    let token: string | null = null;
    server.use(
      http.get("/public/rentals/agreement", () => HttpResponse.json(page)),
      http.post("/public/rentals/agreement/confirm", ({ request }) => {
        token = request.headers.get("X-Public-Link");
        return HttpResponse.json({
          ...page,
          confirmed_at: "2026-03-01T12:00:00Z",
        });
      }),
    );
    renderRouted(<AgreementPublicPage />, {
      address: "/public/rentals#the-token",
    });
    const user = userEvent.setup();

    expect(await screen.findByText("Return it clean.")).toBeVisible();
    expect(screen.getByText("Delivery included")).toBeVisible();
    expect(screen.getAllByText(/Inventari/)).toHaveLength(1);
    await user.click(
      screen.getByRole("button", { name: "I confirm the agreement" }),
    );

    expect(await screen.findByText("Agreement confirmed")).toBeVisible();
    expect(token).toBe("the-token");
  });
});

describe("terms on their way to the screen", () => {
  it("keep their formatting and nothing else", () => {
    const box = document.createElement("div");
    box.append(
      termsNodes(
        '<h3 onclick="x()">Care</h3><script>x()</script><p style="a:b">' +
          '<img src="x" onerror="x()"><a href="javascript:x()">Read</a> ' +
          "<strong>this</strong></p>",
      ),
    );

    expect(box.innerHTML).toBe(
      "<h3>Care</h3><p>Read <strong>this</strong></p>",
    );
  });
});
