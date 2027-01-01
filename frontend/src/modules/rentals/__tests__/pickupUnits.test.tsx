import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { withModules } from "@/test/moduleList";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";

import PickupPage from "../pages/PickupPage";

const HOUR = 3_600_000;
const fromNow = (hours: number) =>
  new Date(Date.now() + hours * HOUR).toISOString();

const MODEL = "Projektor 4K";
const line = {
  id: "line-1",
  item_id: null,
  item_name: null,
  model: MODEL,
  quantity: 1,
  resolved_count: 0,
  units: [],
};
const specific = {
  ...line,
  item_id: "unit-1",
  item_name: MODEL,
  item_serial_number: "SN-1000",
  model: null,
};
const unit = (id: string, serial: string, barcode: string | null = null) => ({
  id,
  name: MODEL,
  model: MODEL,
  category_id: null,
  category_name: null,
  status: "AVAILABLE",
  serial_number: serial,
  asset_tag: null,
  label_code: null,
  barcode,
});
const first = unit("unit-1", "SN-1000");
const second = unit("unit-2", "SN-1001");

type Bar = {
  kind: string;
  label?: string;
  starts_at: string;
  ends_at: string;
  booking_id?: string | null;
};

function show({
  lines = [line],
  units = [first, second],
  bars = {},
  startsAt = fromNow(-1),
}: {
  lines?: object[];
  units?: ReturnType<typeof unit>[];
  bars?: Record<string, Bar[]>;
  startsAt?: string;
}) {
  server.use(
    http.get("/api/v1/rentals/bookings/:id", () =>
      HttpResponse.json({
        id: "booking-1",
        status: "RESERVED",
        borrower_kind: "external",
        borrower_name: "Jan Wiśniewski",
        starts_at: startsAt,
        ends_at: fromNow(72),
        lines,
        can_pickup: true,
      }),
    ),
    http.get("/api/v1/rentals/calendar", ({ request }) => {
      const query = new URL(request.url).searchParams;
      const asked = query.get("starts_at") ?? "";
      return HttpResponse.json({
        starts_at: asked,
        ends_at: query.get("ends_at"),
        groups: [
          {
            model: MODEL,
            total_units: units.length,
            service_units: 0,
            any_unit: [],
            units: units.map((entry) => ({
              item_id: entry.id,
              name: entry.name,
              serial_number: entry.serial_number,
              status: entry.status,
              // The server draws nothing that ends before the asked start.
              bars: (bars[entry.id] ?? []).filter((bar) => bar.ends_at > asked),
            })),
          },
        ],
      });
    }),
    http.get("/api/v1/rentals/assets", () => HttpResponse.json(units)),
    http.get("/api/v1/rentals/kits", () =>
      HttpResponse.json([
        { id: "kit-1", name: "Loan kit", code: "KIT-1", member_count: 1 },
      ]),
    ),
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ModulesProvider>
        <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
          <MemoryRouter initialEntries={["/rentals/bookings/booking-1/pickup"]}>
            <Routes>
              <Route
                path="/rentals/bookings/:id/pickup"
                element={<PickupPage />}
              />
            </Routes>
          </MemoryRouter>
        </PageHeaderContext.Provider>
      </ModulesProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

const scan = async (user: ReturnType<typeof userEvent.setup>, code: string) =>
  user.type(await screen.findByLabelText("Scan"), `${code}{Enter}`);

const held = (kind: string, from: number, to: number, label = ""): Bar => ({
  kind,
  label,
  starts_at: fromNow(from),
  ends_at: fromNow(to),
  booking_id: null,
});

beforeEach(() => {
  signInWith(["rentals:read", "rentals:write"]);
  withModules("rentals", "equipment");
});
afterEach(() => signOut());

describe("a code scanned at the hand-out", () => {
  it("is refused when it is only part of a serial number", async () => {
    const user = show({});
    await scan(user, "SN-100");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "No unit matches that code.",
    );
    expect(screen.getByText("To hand out · 0 of 1")).toBeInTheDocument();
  });

  it("takes the unit whatever the case it is typed in", async () => {
    const user = show({});
    await scan(user, "sn-1001");
    expect(await screen.findByRole("status")).toHaveTextContent("SN-1001");
    expect(screen.getByText("To hand out · 1 of 1")).toBeInTheDocument();
  });

  it("takes no unit when several carry it, even with one of them free", async () => {
    const user = show({
      units: [
        unit("unit-1", "SN-1000", "5901234123457"),
        unit("unit-2", "SN-1001", "5901234123457"),
      ],
      bars: { "unit-1": [held("out", -5, 90, "Anna")] },
    });
    await scan(user, "5901234123457");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Several units carry this code.",
    );
    expect(screen.getByText("To hand out · 0 of 1")).toBeInTheDocument();
  });

  it("names the held unit of a kit and takes nothing", async () => {
    const user = show({
      lines: [
        { ...specific, kit_id: "kit-1", kit_name: "Loan kit" },
        { ...line, id: "line-2", kit_id: "kit-1", kit_name: "Loan kit" },
      ],
      bars: { "unit-1": [held("out", -5, 90, "Anna")] },
    });
    await screen.findByText("Not free: Anna");
    await scan(user, "KIT-1");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Projektor 4K · SN-1000 is not free until this booking ends: Anna.",
    );
    expect(screen.getByText("To hand out · 0 of 2")).toBeInTheDocument();
  });

  it.each(["kits", "assets"])(
    "does not call a kit unknown or short when the %s fail to load",
    async (list) => {
      const user = show({
        lines: [{ ...line, kit_id: "kit-1", kit_name: "Loan kit" }],
      });
      server.use(
        http.get(`/api/v1/rentals/${list}`, () =>
          HttpResponse.json({ detail: "down" }, { status: 500 }),
        ),
      );
      await screen.findByRole("alert");
      await scan(user, "KIT-1");
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Some choices could not be loaded. Try again.",
      );
    },
  );
});

