import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { mockPhoneViewport, mockWideViewport } from "@/test/viewport";
import { formatDateInZone } from "@/utils/formatters";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { settle } from "@/test/time";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { onePage } from "@/test/mocks/page";

import TodayPage from "../pages/TodayPage";
import BookingsPage from "../pages/BookingsPage";
import CalendarPage from "../pages/CalendarPage";
import NewBookingPage from "../pages/NewBookingPage";
import PickupPage from "../pages/PickupPage";
import BookingDetailPage from "../pages/BookingDetailPage";
import BlocksPage from "../pages/BlocksPage";
import RentalsSettingsPage from "../pages/RentalsSettingsPage";
import GuidePage from "../pages/GuidePage";
import { catalogueOf, modelEntry, unit } from "@/test/factories/catalogue";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const ITEM_ID = "11111111-1111-4111-8111-111111111111";
const UNIT_ID = "22222222-2222-4222-8222-222222222222";
const BOOKING_ID = "33333333-3333-4333-8333-333333333333";
const PARTNER_ID = "44444444-4444-4444-8444-444444444444";
const LINE_ID = "55555555-5555-4555-8555-555555555555";

/** An instant a number of days from now, so the fixtures never go stale. */
function daysFromNow(days: number, hour = 9, minute = 0): string {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  value.setUTCHours(hour, minute, 0, 0);
  return value.toISOString();
}

const booking = {
  id: BOOKING_ID,
  status: "RESERVED",
  is_late: false,
  late_minutes: 0,
  borrower_kind: "partner",
  borrower_partner_id: PARTNER_ID,
  borrower_user_id: null,
  borrower_name: "Szkoła Podstawowa nr 3",
  borrower_email: "sekretariat@sp3.example.com",
  starts_at: daysFromNow(5),
  ends_at: daysFromNow(7, 16),
  note: null,
  lines: [
    {
      id: LINE_ID,
      item_id: null,
      item_name: null,
      model: "Projektor 4K",
      quantity: 1,
      resolved_count: 0,
      units: [],
    },
  ],
  created_at: daysFromNow(-6, 10),
  created_by_name: "Marta Kowalska",
  can_pickup: true,
  can_return: false,
  can_cancel: true,
  can_extend: true,
  handed_out_at: null,
  returned_at: null,
};

const pickedBooking = {
  ...booking,
  status: "PICKED_UP",
  can_pickup: false,
  can_return: true,
  can_cancel: false,
  handed_out_at: daysFromNow(5, 10, 4),
  lines: [
    {
      ...booking.lines[0],
      item_id: ITEM_ID,
      item_name: "Projektor 4K #1",
      resolved_count: 1,
      units: [
        {
          id: UNIT_ID,
          item_id: ITEM_ID,
          item_name: "Projektor 4K #1",
          model: "Projektor 4K",
          serial_number: "PRJ-1",
          asset_tag: null,
          assignment_id: "66666666-6666-4666-8666-666666666666",
          condition: null,
          note: null,
          returned_at: null,
        },
      ],
    },
  ],
};

const today = {
  date: daysFromNow(0, 0),
  pickups_count: 3,
  returns_count: 2,
  late_count: 1,
  late: [
    {
      booking_id: BOOKING_ID,
      borrower_name: "Jan Wiśniewski",
      what: "Aparat A7 #1",
      at: daysFromNow(-1, 9),
      until: daysFromNow(-1, 17),
      late_minutes: 9,
    },
  ],
  pickups: [
    {
      booking_id: BOOKING_ID,
      borrower_name: "Szkoła Podstawowa nr 3",
      what: "Projektor 4K ×2",
      at: daysFromNow(0, 15),
      until: daysFromNow(3, 16),
      late_minutes: 0,
    },
  ],
  returns: [],
  in_service: [
    {
      id: "77777777-7777-4777-8777-777777777777",
      item_id: ITEM_ID,
      item_name: "Wiertarka udarowa #2",
      item_serial_number: "WIER-2",
      model: "Wiertarka udarowa",
      starts_at: daysFromNow(-2, 0),
      ends_at: daysFromNow(4, 0),
      reason: "wymiana szczotek",
      source: "SERVICE",
      booking_id: null,
      borrower_name: null,
      created_at: daysFromNow(-2, 0),
    },
  ],
  in_repair: [
    {
      item_id: "88888888-8888-4888-8888-888888888888",
      item_name: "Namiot 4-osobowy Żółwik Ultralight #1",
      item_serial_number: "NM-2026-001",
    },
  ],
};

const calendar = {
  starts_at: daysFromNow(-2, 0),
  ends_at: daysFromNow(12, 0),
  groups: [
    {
      model: "Projektor 4K",
      total_units: 3,
      service_units: 1,
      units: [
        {
          item_id: ITEM_ID,
          name: "Projektor 4K #1",
          serial_number: "PRJ-1",
          asset_tag: null,
          status: "AVAILABLE",
          bars: [
            {
              kind: "reserved",
              label: "Szkoła Podstawowa nr 3",
              starts_at: daysFromNow(5),
              ends_at: daysFromNow(7, 16),
              booking_id: BOOKING_ID,
            },
          ],
        },
      ],
      any_unit: [
        {
          booking_id: BOOKING_ID,
          borrower_name: "Szkoła Podstawowa nr 3",
          quantity: 2,
          starts_at: daysFromNow(5),
          ends_at: daysFromNow(7, 16),
          status: "RESERVED",
        },
      ],
    },
  ],
};

const asset = {
  id: ITEM_ID,
  name: "Projektor 4K #1",
  model: "Projektor 4K",
  category_id: null,
  category_name: null,
  status: "AVAILABLE",
  serial_number: "PRJ-1",
  asset_tag: null,
  barcode: "PRJ-1",
};

/** Three free units of one model: what the booking page is stocked with. */
const catalogue = catalogueOf([
  modelEntry("Projektor 4K", [
    unit(ITEM_ID, "Projektor 4K #1", { serial_number: "PRJ-1" }),
    unit(UNIT_ID, "Projektor 4K #2", { serial_number: "PRJ-2" }),
    unit(LINE_ID, "Projektor 4K #3", { serial_number: "PRJ-3" }),
  ]),
]);

function mockBase() {
  server.use(
    http.get("/api/v1/rentals/today", () => HttpResponse.json(today)),
    http.get("/api/v1/rentals/calendar", () => HttpResponse.json(calendar)),
    http.get("/api/v1/rentals/catalogue", () => HttpResponse.json(catalogue)),
    http.get("/api/v1/rentals/bookings", () =>
      HttpResponse.json(
        onePage([
          {
            id: BOOKING_ID,
            status: "RESERVED",
            is_late: false,
            late_minutes: 0,
            borrower_name: "Szkoła Podstawowa nr 3",
            borrower_kind: "partner",
            starts_at: daysFromNow(5),
            ends_at: daysFromNow(7, 16),
            units_count: 0,
            summary: "Projektor 4K ×2",
          },
        ]),
      ),
    ),
    http.get("/api/v1/rentals/bookings/:id", () => HttpResponse.json(booking)),
    // Asked 350 ms after a line is chosen, so a slow run reaches it in any test.
    http.post("/api/v1/rentals/bookings/check", () =>
      HttpResponse.json({ ok: true, lines: [] }),
    ),
    http.get("/api/v1/rentals/models", () =>
      HttpResponse.json([{ model: "Projektor 4K", total_units: 3 }]),
    ),
    http.get("/api/v1/rentals/assets", () => HttpResponse.json([asset])),
    http.get("/api/v1/rentals/kits", () => HttpResponse.json([])),
    http.get("/api/v1/rentals/categories", () => HttpResponse.json([])),
    http.get("/api/v1/rentals/buffer-rules", () => HttpResponse.json([])),
    http.get("/api/v1/rentals/price-rules", () =>
      HttpResponse.json({ currency: "PLN", rules: [] }),
    ),
    http.get("/api/v1/rentals/terms", () =>
      HttpResponse.json({ body: "<p>Sample</p>", is_sample: true }),
    ),
    http.get("/api/v1/rentals/blocks", () => HttpResponse.json(onePage([]))),
    http.get("/api/v1/partners", () =>
      HttpResponse.json(
        onePage([
          {
            id: PARTNER_ID,
            name: "Szkoła Podstawowa nr 3",
            email: "sekretariat@sp3.example.com",
          },
        ]),
      ),
    ),
    http.get("/api/v1/users/org-members", () => HttpResponse.json(onePage([]))),
  );
}

function renderPage(
  element: React.ReactElement,
  route = "/rentals",
  path?: string,
  { headerActions = false }: { headerActions?: boolean } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function HeaderHost({ children }: { children: React.ReactNode }) {
    const [data, setData] = React.useState<PageHeaderData>({});
    return (
      <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
        {headerActions ? data.actions : null}
        {children}
      </PageHeaderContext.Provider>
    );
  }
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter initialEntries={[route]}>
          <HeaderHost>
            {path ? (
              <Routes>
                <Route path={path} element={element} />
              </Routes>
            ) : (
              element
            )}
          </HeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

/** Opens the client field and picks the fixture client from its list. */
async function choosePartner(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByLabelText("Client"));
  await user.click(
    await screen.findByRole("option", { name: "Szkoła Podstawowa nr 3" }),
  );
}

/** Takes one of the fixture model off the shelf; nothing is taken for the reader. */
async function chooseModel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", { name: "Add Projektor 4K" }),
  );
}

/** The open block sheet, with the fixture unit picked on it. */
async function chooseBlockUnit(user: ReturnType<typeof userEvent.setup>) {
  const sheet = await screen.findByRole("dialog", { name: "New block" });
  await within(sheet).findByRole("option", {
    name: "Projektor 4K #1 · PRJ-1",
  });
  await user.selectOptions(within(sheet).getByLabelText("Asset"), ITEM_ID);
  return sheet;
}

