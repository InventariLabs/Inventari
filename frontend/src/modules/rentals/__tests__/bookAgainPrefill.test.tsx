import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { buildOrganization } from "@/test/factories/organization";
import { withModules } from "@/test/moduleList";
import { onePage } from "@/test/mocks/page";
import { tFor } from "@/test/mocks/i18n";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { useFormGuardStore } from "@/store/formGuardStore";
import { formatDateNumeric } from "@/utils/formatters";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { PageHeader } from "@/components/ui/PageHeader";

import NewBookingPage from "../pages/NewBookingPage";
import { addDays, isoDate } from "../lib/datetime";
import {
  catalogueOf,
  kitEntry,
  modelEntry,
  unit,
} from "@/test/factories/catalogue";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const t = tFor("rentals");

/** The organization's clock, which the booking's instants are built on. */
const TIMEZONE = "UTC";

const KIT_ID = "11111111-1111-4111-8111-111111111111";
const BOOKING_ID = "22222222-2222-4222-8222-222222222222";
const PARTNER_ID = "33333333-3333-4333-8333-333333333333";
const ITEM_ID = "44444444-4444-4444-8444-444444444444";

const catalogue = catalogueOf([
  modelEntry("Projektor 4K", [
    unit("66666666-6666-4666-8666-666666666661", "Projektor 4K #1"),
    unit("66666666-6666-4666-8666-666666666662", "Projektor 4K #2"),
    unit("66666666-6666-4666-8666-666666666663", "Projektor 4K #3"),
  ]),
  kitEntry(KIT_ID, "Fotografia"),
]);

/** An instant a number of days from now, so the fixtures never go stale. */
function daysFromNow(days: number, hour = 9, minute = 0): string {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  value.setUTCHours(hour, minute, 0, 0);
  return value.toISOString();
}

/** A booking ten days ago: its next week is already in the past. */
const booking = {
  id: BOOKING_ID,
  status: "RETURNED",
  is_late: false,
  late_minutes: 0,
  borrower_kind: "partner",
  borrower_partner_id: PARTNER_ID,
  borrower_user_id: null,
  borrower_name: "Szkoła Podstawowa nr 3",
  borrower_email: "sekretariat@sp3.example.com",
  starts_at: daysFromNow(-10, 9),
  ends_at: daysFromNow(-8, 16),
  note: "Collect at the office",
  lines: [
    {
      id: "55555555-5555-4555-8555-555555555551",
      item_id: null,
      item_name: null,
      model: "Projektor 4K",
      quantity: 1,
      resolved_count: 1,
      kit_id: KIT_ID,
      kit_name: "Fotografia",
      units: [],
    },
    {
      id: "55555555-5555-4555-8555-555555555552",
      item_id: ITEM_ID,
      item_name: "Aparat A7 #1",
      model: "Aparat A7",
      quantity: 1,
      resolved_count: 1,
      kit_id: KIT_ID,
      kit_name: "Fotografia",
      units: [],
    },
    {
      id: "55555555-5555-4555-8555-555555555553",
      item_id: null,
      item_name: null,
      model: "Projektor 4K",
      quantity: 2,
      resolved_count: 0,
      kit_id: null,
      kit_name: null,
      units: [],
    },
  ],
  created_at: daysFromNow(-11, 10),
  created_by_name: "Marta Kowalska",
  can_pickup: false,
  can_return: false,
  can_cancel: false,
  can_extend: false,
  returned_count: 2,
  outstanding_count: 0,
  handed_out_at: daysFromNow(-10, 9),
  returned_at: daysFromNow(-8, 16),
};

function mockBase() {
  server.use(
    http.get("/api/v1/rentals/bookings/:id", () => HttpResponse.json(booking)),
    // The form asks by itself once it has stood filled for a moment.
    http.post("/api/v1/rentals/bookings/check", () =>
      HttpResponse.json({ ok: true, lines: [] }),
    ),
    http.get("/api/v1/rentals/catalogue", () => HttpResponse.json(catalogue)),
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
    http.get("/api/v1/rentals/buffer-rules", () => HttpResponse.json([])),
    http.get("/api/v1/organizations/my", () =>
      HttpResponse.json(buildOrganization({ timezone: TIMEZONE })),
    ),
  );
}

