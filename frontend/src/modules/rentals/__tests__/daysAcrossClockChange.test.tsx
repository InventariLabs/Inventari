import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { components } from "@/types/api-generated";
import { signInWith, signOut } from "@/test/auth";
import { buildOrganization } from "@/test/factories/organization";
import { server } from "@/test/mocks/server";
import { renderRouted, screen, within } from "@/test/utils";

import { BookingAxis } from "../components/BookingAxis";
import { PeriodCard } from "../components/PeriodCard";
import { addDays } from "../lib/days";

type Booking = components["schemas"]["BookingSchema"];

/** Next year's day Europe changes its clocks, for month "03" or "10". */
function lastSunday(month: string): string {
  const last = `${new Date().getUTCFullYear() + 1}-${month}-31`;
  return addDays(last, -new Date(last).getUTCDay());
}

const autumn = lastSunday("10");
const spring = lastSunday("03");

/** Friday 16:00 to Sunday in Warsaw, over each change of clocks. */
const WEEKENDS = [
  {
    name: "autumn, 49 hours",
    startsAt: `${addDays(autumn, -2)}T14:00:00Z`,
    endsAt: `${autumn}T15:00:00Z`,
    endTime: "16:00",
    days: "2 days",
  },
  {
    name: "spring an hour over, 48 hours",
    startsAt: `${addDays(spring, -2)}T15:00:00Z`,
    endsAt: `${spring}T15:00:00Z`,
    endTime: "17:00",
    days: "3 days",
  },
];

/** A booking with no price, so the screen counts its days itself. */
const booking = (starts_at: string, ends_at: string): Booking => ({
  id: "33333333-3333-4333-8333-333333333333",
  status: "RESERVED",
  is_late: false,
  late_minutes: 0,
  borrower_kind: "external",
  borrower_name: "Anna Nowak",
  starts_at,
  ends_at,
  lines: [],
  created_at: starts_at,
  can_pickup: true,
  can_return: false,
  can_cancel: true,
  can_extend: true,
  returned_count: 0,
  outstanding_count: 0,
  charges: null,
});

beforeEach(() => {
  signInWith(["rentals:read", "rentals:write"]);
  server.use(
    http.get("/api/v1/organizations/my", () =>
      HttpResponse.json(buildOrganization({ timezone: "Europe/Warsaw" })),
    ),
    http.get("/api/v1/rentals/buffer-rules", () => HttpResponse.json([])),
  );
});

afterEach(() => {
  signOut();
});

describe.each(WEEKENDS)("$name", ({ startsAt, endsAt, endTime, days }) => {
  it("the new booking page counts the days the clock shows", async () => {
    renderRouted(
      <PeriodCard
        period={{
          startDate: startsAt.slice(0, 10),
          startTime: "16:00",
          endDate: endsAt.slice(0, 10),
          endTime,
        }}
        startsAt={startsAt}
        endsAt={endsAt}
        onChange={() => {}}
      />,
    );

    expect(await screen.findByText(days)).toBeInTheDocument();
  });

  it("an unpriced booking's page counts them the same way", async () => {
    renderRouted(<BookingAxis booking={booking(startsAt, endsAt)} />);

    expect(await screen.findByText(days)).toBeInTheDocument();
  });
});

describe("the new booking page's day keys", () => {
  it("are named by what they show first, then by the whole date", () => {
    renderRouted(
      <PeriodCard
        period={{
          startDate: addDays(autumn, -2),
          startTime: "16:00",
          endDate: autumn,
          endTime: "16:00",
        }}
        startsAt={`${addDays(autumn, -2)}T14:00:00Z`}
        endsAt={`${autumn}T15:00:00Z`}
        onChange={() => {}}
      />,
    );

    const keys = within(screen.getByRole("group")).getAllByRole("button");
    for (const key of keys) {
      const [weekday, day, whole] = [...key.children].map(
        (part) => part.textContent,
      );
      expect(key).not.toHaveAttribute("aria-label");
      expect(key).toHaveAccessibleName(
        new RegExp(`^${weekday}\\s*${day}\\s*\\S.*${day}`),
      );
      expect(whole).toContain(day);
    }
  });
});
