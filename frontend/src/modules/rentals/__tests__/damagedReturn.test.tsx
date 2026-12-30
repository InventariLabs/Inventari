import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

import { queryKeys } from "@/hooks/queries/keys";

import BookingDetailPage from "../pages/BookingDetailPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const BOOKING_ID = "33333333-3333-4333-8333-333333333333";
const LATER_ID = "77777777-7777-4777-8777-777777777777";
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

/** The refusal of a damaged return: a later booking stays on the unit. */
function repairConflict(freeUnits: { item_id: string; name: string }[]) {
  return HttpResponse.json(
    {
      detail: {
        code: "RENTAL_SERVICE_BLOCK_CONFLICT",
        message: "A later booking holds this unit.",
        conflicts: [
          {
            booking_id: LATER_ID,
            line_id: "88888888-8888-4888-8888-888888888888",
            borrower_name: "Studio Foto",
            starts_at: daysFromNow(3),
            ends_at: daysFromNow(4),
            item_id: ITEM_ID,
            item_name: "Projektor 4K #1",
            suggested_until: null,
            free_units: freeUnits,
          },
        ],
      },
    },
    { status: 409 },
  );
}

type Posted = {
  units: { condition: string }[];
  leave_later_bookings?: boolean;
};

function HeaderHost({ children }: { children: React.ReactNode }) {
  const [data, setData] = React.useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      {children}
    </PageHeaderContext.Provider>
  );
}

function newClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function renderDetail(queryClient = newClient()) {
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
  return userEvent.setup();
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
});

describe("a damaged return that reaches a later booking", () => {
  it("names the booking left on the unit and returns anyway when told", async () => {
    const posted: Posted[] = [];
    server.use(
      http.post("/api/v1/rentals/bookings/:id/return", async ({ request }) => {
        const body = (await request.json()) as Posted;
        posted.push(body);
        if (!body.leave_later_bookings) return repairConflict([]);
        return HttpResponse.json({ ...pickedBooking, status: "RETURNED" });
      }),
    );
    const user = renderDetail();
    await screen.findByText("Take the return");
    await user.click(
      screen.getByRole("button", { name: "Damaged — into repair, no date" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm the return" }),
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Studio Foto/);
    expect(alert).toHaveTextContent(/repair/i);
    // The repair has no end to pull back before the booking.
    expect(
      within(alert).queryByRole("button", { name: /End the block before/ }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: /Return anyway/ }));
    await user.click(
      screen.getByRole("button", { name: "Confirm the return" }),
    );

    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1].units[0].condition).toBe("DAMAGED");
    expect(posted[1].leave_later_bookings).toBe(true);
  });

  it("offers the free unit and does not leave the booking unasked", async () => {
    const posted: Posted[] = [];
    server.use(
      http.post("/api/v1/rentals/bookings/:id/return", async ({ request }) => {
        posted.push((await request.json()) as Posted);
        return repairConflict([
          {
            item_id: "99999999-9999-4999-8999-999999999999",
            name: "Projektor 4K #2",
          },
        ]);
      }),
    );
    const user = renderDetail();
    await screen.findByText("Take the return");
    await user.click(
      screen.getByRole("button", { name: "Damaged — into repair, no date" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm the return" }),
    );

    await screen.findByRole("option", { name: "Projektor 4K #2" });
    expect(
      screen.getByRole("checkbox", { name: /Return anyway/ }),
    ).not.toBeChecked();
    await user.click(
      screen.getByRole("button", { name: "Confirm the return" }),
    );
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1].leave_later_bookings).toBeFalsy();
  });
});

describe("a return", () => {
  it("leaves the equipment screens to be read again", async () => {
    server.use(
      http.post("/api/v1/rentals/bookings/:id/return", () =>
        HttpResponse.json({ ...pickedBooking, status: "RETURNED" }),
      ),
    );
    const client = newClient();
    // The test setup drops an entry nobody watches at once.
    client.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } });
    client.setQueryData(queryKeys.equipment.dashboard, {});
    const user = renderDetail(client);
    await screen.findByText("Take the return");

    await user.click(
      screen.getByRole("button", { name: "Confirm the return" }),
    );

    await waitFor(() =>
      expect(
        client.getQueryState(queryKeys.equipment.dashboard)?.isInvalidated,
      ).toBe(true),
    );
  });
});
