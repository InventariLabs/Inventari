import React from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { components } from "@/types/api-generated";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { signInWith, signOut } from "@/test/auth";
import { server } from "@/test/mocks/server";
import { withModules } from "@/test/moduleList";
import { renderRouted } from "@/test/utils";
import { mockPhoneViewport, mockWideViewport } from "@/test/viewport";

import { isoToWall } from "../lib/datetime";
import BookingDetailPage from "../pages/BookingDetailPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

type Schemas = components["schemas"];
type Booking = Schemas["BookingSchema"];

const BOOKING_ID = "33333333-3333-4333-8333-333333333333";
const LINE_ID = "55555555-5555-4555-8555-555555555555";
const DAY = 86_400_000;
const inDays = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString();

const unit: Schemas["UnitSchema"] = {
  id: "22222222-2222-4222-8222-222222222222",
  item_id: "11111111-1111-4111-8111-111111111111",
  item_name: "Dryer #1",
  model: "Dryer",
  serial_number: "DRY-1",
  asset_tag: null,
  assignment_id: null,
  condition: null,
  note: null,
  is_out: true,
  returned_at: null,
};

/** Ten days: a week and three further days, booked for the day after tomorrow. */
function charges(
  over: Partial<Schemas["ChargesSchema"]> = {},
): Schemas["ChargesSchema"] {
  return {
    currency: "PLN",
    lines: [
      {
        line_id: LINE_ID,
        name: "Dryer",
        quantity: 1,
        counted: { months: 0, weeks: 1, days: 3, hours: 0, further: true },
        amount: "740.00",
        periods: [
          { unit: "week", count: 1, price: "500.00" },
          { unit: "further_day", count: 3, price: "80.00" },
        ],
      },
    ],
    days: 10,
    computed_total: "740.00",
    total: "740.00",
    due: "740.00",
    paid: false,
    deposit: { expected: "300.00", held: null },
    quote_number: "Q/2026/0001",
    agreement_number: "RA/2026/0001",
    issued_at: inDays(-1),
    changed_since_confirmation: false,
    ...over,
  };
}

const reserved: Booking = {
  id: BOOKING_ID,
  status: "RESERVED",
  is_late: false,
  late_minutes: 0,
  borrower_kind: "partner",
  borrower_partner_id: null,
  borrower_user_id: null,
  borrower_name: "Anna Client",
  borrower_email: "anna@example.com",
  borrower_phone: "601 234 567",
  starts_at: inDays(2),
  ends_at: inDays(12),
  note: null,
  lines: [
    {
      id: LINE_ID,
      item_id: null,
      item_name: null,
      model: "Dryer",
      quantity: 1,
      resolved_count: 0,
      units: [],
    },
  ],
  created_at: inDays(-1),
  created_by_name: "Marta",
  can_pickup: true,
  can_return: false,
  can_cancel: true,
  can_extend: true,
  handed_out_at: null,
  returned_at: null,
  returned_count: 0,
  outstanding_count: 0,
  partial_returns: [],
  extensions: [],
  money_events: [],
  charges: null,
};

const out: Booking = {
  ...reserved,
  status: "PICKED_UP",
  starts_at: inDays(-3),
  ends_at: inDays(7),
  lines: [{ ...reserved.lines[0], resolved_count: 1, units: [unit] }],
  can_pickup: false,
  can_return: true,
  can_cancel: false,
  handed_out_at: inDays(-3),
  outstanding_count: 1,
};

const lateFee = {
  amount: "190.00",
  days: 2,
  units: [
    {
      line_id: LINE_ID,
      name: "Dryer #1",
      days: 2,
      per_day: "95.00",
      amount: "190.00",
    },
  ],
};
const late: Booking = {
  ...out,
  starts_at: inDays(-11.5),
  ends_at: inDays(-1.5),
  is_late: true,
  late_minutes: 2160,
};

const back: Booking = {
  ...out,
  status: "RETURNED",
  can_return: false,
  can_extend: false,
  returned_at: inDays(0),
  returned_count: 1,
  outstanding_count: 0,
  lines: [
    {
      ...out.lines[0],
      units: [
        { ...unit, is_out: false, condition: "GOOD", returned_at: inDays(0) },
      ],
    },
  ],
};

function Shell({ children }: { children: React.ReactNode }) {
  const [data, setData] = React.useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      <PageHeader {...data} title={data.title ?? ""} />
      {children}
    </PageHeaderContext.Provider>
  );
}

