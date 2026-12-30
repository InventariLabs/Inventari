import React from "react";
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { mockPhoneViewport } from "@/test/viewport";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { ModulesProvider } from "@/contexts/ModulesContext";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";

import TodayPage from "../pages/TodayPage";

const HOUR_MS = 3_600_000;

/** An instant some hours from now, so how soon it is never depends on the clock. */
const hoursFromNow = (hours: number) =>
  new Date(Date.now() + hours * HOUR_MS).toISOString();

function item(id: string, name: string, extra: object = {}) {
  return {
    booking_id: id,
    borrower_name: name,
    what: `Things of ${name}`,
    at: hoursFromNow(2),
    until: hoursFromNow(50),
    late_minutes: 0,
    phone: null,
    pictures: [null],
    units_count: 1,
    money: null,
    ...extra,
  };
}

const money = {
  currency: "EUR",
  due: "200.00",
  paid: false,
  late_fee: null,
  deposit_to_take: null,
  deposit_held: null,
  agreement_confirmed: true,
};

const day = {
  date: "2026-12-23T00:00:00Z",
  pickups_count: 0,
  returns_count: 0,
  late_count: 0,
  late: [],
  pickups: [],
  returns: [],
  in_service: [],
  in_repair: [],
  expired: [],
};

function serve(patch: object) {
  server.use(
    http.get("/api/v1/rentals/today", () =>
      HttpResponse.json({ ...day, ...patch }),
    ),
    // The names of units in service come from the fleet.
    http.get("/api/v1/rentals/assets", () => HttpResponse.json([])),
  );
}

/** The page with the header the shell would draw around it. */
function renderToday() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Shell() {
    const [header, setHeader] = React.useState<PageHeaderData>({});
    return (
      <PageHeaderContext.Provider value={{ data: header, setHeader }}>
        <header>
          <h1>{header.title}</h1>
          {header.statusBadge}
          <p>{header.subtitle}</p>
          {header.actions}
        </header>
        <TodayPage />
      </PageHeaderContext.Provider>
    );
  }
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <MemoryRouter initialEntries={["/rentals"]}>
          <Shell />
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>,
  );
}

/** The card of one client's booking. */
async function cardOf(name: string) {
  const who = await screen.findByText(name);
  return within(who.closest("article") as HTMLElement);
}

beforeEach(() => {
  signInWith(["rentals:read", "rentals:write", "items:read"]);
  withModules("rentals", "equipment", "partners");
});

afterEach(() => {
  signOut();
});

