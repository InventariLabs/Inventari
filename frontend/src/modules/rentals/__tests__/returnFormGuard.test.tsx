import React from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { useFormGuardStore } from "@/store/formGuardStore";
import { signInWith, signOut } from "@/test/auth";
import { mockPhoneViewport, mockWideViewport } from "@/test/viewport";
import { withModules } from "@/test/moduleList";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

import BookingDetailPage from "../pages/BookingDetailPage";
import { queryKeys } from "../queryKeys";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const BOOKING_ID = "33333333-3333-4333-8333-333333333333";
const ITEM_ID = "11111111-1111-4111-8111-111111111111";
const UNIT_ID = "22222222-2222-4222-8222-222222222222";
const LINE_ID = "55555555-5555-4555-8555-555555555555";

function daysFromNow(days: number, hour = 9): string {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  value.setUTCHours(hour, 0, 0, 0);
  return value.toISOString();
}

const pickedBooking = {
  id: BOOKING_ID,
  status: "PICKED_UP",
  is_late: false,
  late_minutes: 0,
  borrower_kind: "external",
  borrower_partner_id: null,
  borrower_user_id: null,
  borrower_name: "Jan Wiśniewski",
  borrower_email: null,
  starts_at: daysFromNow(-1),
  ends_at: daysFromNow(0, 16),
  note: null,
  lines: [
    {
      id: LINE_ID,
      item_id: ITEM_ID,
      item_name: "Projektor 4K #1",
      model: null,
      quantity: 1,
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
  created_at: daysFromNow(-6),
  created_by_name: "Marta Kowalska",
  can_pickup: false,
  can_return: true,
  can_cancel: false,
  can_extend: true,
  handed_out_at: daysFromNow(-1, 10),
  returned_at: null,
};

function HeaderHost({ children }: { children: React.ReactNode }) {
  const [data, setData] = React.useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      {children}
    </PageHeaderContext.Provider>
  );
}

function renderDetail() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter initialEntries={[`/rentals/bookings/${BOOKING_ID}`]}>
          <HeaderHost>
            <Routes>
              <Route
                path="/rentals/bookings/:id"
                element={<BookingDetailPage />}
              />
            </Routes>
          </HeaderHost>
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), queryClient };
}

beforeEach(() => {
  signInWith(["rentals:read", "rentals:write"]);
  withModules("rentals", "equipment");
  server.use(
    http.get("/api/v1/rentals/assets", () => HttpResponse.json([])),
    http.get("/api/v1/rentals/bookings/:id", () =>
      HttpResponse.json(pickedBooking),
    ),
  );
});

afterEach(() => {
  signOut();
  useFormGuardStore.getState().setDirtyForm(null);
});