beforeEach(() => {
  signInWith(["rentals:read", "rentals:write"]);
  withModules("rentals", "equipment", "partners");
  mockBase();
});

afterEach(() => {
  signOut();
});

describe("rentals screens", () => {
  it("Today shows the late loan and the unit in service", async () => {
    renderPage(<TodayPage />);
    expect(await screen.findByText(/Jan Wiśniewski/)).toBeInTheDocument();
    expect(screen.getByText(/Aparat A7 #1/)).toBeInTheDocument();
    expect(screen.getByText(/was due/)).toBeInTheDocument();
    expect(screen.getByText("9 minutes late")).toBeInTheDocument();
    expect(screen.getByText(/wymiana szczotek/)).toBeInTheDocument();
    // Two units of one model in service are told apart by their serial.
    expect(screen.getByText(/WIER-2/)).toBeInTheDocument();
    // A repair the register opened has no block and no end, and is still in
    // service: the calendar and the register list it, so Today does too.
    expect(
      screen.getByText(/Namiot 4-osobowy Żółwik Ultralight #1/),
    ).toBeInTheDocument();
    expect(screen.getByText(/NM-2026-001/)).toBeInTheDocument();
    expect(screen.getByText("In repair, no return date")).toBeInTheDocument();
  });

  it("Today draws nothing above the columns while nothing is late", async () => {
    server.use(
      http.get("/api/v1/rentals/today", () =>
        HttpResponse.json({ ...today, late_count: 0, late: [] }),
      ),
    );
    renderPage(<TodayPage />);

    expect(
      await screen.findByRole("heading", { name: /^Going out\s*1$/ }),
    ).toBeVisible();
    // A desktop keeps the empty column and says what would show there.
    expect(screen.getByText("No returns today.")).toBeVisible();
    expect(
      screen.queryByRole("region", { name: "Late" }),
    ).not.toBeInTheDocument();
  });

  it("Today on a phone says a quiet day once and draws no empty section", async () => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/rentals/today", () =>
        HttpResponse.json({
          ...today,
          pickups_count: 0,
          returns_count: 0,
          late_count: 0,
          late: [],
          pickups: [],
          returns: [],
          in_service: [],
          in_repair: [],
        }),
      ),
    );
    renderPage(<TodayPage />);

    expect(
      await screen.findByText("Nothing goes out or comes back today."),
    ).toBeVisible();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Late" }),
    ).not.toBeInTheDocument();
  });

  it("Today on a phone draws the sections that hold something", async () => {
    mockPhoneViewport();
    renderPage(<TodayPage />);

    expect(await screen.findByRole("region", { name: "Late" })).toBeVisible();
    expect(
      screen.getByRole("heading", { name: /^Going out\s*1$/ }),
    ).toBeVisible();
    // Nothing comes back today, so there is no section saying so.
    expect(
      screen.queryByRole("heading", { name: /^Coming back/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /^In service\s*2$/ }),
    ).toBeVisible();
    expect(
      screen.queryByText("Nothing goes out or comes back today."),
    ).not.toBeInTheDocument();
  });

  it("Today on a phone keeps the guide in the menu and New beside the title", async () => {
    mockPhoneViewport();
    const user = renderPage(<TodayPage />, "/rentals", undefined, {
      headerActions: true,
    });

    expect(screen.getByRole("button", { name: "New" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "How it works",
      }),
    ).toBeVisible();
  });

  it("the bookings list searches and shows the state", async () => {
    renderPage(<BookingsPage />);
    await screen.findByText("Szkoła Podstawowa nr 3");
    expect(screen.getByText("Projektor 4K ×2")).toBeInTheDocument();
    expect(screen.getAllByText("Reserved").length).toBeGreaterThan(0);
  });

  it("holds the bookings search to the length the server accepts", () => {
    renderPage(<BookingsPage />);
    expect(screen.getByRole("searchbox")).toHaveAttribute("maxlength", "200");
  });

  it("gives a phone each booking as a row, its status filter in the sheet", async () => {
    mockPhoneViewport();
    renderPage(<BookingsPage />);

    expect(
      await screen.findByRole("link", { name: "Szkoła Podstawowa nr 3" }),
    ).toHaveAttribute("href", `/rentals/bookings/${BOOKING_ID}`);
    expect(screen.getByText("Projektor 4K ×2")).toBeInTheDocument();
    expect(screen.getByText("1 booking")).toBeInTheDocument();
    expect(screen.queryByLabelText("Status")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("list-filters"));
    expect(screen.getByLabelText("Status")).toBeInTheDocument();
  });

  it("says on a phone whose bookings are listed, and Clear lists them all", async () => {
    mockPhoneViewport();
    const asked: string[] = [];
    server.events.on("request:start", ({ request }) => {
      if (request.url.includes("/rentals/bookings")) asked.push(request.url);
    });
    onTestFinished(() => server.events.removeAllListeners());
    renderPage(
      <BookingsPage />,
      `/rentals/bookings?partner_id=${PARTNER_ID}`,
      "/rentals/bookings",
    );

    expect(
      await screen.findByText("Bookings of this partner: 1"),
    ).toBeInTheDocument();
    expect(asked.at(-1)).toContain(PARTNER_ID);
    fireEvent.click(screen.getByTestId("list-filters"));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(await screen.findByText("1 booking")).toBeInTheDocument();
    expect(asked.at(-1)).not.toContain(PARTNER_ID);
  });

  it("a writer still gets New booking and the row actions on Today", async () => {
    renderPage(<TodayPage />, "/rentals", undefined, { headerActions: true });
    expect(
      await screen.findByRole("link", { name: "New booking" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: "Hand out Projektor 4K ×2" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Take back Aparat A7 #1" }),
    ).toBeInTheDocument();
  });

  it("a viewer sees the read-only notice and no write action on Today", async () => {
    signInWith(["rentals:read"]);
    renderPage(<TodayPage />, "/rentals", undefined, { headerActions: true });

    expect(
      await screen.findByText("You can view this, not change it"),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: "How it works" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "New booking" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Hand out/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Take back/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Extend/ }),
    ).not.toBeInTheDocument();
  });

  it("a viewer sees the read-only notice and no New booking on the bookings list", async () => {
    signInWith(["rentals:read"]);
    renderPage(<BookingsPage />, "/rentals/bookings", undefined, {
      headerActions: true,
    });

    expect(
      await screen.findByText("You can view this, not change it"),
    ).toBeInTheDocument();
    await screen.findByText("Szkoła Podstawowa nr 3");
    expect(
      screen.queryByRole("link", { name: "New booking" }),
    ).not.toBeInTheDocument();
  });

  it("leads from a booking that is not there back to the bookings", async () => {
    server.use(
      http.get(
        "/api/v1/rentals/bookings/:id",
        () => new HttpResponse(null, { status: 404 }),
      ),
    );
    renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
    );

    expect(
      await screen.findByRole("button", { name: "Back to the list" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Rentals" }),
    ).not.toBeInTheDocument();
  });

  it("a viewer is offered no Hand out on the booking detail page", async () => {
    signInWith(["rentals:read"]);
    renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
    );

    expect(
      await screen.findByText("You can view this, not change it"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Hand out the equipment" }),
    ).not.toBeInTheDocument();
  });

  it("a writer still gets Hand out on the booking detail page", async () => {
    renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
    );

    expect(
      await screen.findByRole("link", { name: "Hand out the equipment" }),
    ).toHaveAttribute("href", `/rentals/bookings/${BOOKING_ID}/pickup`);
  });

  it("a viewer who opens the hand-out page gets the notice, not the form", async () => {
    signInWith(["rentals:read"]);
    renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );

    expect(
      await screen.findByText("Your account cannot do this"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Booking" })).toHaveAttribute(
      "href",
      `/rentals/bookings/${BOOKING_ID}`,
    );
    expect(screen.queryByLabelText("Scan")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Confirm the hand-out/ }),
    ).not.toBeInTheDocument();
  });

  it("a viewer is told the account cannot book, and gets no form", () => {
    signInWith(["rentals:read"]);
    renderPage(<NewBookingPage />);

    expect(screen.getByRole("note")).toHaveTextContent(
      "Your account cannot do this",
    );
    expect(screen.getByRole("link", { name: "Bookings" })).toHaveAttribute(
      "href",
      "/rentals/bookings",
    );
    expect(
      screen.queryByRole("button", { name: "Book" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["Pickup: date", "Enter the date"],
    ["Pickup: time", "Enter the time"],
    ["Return: date", "Enter the date"],
    ["Return: time", "Enter the time"],
  ])("a new booking with %s emptied asks for it", async (name, message) => {
    mockWideViewport();
    const user = renderPage(<NewBookingPage />);
    await choosePartner(user);
    await user.click(screen.getByRole("button", { name: "Other dates" }));
    const field = screen.getByLabelText(name);
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.blur(field);

    expect(field).toHaveAccessibleDescription(message);
    expect(
      screen.getByText("Enter the date and time of the pickup and the return"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("The return comes after the pickup"),
    ).not.toBeInTheDocument();
    const preset = screen.getByRole("button", { name: "1 day" });
    if (name.startsWith("Pickup")) expect(preset).toBeDisabled();
    else expect(preset).toBeEnabled();
  });

  it("names the hours kept free only where the organization has set any", async () => {
    server.use(
      http.get("/api/v1/rentals/buffer-rules", () =>
        HttpResponse.json([
          {
            id: "rule-1",
            model: "Projektor 4K",
            category_code: null,
            category_name: null,
            hours_before: 2,
            hours_after: 4,
          },
        ]),
      ),
    );
    renderPage(<NewBookingPage />);

    expect(
      await screen.findByText(
        "Time kept free around bookings: Projektor 4K: 2 h before · 4 h after",
      ),
    ).toBeInTheDocument();
  });

  it("says nothing about kept-free time where none is set", async () => {
    let answered = 0;
    server.use(
      http.get("/api/v1/rentals/buffer-rules", () => {
        answered += 1;
        return HttpResponse.json([]);
      }),
    );
    renderPage(<NewBookingPage />);

    await screen.findByLabelText("Client");
    // The sentence is also missing while the rules are on their way.
    await waitFor(() => expect(answered).toBeGreaterThan(0));
    await settle();
    expect(screen.queryByText(/kept free|buffer/i)).not.toBeInTheDocument();
  });

  it("says the kept-free hours did not load instead of leaving them out", async () => {
    server.use(
      http.get(
        "/api/v1/rentals/buffer-rules",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    renderPage(<NewBookingPage />);

    expect(
      await screen.findByText(
        "Could not load the hours kept free around bookings.",
      ),
    ).toBeInTheDocument();
  });

  it("a permission refusal from the check is not offered as a retry", async () => {
    server.use(
      http.post("/api/v1/rentals/bookings/check", () =>
        HttpResponse.json(
          {
            detail: {
              code: "FORBIDDEN",
              message: "You do not have permission to perform this action",
            },
          },
          { status: 403 },
        ),
      ),
    );
    const user = renderPage(<NewBookingPage />);
    await choosePartner(user);
    await chooseModel(user);

    expect(
      await screen.findByText(
        "Your account can view rentals but cannot change them.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("The availability check failed. Try again."),
    ).not.toBeInTheDocument();
  });

  it("the calendar groups by model and has an any-unit row", async () => {
    renderPage(<CalendarPage />);
    await screen.findAllByText("Projektor 4K");
    expect(screen.getByText("any unit")).toBeInTheDocument();
    expect(
      screen.getAllByText(/Szkoła Podstawowa nr 3/).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText(/3 units/)).toBeInTheDocument();
    expect(
      screen.getByText(/“Any unit” is a booking for a model/),
    ).toBeInTheDocument();
  });

  it("the calendar's grid takes the keyboard, to scroll it", async () => {
    renderPage(<CalendarPage />);
    await screen.findAllByText("Projektor 4K");

    expect(screen.getByRole("region", { name: "Calendar" })).toHaveAttribute(
      "tabindex",
      "0",
    );
  });

  it("the calendar hides the any-unit note when no row is drawn", async () => {
    const group = calendar.groups[0];
    server.use(
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({
          ...calendar,
          groups: [{ ...group, any_unit: [] }],
        }),
      ),
    );
    renderPage(<CalendarPage />);
    await screen.findAllByText("Projektor 4K");
    expect(
      screen.queryByText(/“Any unit” is a booking for a model/),
    ).not.toBeInTheDocument();
  });

  it("the calendar tells units without a serial apart by their asset tag", async () => {
    const group = calendar.groups[0];
    server.use(
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({
          ...calendar,
          groups: [
            {
              ...group,
              units: [
                {
                  ...group.units[0],
                  name: "ThinkPad T14s Gen 4",
                  serial_number: null,
                  asset_tag: "IT-2",
                },
              ],
            },
          ],
        }),
      ),
    );
    renderPage(<CalendarPage />);
    expect(
      await screen.findByText("ThinkPad T14s Gen 4 · IT-2"),
    ).toBeInTheDocument();
  });

  it("a block picker tells a unit apart by its asset tag without a serial", async () => {
    server.use(
      http.get("/api/v1/rentals/assets", () =>
        HttpResponse.json([
          {
            ...asset,
            name: "Dell Latitude 5540",
            serial_number: null,
            asset_tag: "IT-2",
          },
        ]),
      ),
    );
    const user = renderPage(<BlocksPage />, "/rentals/blocks", undefined, {
      headerActions: true,
    });
    await user.click(await screen.findByRole("button", { name: "New block" }));
    const sheet = await screen.findByRole("dialog", { name: "New block" });
    expect(
      await within(sheet).findByRole("option", {
        name: "Dell Latitude 5540 · IT-2",
      }),
    ).toBeInTheDocument();
  });

  const bare = (id: string) => ({
    ...asset,
    id,
    name: "ThinkPad T14s Gen 4",
    model: "ThinkPad T14s Gen 4",
    serial_number: null,
    asset_tag: null,
    barcode: null,
  });
  const twins = [
    bare("aaaaaaaa-0000-4000-8000-000000aaaaaa"),
    bare("bbbbbbbb-0000-4000-8000-000000bbbbbb"),
  ];
  const twinNames = [
    "ThinkPad T14s Gen 4 · #aaaaaa",
    "ThinkPad T14s Gen 4 · #bbbbbb",
  ];

  async function openBlockPicker(fleet: unknown[]) {
    server.use(
      http.get("/api/v1/rentals/assets", () => HttpResponse.json(fleet)),
    );
    const user = renderPage(<BlocksPage />, "/rentals/blocks", undefined, {
      headerActions: true,
    });
    await user.click(await screen.findByRole("button", { name: "New block" }));
    return screen.findByRole("dialog", { name: "New block" });
  }

  it("a block picker numbers identical units nothing is recorded for", async () => {
    const sheet = await openBlockPicker(twins);
    for (const name of twinNames) {
      expect(
        await within(sheet).findByRole("option", { name }),
      ).toBeInTheDocument();
    }
  });

  it("a block picker names a unit by its printed label before numbering it", async () => {
    const sheet = await openBlockPicker([
      { ...twins[0], label_code: "QR-7K2M" },
      twins[1],
    ]);
    expect(
      await within(sheet).findByRole("option", {
        name: "ThinkPad T14s Gen 4 · QR-7K2M",
      }),
    ).toBeInTheDocument();
    // The only unit left with no mark needs no number.
    expect(
      within(sheet).getByRole("option", { name: "ThinkPad T14s Gen 4" }),
    ).toBeInTheDocument();
  });

  it("the calendar and the pickup number identical units the same way", async () => {
    const group = calendar.groups[0];
    server.use(
      http.get("/api/v1/rentals/assets", () => HttpResponse.json(twins)),
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({
          ...calendar,
          groups: [
            {
              ...group,
              any_unit: [],
              units: twins.map((unit) => ({
                item_id: unit.id,
                name: unit.name,
                serial_number: null,
                asset_tag: null,
                status: "AVAILABLE",
                bars: [],
              })),
            },
          ],
        }),
      ),
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...booking,
          lines: [
            {
              ...booking.lines[0],
              item_id: twins[1].id,
              item_name: twins[1].name,
              model: null,
              quantity: 1,
            },
          ],
        }),
      ),
    );
    renderPage(<CalendarPage />);
    for (const name of twinNames) {
      expect(await screen.findByText(name)).toBeInTheDocument();
    }
    cleanup();
    renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );
    expect(
      await screen.findByText(twinNames[1], { selector: "span" }),
    ).toBeInTheDocument();
  });

  it("identical units stay apart when the fleet cannot be read", async () => {
    const group = calendar.groups[0];
    server.use(
      http.get("/api/v1/rentals/assets", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({
          ...calendar,
          groups: [
            {
              ...group,
              any_unit: [],
              units: twins.map((unit) => ({
                item_id: unit.id,
                name: unit.name,
                serial_number: null,
                asset_tag: null,
                status: "AVAILABLE",
                bars: [],
              })),
            },
          ],
        }),
      ),
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...booking,
          lines: [
            {
              ...booking.lines[0],
              item_id: twins[1].id,
              item_name: twins[1].name,
              model: null,
              quantity: 1,
            },
          ],
        }),
      ),
    );
    renderPage(<CalendarPage />);
    for (const name of twinNames) {
      expect(await screen.findByText(name)).toBeInTheDocument();
    }
    cleanup();
    renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );
    expect(
      await screen.findByText(twinNames[1], { selector: "span" }),
    ).toBeInTheDocument();
  });

  it("a scanned label code picks the unit that carries it", async () => {
    server.use(
      http.get("/api/v1/rentals/assets", () =>
        HttpResponse.json([twins[0], { ...twins[1], label_code: "QR-7K2M" }]),
      ),
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...booking,
          lines: [{ ...booking.lines[0], model: twins[0].model, quantity: 1 }],
        }),
      ),
    );
    const user = renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );
    await user.type(
      await screen.findByRole("textbox", { name: "Scan" }),
      "QR-7K2M{Enter}",
    );
    expect(await screen.findByRole("status")).toHaveTextContent("QR-7K2M");
  });

  it("the return checklist says which unit is which", async () => {
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json(pickedBooking),
      ),
    );
    renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
    );
    expect(
      await screen.findByRole("checkbox", { name: "Projektor 4K #1 · PRJ-1" }),
    ).toBeInTheDocument();
  });

  it("the calendar's any-unit bar counts a single unit in the singular", async () => {
    const group = calendar.groups[0];
    server.use(
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({
          ...calendar,
          groups: [
            {
              ...group,
              any_unit: [{ ...group.any_unit[0], quantity: 1 }],
            },
          ],
        }),
      ),
    );
    renderPage(<CalendarPage />);
    await screen.findAllByText("Projektor 4K");
    expect(
      screen.getByText("Szkoła Podstawowa nr 3 · 1 unit"),
    ).toBeInTheDocument();
  });

  it("the calendar stacks bars that overlap in time", async () => {
    const unit = calendar.groups[0].units[0];
    server.use(
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({
          ...calendar,
          groups: [
            {
              ...calendar.groups[0],
              units: [
                {
                  ...unit,
                  bars: [
                    {
                      kind: "returned",
                      label: "Oddane przed terminem",
                      starts_at: daysFromNow(5),
                      ends_at: daysFromNow(6),
                      booking_id: BOOKING_ID,
                    },
                    {
                      kind: "reserved",
                      label: "Nowa rezerwacja",
                      starts_at: daysFromNow(5, 12),
                      ends_at: daysFromNow(7, 16),
                      booking_id: BOOKING_ID,
                    },
                  ],
                },
              ],
            },
          ],
        }),
      ),
    );
    renderPage(<CalendarPage />);
    const returned = await screen.findByText("Oddane przed terminem");
    const reserved = screen.getByText("Nowa rezerwacja");
    expect(returned.style.top).not.toBe(reserved.style.top);
  });

  it("a calendar row grows with a wrapped unit label instead of overlapping the next", async () => {
    const group = calendar.groups[0];
    server.use(
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({
          ...calendar,
          groups: [
            {
              ...group,
              units: [
                {
                  ...group.units[0],
                  name: "Wiertarka udarowa Bosch GSB 18V-55 Professional",
                  serial_number: "WU-2026-003",
                },
              ],
            },
          ],
        }),
      ),
    );
    renderPage(<CalendarPage />);
    const label = await screen.findByText(
      "Wiertarka udarowa Bosch GSB 18V-55 Professional · WU-2026-003",
    );
    // A fixed height let three wrapped lines spill into the row below.
    expect(label.style.height).toBe("");
    expect(label.style.minHeight).toBe("44px");
  });

  it("an empty fleet says there is nothing to book instead of showing an empty shelf", async () => {
    server.use(
      http.get("/api/v1/rentals/catalogue", () =>
        HttpResponse.json(catalogueOf([])),
      ),
    );
    renderPage(<NewBookingPage />);

    expect(
      await screen.findByText("No equipment to book yet"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add equipment" })).toHaveAttribute(
      "href",
      "/equipment/add",
    );
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
    expect(
      screen.getByText("Add equipment first; there is nothing to book yet."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book" })).toBeDisabled();
  });

  it("a booking whose lines fit enables Save and posts model lines", async () => {
    let posted: { lines: { model: string }[] } | null = null;
    server.use(
      http.post("/api/v1/rentals/bookings/check", () =>
        HttpResponse.json({
          ok: true,
          lines: [
            {
              index: 0,
              ok: true,
              label: "Projektor 4K ×1",
              requested: 1,
              available: 3,
              conflicts: [],
              max_quantity: 3,
              nearest_window: null,
            },
          ],
        }),
      ),
      http.post("/api/v1/rentals/bookings", async ({ request }) => {
        posted = (await request.json()) as {
          lines: { model: string }[];
        };
        return HttpResponse.json(booking, { status: 201 });
      }),
    );
    const user = renderPage(<NewBookingPage />);
    await choosePartner(user);
    await chooseModel(user);
    const save = await screen.findByRole("button", { name: "Book" });
    await waitFor(() => expect(save).toBeEnabled());
    // The tile says how many of the model's units the window leaves free.
    expect(screen.getByText("3 of 3 available")).toBeInTheDocument();
    await user.click(save);
    await waitFor(() => expect(posted).not.toBeNull());
    const lines = posted!.lines;
    expect(lines[0].model).toBe("Projektor 4K");
  });

  it("anyone who may book is offered a new client after the listed ones", async () => {
    signInWith(["rentals:read", "rentals:write", "partners:read"]);
    const user = renderPage(<NewBookingPage />);
    await user.click(await screen.findByLabelText("Client"));

    const firstClient = await screen.findByRole("option", {
      name: "Szkoła Podstawowa nr 3",
    });
    const create = screen.getByRole("option", { name: "New client" });
    // The door closes the list: it sits after every client row.
    expect(
      firstClient.compareDocumentPosition(create) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Member" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Someone outside the system" }),
    ).not.toBeInTheDocument();
  });

  it("adds a client in the form and keeps the dates, the line and the note", async () => {
    const createdId = "99999999-9999-4999-8999-999999999999";
    let clientPosted: { name?: string; phone?: string | null } | null = null;
    let bookingPosted: {
      borrower_partner_id?: string;
      note?: string;
      lines: { model: string }[];
    } | null = null;
    server.use(
      http.get("/api/v1/partners", () => HttpResponse.json(onePage([]))),
      http.post("/api/v1/rentals/clients", async ({ request }) => {
        clientPosted = (await request.json()) as typeof clientPosted;
        return HttpResponse.json(
          { id: createdId, name: "Nowa Szkoła" },
          { status: 201 },
        );
      }),
      http.get("/api/v1/partners/:id", () =>
        HttpResponse.json({
          id: createdId,
          name: "Nowa Szkoła",
          type: "SUPPLIER",
        }),
      ),
      http.post("/api/v1/rentals/bookings/check", () =>
        HttpResponse.json({
          ok: true,
          lines: [
            {
              index: 0,
              ok: true,
              label: "Projektor 4K ×1",
              requested: 1,
              available: 3,
              conflicts: [],
              max_quantity: 3,
              nearest_window: null,
            },
          ],
        }),
      ),
      http.post("/api/v1/rentals/bookings", async ({ request }) => {
        bookingPosted = (await request.json()) as typeof bookingPosted;
        return HttpResponse.json(booking, { status: 201 });
      }),
    );
    signInWith(["rentals:read", "rentals:write", "partners:read"]);
    const user = renderPage(<NewBookingPage />);

    const note = await screen.findByLabelText("Note (optional)");
    await user.type(note, "Bring the stands");
    await user.click(screen.getByRole("button", { name: "Week" }));
    await chooseModel(user);
    const period = screen.getByRole("region", { name: "When" });
    const typedPeriod = period.textContent;

    await user.click(screen.getByLabelText("Client"));
    // The register is empty and the create door is the first thing offered.
    expect(await screen.findByText("No clients found")).toBeInTheDocument();
    await user.type(
      screen.getByRole("combobox", { name: "Search clients" }),
      "Nowa Szkoła",
    );
    await user.click(await screen.findByRole("button", { name: "New client" }));

    const box = await screen.findByRole("group", { name: "New client" });
    expect(within(box).getByLabelText(/^Name/)).toHaveValue("Nowa Szkoła");
    // Only the name is required.
    await user.click(within(box).getByRole("button", { name: "Add client" }));
    await waitFor(() => expect(clientPosted).not.toBeNull());
    expect(clientPosted!.name).toBe("Nowa Szkoła");
    expect(clientPosted!.phone).toBeNull();

    // The new client is chosen for the booking…
    await waitFor(() =>
      expect(screen.getByLabelText("Client")).toHaveTextContent("Nowa Szkoła"),
    );
    // …and what was already entered is still there.
    expect(note).toHaveValue("Bring the stands");
    expect(period.textContent).toBe(typedPeriod);
    expect(
      screen.getByRole("group", { name: "Projektor 4K" }),
    ).toHaveTextContent("1");

    const book = screen.getByRole("button", { name: "Book" });
    await waitFor(() => expect(book).toBeEnabled());
    await user.click(book);
    await waitFor(() => expect(bookingPosted).not.toBeNull());
    expect(bookingPosted!.borrower_partner_id).toBe(createdId);
    expect(bookingPosted!.note).toBe("Bring the stands");
    expect(bookingPosted!.lines[0].model).toBe("Projektor 4K");
  });

  it("names a client added while the partners register is off, and offers it again", async () => {
    const createdId = "99999999-9999-4999-8999-999999999999";
    withModules("rentals", "equipment");
    server.use(
      http.post("/api/v1/rentals/clients", () =>
        HttpResponse.json(
          { id: createdId, name: "Nowa Szkoła" },
          { status: 201 },
        ),
      ),
    );
    const user = renderPage(<NewBookingPage />);

    await user.click(await screen.findByLabelText("Client"));
    expect(await screen.findByText("No clients found")).toBeInTheDocument();
    await user.type(
      screen.getByRole("combobox", { name: "Search clients" }),
      "Nowa Szkoła",
    );
    await user.click(await screen.findByRole("button", { name: "New client" }));
    const box = await screen.findByRole("group", { name: "New client" });
    await user.click(within(box).getByRole("button", { name: "Add client" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Client")).toHaveTextContent("Nowa Szkoła"),
    );

    // Choosing a member and coming back keeps the client.
    await user.click(screen.getByRole("button", { name: "Member" }));
    await user.click(screen.getByRole("button", { name: "Client" }));
    expect(screen.getByRole("combobox", { name: "Client" })).toHaveTextContent(
      "Nowa Szkoła",
    );

    // The list offers it, and text that does not match it finds nobody.
    await user.click(screen.getByRole("combobox", { name: "Client" }));
    expect(
      await screen.findByRole("option", { name: "Nowa Szkoła" }),
    ).toBeInTheDocument();
    await user.type(
      screen.getByRole("combobox", { name: "Search clients" }),
      "Inna",
    );
    expect(await screen.findByText("No clients found")).toBeInTheDocument();
    // Signing out with the form still open would read the client from the register.
    cleanup();
  });

  it("a thing is counted up to what the window leaves free", async () => {
    server.use(
      http.get("/api/v1/rentals/catalogue", () =>
        HttpResponse.json(
          catalogueOf([
            modelEntry("Projektor 4K", [
              unit(ITEM_ID, "Projektor 4K #1"),
              unit(UNIT_ID, "Projektor 4K #2"),
              unit(LINE_ID, "Projektor 4K #3", { free: false }),
            ]),
          ]),
        ),
      ),
    );
    const user = renderPage(<NewBookingPage />);
    await chooseModel(user);
    const count = screen.getByRole("group", { name: "Projektor 4K" });
    const increase = within(count).getByRole("button", { name: "Increase" });
    await user.click(increase);
    expect(count).toHaveTextContent("2");
    expect(increase).toBeDisabled();
    const bill = screen.getByRole("region", { name: "Bill" });
    expect(bill).toHaveTextContent("Projektor 4K × 2");

    // Taking the last one off removes the line.
    await user.click(within(count).getByRole("button", { name: "Decrease" }));
    await user.click(within(count).getByRole("button", { name: "Decrease" }));
    expect(bill).toHaveTextContent("Nothing chosen yet");
    expect(
      screen.getByRole("button", { name: "Add Projektor 4K" }),
    ).toBeEnabled();
  });

  it("another period counts again and marks what is no longer free", async () => {
    const asked: string[] = [];
    server.use(
      http.get("/api/v1/rentals/catalogue", ({ request }) => {
        const query = new URL(request.url).searchParams;
        asked.push(query.get("ends_at")!);
        const length =
          Date.parse(query.get("ends_at")!) -
          Date.parse(query.get("starts_at")!);
        const week = length === 7 * 86_400_000;
        return HttpResponse.json(
          catalogueOf([
            modelEntry(
              "Projektor 4K",
              [unit(ITEM_ID, "Projektor 4K #1", { free: !week })],
              { free_from: week ? daysFromNow(30) : null },
            ),
          ]),
        );
      }),
    );
    const user = renderPage(<NewBookingPage />);
    await chooseModel(user);
    const tile = screen.getByRole("listitem", { name: "Projektor 4K" });
    expect(tile).not.toHaveTextContent("Not available for this period");

    await user.click(screen.getByRole("button", { name: "Week" }));

    await waitFor(() =>
      expect(tile).toHaveTextContent("Not available for this period"),
    );
    expect(new Set(asked).size).toBe(2);
    expect(screen.getByRole("button", { name: "Week" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("a thing with nothing free says from when it is", async () => {
    server.use(
      http.get("/api/v1/rentals/catalogue", () =>
        HttpResponse.json(
          catalogueOf([
            modelEntry(
              "Projektor 4K",
              [unit(ITEM_ID, "Projektor 4K #1", { free: false })],
              { free_from: daysFromNow(9) },
            ),
          ]),
        ),
      ),
    );
    renderPage(<NewBookingPage />);
    const tile = await screen.findByRole("listitem", { name: "Projektor 4K" });

    expect(tile).toHaveTextContent(/Available from \S/);
    expect(
      within(tile).getByRole("button", { name: "Add Projektor 4K" }),
    ).toBeDisabled();
  });

  it("finds one unit by its mark and books that unit", async () => {
    let posted: { lines: unknown[] } | null = null;
    server.use(
      http.post("/api/v1/rentals/bookings/check", () =>
        HttpResponse.json({ ok: true, lines: [] }),
      ),
      http.post("/api/v1/rentals/bookings", async ({ request }) => {
        posted = (await request.json()) as { lines: unknown[] };
        return HttpResponse.json(booking, { status: 201 });
      }),
    );
    const user = renderPage(<NewBookingPage />);
    await choosePartner(user);
    await screen.findByRole("listitem", { name: "Projektor 4K" });
    const search = screen.getByRole("textbox", {
      name: "Search equipment or scan a label",
    });

    // Part of a mark shows the unit; the whole mark and Enter takes it.
    await user.type(search, "prj-");
    expect(
      screen.getByRole("listitem", { name: "Projektor 4K #2" }),
    ).toBeInTheDocument();
    await user.type(search, "2{Enter}");

    expect(search).toHaveValue("");
    expect(screen.getByRole("region", { name: "Bill" })).toHaveTextContent(
      "Projektor 4K #2 · PRJ-2 × 1",
    );
    const book = screen.getByRole("button", { name: "Book" });
    await waitFor(() => expect(book).toBeEnabled());
    await user.click(book);
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted!.lines).toEqual([{ item_id: UNIT_ID, quantity: 1 }]);
  });

  it("takes a unit a hardware scanner reads with no field focused", async () => {
    renderPage(<NewBookingPage />);
    await screen.findByRole("listitem", { name: "Projektor 4K" });

    for (const key of [..."PRJ-3", "Enter"]) {
      fireEvent.keyDown(document.body, { key });
    }

    expect(screen.getByRole("region", { name: "Bill" })).toHaveTextContent(
      "Projektor 4K #3 · PRJ-3 × 1",
    );
  });

  it("sets the period by pressing two days", async () => {
    const user = renderPage(<NewBookingPage />);
    const days = await screen.findByRole("group", { name: "Days" });
    const buttons = within(days).getAllByRole("button");

    await user.click(buttons[3]);
    await user.click(buttons[8]);

    expect(screen.getByRole("region", { name: "When" })).toHaveTextContent(
      // Five nights and the hours from 09:00 to 16:00 start a sixth day.
      "6 days",
    );
    expect(
      within(days)
        .getAllByRole("button", { pressed: true })
        .map((button) => button.textContent),
    ).toEqual(buttons.slice(3, 9).map((button) => button.textContent));
  });

  it("asks the two halves one after the other on a phone", async () => {
    mockPhoneViewport();
    const user = renderPage(<NewBookingPage />);
    await chooseModel(user);
    expect(screen.queryByLabelText("Client")).not.toBeVisible();
    const bar = screen.getByTestId("action-bar");
    expect(bar).toHaveTextContent("1 thing");

    await user.click(
      within(bar).getByRole("button", { name: "Next: who takes it" }),
    );

    expect(screen.getByLabelText("Client")).toBeVisible();
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Back to the things" }),
    );
    expect(screen.getByRole("search")).toBeVisible();
  });

  it("a line that does not fit says why and keeps Save off", async () => {
    server.use(
      http.post("/api/v1/rentals/bookings/check", () =>
        HttpResponse.json({
          ok: false,
          lines: [
            {
              index: 0,
              ok: false,
              label: "Projektor 4K ×2",
              requested: 2,
              available: 1,
              conflicts: [
                {
                  item_id: ITEM_ID,
                  item_name: "Projektor 4K #1",
                  kind: "reserved",
                  label: "Szkoła Podstawowa nr 3",
                  starts_at: daysFromNow(5),
                  ends_at: daysFromNow(7, 16),
                  booking_id: BOOKING_ID,
                  reason: null,
                },
              ],
              max_quantity: 1,
              nearest_window: {
                starts_at: daysFromNow(9),
                ends_at: daysFromNow(11, 16),
              },
            },
          ],
        }),
      ),
    );
    const user = renderPage(<NewBookingPage />);
    await choosePartner(user);
    await chooseModel(user);
    await screen.findByText(/Only 1 of 2 are free/);
    expect(screen.getByRole("button", { name: "Book" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /Reduce to 1 unit/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Move to/ })).toBeInTheDocument();
  });

  it("a unit line a model promise holds says so, with the count", async () => {
    server.use(
      http.post("/api/v1/rentals/bookings/check", () =>
        HttpResponse.json({
          ok: false,
          lines: [
            {
              index: 0,
              ok: false,
              label: "Projektor 4K #1",
              requested: 1,
              available: 0,
              conflicts: [
                {
                  item_id: ITEM_ID,
                  item_name: "Projektor 4K #1",
                  item_serial_number: "PRJ-1",
                  kind: "model_booking",
                  label: "Szkoła Podstawowa nr 3",
                  starts_at: daysFromNow(5),
                  ends_at: daysFromNow(7, 16),
                  booking_id: BOOKING_ID,
                  reason: "1",
                },
              ],
              max_quantity: 0,
              nearest_window: null,
            },
          ],
        }),
      ),
    );
    const user = renderPage(<NewBookingPage />);
    await choosePartner(user);
    await chooseModel(user);
    expect(
      await screen.findByText(
        "Projektor 4K #1 · PRJ-1: Held by a model booking: Szkoła Podstawowa nr 3 (1 unit)",
      ),
    ).toBeInTheDocument();
  });

  it("a unit in maintenance with no end says so and names no date", async () => {
    server.use(
      http.post("/api/v1/rentals/bookings/check", () =>
        HttpResponse.json({
          ok: false,
          lines: [
            {
              index: 0,
              ok: false,
              label: "Projektor 4K #1",
              requested: 1,
              available: 0,
              conflicts: [
                {
                  item_id: ITEM_ID,
                  item_name: "Projektor 4K #1",
                  item_serial_number: "PRJ-1",
                  kind: "maintenance",
                  label: "",
                  starts_at: daysFromNow(0),
                  ends_at: null,
                  booking_id: null,
                  reason: null,
                },
              ],
              max_quantity: 0,
              nearest_window: null,
            },
          ],
        }),
      ),
    );
    const user = renderPage(<NewBookingPage />);
    await choosePartner(user);
    await chooseModel(user);
    const refusal = await screen.findByText(/In repair, no return date/);
    const row = refusal.closest("li");
    expect(row).toHaveTextContent(
      "Projektor 4K #1 · PRJ-1: In repair, no return date",
    );
    expect(
      within(row as HTMLElement).getByRole("link", {
        name: "Open the repair of Projektor 4K #1 · PRJ-1",
      }),
    ).toHaveAttribute("href", `/equipment/${ITEM_ID}?tab=maintenance`);
  });

  it("the calendar draws a repair with no end as maintenance", async () => {
    const group = calendar.groups[0];
    server.use(
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({
          ...calendar,
          groups: [
            {
              ...group,
              units: [
                {
                  ...group.units[0],
                  bars: [
                    {
                      kind: "maintenance",
                      label: "",
                      starts_at: daysFromNow(0),
                      ends_at: daysFromNow(12, 0),
                      booking_id: null,
                    },
                  ],
                },
              ],
            },
          ],
        }),
      ),
    );
    renderPage(<CalendarPage />);
    expect(
      await screen.findByText("In repair, no return date"),
    ).toBeInTheDocument();
    expect(screen.getByText("Maintenance (no date)")).toBeInTheDocument();
  });

  it("a hand-out refused for a repair says the unit is in maintenance", async () => {
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...booking,
          lines: [{ ...booking.lines[0], quantity: 1 }],
        }),
      ),
      http.post("/api/v1/rentals/bookings/:id/pickup", () =>
        HttpResponse.json(
          {
            detail: {
              code: "RENTAL_PICKUP_ASSET_TAKEN",
              message: "taken",
              units: [
                {
                  item_id: ITEM_ID,
                  item_name: "Projektor 4K #1",
                  item_serial_number: "PRJ-1",
                  reasons: [
                    {
                      kind: "maintenance",
                      label: "",
                      starts_at: daysFromNow(0),
                      ends_at: null,
                    },
                  ],
                },
              ],
            },
          },
          { status: 409 },
        ),
      ),
    );
    const user = renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );
    await user.selectOptions(
      await screen.findByLabelText("Choose Projektor 4K"),
      ITEM_ID,
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm the hand-out" }),
    );
    expect(
      await screen.findByText(
        "Projektor 4K #1 · PRJ-1 is taken: In repair, no return date. Pick another unit.",
      ),
    ).toBeInTheDocument();
  });

  it("pickup is confirmed only after every unit is chosen", async () => {
    let posted: { item_ids: string[] } | null = null;
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...booking,
          lines: [
            {
              ...booking.lines[0],
              quantity: 1,
            },
          ],
        }),
      ),
      http.post("/api/v1/rentals/bookings/:id/pickup", async ({ request }) => {
        posted = (await request.json()) as { item_ids: string[] };
        return HttpResponse.json(pickedBooking);
      }),
    );
    const user = renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );
    await screen.findByText("Projektor 4K");
    expect(
      screen.queryByText("Projektor 4K · any unit"),
    ).not.toBeInTheDocument();
    // The line names its model once, and the status under it says "any unit"
    // once; the same label does not appear twice on one row.
    expect(screen.getAllByText("any unit")).toHaveLength(1);
    // The header counts what is covered; a plural key read without `count`
    // rendered the raw i18n key here.
    expect(await screen.findByText("To hand out · 0 of 1")).toBeInTheDocument();
    const confirm = await screen.findByRole("button", {
      name: /Confirm the hand-out \(1 line missing\)/,
    });
    expect(confirm).toBeDisabled();
    await user.selectOptions(
      screen.getByLabelText("Choose Projektor 4K"),
      ITEM_ID,
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm the hand-out" }),
    );
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted!.item_ids).toEqual([ITEM_ID]);
  });

  it("the pickup header says the window end is the return time", async () => {
    renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );
    const header = await screen.findByText(/return by/);
    expect(header).toHaveTextContent("Szkoła Podstawowa nr 3");
    expect(header).toHaveTextContent(
      `${formatDateInZone(booking.ends_at, undefined)} ${formatDateInZone(
        booking.ends_at,
        undefined,
        { variant: "time" },
      )}`,
    );
  });

  it("keeps the scan field above the unit list and the confirm bar", async () => {
    renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );
    const scan = await screen.findByLabelText("Scan");
    const unit = await screen.findByLabelText("Choose Projektor 4K");
    const confirm = screen.getByRole("button", {
      name: /Confirm the hand-out \(1 line missing\)/,
    });
    // The bar sticks to the bottom while the page scrolls, so anything below
    // the scan field would sit under it on a short screen.
    for (const later of [unit, confirm]) {
      expect(
        scan.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it("a hand-out before the start does not offer a unit busy until then", async () => {
    let askedFrom = "";
    server.use(
      http.get("/api/v1/rentals/calendar", ({ request }) => {
        askedFrom = new URL(request.url).searchParams.get("starts_at") ?? "";
        const group = calendar.groups[0];
        return HttpResponse.json({
          ...calendar,
          groups: [
            {
              ...group,
              units: [
                {
                  ...group.units[0],
                  bars: [
                    {
                      kind: "reserved",
                      label: "Jan Wiśniewski",
                      starts_at: daysFromNow(1),
                      ends_at: daysFromNow(2),
                      booking_id: PARTNER_ID,
                    },
                  ],
                },
              ],
            },
          ],
        });
      }),
    );
    renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );
    const select = await screen.findByLabelText("Choose Projektor 4K");
    await waitFor(() => expect(askedFrom).not.toBe(""));
    // The unit leaves now, so the calendar is read from now, not from the start.
    expect(new Date(askedFrom).getTime()).toBeLessThanOrEqual(Date.now());
    await waitFor(() =>
      expect(
        within(select).getByRole("option", {
          name: "Projektor 4K #1 · PRJ-1 (not free: Jan Wiśniewski)",
        }),
      ).toBeDisabled(),
    );
  });

  it("a return records the condition of every unit", async () => {
    let posted: { units: { condition: string }[] } | null = null;
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json(pickedBooking),
      ),
      http.post("/api/v1/rentals/bookings/:id/return", async ({ request }) => {
        posted = (await request.json()) as { units: { condition: string }[] };
        return HttpResponse.json({ ...pickedBooking, status: "RETURNED" });
      }),
    );
    const user = renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
    );
    await screen.findByText("Take the return");
    await user.click(
      screen.getByRole("button", { name: "Confirm the return" }),
    );
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted!.units[0].condition).toBe("GOOD");
  });

  it("the history tells a partial return and an extension with time and person", async () => {
    const unit = pickedBooking.lines[0].units[0];
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...pickedBooking,
          partial_returns: [
            {
              at: daysFromNow(-1, 12),
              user_name: "Marta Kowalska",
              units: [
                {
                  item_id: unit.item_id,
                  item_name: unit.item_name,
                  condition: "DAMAGED",
                  note: "Zgięty stelaż",
                },
              ],
            },
          ],
          extensions: [
            {
              at: daysFromNow(-2, 11),
              user_name: "Marta Kowalska",
              previous_ends_at: daysFromNow(7, 16),
              ends_at: daysFromNow(9, 16),
            },
          ],
        }),
      ),
    );
    renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
    );

    expect(await screen.findByText("Partly returned")).toBeInTheDocument();
    expect(
      await screen.findByText(
        `${unit.item_name} · PRJ-1 · Damaged — into repair, no date · Zgięty stelaż`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Extended to /)).toBeInTheDocument();
    expect(screen.getByText(/^Previously due /)).toBeInTheDocument();
    expect(screen.getAllByText(/Marta Kowalska/).length).toBeGreaterThanOrEqual(
      2,
    );
  });

  it("the booking page says how long a loan is late", async () => {
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...pickedBooking,
          is_late: true,
          late_minutes: 9,
        }),
      ),
    );
    renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
    );
    expect(await screen.findByText("9 minutes late")).toBeInTheDocument();
  });

  it("says what each return condition does to the unit before it is confirmed", async () => {
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json(pickedBooking),
      ),
    );
    renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
    );
    await screen.findByText("Take the return");
    // Each choice carries its effect: the middle one leaves circulation
    // although the unit still works, and only the last names a date.
    expect(
      screen.getByRole("button", { name: "Working — back in circulation" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Damaged — into repair, no date" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Needs service — until the date given",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Confirm the return" }),
    ).toBeInTheDocument();
  });

  it("a failed cancel keeps the question open, busy while it runs, with the reason", async () => {
    let answer: () => void = () => {};
    server.use(
      http.post("/api/v1/rentals/bookings/:id/cancel", async () => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return HttpResponse.json(
          {
            detail: {
              code: "RENTAL_BOOKING_NOT_CANCELLABLE",
              message: "The booking was handed out meanwhile.",
            },
          },
          { status: 409 },
        );
      }),
    );
    const user = renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
      { headerActions: true },
    );
    await user.click(
      await screen.findByRole("button", { name: "Cancel booking" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", {
      name: "Cancel booking",
    });
    await user.click(confirm);
    await waitFor(() => expect(confirm).toBeDisabled());
    expect(
      within(dialog).getByRole("button", { name: "Keep the booking" }),
    ).toBeDisabled();
    answer();
    expect(
      await within(dialog).findByText("The booking was handed out meanwhile."),
    ).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("a block refused for another reason than a booking says why", async () => {
    server.use(
      http.post("/api/v1/rentals/blocks", () =>
        HttpResponse.json(
          {
            detail: {
              code: "RENTAL_BLOCK_WINDOW",
              message: "A block ends after it starts.",
            },
          },
          { status: 400 },
        ),
      ),
    );
    const user = renderPage(<BlocksPage />, "/rentals/blocks", undefined, {
      headerActions: true,
    });
    await screen.findByRole("heading", { name: "Service blocks" });
    await user.click(screen.getByRole("button", { name: "New block" }));
    const sheet = await chooseBlockUnit(user);
    await user.type(within(sheet).getByLabelText(/Reason/), "lamp");
    await user.click(
      within(sheet).getByRole("button", { name: "Create the block" }),
    );
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "A block ends after it starts.",
    );
  });

  it("a specific unit names its serial before its picker is opened", async () => {
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...booking,
          lines: [
            {
              ...booking.lines[0],
              item_id: ITEM_ID,
              item_name: "Projektor 4K #1",
              model: null,
            },
          ],
        }),
      ),
    );
    const user = renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );
    expect(
      await screen.findByText("Projektor 4K #1 · PRJ-1", {
        selector: "span",
      }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("specific unit · waiting for a scan"),
    ).toBeInTheDocument();
    await user.selectOptions(
      await screen.findByLabelText(/Choose Projektor 4K #1 · PRJ-1/),
      ITEM_ID,
    );
    expect(await screen.findByText("To hand out · 1 of 1")).toBeInTheDocument();
    expect(
      screen.queryByText("specific unit · waiting for a scan"),
    ).not.toBeInTheDocument();
  });

  it("service blocks keep no buffer settings; buffer time lives under settings", async () => {
    renderPage(<BlocksPage />);
    await screen.findByRole("heading", { name: "Service blocks" });
    expect(screen.queryByText("Buffer time")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save the rule" }),
    ).not.toBeInTheDocument();
  });

  it("the settings page shows buffer rules with empty hour fields and no preset gap", async () => {
    renderPage(<RentalsSettingsPage />);
    expect(await screen.findByText("Buffer time")).toBeInTheDocument();
    expect(
      await screen.findByText(
        /No buffer rules; bookings may follow one another immediately/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Hours before")).toHaveValue(0);
    expect(screen.getByLabelText("Hours after")).toHaveValue(0);
  });

  it.each([
    {
      hold: "an early hand-out",
      until: daysFromNow(4, 16),
      said: `V2 early, ${formatDateInZone(daysFromNow(0), "UTC")} – ${formatDateInZone(daysFromNow(4, 16), "UTC")}`,
    },
    {
      hold: "a loan past its due date",
      until: null,
      said: `V2 early, from ${formatDateInZone(daysFromNow(0), "UTC")} until it is returned`,
    },
  ])(
    "a block refused over $hold names the time the unit is held",
    async ({ until, said }) => {
      server.use(
        http.post("/api/v1/rentals/blocks", () =>
          HttpResponse.json(
            {
              detail: {
                code: "RENTAL_BLOCK_CONFLICT",
                message: "A booking holds this asset.",
                conflicts: [
                  {
                    borrower_name: "V2 early",
                    starts_at: daysFromNow(9),
                    ends_at: daysFromNow(10, 16),
                    held_from: daysFromNow(0),
                    held_until: until,
                  },
                ],
              },
            },
            { status: 409 },
          ),
        ),
      );
      const user = renderPage(<BlocksPage />, "/rentals/blocks", undefined, {
        headerActions: true,
      });
      await user.click(
        await screen.findByRole("button", { name: "New block" }),
      );
      await chooseBlockUnit(user);
      await user.type(screen.getByLabelText(/^Reason/), "Service");
      await user.click(
        screen.getByRole("button", { name: "Create the block" }),
      );
      expect(await screen.findByText(said)).toBeInTheDocument();
    },
  );

  it("a line held by an overdue loan says it is held until the return", async () => {
    server.use(
      http.post("/api/v1/rentals/bookings/check", () =>
        HttpResponse.json({
          ok: false,
          lines: [
            {
              index: 0,
              ok: false,
              label: "Projektor 4K ×1",
              requested: 1,
              available: 0,
              conflicts: [
                {
                  item_id: ITEM_ID,
                  item_name: "Projektor 4K #1",
                  kind: "late",
                  label: "Jan Wiśniewski",
                  starts_at: daysFromNow(-1),
                  ends_at: daysFromNow(0),
                  held_from: daysFromNow(-3),
                  held_until: null,
                },
              ],
              max_quantity: 0,
              nearest_window: null,
            },
          ],
        }),
      ),
    );
    const user = renderPage(<NewBookingPage />);
    await choosePartner(user);
    await chooseModel(user);
    expect(
      await screen.findByText(
        `Projektor 4K #1 · PRJ-1: Jan Wiśniewski, from ${formatDateInZone(daysFromNow(-3), "UTC")} until it is returned`,
      ),
    ).toBeInTheDocument();
  });

  it("one scan of a kit's code hands every unit of the set out", async () => {
    const second = {
      ...asset,
      id: UNIT_ID,
      name: "Projektor 4K #2",
      serial_number: "PRJ-2",
      barcode: "PRJ-2",
    };
    const kitLine = {
      ...booking.lines[0],
      quantity: 1,
      kit_id: LINE_ID,
      kit_name: "Loan kit",
    };
    let posted: { item_ids: string[] } | null = null;
    server.use(
      http.get("/api/v1/rentals/assets", () =>
        HttpResponse.json([asset, second]),
      ),
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({ ...calendar, groups: [] }),
      ),
      http.get("/api/v1/rentals/kits", () =>
        HttpResponse.json([
          {
            id: LINE_ID,
            name: "Loan kit",
            code: "KIT-0000AB12",
            member_count: 2,
            summary: "",
          },
        ]),
      ),
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...booking,
          lines: [
            { ...kitLine, model: null, item_id: ITEM_ID },
            { ...kitLine, id: PARTNER_ID },
          ],
        }),
      ),
      http.post("/api/v1/rentals/bookings/:id/pickup", async ({ request }) => {
        posted = (await request.json()) as { item_ids: string[] };
        return HttpResponse.json(pickedBooking);
      }),
    );
    const user = renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );
    await screen.findByText("To hand out · 0 of 2");
    await screen.findAllByRole("option", { name: /Projektor 4K #2/ });
    await user.type(
      screen.getByRole("textbox", { name: "Scan" }),
      "kit-0000ab12{Enter}",
    );
    await user.click(
      await screen.findByRole("button", { name: "Confirm the hand-out" }),
    );
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted!.item_ids).toEqual([ITEM_ID, UNIT_ID]);
  });
});