describe("the Today board", () => {
  it("heads the page with the day and its counts", async () => {
    serve({ pickups_count: 3, returns_count: 1, late_count: 2 });
    renderToday();

    expect(
      await screen.findByRole("heading", { name: /23/ }),
    ).toHaveTextContent("Wednesday, December 23");
    expect(screen.getByText("3 pickups · 1 return")).toBeInTheDocument();
    expect(screen.getByText("2 late")).toBeInTheDocument();
  });

  it("says in the header that nothing is late", async () => {
    serve({});
    renderToday();

    expect(
      await screen.findByText("0 pickups · 0 returns · Nothing is late."),
    ).toBeInTheDocument();
  });

  it("opens the application's scanner for whoever may read its items", async () => {
    serve({});
    renderToday();

    expect(await screen.findByRole("link", { name: "Scan" })).toHaveAttribute(
      "href",
      "/inventory/scan",
    );
  });

  it("leaves the scanner out for whoever may not", async () => {
    signInWith(["rentals:read", "rentals:write"]);
    serve({});
    renderToday();

    await screen.findByRole("link", { name: "New booking" });
    expect(
      screen.queryByRole("link", { name: "Scan" }),
    ).not.toBeInTheDocument();
  });

  it("says on a card what is still to settle", async () => {
    serve({
      pickups: [
        item("a", "Anna", {
          money: {
            ...money,
            deposit_to_take: "100.00",
            agreement_confirmed: false,
          },
        }),
      ],
      returns: [
        item("b", "Piotr", {
          money: { ...money, paid: true, deposit_held: "300.00" },
        }),
      ],
    });
    renderToday();

    const out = await cardOf("Anna");
    expect(out.getByText("To pay €200.00")).toBeInTheDocument();
    expect(out.getByText("Deposit: take €100.00")).toBeInTheDocument();
    expect(out.getByText("Agreement not confirmed")).toBeInTheDocument();

    const back = await cardOf("Piotr");
    expect(back.getByText("Paid")).toBeInTheDocument();
    expect(back.getByText("Deposit: give back €300.00")).toBeInTheDocument();
    expect(back.queryByText(/To pay/)).not.toBeInTheDocument();
    expect(back.queryByText("Agreement not confirmed")).not.toBeInTheDocument();
  });

  it("shows no money on a booking without prices", async () => {
    serve({ pickups: [item("a", "Anna")] });
    renderToday();

    const card = await cardOf("Anna");
    expect(
      card.queryByText(/To pay|Paid|Deposit|Agreement/),
    ).not.toBeInTheDocument();
  });

  it("fills only the next pickup's button and says how soon it is", async () => {
    serve({
      pickups: [item("a", "Anna"), item("b", "Marek")],
      returns: [item("c", "Piotr")],
    });
    renderToday();

    const next = await cardOf("Anna");
    expect(next.getByRole("link", { name: /Hand out/ })).toHaveClass(
      "bg-primary-700",
    );
    expect(next.getByText("in 2 hr.")).toBeInTheDocument();
    for (const [name, step] of [
      ["Marek", /Hand out/],
      ["Piotr", /Take back/],
    ] as const) {
      const later = await cardOf(name);
      expect(later.getByRole("link", { name: step })).not.toHaveClass(
        "bg-primary-700",
      );
      expect(later.queryByText(/^in /)).not.toBeInTheDocument();
    }
  });

  it("pictures the things and counts those it has no room for", async () => {
    serve({
      pickups: [
        item("a", "Anna", {
          pictures: ["/uploads/dryer.jpg", null, null],
          units_count: 5,
        }),
      ],
    });
    renderToday();

    const card = await cardOf("Anna");
    expect(card.getByText("+2")).toBeInTheDocument();
    const photo = document.querySelector("img");
    expect(photo).toHaveAttribute("src", "/uploads/dryer.jpg");
  });

  it("puts a late loan above the columns with its fee and a number to ring", async () => {
    serve({
      late_count: 1,
      late: [
        item("a", "Kowalski", {
          late_minutes: 2 * 24 * 60,
          until: hoursFromNow(-48),
          phone: "44 646-12-30",
          money: { ...money, due: "1380.00", late_fee: "950.00" },
        }),
      ],
    });
    renderToday();

    const late = within(await screen.findByRole("region", { name: "Late" }));
    expect(late.getByText("2 days late")).toBeInTheDocument();
    expect(
      late.getByText("€1,380.00, including a late fee of €950.00"),
    ).toBeInTheDocument();
    expect(
      late.getByRole("link", { name: "Call 44 646-12-30" }),
    ).toHaveAttribute("href", "tel:446461230");
    expect(
      late.getByRole("link", { name: "Extend the loan of Things of Kowalski" }),
    ).toBeInTheDocument();
    expect(
      late.getByRole("link", { name: "Take back Things of Kowalski" }),
    ).toHaveClass("bg-primary-700");
  });

  it("offers no call where the client's card has no number", async () => {
    serve({ late_count: 1, late: [item("a", "Kowalski")] });
    renderToday();

    const late = within(await screen.findByRole("region", { name: "Late" }));
    expect(late.queryByRole("link", { name: /Call/ })).not.toBeInTheDocument();
  });

  it("lets a phone call with one word on the button", async () => {
    mockPhoneViewport();
    serve({
      late_count: 1,
      late: [item("a", "Kowalski", { phone: "446461230" })],
    });
    renderToday();

    expect(
      await screen.findByRole("link", { name: "Call 446461230" }),
    ).toHaveTextContent(/^Call$/);
  });

  it("leaves a reader the number to ring and no step to take", async () => {
    signInWith(["rentals:read"]);
    serve({
      late_count: 1,
      late: [item("a", "Kowalski", { phone: "446461230" })],
      pickups: [item("b", "Anna")],
    });
    renderToday();

    expect(
      await screen.findByRole("link", { name: /Call/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Take back|Extend|Hand out/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps a reservation whose window passed, with a way to extend it", async () => {
    serve({ expired: [item("a", "Anna", { until: hoursFromNow(-30) })] });
    renderToday();

    expect(
      await screen.findByRole("heading", {
        name: /^Reservations whose window passed\s*1$/,
      }),
    ).toBeInTheDocument();
    const card = await cardOf("Anna");
    expect(
      card.getByRole("link", { name: "Extend the loan of Things of Anna" }),
    ).toHaveAttribute("href", "/rentals/bookings/a");
  });
});