describe("the return form and the way out of the page", () => {
  const dirty = () => useFormGuardStore.getState().dirtyForm;

  it("asks before leaving once a unit's condition or note is set", async () => {
    const { user } = renderDetail();
    await screen.findByText("Take the return");
    expect(dirty()).toBeNull();

    await user.click(
      screen.getByRole("button", { name: "Damaged — into repair, no date" }),
    );
    expect(dirty()).toBe("The return form");

    await user.click(
      screen.getByRole("button", { name: "Working — back in circulation" }),
    );
    expect(dirty()).toBeNull();

    await user.type(screen.getByLabelText("Note"), "scratched lens");
    expect(dirty()).toBe("The return form");
  });

  it("leaves the way back to the shell's arrow, which asks, and draws no link of its own that would not", async () => {
    const { user } = renderDetail();
    await screen.findByText("Take the return");
    await user.click(
      screen.getByRole("button", { name: "Damaged — into repair, no date" }),
    );
    expect(dirty()).toBe("The return form");

    const away = screen
      .queryAllByRole("link")
      .map((link) => link.getAttribute("href"))
      .filter((href) => href === "/rentals");
    expect(away).toEqual([]);
  });

  it("asks while a unit is left out, and lets go once part of the loan is back", async () => {
    const secondUnit = {
      ...pickedBooking.lines[0].units[0],
      id: "44444444-4444-4444-8444-444444444444",
      item_id: "99999999-9999-4999-8999-999999999999",
      item_name: "Projektor 4K #2",
      serial_number: "PRJ-2",
    };
    const twoOut = {
      ...pickedBooking,
      lines: [
        {
          ...pickedBooking.lines[0],
          quantity: 2,
          resolved_count: 2,
          units: [pickedBooking.lines[0].units[0], secondUnit],
        },
      ],
    };
    // After the first unit is in, the loan is still out with the second.
    const oneBack = {
      ...twoOut,
      lines: [
        {
          ...twoOut.lines[0],
          units: [
            {
              ...pickedBooking.lines[0].units[0],
              is_out: false,
              condition: "GOOD",
            },
            { ...secondUnit, is_out: true },
          ],
        },
      ],
    };
    let returned = false;
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json(returned ? oneBack : twoOut),
      ),
      http.post("/api/v1/rentals/bookings/:id/return", () => {
        returned = true;
        return HttpResponse.json(oneBack);
      }),
    );
    const { user } = renderDetail();
    await screen.findByText("Take the return");
    expect(dirty()).toBeNull();

    await user.click(
      screen.getByRole("checkbox", { name: "Projektor 4K #2 · PRJ-2" }),
    );
    expect(dirty()).toBe("The return form");

    await user.click(screen.getByRole("button", { name: "Return 1 unit" }));
    await screen.findByText(/^Already returned/);
    expect(dirty()).toBeNull();
  });

  it("shows a unit that joins the booking after the form was seeded", async () => {
    const lateUnit = {
      ...pickedBooking.lines[0].units[0],
      id: "77777777-7777-4777-8777-777777777777",
      item_id: "88888888-8888-4888-8888-888888888888",
      item_name: "Projektor 4K #3",
      serial_number: "PRJ-3",
    };
    const withLateUnit = {
      ...pickedBooking,
      lines: [
        {
          ...pickedBooking.lines[0],
          quantity: 2,
          resolved_count: 2,
          units: [pickedBooking.lines[0].units[0], lateUnit],
        },
      ],
    };
    let joined = false;
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json(joined ? withLateUnit : pickedBooking),
      ),
    );

    const { queryClient } = renderDetail();
    await screen.findByText("Take the return");
    expect(screen.queryByText(/Projektor 4K #3/)).not.toBeInTheDocument();

    joined = true;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.rentals.all });
    });

    // The form was seeded with one unit; the second arrives with the refresh
    // and starts selected and blank instead of reading an entry that is not
    // there.
    expect(
      await screen.findByRole("checkbox", { name: "Projektor 4K #3 · PRJ-3" }),
    ).toBeChecked();
    expect(screen.getAllByLabelText("Note")[1]).toHaveValue("");
  });
});

describe("the repair's end date of a return", () => {
  it("sends nothing while the field refuses what it shows", async () => {
    mockWideViewport();
    const sent = vi.fn();
    server.use(
      http.post("/api/v1/rentals/bookings/:id/return", async ({ request }) => {
        sent(await request.json());
        return HttpResponse.json(pickedBooking);
      }),
    );
    const { user } = renderDetail();
    await screen.findByText("Take the return");
    await user.click(screen.getByRole("button", { name: /^Needs service/ }));
    await user.type(screen.getByLabelText(/^What happened/), "cracked lens");
    const until = screen.getByRole("combobox", {
      name: "Unavailable until: date",
    });
    const confirm = screen.getByRole("button", { name: "Confirm the return" });
    const year = new Date().getFullYear() + 1;

    await user.type(until, `${year}-03-10`);
    await user.tab();
    await user.clear(until);
    await user.type(until, "soon");
    await user.click(confirm);
    expect(until).toHaveFocus();
    expect(until).toHaveValue("soon");
    expect(sent).not.toHaveBeenCalled();

    await user.clear(until);
    await user.type(until, `${year}-03-12`);
    await user.click(confirm);
    await waitFor(() => expect(sent).toHaveBeenCalledOnce());
    expect(JSON.stringify(sent.mock.calls[0][0])).toContain(`${year}-03-12`);
  });
});

describe("a booking on a phone", () => {
  it("draws the return and the history as rows, a short return open", async () => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...pickedBooking,
          borrower_email: "jan@x.example",
        }),
      ),
    );
    const { user } = renderDetail();

    const unit = within(await screen.findByTestId("booking-return-unit"));
    const name = "Projektor 4K #1 · PRJ-1";
    expect(unit.getByRole("checkbox", { name })).toBeChecked();
    await user.click(unit.getByRole("button", { name: /^Damaged/ }));
    await user.type(unit.getByLabelText("Note"), "cracked lens");
    // The closed row says what was chosen and typed.
    await user.click(unit.getByRole("button", { name: new RegExp(name) }));
    expect(unit.queryByLabelText("Note")).toBeNull();
    expect(unit.getByText(/^Damaged.* · cracked lens$/)).toBeInTheDocument();
    // A unit left out has no condition to set.
    await user.click(unit.getByRole("checkbox", { name }));
    expect(unit.getByText("Stays out — not returned now")).toBeInTheDocument();
    expect(unit.queryByRole("button")).toBeNull();

    const history = within(screen.getByTestId("booking-history"));
    expect(history.getByText("Handed out")).toBeInTheDocument();
    expect(history.getByText(/Marta Kowalska/)).toBeInTheDocument();
  });
});