describe("rentals screens with nothing in them yet", () => {
  it("the calendar says there is no equipment, and offers to add it", async () => {
    signInWith([
      "rentals:read",
      "rentals:write",
      "equipment:read",
      "equipment:write",
    ]);
    server.use(
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({ ...calendar, groups: [] }),
      ),
    );
    const user = renderPage(<CalendarPage />);

    expect(await screen.findByText("No equipment yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add equipment" })).toHaveAttribute(
      "href",
      "/equipment/add",
    );

    // With a filter set, it is the filter that came up empty.
    await screen.findByRole("option", { name: "Projektor 4K" });
    await user.selectOptions(screen.getByLabelText("Model"), "Projektor 4K");
    expect(
      await screen.findByText("No equipment matches these filters."),
    ).toBeInTheDocument();
  });

  it("the calendar offers no equipment form to a role that cannot fill it", async () => {
    signInWith(["rentals:read", "rentals:write", "equipment:write"]);
    server.use(
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({ ...calendar, groups: [] }),
      ),
    );
    renderPage(<CalendarPage />);

    expect(await screen.findByText("No equipment yet.")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Add equipment" }),
    ).not.toBeInTheDocument();
  });

  it("the bookings list says there are none, until a search is what is empty", async () => {
    server.use(
      http.get("/api/v1/rentals/bookings", () =>
        HttpResponse.json(onePage([])),
      ),
    );
    const user = renderPage(<BookingsPage />, "/rentals/bookings");

    expect(await screen.findByText("No bookings yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Press “New booking” to reserve equipment."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Add your equipment first/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("No bookings match.")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Search"), "tent");
    expect(await screen.findByText("No bookings match.")).toBeInTheDocument();
  });

  it("the calendar starts a booking like the other views do", async () => {
    renderPage(<CalendarPage />, "/rentals/calendar", undefined, {
      headerActions: true,
    });

    expect(
      await screen.findByRole("link", { name: "New booking" }),
    ).toHaveAttribute("href", "/rentals/bookings/new");
  });
});