function renderPage(before: string[] = []) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function HeaderHost({ children }: { children: React.ReactNode }) {
    const [data, setData] = React.useState<PageHeaderData>({});
    return (
      <PageHeaderContext.Provider value={{ data, setHeader: setData }}>
        <PageHeader title={data.title ?? ""} parent={data.parent} />
        {children}
      </PageHeaderContext.Provider>
    );
  }
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter
          initialEntries={[
            ...before,
            `/rentals/bookings/new?from=${BOOKING_ID}`,
          ]}
          initialIndex={before.length}
        >
          <HeaderHost>
            <Routes>
              <Route
                path="/rentals/bookings/new"
                element={<NewBookingPage />}
              />
              <Route path="/rentals/bookings" element={<p>Bookings list</p>} />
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
  withModules("rentals", "equipment", "partners");
  mockBase();
});

afterEach(() => {
  signOut();
});

describe("book again", () => {
  it("fills the form once and books a kit plus the other lines", async () => {
    let posted: { lines: Record<string, unknown>[] } | null = null;
    server.use(
      http.post("/api/v1/rentals/bookings/check", () =>
        HttpResponse.json({
          ok: true,
          lines: [
            {
              index: 0,
              ok: true,
              label: "Fotografia",
              requested: 1,
              available: 1,
              conflicts: [],
              max_quantity: 1,
              nearest_window: null,
            },
            {
              index: 1,
              ok: true,
              label: "Projektor 4K ×2",
              requested: 2,
              available: 3,
              conflicts: [],
              max_quantity: 3,
              nearest_window: null,
            },
          ],
        }),
      ),
      http.post("/api/v1/rentals/bookings", async ({ request }) => {
        posted = (await request.json()) as { lines: Record<string, unknown>[] };
        return HttpResponse.json(booking, { status: 201 });
      }),
    );
    const user = renderPage();

    // The borrower, the note and the two lines (the kit's members collapsed
    // into one kit line) arrive from the source booking.
    expect(
      await screen.findByText(
        t("form.bookAgainHint", { name: booking.borrower_name }),
      ),
    ).toBeInTheDocument();
    expect(await screen.findByLabelText(t("form.partner"))).toHaveTextContent(
      "Szkoła Podstawowa nr 3",
    );
    expect(screen.getByLabelText(t("form.note"))).toHaveValue(booking.note);
    const bill = screen.getByRole("region", { name: t("bill.title") });
    await waitFor(() => expect(bill).toHaveTextContent("Fotografia × 1"));
    expect(bill).toHaveTextContent("Projektor 4K × 2");

    // The original week is in the past, so the new booking starts tomorrow at
    // the original time and keeps the original duration.
    const tomorrow = addDays(isoDate(new Date().toISOString(), TIMEZONE), 1);
    await user.click(screen.getByRole("button", { name: t("period.other") }));
    const pickupDate = screen.getByLabelText(
      t("form.dateOf", { label: t("form.pickup") }),
    );
    const pickupTime = screen.getByLabelText(
      t("form.timeOf", { label: t("form.pickup") }),
    );
    expect(pickupDate).toHaveTextContent(formatDateNumeric(tomorrow));
    // A numeric day only: a written month made the year run out of the box.
    expect(pickupDate.textContent).not.toMatch(/[A-Za-z]/);
    expect(pickupDate).toHaveClass("h-control", "md:h-10");
    expect(pickupTime).toHaveClass("h-control", "md:h-10");
    // The date owns the wider share of the row, with room for the longest
    // numeric day ("09.12.2026") plus its calendar icon; both tracks can
    // shrink so the time control stays inside a two-column sheet beside a
    // sibling DateTimeField.
    expect(pickupDate.parentElement?.parentElement).toHaveClass(
      "grid-cols-[minmax(0,3fr)_minmax(0,2fr)]",
      "items-start",
    );
    expect(pickupTime).toHaveValue("09:00");

    const book = await screen.findByRole("button", { name: t("form.save") });
    await waitFor(() => expect(book).toBeEnabled());
    await user.click(book);
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted!.lines).toEqual([
      { kit_id: KIT_ID, quantity: 1 },
      { model: "Projektor 4K", quantity: 2 },
    ]);
  });
});

