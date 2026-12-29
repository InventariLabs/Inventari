import React from "react";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { mockPhoneViewport } from "@/test/viewport";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

import BookingDetailPage from "../pages/BookingDetailPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const BOOKING_ID = "33333333-3333-4333-8333-333333333333";
const EMAIL = "do.testowania@wypozyczalnia-example.com";

function daysFromNow(days: number, hour = 9): string {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  value.setUTCHours(hour, 0, 0, 0);
  return value.toISOString();
}

const booking = {
  id: BOOKING_ID,
  status: "RESERVED",
  is_late: false,
  late_minutes: 0,
  borrower_kind: "external",
  borrower_partner_id: null,
  borrower_user_id: null,
  borrower_name: "Jan Kowalski Wypożyczenia",
  borrower_email: EMAIL,
  starts_at: daysFromNow(1),
  ends_at: daysFromNow(2, 16),
  note: null,
  lines: [
    {
      id: "55555555-5555-4555-8555-555555555555",
      item_id: null,
      item_name: null,
      model: "Projektor 4K",
      quantity: 1,
      resolved_count: 0,
      units: [],
    },
  ],
  created_at: daysFromNow(-1),
  created_by_name: "Marta Kowalska",
  can_pickup: false,
  can_return: false,
  can_cancel: true,
  can_extend: true,
  handed_out_at: null,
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
}

beforeEach(() => {
  signInWith(["rentals:read", "rentals:write"]);
  withModules("rentals", "equipment");
  server.use(
    http.get("/api/v1/rentals/assets", () => HttpResponse.json([])),
    http.get("/api/v1/rentals/bookings/:id", () => HttpResponse.json(booking)),
  );
});

afterEach(() => {
  signOut();
});

describe("booking detail borrower e-mail", () => {
  it("wraps the address on a phone after its separators", async () => {
    mockPhoneViewport();
    renderDetail();

    const shown = await screen.findByText(EMAIL);
    expect(shown.textContent).toBe(EMAIL);
    expect(shown.closest("p")).toHaveClass("break-words");
    expect(shown.querySelectorAll("wbr")).toHaveLength(4);
  });
});