function open(booking: Booking) {
  server.use(
    http.get("/api/v1/rentals/bookings/:id", () => HttpResponse.json(booking)),
  );
  renderRouted(
    <Shell>
      <Routes>
        <Route path="/rentals/bookings/:id" element={<BookingDetailPage />} />
      </Routes>
    </Shell>,
    { address: `/rentals/bookings/${BOOKING_ID}` },
  );
  return userEvent.setup();
}

const mark = (testId: string) =>
  within(screen.getByTestId(testId)).getByRole("img");

beforeEach(() => {
  signInWith(["rentals:read", "rentals:write"], { role: "admin" });
  withModules("rentals", "equipment");
  server.use(http.get("/api/v1/rentals/assets", () => HttpResponse.json([])));
});

afterEach(() => {
  signOut();
});

describe("the stages of a booking", () => {
  const paidUp = {
    paid: true,
    paid_at: inDays(0),
    deposit: {
      expected: "300.00",
      held: "300.00",
      returned: "300.00",
      returned_at: inDays(0),
    },
  };
  it.each<[string, Booking, number, string | null]>([
    ["reserved", { ...reserved, charges: charges() }, 4, "Hand-out"],
    ["out", { ...out, charges: charges() }, 4, "Return"],
    ["returned, unpaid", { ...back, charges: charges() }, 4, "Settlement"],
    ["settled", { ...back, charges: charges(paidUp) }, 4, null],
    ["cancelled", { ...reserved, status: "CANCELLED" }, 3, null],
    ["reserved without prices", reserved, 3, "Hand-out"],
    ["returned without prices", back, 3, null],
  ])("%s", async (_state, booking, count, current) => {
    open(booking);

    const stages = await screen.findByRole("list", {
      name: "Stages of the booking",
    });
    const items = within(stages).getAllByRole("listitem");
    expect(items).toHaveLength(count);
    const here = items.filter((item) => item.getAttribute("aria-current"));
    expect(here.map((item) => item.textContent)).toEqual(
      current ? [expect.stringContaining(current)] : [],
    );
  });

  it("stand in the page's header, beside the client's name and state", async () => {
    open({ ...reserved, charges: charges() });

    const heading = await screen.findByRole("heading", { name: "Anna Client" });
    expect(screen.getByText("Reserved")).toBeVisible();
    expect(screen.getByText(/anna@example\.com · 601 234 567/)).toBeVisible();
    expect(
      heading.compareDocumentPosition(
        screen.getByRole("list", { name: "Stages of the booking" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("the axis of a booking", () => {
  const row = () => screen.findByTestId("booking-axis-row");

  it("draws the price as the periods it is made of", async () => {
    open({ ...reserved, charges: charges() });

    const thing = await row();
    expect(thing).toHaveTextContent("PLN 500.00");
    // A day's bar is too narrow for "+PLN 80", which stays in its title.
    const days = within(thing).getAllByTitle(/^day · \+PLN\s80$/);
    expect(days.map((day) => day.textContent)).toEqual([
      "day+80",
      "day+80",
      "day+80",
    ]);
    expect(thing).toHaveTextContent("PLN 740.00");
    expect(
      within(screen.getByTestId("booking-axis")).getByText("now"),
    ).toBeVisible();
  });

  it("draws the days past the end with the fee they cost", async () => {
    open({ ...late, charges: charges({ late_fee: lateFee }) });

    const stretch = await screen.findByTitle(/PLN 190\.00/);
    expect(await row()).toContainElement(stretch);
    expect(stretch).toHaveTextContent("+PLN 190.00");
  });

  it("asks nothing for them once the fee is cancelled", async () => {
    open({
      ...late,
      charges: charges({
        late_fee: {
          ...lateFee,
          cancelled_at: inDays(0),
          cancelled_by_name: "Marta",
          cancel_reason: "Car broke down",
        },
      }),
    });

    const thing = await row();
    expect(
      within(thing).getByText("past the end, fee cancelled"),
    ).toBeVisible();
    expect(thing).not.toHaveTextContent("190.00");
    expect(screen.getByTestId("booking-late-fee")).toHaveTextContent(
      "Car broke down",
    );
  });

  it("names no amount on a booking without prices", async () => {
    open(late);

    const thing = await row();
    expect(thing).toHaveTextContent("Dryer");
    expect(within(thing).getByTitle("past the end")).toBeVisible();
    expect(document.body).not.toHaveTextContent("PLN");
  });

  it.each(["desktop", "phone"])(
    "marks a thing whose name is not known with a dash on a %s",
    async (device) => {
      if (device === "phone") mockPhoneViewport();
      open({
        ...back,
        lines: [
          {
            ...back.lines[0],
            item_id: unit.item_id,
            item_name: null,
            model: null,
            units: [{ ...back.lines[0].units![0], item_name: "" }],
          },
        ],
      });

      const thing = await row();
      expect(within(thing).getByText("—")).toBeVisible();
      expect(thing).not.toHaveTextContent("null");
    },
  );

  it("counts a long booking in weeks", async () => {
    const ends = Date.parse(reserved.starts_at) + 75 * DAY;
    open({ ...reserved, ends_at: new Date(ends).toISOString() });

    const axis = await screen.findByTestId("booking-axis");
    // Two and a half months of days would be seventy-odd columns.
    expect(within(axis).queryByText(/^\d{1,2}$/)).toBeNull();
    expect(axis).toHaveTextContent("75 days");
  });

  describe("where a bar is too narrow for its words", () => {
    // jsdom lays nothing out: every piece of text is 100px wide in a 6px box.
    beforeEach(() => {
      Object.defineProperties(HTMLElement.prototype, {
        scrollWidth: { configurable: true, get: () => 100 },
        clientWidth: { configurable: true, get: () => 6 },
      });
    });
    afterEach(() => {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollWidth");
      Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
    });

    it("writes the period and the price under it", async () => {
      const ends = Date.parse(reserved.starts_at) + DAY / 12;
      open({
        ...reserved,
        ends_at: new Date(ends).toISOString(),
        charges: charges({
          days: 1,
          lines: [
            {
              ...charges().lines[0],
              counted: {
                months: 0,
                weeks: 0,
                days: 0,
                hours: 2,
                further: false,
              },
              amount: "40.00",
              periods: [{ unit: "hour", count: 2, price: "20.00" }],
            },
          ],
        }),
      });

      expect(await screen.findByTestId("booking-axis-words")).toHaveTextContent(
        /^2 hours · PLN\s40\.00$/,
      );
    });

    it("counts the periods of a price cut into several bars", async () => {
      open({ ...reserved, charges: charges() });

      expect(await screen.findByTestId("booking-axis-words")).toHaveTextContent(
        /^1 week \+ 1 day \+ 2 further · PLN\s740\.00$/,
      );
    });

    it("writes the late fee under the days past the end", async () => {
      open({ ...late, charges: charges({ late_fee: lateFee }) });

      expect(await screen.findByTestId("booking-axis-words")).toHaveTextContent(
        /past the end.*\+PLN\s190\.00$/,
      );
    });
  });

  it("writes nothing under bars that hold their words", async () => {
    open({ ...reserved, charges: charges() });

    await row();
    expect(screen.queryByTestId("booking-axis-words")).toBeNull();
  });

  it("cuts no word short in the bars of a week and of a few days", async () => {
    const ends = Date.parse(reserved.starts_at) + 40 * DAY;
    open({
      ...reserved,
      ends_at: new Date(ends).toISOString(),
      charges: charges(),
    });

    const thing = await row();
    expect(within(thing).getByTitle(/^week · PLN\s500\.00$/).textContent).toBe(
      "week500",
    );
    expect(within(thing).getByTitle(/^3 days · \+PLN\s240$/).textContent).toBe(
      "",
    );
  });
});

describe("the checklist of a booking", () => {
  it("marks what the booking holds, and is not ticked by hand", async () => {
    open({
      ...reserved,
      charges: charges({
        confirmed_at: inDays(0),
        paid: true,
        paid_at: inDays(0),
      }),
    });

    const list = await screen.findByTestId("booking-checklist");
    expect(mark("booking-papers")).toHaveAccessibleName("Done");
    expect(mark("booking-payment")).toHaveAccessibleName("Done");
    expect(mark("booking-deposit")).toHaveAccessibleName("To do");
    expect(within(list).getAllByRole("img")).toHaveLength(3);
    expect(within(list).queryByRole("checkbox")).toBeNull();
  });

  it("follows the deposit as it is taken", async () => {
    let held: string | null = null;
    const now = () => ({
      ...reserved,
      charges: charges({ deposit: { expected: "300.00", held } }),
    });
    const user = open(now());
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () => HttpResponse.json(now())),
      http.post("/api/v1/rentals/bookings/:id/deposit", () => {
        held = "300.00";
        return HttpResponse.json(now());
      }),
    );

    await user.click(
      await screen.findByRole("button", { name: "Take deposit" }),
    );
    await waitFor(() =>
      expect(mark("booking-deposit")).toHaveAccessibleName("Done"),
    );
  });

  it("keeps what was typed for the return while the payment is recorded", async () => {
    let paid = false;
    const now = () => ({
      ...out,
      charges: charges(paid ? { paid, paid_at: inDays(0) } : {}),
    });
    const user = open(now());
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () => HttpResponse.json(now())),
      http.post("/api/v1/rentals/bookings/:id/paid", () => {
        paid = true;
        return HttpResponse.json(now());
      }),
    );

    await user.type(await screen.findByLabelText("Note"), "bent handle");
    await user.click(screen.getByRole("button", { name: "Mark as paid" }));
    await waitFor(() =>
      expect(mark("booking-payment")).toHaveAccessibleName("Done"),
    );
    expect(screen.getByLabelText("Note")).toHaveValue("bent handle");
  });

  it("ends with the settlement's next step, and with none once settled", async () => {
    open({
      ...back,
      charges: charges({
        paid: true,
        paid_at: inDays(0),
        deposit: { expected: "300.00", held: "300.00" },
      }),
    });

    const list = await screen.findByTestId("booking-checklist");
    // One button gives the deposit back, not one in the row and one below.
    expect(
      within(list).getAllByRole("button", { name: "Return deposit" }),
    ).toHaveLength(1);
    expect(mark("booking-payment")).toHaveAccessibleName("Done");
  });

  it("asks a cancelled booking for nothing", async () => {
    open({ ...reserved, status: "CANCELLED", charges: charges() });

    await screen.findByTestId("booking-checklist");
    expect(screen.queryByTestId("booking-payment")).toBeNull();
    expect(screen.queryByTestId("booking-deposit")).toBeNull();
    const bill = screen.getByTestId("booking-charges");
    expect(bill).not.toHaveTextContent("Unpaid");
    expect(bill).not.toHaveTextContent("Deposit");
  });
});

describe("the agreement of a booking", () => {
  it.each<[string, Booking]>([
    ["reserved", reserved],
    ["out", out],
    ["returned", back],
    ["cancelled", { ...reserved, status: "CANCELLED" }],
  ])("is at hand while the booking is %s", async (_state, booking) => {
    open({ ...booking, charges: charges() });

    const papers = await screen.findByTestId("booking-papers");
    expect(papers).toHaveTextContent("RA/2026/0001");
    expect(
      within(papers).getByRole("button", { name: "Print agreement" }),
    ).toBeVisible();
  });
});

describe("extending a booking", () => {
  it("asks for an emptied date or time and sends only a whole one", async () => {
    mockWideViewport();
    const posted: { ends_at: string }[] = [];
    server.use(
      http.post("/api/v1/rentals/bookings/:id/extend", async ({ request }) => {
        posted.push((await request.json()) as { ends_at: string });
        return posted.length === 1
          ? HttpResponse.json(
              { detail: { message: "Not later" } },
              { status: 422 },
            )
          : HttpResponse.json(out);
      }),
    );
    const user = open(out);
    await user.click(await screen.findByRole("button", { name: "Extend" }));
    const sheet = within(await screen.findByRole("dialog"));
    const save = sheet.getByRole("button", { name: "Save the new return" });
    const date = sheet.getByRole("combobox", { name: "Return: date" });
    const time = sheet.getByLabelText("Return: time");
    const day = (date as HTMLInputElement).value;
    await user.click(save);
    expect(await sheet.findByText("Not later")).toBeVisible();

    await user.clear(date);
    await user.tab();
    expect(date).toHaveAccessibleDescription("Enter the date");
    expect(sheet.queryByText("Not later")).not.toBeInTheDocument();
    expect(save).toBeDisabled();

    await user.type(date, day);
    await user.tab();
    expect(save).toBeEnabled();

    fireEvent.change(time, { target: { value: "" } });
    expect(time).toHaveAccessibleDescription("Enter the time");
    expect(save).toBeDisabled();

    fireEvent.change(time, { target: { value: "17:30" } });
    await user.click(save);
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(isoToWall(posted[1].ends_at).time).toBe("17:30");
    expect(isoToWall(posted[1].ends_at).date).toBe(isoToWall(out.ends_at).date);
  });
});

describe("a booking on a phone", () => {
  beforeEach(() => {
    mockPhoneViewport();
  });

  it("docks the stage's main button with the one beside it", async () => {
    const user = open({ ...out, charges: charges() });

    await screen.findByTestId("booking-return");
    expect(
      screen.getByRole("button", { name: "Confirm the return" }),
    ).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Extend" }));
    expect(await screen.findByRole("dialog")).toBeVisible();
  });
});