describe("a booking form whose lists did not load", () => {
  const down = () => new HttpResponse(null, { status: 500 });

  it("reads them again, and does not ask for a borrower nobody could pick", async () => {
    let failing = true;
    server.use(
      http.get("/api/v1/rentals/bookings/:id", () =>
        HttpResponse.json({ ...booking, borrower_partner_id: null }),
      ),
      http.get("/api/v1/partners", () =>
        failing
          ? down()
          : HttpResponse.json(
              onePage([{ id: PARTNER_ID, name: "Szkoła Podstawowa nr 3" }]),
            ),
      ),
    );
    const user = renderPage();

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        t("errors.loadChoices"),
      ),
    );
    await user.click(screen.getByRole("combobox", { name: t("form.partner") }));
    expect(screen.queryByText(t("form.noPartnersFound"))).toBeNull();
    // A list that did not load says nothing about who is missing from it.
    expect(screen.queryByRole("option", { name: t("client.new") })).toBeNull();
    await user.keyboard("{Escape}");

    failing = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        t("form.needBorrower"),
      ),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a booking form whose equipment did not load", () => {
  it("says so and reads it again", async () => {
    let failing = true;
    server.use(
      http.get("/api/v1/rentals/catalogue", () =>
        failing
          ? new HttpResponse(null, { status: 500 })
          : HttpResponse.json(catalogue),
      ),
    );
    const user = renderPage();

    const retry = await screen.findByRole("button", { name: "Try again" });
    // A list that did not load is not an empty fleet.
    expect(screen.queryByText(t("form.noEquipment"))).toBeNull();
    failing = false;
    await user.click(retry);

    expect(
      await screen.findByRole("listitem", { name: "Projektor 4K" }),
    ).toBeInTheDocument();
  });
});

describe("leaving the booking form", () => {
  const back = () =>
    screen.getByRole("link", { name: new RegExp(t("tabs.bookings")) });
  const prefilled = async () => {
    const user = renderPage(["/rentals/bookings"]);
    await screen.findByText(
      t("form.bookAgainHint", { name: booking.borrower_name }),
    );
    return user;
  };

  it("asks nothing about what the repeated booking filled in", async () => {
    const user = await prefilled();
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
    await user.click(back());
    expect(await screen.findByText("Bookings list")).toBeInTheDocument();
  });

  it("leads to the bookings, whatever screen the form was opened from", async () => {
    const user = renderPage(["/rentals/calendar"]);
    await screen.findByText(
      t("form.bookAgainHint", { name: booking.borrower_name }),
    );
    await user.click(back());
    expect(await screen.findByText("Bookings list")).toBeInTheDocument();
  });

  it("asks once before a typed note is lost", async () => {
    const user = await prefilled();
    await user.type(screen.getByLabelText(t("form.note")), ", call first");
    expect(useFormGuardStore.getState().dirtyForm).toBe(t("form.newTitle"));

    await user.click(back());
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText(t("form.note"))).toHaveValue(
      `${booking.note}, call first`,
    );

    await user.click(back());
    await user.click(
      await screen.findByRole("button", { name: "Leave anyway" }),
    );
    expect(await screen.findByText("Bookings list")).toBeInTheDocument();
  });

  it("counts a client typed into the box as work to lose", async () => {
    const user = await prefilled();
    await user.click(screen.getByRole("combobox", { name: t("form.partner") }));
    await user.click(
      await screen.findByRole("option", { name: t("client.new") }),
    );
    const box = within(
      await screen.findByRole("group", { name: t("client.title") }),
    );
    await user.type(box.getByLabelText(t("client.fields.phone")), "601");
    expect(useFormGuardStore.getState().dirtyForm).toBe(t("form.newTitle"));
  });
});