describe("what the forms choose for the reader", () => {
  it("a new booking has nothing taken, and says what is missing", async () => {
    const user = renderPage(<NewBookingPage />);
    await choosePartner(user);
    await screen.findByRole("button", { name: "Add Projektor 4K" });

    expect(screen.getByRole("region", { name: "Bill" })).toHaveTextContent(
      "Nothing chosen yet",
    );
    expect(screen.getByText("Choose what is being lent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book" })).toBeDisabled();
  });

  it("a new block picks no unit and starts in the future, and the next one is empty", async () => {
    let posted: { item_id: string; starts_at: string } | null = null;
    server.use(
      http.post("/api/v1/rentals/blocks", async ({ request }) => {
        posted = (await request.json()) as typeof posted;
        return HttpResponse.json(today.in_service[0], { status: 201 });
      }),
    );
    const openedAt = Date.now();
    const user = renderPage(<BlocksPage />, "/rentals/blocks", undefined, {
      headerActions: true,
    });
    await user.click(await screen.findByRole("button", { name: "New block" }));
    const sheet = await screen.findByRole("dialog", { name: "New block" });
    await within(sheet).findByRole("option", {
      name: "Projektor 4K #1 · PRJ-1",
    });
    expect(within(sheet).getByLabelText("Asset")).toHaveValue("");
    await user.type(within(sheet).getByLabelText(/Reason/), "lamp");
    const create = within(sheet).getByRole("button", {
      name: "Create the block",
    });
    expect(create).toBeDisabled();

    await chooseBlockUnit(user);
    const until = within(sheet).getByLabelText("Until: time");
    fireEvent.change(until, { target: { value: "" } });
    expect(until).toHaveAccessibleDescription("Enter the time");
    expect(create).toBeDisabled();
    fireEvent.change(until, { target: { value: "16:00" } });
    await user.click(create);
    await waitFor(() => expect(posted).not.toBeNull());
    expect(new Date(posted!.starts_at).getTime()).toBeGreaterThanOrEqual(
      openedAt,
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "New block" }));
    const again = await screen.findByRole("dialog", { name: "New block" });
    expect(within(again).getByLabelText(/Reason/)).toHaveValue("");
    expect(within(again).getByLabelText("Asset")).toHaveValue("");
  });

  it("gives the buffer's model a whole row on a phone", async () => {
    renderPage(<RentalsSettingsPage />);
    const which = await screen.findByLabelText("Which");
    expect(which.closest(".basis-full")).toHaveClass("sm:basis-40");
  });

  it("the buffer form picks no model and is empty again after saving", async () => {
    const posted: { model?: string; hours_after?: number }[] = [];
    server.use(
      http.put("/api/v1/rentals/buffer-rules", async ({ request }) => {
        posted.push((await request.json()) as (typeof posted)[number]);
        return HttpResponse.json({});
      }),
    );
    const user = renderPage(<RentalsSettingsPage />);
    await screen.findByRole("option", { name: "Projektor 4K" });
    const which = screen.getByLabelText("Which");
    const save = screen.getByRole("button", { name: "Save the rule" });
    const before = screen.getByLabelText("Hours before");
    const after = screen.getByLabelText("Hours after");
    expect(which).toHaveValue("");
    expect(save).toBeDisabled();
    expect(before).toHaveValue(0);
    expect(after).toHaveValue(0);

    await user.selectOptions(which, "Projektor 4K");
    await user.clear(after);
    await user.type(after, "3");
    await user.click(save);
    await waitFor(() => expect(posted[0]?.model).toBe("Projektor 4K"));
    expect(posted[0]?.hours_after).toBe(3);
    await waitFor(() => expect(which).toHaveValue(""));
    expect(screen.getByLabelText("Hours after")).toHaveValue(0);
  });
});

