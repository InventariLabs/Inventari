import { describe, expect, it } from "vitest";

import type { Booking, Charges } from "../api/rentals";
import { DAY_MS, bookingAxis, lateBar, priceBars } from "../lib/axis";

const ZONE = "Europe/Warsaw";
const at = (iso: string) => Date.parse(iso);
const NOW = at("2026-03-02T12:00:00Z");

type Line = Booking["lines"][number];
type Unit = NonNullable<Line["units"]>[number];
type Period = NonNullable<Charges["lines"][number]["periods"]>[number];

const unit = (id: string, returned_at: string | null = null): Unit => ({
  id,
  item_id: id,
  item_name: id,
  is_out: returned_at === null,
  returned_at,
});

const line = (units: Unit[] = []): Line => ({
  id: "line",
  model: "Heater",
  quantity: 1,
  resolved_count: units.length,
  units,
});

const booking = (over: Partial<Booking>): Booking =>
  ({
    status: "RESERVED",
    starts_at: "2026-03-03T08:00:00Z",
    ends_at: "2026-03-13T08:00:00Z",
    lines: [line()],
    ...over,
  }) as Booking;

const charged = (periods: Period[], amount: string) =>
  ({ periods, amount }) as Charges["lines"][number];

describe("the days a booking is drawn on", () => {
  it("starts today when the pickup is near and ends the day after the return", () => {
    // Two days ahead: the day before the pickup is not today.
    const soon = booking({ starts_at: "2026-03-04T08:00:00Z" });
    const axis = bookingAxis(soon, NOW, ZONE);

    expect(axis.step).toBe(1);
    expect(axis.days[0]).toBe("2026-03-02");
    expect(axis.days.at(-1)).toBe("2026-03-14");
    expect(axis.startMs).toBe(at("2026-03-01T23:00:00Z"));
  });

  it("starts the day before a distant pickup, leaving now out", () => {
    const axis = bookingAxis(
      booking({
        starts_at: "2026-04-10T08:00:00Z",
        ends_at: "2026-04-12T08:00:00Z",
      }),
      NOW,
      ZONE,
    );

    expect(axis.days).toEqual([
      "2026-04-09",
      "2026-04-10",
      "2026-04-11",
      "2026-04-12",
      "2026-04-13",
    ]);
    expect(axis.startMs).toBeGreaterThan(NOW);
  });

  it("counts in weeks once a delay no longer fits by the day", () => {
    const out = booking({
      status: "PICKED_UP",
      starts_at: "2026-01-05T08:00:00Z",
      ends_at: "2026-01-08T08:00:00Z",
      lines: [line([unit("a")])],
    });

    const axis = bookingAxis(out, NOW, ZONE);

    expect(axis.step).toBe(7);
    expect(axis.startMs).toBeLessThan(at(out.starts_at));
    expect(axis.endMs).toBeGreaterThan(NOW);
  });

  it("widens the columns instead of drawing more of them for a year", () => {
    const yearLater = NOW + 366 * DAY_MS;
    const axis = bookingAxis(
      booking({ ends_at: new Date(yearLater).toISOString() }),
      NOW,
      ZONE,
    );

    expect(axis.days.length).toBeLessThanOrEqual(14);
    expect(axis.step % 7).toBe(0);
    expect(axis.endMs).toBeGreaterThan(yearLater);
  });

  it("ends a returned booking at its last return, not at now", () => {
    const axis = bookingAxis(
      booking({
        status: "RETURNED",
        starts_at: "2026-01-05T08:00:00Z",
        ends_at: "2026-01-08T08:00:00Z",
        lines: [line([unit("a", "2026-01-10T08:00:00Z")])],
      }),
      NOW,
      ZONE,
    );

    expect(axis.days.at(-1)).toBe("2026-01-11");
  });
});

