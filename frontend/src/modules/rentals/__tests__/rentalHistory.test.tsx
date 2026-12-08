import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { formatDateInZone } from "@/utils/formatters";

import type { Partner } from "@/types";

import type { BookingListPage } from "../api/rentals";
import { AssetRentalHistory } from "../components/AssetRentalHistory";
import { PartnerRentalHistory } from "../components/PartnerRentalHistory";

type BookingRow = BookingListPage["items"][number];

const useBookingsMock = vi.hoisted(() => vi.fn());

// Only the partner's identity matters to the card; the page hands over the
// record it already holds.
const partner = { id: "p1", name: "SP 3" } as Partner;

vi.mock("../hooks/useRentals", () => ({
  useBookings: useBookingsMock,
}));

// The card prints the organization's clock; a fixed zone keeps the expected
// date and time the same on every machine running the suite.
vi.mock("@/hooks/useOrganizationTimezone", () => ({
  useOrganizationTimezone: () => "UTC",
}));

function booking(overrides: Partial<BookingRow> = {}): BookingRow {
  return {
    id: "b1",
    status: "RESERVED",
    is_late: false,
    late_minutes: 0,
    borrower_name: "Anna Nowak",
    borrower_kind: "partner",
    borrower_partner_id: "p1",
    starts_at: "2026-11-20T09:00:00Z",
    ends_at: "2026-11-22T16:00:00Z",
    units_count: 1,
    summary: "Projector 4K",
    ...overrides,
  };
}

function result(items: BookingRow[]) {
  return {
    data: { items, total: items.length, limit: 5, offset: 0 },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  };
}

const STILL_TO_COME = ["RESERVED", "PICKED_UP"];

/**
 * Answer the card's two reads as the server would: the upcoming bookings
 * (reserved or out) for `when: "upcoming"`, the rest for `when: "past"`,
 * each in the order given.
 */
function answer(rows: BookingRow[]) {
  useBookingsMock.mockImplementation(({ when }: { when?: string }) =>
    result(
      rows.filter(
        (row) => STILL_TO_COME.includes(row.status) === (when === "upcoming"),
      ),
    ),
  );
}

function renderWithRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

function bookingLinks(): HTMLElement[] {
  return screen
    .queryAllByRole("link")
    .filter((link) =>
      /^\/rentals\/bookings\/[^?]+$/.test(link.getAttribute("href") ?? ""),
    );
}

/** The booking links under one group heading, such as "Upcoming". */
function bookingLinksIn(heading: string): string[] {
  const group = screen.getByRole("heading", { name: heading }).parentElement;
  if (!group) return [];
  return within(group)
    .queryAllByRole("link")
    .map((link) => link.getAttribute("href") ?? "")
    .filter((href) => /^\/rentals\/bookings\/[^?]+$/.test(href));
}

describe("PartnerRentalHistory", () => {
  beforeEach(() => {
    useBookingsMock.mockReset();
  });

  it("asks for the partner's latest bookings and shows each one", () => {
    const returned = booking({
      id: "b2",
      status: "RETURNED",
      summary: "Speaker set",
    });
    answer([booking(), returned]);

    renderWithRouter(<PartnerRentalHistory data={{ partner }} />);

    expect(useBookingsMock).toHaveBeenCalledWith({
      partner_id: "p1",
      when: "upcoming",
      limit: 5,
    });
    expect(useBookingsMock).toHaveBeenCalledWith({
      partner_id: "p1",
      when: "past",
      limit: 5,
    });
    expect(screen.getByText("Projector 4K")).toBeInTheDocument();
    expect(screen.getByText("Speaker set")).toBeInTheDocument();
    expect(screen.getByText("Reserved")).toBeInTheDocument();
    expect(screen.getByText("Returned")).toBeInTheDocument();
    expect(bookingLinks().map((link) => link.getAttribute("href"))).toEqual(
      expect.arrayContaining(["/rentals/bookings/b1", "/rentals/bookings/b2"]),
    );
  });

  it("names the window on the organization's clock", () => {
    const row = booking();
    answer([row]);

    renderWithRouter(<PartnerRentalHistory data={{ partner }} />);

    expect(
      screen.getByText(
        new RegExp(formatDateInZone(row.starts_at, "UTC", { variant: "date" })),
      ),
    ).toBeInTheDocument();
  });

  it("leaves the borrower out: the sheet is already about that partner", () => {
    answer([booking()]);

    renderWithRouter(<PartnerRentalHistory data={{ partner }} />);

    expect(screen.queryByText("Anna Nowak")).not.toBeInTheDocument();
  });

  it("opens the full list narrowed to the partner", () => {
    answer([booking()]);

    renderWithRouter(<PartnerRentalHistory data={{ partner }} />);

    expect(
      screen
        .getAllByRole("link")
        .find(
          (link) =>
            link.getAttribute("href") === "/rentals/bookings?partner_id=p1",
        ),
    ).toBeDefined();
  });

  it("shows an empty state instead of a heading with nothing under it", () => {
    answer([]);

    renderWithRouter(<PartnerRentalHistory data={{ partner }} />);

    expect(screen.getByTestId("empty-state")).toBeInTheDocument();
    expect(bookingLinks()).toHaveLength(0);
  });
});