describe("deleting on the blocks and settings pages", () => {
  it.each([
    {
      what: "block",
      page: "blocks",
      trigger: "Delete the block on Wiertarka udarowa #2 · WIER-2",
      confirm: "Delete block",
      url: "/api/v1/rentals/blocks/:id",
    },
    {
      what: "buffer rule",
      page: "settings",
      trigger: "Delete the rule for Projektor 4K",
      confirm: "Delete rule",
      url: "/api/v1/rentals/buffer-rules/:id",
    },
  ])("a $what goes only after the question is answered", async (row) => {
    let deletes = 0;
    server.use(
      http.get("/api/v1/rentals/blocks", () =>
        HttpResponse.json(onePage(today.in_service)),
      ),
      http.get("/api/v1/rentals/buffer-rules", () =>
        HttpResponse.json([
          {
            id: LINE_ID,
            model: "Projektor 4K",
            category_id: null,
            category_code: null,
            category_name: null,
            hours_before: 0,
            hours_after: 4,
          },
        ]),
      ),
      http.delete(row.url, () => {
        deletes += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = renderPage(
      row.page === "settings" ? <RentalsSettingsPage /> : <BlocksPage />,
    );
    await user.click(await screen.findByRole("button", { name: row.trigger }));
    const dialog = await screen.findByRole("alertdialog");
    expect(deletes).toBe(0);
    await user.click(within(dialog).getByRole("button", { name: row.confirm }));
    await waitFor(() => expect(deletes).toBe(1));
  });
});

describe("a booking's page and the calendar", () => {
  function renderDetail(data: object) {
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () => HttpResponse.json(data)),
    );
    return renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
    );
  }

  it("offers the hand-out of a reservation whose time has not passed", async () => {
    renderDetail(booking);

    expect(
      await screen.findByRole("link", { name: "Hand out the equipment" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/time of this reservation has passed/),
    ).not.toBeInTheDocument();
  });

  it("says why a reservation whose time has passed cannot be handed out", async () => {
    renderDetail({
      ...booking,
      starts_at: daysFromNow(-4),
      ends_at: daysFromNow(-2),
      can_pickup: false,
    });

    expect(
      await screen.findByText(/time of this reservation has passed/),
    ).toBeInTheDocument();
  });

  it("asks for no service time before there is a service day", async () => {
    const user = renderDetail(pickedBooking);
    await user.click(
      await screen.findByRole("button", {
        name: "Needs service — until the date given",
      }),
    );

    expect(screen.getByLabelText("Unavailable until: time")).toHaveValue("");
  });

  it("draws a loan returned within minutes wide enough to read", async () => {
    const group = calendar.groups[0];
    server.use(
      http.get("/api/v1/rentals/calendar", () =>
        HttpResponse.json({
          ...calendar,
          groups: [
            {
              ...group,
              any_unit: [],
              units: [
                {
                  ...group.units[0],
                  bars: [
                    {
                      kind: "returned",
                      label: "Zofia",
                      starts_at: daysFromNow(1, 9, 0),
                      ends_at: daysFromNow(1, 9, 17),
                      booking_id: BOOKING_ID,
                    },
                  ],
                },
              ],
            },
          ],
        }),
      ),
    );
    renderPage(<CalendarPage />);

    const bar = await screen.findByText("Zofia");
    // Over half a day of the fourteen on screen, not seventeen minutes.
    expect(Number.parseFloat(bar.style.width)).toBeGreaterThan(4);
  });
});

describe("the calendar on a phone", () => {
  const proto = HTMLElement.prototype;
  const saved = new Map<string, PropertyDescriptor | undefined>();

  /**
   * jsdom lays nothing out, so the grid is given a 980px table inside a
   * 358px track with today's column at x=540 in the grid and the 210px name
   * column behind the track's 4px of padding.
   */
  function stubNarrowLayout() {
    const scrolled = new WeakMap<Element, number>();
    for (const [name, descriptor] of [
      [
        "scrollLeft",
        {
          configurable: true,
          get(this: HTMLElement) {
            return scrolled.get(this) ?? 0;
          },
          set(this: HTMLElement, value: number) {
            scrolled.set(this, value);
          },
        },
      ],
      ["clientWidth", { configurable: true, get: () => 358 }],
      ["scrollWidth", { configurable: true, get: () => 980 }],
    ] as const) {
      saved.set(name, Object.getOwnPropertyDescriptor(proto, name));
      Object.defineProperty(proto, name, descriptor);
    }
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute("aria-current") === "date") {
          return new DOMRect(540, 0, 55, 32);
        }
        if (this.nextElementSibling?.querySelector('[aria-current="date"]')) {
          return new DOMRect(4, 0, 210, 32);
        }
        return new DOMRect(0, 0, 0, 0);
      },
    );
  }

  afterEach(() => {
    vi.useRealTimers();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(proto, name, descriptor);
      else Reflect.deleteProperty(proto, name);
    }
    saved.clear();
    vi.restoreAllMocks();
  });

  it("opens today beside the row names, and Today scrolls back to it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(daysFromNow(0, 12)));
    stubNarrowLayout();

    const user = renderPage(<CalendarPage />);
    await screen.findAllByText("Projektor 4K");
    const today = document.querySelector(
      '[aria-current="date"]',
    ) as HTMLElement | null;
    expect(today).not.toBeNull();
    const track = today!.closest(".overflow-x-auto") as HTMLElement;
    // The names stay fixed and end 214px in; today's column (at 540px) starts
    // right after them, so scrollLeft is 540 - 214.
    await waitFor(() => expect(track.scrollLeft).toBe(326));

    track.scrollLeft = 0;
    await user.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() => expect(track.scrollLeft).toBe(326));
  });

  it("leaves a desktop grid where every day fits unscrolled", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(daysFromNow(0, 12)));
    stubNarrowLayout();
    Object.defineProperty(proto, "clientWidth", {
      configurable: true,
      get: () => 1400,
    });

    renderPage(<CalendarPage />);
    await screen.findAllByText("Projektor 4K");
    const today = document.querySelector(
      '[aria-current="date"]',
    ) as HTMLElement;
    const track = today.closest(".overflow-x-auto") as HTMLElement;
    expect(track.scrollLeft).toBe(0);
  });
});

