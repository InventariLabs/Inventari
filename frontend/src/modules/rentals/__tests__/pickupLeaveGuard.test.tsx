import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { useFormGuardStore } from "@/store/formGuardStore";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

import PickupPage from "../pages/PickupPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const BOOKING_ID = "33333333-3333-4333-8333-333333333333";
const ITEM_ID = "11111111-1111-4111-8111-111111111111";
const LINE_ID = "55555555-5555-4555-8555-555555555555";

function daysFromNow(days: number, hour = 9): string {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  value.setUTCHours(hour, 0, 0, 0);
  return value.toISOString();
}

const reserved = {
  id: BOOKING_ID,
  status: "RESERVED",
  is_late: false,
  late_minutes: 0,
  borrower_kind: "external",
  borrower_partner_id: null,
  borrower_user_id: null,
  borrower_name: "Jan Wiśniewski",
  borrower_email: null,
  starts_at: daysFromNow(0),
  ends_at: daysFromNow(2, 16),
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
  created_at: daysFromNow(-6),
  created_by_name: "Marta Kowalska",
  can_pickup: true,
  can_return: false,
  can_cancel: true,
  can_extend: false,
  handed_out_at: null,
  returned_at: null,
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

function HeaderHost({ children }: { children: React.ReactNode }) {
  const [data, setData] = React.useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
      <a href={data.backTo}>{data.backLabel}</a>
      {children}
    </PageHeaderContext.Provider>
  );
}

function BookingDetailStub() {
  const navigate = useNavigate();
  return (
    <>
      <p>booking detail</p>
      <button type="button" onClick={() => navigate(-1)}>
        Go back
      </button>
    </>
  );
}

function renderPickup(
  entries: string[] = [`/rentals/bookings/${BOOKING_ID}/pickup`],
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter
          initialEntries={entries}
          initialIndex={entries.length - 1}
        >
          <HeaderHost>
            <Routes>
              <Route path="/rentals" element={<p>bookings list</p>} />
              <Route
                path="/rentals/bookings/:id/pickup"
                element={<PickupPage />}
              />
              <Route
                path="/rentals/bookings/:id"
                element={<BookingDetailStub />}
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
    http.get("/api/v1/rentals/bookings/:id", () => HttpResponse.json(reserved)),
    http.get("/api/v1/rentals/calendar", () =>
      HttpResponse.json({
        starts_at: daysFromNow(-1),
        ends_at: daysFromNow(3),
        groups: [],
      }),
    ),
    http.get("/api/v1/rentals/assets", () => HttpResponse.json([asset])),
    http.get("/api/v1/rentals/kits", () => HttpResponse.json([])),
  );
});

afterEach(() => {
  signOut();
  useFormGuardStore.getState().setDirtyForm(null);
});

describe("the hand-out page and the way out of it", () => {
  const dirty = () => useFormGuardStore.getState().dirtyForm;

  it("asks before leaving once a unit is scanned but not yet handed out", async () => {
    const user = renderPickup();
    await screen.findByText("Projektor 4K");
    expect(dirty()).toBeNull();
    // The level above is the booking, by the name of who borrows.
    expect(
      screen.getByRole("link", { name: "Jan Wiśniewski" }),
    ).toHaveAttribute("href", `/rentals/bookings/${BOOKING_ID}`);

    await user.type(screen.getByLabelText("Scan"), "PRJ-1{Enter}");
    await screen.findByText("To hand out · 1 of 1");
    expect(dirty()).toBe("The hand-out form");
  });

  it("lets go once the hand-out is confirmed", async () => {
    server.use(
      http.post("/api/v1/rentals/bookings/:id/pickup", () =>
        HttpResponse.json({ ...reserved, status: "PICKED_UP" }),
      ),
    );
    const user = renderPickup();
    await screen.findByText("Projektor 4K");
    await user.selectOptions(
      screen.getByLabelText("Choose Projektor 4K"),
      ITEM_ID,
    );
    expect(dirty()).toBe("The hand-out form");

    await user.click(
      screen.getByRole("button", { name: "Confirm the hand-out" }),
    );
    await screen.findByText("booking detail");
    await waitFor(() => expect(dirty()).toBeNull());
  });

  it("does not show the hand-out form for a booking already handed out", async () => {
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({
          ...reserved,
          status: "PICKED_UP",
          can_pickup: false,
          can_return: true,
          can_cancel: false,
          handed_out_at: daysFromNow(0, 10),
        }),
      ),
    );
    renderPickup();
    await screen.findByText("booking detail");
    expect(screen.queryByText("To hand out · 0 of 1")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Scan")).not.toBeInTheDocument();
  });

  it("goes back past the hand-out page once it is confirmed", async () => {
    server.use(
      http.post("/api/v1/rentals/bookings/:id/pickup", () =>
        HttpResponse.json({
          ...reserved,
          status: "PICKED_UP",
          can_pickup: false,
          can_return: true,
          can_cancel: false,
        }),
      ),
    );
    const user = renderPickup([
      "/rentals",
      `/rentals/bookings/${BOOKING_ID}/pickup`,
    ]);
    await screen.findByText("Projektor 4K");
    await user.selectOptions(
      screen.getByLabelText("Choose Projektor 4K"),
      ITEM_ID,
    );
    await user.click(
      screen.getByRole("button", { name: "Confirm the hand-out" }),
    );
    await screen.findByText("booking detail");
    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(await screen.findByText("bookings list")).toBeInTheDocument();
    expect(screen.queryByText("To hand out · 0 of 1")).not.toBeInTheDocument();
  });
});