describe("the bars of a price", () => {
  const week: Period = { unit: "week", count: 1, price: "500.00" };

  it("draws a week and each day after it apart, with their prices", () => {
    const bars = priceBars(
      booking({}),
      charged(
        [week, { unit: "further_day", count: 3, price: "80.00" }],
        "740.00",
      ),
      1,
    );

    expect(bars.map((bar) => [bar.period, bar.amount])).toEqual([
      ["week", 500],
      ["further_day", 80],
      ["further_day", 80],
      ["further_day", 80],
    ]);
    expect(bars[0].endMs - bars[0].startMs).toBe(7 * DAY_MS);
    expect(bars[3].endMs).toBe(at("2026-03-13T08:00:00Z"));
  });

  it("cuts a week that costs less than its days at the booking's end", () => {
    const five = booking({ ends_at: "2026-03-08T08:00:00Z" });

    const [bar] = priceBars(five, charged([week], "500.00"), 1);

    expect(bar.endMs).toBe(at(five.ends_at));
    expect(bar.amount).toBe(500);
  });

  it("joins the periods shorter than a column", () => {
    const bars = priceBars(
      booking({ ends_at: "2026-04-07T08:00:00Z" }),
      charged(
        [
          { unit: "month", count: 1, price: "900.00" },
          { unit: "further_day", count: 5, price: "30.00" },
        ],
        "1050.00",
      ),
      7,
    );

    expect(bars.map((bar) => [bar.period, bar.count, bar.amount])).toEqual([
      ["month", 1, 900],
      ["further_day", 5, 150],
    ]);
  });

  it("draws a rental counted in days alone, or without a price, as one bar", () => {
    const days = priceBars(
      booking({}),
      charged(
        [
          { unit: "day", count: 1, price: "90.00" },
          { unit: "further_day", count: 2, price: "70.00" },
        ],
        "230.00",
      ),
      1,
    );
    const unpriced = priceBars(booking({}), undefined, 1);

    expect(days).toHaveLength(1);
    expect(days[0].amount).toBe(230);
    expect(unpriced).toHaveLength(1);
    expect(unpriced[0].amount).toBeNull();
  });
});

describe("the stretch past the end", () => {
  const fee = (days: number, per_day = "40.00") => ({
    line_id: "line",
    name: "Heater",
    days,
    per_day,
    amount: String(days * Number(per_day)),
  });
  const late = (units: Unit[], fees: ReturnType<typeof fee>[]) =>
    booking({
      status: "PICKED_UP",
      starts_at: "2026-02-20T08:00:00Z",
      ends_at: "2026-02-27T08:00:00Z",
      lines: [line(units)],
      charges: {
        lines: [],
        days: 7,
        computed_total: "0.00",
        total: "0.00",
        late_fee: { units: fees, days: 0, amount: "0.00" },
        due: "0.00",
        paid: false,
        quote_number: "Q/1",
        agreement_number: "RA/1",
        issued_at: "2026-02-19T08:00:00Z",
        changed_since_confirmation: false,
      },
    });

  it("runs to now while a unit is out and multiplies equal units", () => {
    const body = late([unit("a"), unit("b")], [fee(4), fee(4)]);

    expect(lateBar(body, body.lines[0], NOW)).toEqual({
      startMs: at(body.ends_at),
      endMs: NOW,
      amount: 320,
      each: { days: 4, perDay: 80 },
    });
  });

  it("ends at the latest return and only sums units back on different days", () => {
    const back = [
      unit("a", "2026-02-28T07:00:00Z"),
      unit("b", "2026-03-01T07:00:00Z"),
    ];
    const body = late(back, [fee(1), fee(2)]);

    expect(lateBar(body, body.lines[0], NOW)).toEqual({
      startMs: at(body.ends_at),
      endMs: at("2026-03-01T07:00:00Z"),
      amount: 120,
      each: null,
    });
  });

  it("is drawn without an amount where being late costs nothing", () => {
    const body = late([unit("a")], []);

    expect(lateBar(body, body.lines[0], NOW)?.amount).toBeNull();
  });

  it("is absent for units back in time and for a line nothing was given to", () => {
    const back = late([unit("a", "2026-02-26T08:00:00Z")], []);

    expect(lateBar(back, back.lines[0], NOW)).toBeNull();
    expect(lateBar(back, line(), NOW)).toBeNull();
  });
});
