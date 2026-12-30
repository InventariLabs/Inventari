import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { components } from "@/types/api-generated";
import { signInWith, signOut } from "@/test/auth";
import { buildOrganization } from "@/test/factories/organization";
import { server } from "@/test/mocks/server";
import { renderRouted, screen } from "@/test/utils";

import { BookingAxis } from "../components/BookingAxis";
import { PeriodCard } from "../components/PeriodCard";

type Booking = components["schemas"]["BookingSchema"];

/** Friday to Sunday in Warsaw, over each change of clocks. */
const WEEKENDS = [
  {
    name: "autumn, 49 hours",
    startsAt: "2027-10-29T14:00:00Z", // Friday 16:00
    endsAt: "2027-10-31T15:00:00Z", // Sunday 16:00
    days: "2 days",
  },
  {
    name: "spring an hour over, 48 hours",
    startsAt: "2027-03-26T15:00:00Z", // Friday 16:00
    endsAt: "2027-03-28T15:00:00Z", // Sunday 17:00
    days: "3 days",
  },
];

/** A booking with no price, so the screen counts its days itself. */
const booking = (starts_at: string, ends_at: string) =>
  ({
    id: "33333333-3333-4333-8333-333333333333",
    status: "RESERVED",
    is_late: false,
    starts_at,
    ends_at,
    note: null,
    lines: [],
    charges: null,
  }) as unknown as Booking;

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

describe.each(WEEKENDS)("$name", ({ startsAt, endsAt, days }) => {
  it("the new booking page counts the days the clock shows", async () => {
    renderRouted(
      <PeriodCard
        period={{
          startDate: startsAt.slice(0, 10),
          startTime: "16:00",
          endDate: endsAt.slice(0, 10),
          endTime: "16:00",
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