describe("a unit that is not free", () => {
  it("is marked on a specific line before anything is pressed", async () => {
    show({
      lines: [specific],
      bars: { "unit-1": [held("out", -5, 90, "Anna")] },
    });
    expect(await screen.findByText("Not free: Anna")).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: /SN-1000 \(not free: Anna\)/ }),
    ).toBeDisabled();
  });

  it("is said when it leaves an any-unit line with none", async () => {
    show({
      bars: {
        "unit-1": [held("out", -5, 90, "Anna")],
        "unit-2": [held("maintenance", -1, 90)],
      },
    });
    expect(
      await screen.findByText("No unit is left that is free until the return."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", {
        name: /SN-1001 \(not free: In repair, no return date\)/,
      }),
    ).toBeDisabled();
  });

  it("is an overdue loan even where this device's clock runs ahead", async () => {
    show({
      startsAt: fromNow(24),
      lines: [specific],
      bars: { "unit-1": [held("late", -50, -0.1, "Anna")] },
    });
    expect(await screen.findByText("Not free: Anna")).toBeInTheDocument();
  });

  it("is not one whose service ended before now", async () => {
    show({
      startsAt: fromNow(24),
      bars: { "unit-1": [held("block", -50, -2)] },
    });
    const select = await screen.findByLabelText("Choose Projektor 4K");
    await waitFor(() =>
      expect(
        within(select).getByRole("option", { name: "Projektor 4K · SN-1000" }),
      ).toBeEnabled(),
    );
  });

  it("is dropped from the hand-out the server refused", async () => {
    server.use(
      http.post("/api/v1/rentals/bookings/:id/pickup", () =>
        HttpResponse.json(
          {
            detail: {
              code: "RENTAL_PICKUP_ASSET_TAKEN",
              message: "taken",
              units: [
                {
                  item_id: "unit-1",
                  item_name: MODEL,
                  item_serial_number: "SN-1000",
                  reasons: [{ kind: "reserved", label: "Anna" }],
                },
              ],
            },
          },
          { status: 409 },
        ),
      ),
    );
    const user = show({});
    await scan(user, "SN-1000");
    await user.click(
      await screen.findByRole("button", { name: "Confirm the hand-out" }),
    );
    expect(await screen.findByText(/is taken: Anna/)).toBeInTheDocument();
    expect(screen.getByText("To hand out · 0 of 1")).toBeInTheDocument();
  });
});

describe("the hand-out page", () => {
  it("says a hand-out before the start is early, and only then", async () => {
    show({ startsAt: fromNow(24 * 7) });
    expect(
      await screen.findByText(/^Early hand-out: the booking starts on /),
    ).toBeInTheDocument();
  });

  it("says nothing of the start once it has passed", async () => {
    show({});
    await screen.findByText("To hand out · 0 of 1");
    expect(screen.queryByText(/Early hand-out/)).not.toBeInTheDocument();
  });

  it("keeps the serial number and a retry when the unit list fails", async () => {
    const user = show({ lines: [specific] });
    let down = true;
    server.use(
      http.get("/api/v1/rentals/assets", () =>
        down
          ? HttpResponse.json({ detail: "down" }, { status: 500 })
          : HttpResponse.json([first, second]),
      ),
    );
    expect(
      await screen.findByText("Projektor 4K · SN-1000", { selector: "span" }),
    ).toBeInTheDocument();
    await screen.findByRole("alert");
    await scan(user, "SN-1000");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Some choices could not be loaded.",
    );
    down = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
    await scan(user, "SN-1000");
    expect(await screen.findByText("To hand out · 1 of 1")).toBeInTheDocument();
  });
});