describe("AssetRentalHistory", () => {
  beforeEach(() => {
    useBookingsMock.mockReset();
  });

  it("asks for the asset's bookings and names who borrowed it", () => {
    answer([
      booking({ id: "b1", borrower_name: "Anna Nowak" }),
      booking({
        id: "b2",
        borrower_name: "Piotr Lis",
        status: "RETURNED",
      }),
    ]);

    renderWithRouter(
      <AssetRentalHistory data={{ itemId: "i1", itemName: "HP EliteBook" }} />,
    );

    expect(useBookingsMock).toHaveBeenCalledWith({
      item_id: "i1",
      when: "upcoming",
      limit: 5,
    });
    expect(screen.getByText("Anna Nowak")).toBeInTheDocument();
    expect(screen.getByText("Piotr Lis")).toBeInTheDocument();
  });

  it("opens the full list narrowed to the asset", () => {
    answer([booking()]);

    renderWithRouter(
      <AssetRentalHistory data={{ itemId: "i1", itemName: "HP EliteBook" }} />,
    );

    expect(
      screen
        .getAllByRole("link")
        .find(
          (link) =>
            link.getAttribute("href") === "/rentals/bookings?item_id=i1",
        ),
    ).toBeDefined();
  });

  it("lists the next booking first and caps the card at five", () => {
    // The upcoming read answers soonest first; six of them still leave the
    // next pickup at the top, and no past booking pushes it off the card.
    const upcoming = Array.from({ length: 6 }, (_, index) =>
      booking({ id: `b${index + 1}`, summary: `Booking ${index + 1}` }),
    );
    answer([
      ...upcoming,
      booking({ id: "old", status: "RETURNED", summary: "Long ago" }),
    ]);

    renderWithRouter(
      <AssetRentalHistory data={{ itemId: "i1", itemName: "HP EliteBook" }} />,
    );

    expect(bookingLinks().map((link) => link.getAttribute("href"))).toEqual([
      "/rentals/bookings/b1",
      "/rentals/bookings/b2",
      "/rentals/bookings/b3",
      "/rentals/bookings/b4",
      "/rentals/bookings/b5",
    ]);
    expect(screen.queryByText("Long ago")).not.toBeInTheDocument();
  });

  it("fills the card with the latest past bookings after the upcoming ones", () => {
    answer([
      booking({ id: "next", summary: "Next pickup" }),
      booking({ id: "last", status: "RETURNED", summary: "Last loan" }),
    ]);

    renderWithRouter(
      <AssetRentalHistory data={{ itemId: "i1", itemName: "HP EliteBook" }} />,
    );

    expect(bookingLinks().map((link) => link.getAttribute("href"))).toEqual([
      "/rentals/bookings/next",
      "/rentals/bookings/last",
    ]);
  });

  it("lists a handed-out loan apart from the reservations, not as upcoming", () => {
    answer([
      booking({
        id: "out",
        status: "PICKED_UP",
        is_late: true,
        late_minutes: 16,
        summary: "On loan now",
      }),
      booking({ id: "next", summary: "Next pickup" }),
    ]);

    renderWithRouter(
      <AssetRentalHistory data={{ itemId: "i1", itemName: "HP EliteBook" }} />,
    );

    expect(bookingLinksIn("In progress")).toEqual(["/rentals/bookings/out"]);
    expect(bookingLinksIn("Upcoming")).toEqual(["/rentals/bookings/next"]);
    expect(screen.getByText("16 minutes late")).toBeInTheDocument();
  });

  it("offers a retry when the read fails", async () => {
    const refetch = vi.fn();
    useBookingsMock.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("boom"),
      refetch,
    });

    renderWithRouter(
      <AssetRentalHistory data={{ itemId: "i1", itemName: "HP EliteBook" }} />,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));
    // Both reads answer with this one mock, and the retry asks both again.
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it("says it is loading while the answer is on its way", () => {
    useBookingsMock.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    renderWithRouter(
      <AssetRentalHistory data={{ itemId: "i1", itemName: "HP EliteBook" }} />,
    );

    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});