describe("Pickup — a failed booking read", () => {
  it("names the booking and keeps a way back", async () => {
    server.use(
      http.get(
        "/api/v1/rentals/bookings/:id",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    renderPage(
      <PickupPage />,
      `/rentals/bookings/${BOOKING_ID}/pickup`,
      "/rentals/bookings/:id/pickup",
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load this booking.");
    expect(
      within(alert).getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to the list" }),
    ).toHaveAttribute("href", "/rentals/bookings");
  });
});

describe("rentals screens for an account that cannot write", () => {
  beforeEach(() => signInWith(["rentals:read"]));

  const notice = () => screen.findByText("You can view this, not change it");

  it("shows buffer times with nothing to change them by", async () => {
    server.use(
      http.get("/api/v1/rentals/buffer-rules", () =>
        HttpResponse.json([
          {
            id: "rule-1",
            model: "Projektor 4K",
            hours_before: 2,
            hours_after: 4,
          },
        ]),
      ),
    );
    renderPage(<RentalsSettingsPage />, "/rentals/settings");

    await screen.findByText("Buffer time");
    await screen.findByText("Projektor 4K");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /remove|delete|save/i }),
    ).not.toBeInTheDocument();
  });

  it("shows blocks with nothing to change them by", async () => {
    server.use(
      http.get("/api/v1/rentals/blocks", () =>
        HttpResponse.json(onePage(today.in_service)),
      ),
    );
    renderPage(<BlocksPage />, "/rentals/blocks", undefined, {
      headerActions: true,
    });

    await screen.findByText("Wiertarka udarowa #2 · WIER-2");
    expect(
      screen.queryByRole("button", { name: /new block|remove|delete|save/i }),
    ).not.toBeInTheDocument();
  });

  it("shows a phone each block as a row with no menu", async () => {
    mockPhoneViewport();
    const [block] = today.in_service;
    server.use(
      http.get("/api/v1/rentals/blocks", () =>
        HttpResponse.json(onePage([block])),
      ),
    );
    renderPage(<BlocksPage />, "/rentals/blocks");

    const row = (
      await screen.findByRole("heading", {
        level: 2,
        name: "Wiertarka udarowa #2 · WIER-2",
      })
    ).closest("li")!;
    expect(row).toHaveTextContent(block.reason);
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("does not tell a reader how to make the first booking", async () => {
    server.use(
      http.get("/api/v1/rentals/bookings", () =>
        HttpResponse.json(onePage([])),
      ),
    );
    renderPage(<BookingsPage />, "/rentals/bookings");

    expect(await screen.findByText("No bookings yet.")).toBeInTheDocument();
    expect(screen.queryByText(/New booking/)).not.toBeInTheDocument();
  });

  it("offers no extension or cancellation on a booking", async () => {
    renderPage(
      <BookingDetailPage />,
      `/rentals/bookings/${BOOKING_ID}`,
      "/rentals/bookings/:id",
      { headerActions: true },
    );

    await notice();
    expect(
      screen.queryByRole("button", { name: /extend|cancel/i }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["calendar", <CalendarPage key="calendar" />],
    ["guide", <GuidePage key="guide" />],
  ])("says the %s is view only", async (_name, page) => {
    renderPage(page);

    expect(await notice()).toBeInTheDocument();
  });
});
