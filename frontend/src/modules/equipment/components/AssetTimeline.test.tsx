import { act, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import i18next from "i18next";
import { http, HttpResponse } from "msw";
import { AssetTimeline } from "./AssetTimeline";
import { useAssetTimeline } from "@/modules/equipment/hooks/useEquipment";
import { render } from "@/test/utils";
import { server } from "@/test/mocks/server";
import type { AssetTimelineEvent } from "@/modules/equipment/api/equipment_timeline";
import { buildItem } from "@/test/factories/item";

vi.mock("@/modules/equipment/hooks/useEquipment", () => ({
  useAssetTimeline: vi.fn(),
}));

const useAssetTimelineMock = vi.mocked(useAssetTimeline);

const item = buildItem({
  id: "item-1",
  name: "Laptop",
  created_at: "2026-08-01T10:00:00Z",
  brand: "Dell",
  metadata: {},
});

let seq = 0;

/** A server event, with the bookkeeping the endpoint fills in. */
function event(
  overrides: Partial<AssetTimelineEvent> & Pick<AssetTimelineEvent, "kind">,
): AssetTimelineEvent {
  seq += 1;
  return {
    id: `row-${seq}`,
    date: `2026-08-0${(seq % 8) + 1}T09:00:00Z`,
    ...overrides,
  };
}

/** A read in the shape the hook returns, defaulting to a quiet success. */
function read(overrides: Record<string, unknown> = {}) {
  return {
    data: [] as AssetTimelineEvent[],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    ...overrides,
  } as unknown as ReturnType<typeof useAssetTimeline>;
}

/**
 * The timeline reads one server-assembled feed that already carries the
 * asset's creation and is already ordered — nothing is appended around it.
 * These tests fail on any of: the feed not being the source, a status
 * change not rendering, a same-day repair sinking below older events, and
 * the handover losing the name of who actually did what.
 */
describe("AssetTimeline", () => {
  it("says the timeline could not be read", async () => {
    useAssetTimelineMock.mockReturnValue(
      read({ isError: true, error: new Error("boom") }),
    );

    render(<AssetTimeline item={item} />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /try again/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No history yet")).not.toBeInTheDocument();
  });

  it("says so when the feed carries no events", () => {
    useAssetTimelineMock.mockReturnValue(read());

    render(<AssetTimeline item={item} />);

    expect(screen.getByText("No history yet")).toBeInTheDocument();
  });

  it("renders the created entry the feed opens with", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [event({ kind: "created", date: "2026-08-01T10:00:00Z" })],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(screen.getByText("Asset created")).toBeInTheDocument();
    expect(screen.getByText("Dell")).toBeInTheDocument();
    expect(screen.queryByText("No history yet")).not.toBeInTheDocument();
  });

  it("names the file on what an import wrote, the creation included", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({ kind: "created", changes: { import_file: "laptops.csv" } }),
          event({
            kind: "record_changed",
            action: "UPDATED",
            changes: {
              old: { brand: "Dell" },
              new: { brand: "Lenovo" },
              import_file: "monday.csv",
            },
          }),
        ],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(screen.getByText("Import from laptops.csv")).toBeInTheDocument();
    expect(screen.getByText("Import from monday.csv")).toBeInTheDocument();
    expect(screen.queryByText("Asset created")).not.toBeInTheDocument();
  });

  it("shows status changes, including a retirement and its reversal", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "status_changed",
            old_status: "AVAILABLE",
            new_status: "RETIRED",
            date: "2026-08-02T09:00:00Z",
          }),
          event({
            kind: "status_changed",
            old_status: "RETIRED",
            new_status: "AVAILABLE",
            date: "2026-08-03T09:00:00Z",
          }),
        ],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(screen.getAllByText("Status changed")).toHaveLength(2);
    expect(screen.getByText("Retired → Available")).toBeInTheDocument();
    expect(screen.getByText("Available → Retired")).toBeInTheDocument();
  });

  // A problem reported in an attestation lived on the campaign's response
  // alone; the asset it was about said nothing.
  it("shows a problem the holder reported in an attestation", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "attestation_disputed",
            holder_name: "Ava Brennan",
            title: "Autumn equipment check",
            condition: "DAMAGED",
            notes: "Cracked screen",
            date: "2026-10-20T09:00:00Z",
          }),
        ],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(
      screen.getByText("Problem reported by Ava Brennan"),
    ).toBeInTheDocument();
    expect(screen.getByText("Autumn equipment check")).toBeInTheDocument();
    expect(screen.getByText("Cracked screen")).toBeInTheDocument();
  });

  it("skips a kind it cannot name instead of calling it a status change", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({ kind: "created" }),
          event({
            kind: "relabelled" as AssetTimelineEvent["kind"],
            old_status: "AVAILABLE",
            new_status: "RETIRED",
          }),
        ],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(screen.getByText("Asset created")).toBeInTheDocument();
    expect(screen.queryByText("Status changed")).not.toBeInTheDocument();
    expect(screen.queryByText("Available → Retired")).not.toBeInTheDocument();
  });

  it("names both people when someone else checked the return off", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "checkout",
            holder_name: "Anna Nowak",
            holder_email: "anna@example.com",
            issued_by_name: "Admin",
            date: "2026-08-01T10:00:00Z",
          }),
          event({
            kind: "checkin",
            holder_name: "Anna Nowak",
            operator_name: "QA Admin",
            condition: "NEEDS_REPAIR",
            date: "2026-08-05T10:00:00Z",
          }),
        ],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(screen.getByText("Checked out to Anna Nowak")).toBeInTheDocument();
    expect(screen.getByText("Issued by: Admin")).toBeInTheDocument();
    expect(
      screen.getByText("Returned from Anna Nowak by QA Admin"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Returned for/)).not.toBeInTheDocument();
  });

  it("says in Polish that the asset came back from the holder", async () => {
    // The holder returned the asset; the administrator only recorded it.
    // "W imieniu" would say the administrator acted for her, not that the
    // asset came back from her.
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "checkin",
            holder_name: "Anna Nowak",
            operator_name: "Jan Kowalski",
          }),
        ],
      }),
    );
    await act(() => i18next.changeLanguage("pl"));

    try {
      render(<AssetTimeline item={item} />);

      expect(
        screen.getByText("Przyjęto od Anna Nowak — przyjął Jan Kowalski"),
      ).toBeInTheDocument();
      expect(screen.queryByText(/w imieniu/)).not.toBeInTheDocument();
    } finally {
      await act(() => i18next.changeLanguage("en"));
    }
  });

  it("says a deployment was placed in a location, never handed to a person", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "checkout",
            holder_name: "Server Rack A",
            holder_kind: "location",
            issued_by_name: "Admin",
            date: "2026-08-01T10:00:00Z",
          }),
          event({
            kind: "checkin",
            holder_name: "Server Rack A",
            holder_kind: "location",
            operator_name: "QA Admin",
            date: "2026-08-05T10:00:00Z",
          }),
        ],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(
      screen.getByText("Checked out to Server Rack A"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Returned from Server Rack A by QA Admin"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Returned for/)).not.toBeInTheDocument();
  });

  it("credits the holder alone when they returned it themselves", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "checkin",
            holder_name: "Anna Nowak",
            operator_name: "Anna Nowak",
          }),
        ],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(screen.getByText("Returned by Anna Nowak")).toBeInTheDocument();
    expect(
      screen.queryByText("Returned from Anna Nowak by Anna Nowak"),
    ).not.toBeInTheDocument();
  });

  it("claims nobody when the operator account is unknown", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "checkin",
            holder_name: "Anna Nowak",
            operator_name: null,
          }),
        ],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(screen.getByText("Returned")).toBeInTheDocument();
  });

  it("keeps what a repair cost on the timeline", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "maintenance",
            maintenance_type: "REPAIR",
            title: "Hinge",
            cost: "120.50",
            currency: "PLN",
          }),
        ],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(screen.getByText("Repair: Hinge")).toBeInTheDocument();
    expect(screen.getByText(/120[.,]50/)).toBeInTheDocument();
  });

  it("reads a bare maintenance day as the whole day it names", () => {
    // The feed arrives ordered: a repair entered today stands above the
    // asset's creation even though a date-only value has no moment in it.
    // Read as midnight it would sink below everything timestamped — the
    // ordering belongs to whoever keeps the day as a day.
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "maintenance",
            maintenance_type: "REPAIR",
            title: "Today",
            date: "2026-09-06",
          }),
          event({ kind: "created", date: "2026-08-01T10:00:00Z" }),
        ],
      }),
    );

    const { container } = render(<AssetTimeline item={item} />);

    const list = container.firstElementChild as HTMLElement;
    const entries = within(list).getAllByText(/Repair: Today|Asset created/);
    expect(entries).toHaveLength(2);
    expect(entries[0].textContent).toContain("Repair: Today");
    expect(
      entries[0].compareDocumentPosition(entries[1]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("reads the expected return day on the organization's clock", async () => {
    // The checkout stored "2026-09-30T00:00:00Z" — UTC midnight. A reader
    // in Los Angeles must not see 09/29 off it; the timeline reads the
    // organization's clock, like every other read of this day.
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "checkout",
            holder_name: "Anna Nowak",
            expected_return_at: "2026-09-30T00:00:00Z",
            date: "2026-09-01T10:00:00Z",
          }),
        ],
      }),
    );
    server.use(
      http.get("/api/v1/organizations/my", () =>
        HttpResponse.json({ timezone: "UTC" }),
      ),
    );

    const original = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      render(<AssetTimeline item={item} />);

      expect(
        await screen.findByText(/Expected return: Sep 30, 2026/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Sep 29, 2026/)).not.toBeInTheDocument();
    } finally {
      process.env.TZ = original;
    }
  });

  it("marks a hand-out to a place with a place, not with a person", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "checkout",
            holder_kind: "location",
            holder_name: "Server Room",
          }),
        ],
      }),
    );

    const { container } = render(<AssetTimeline item={item} />);

    expect(container.querySelector(".lucide-map-pin")).not.toBeNull();
    expect(container.querySelector(".lucide-user")).toBeNull();
  });

  it("says what an edit of the record changed, a field to a line", () => {
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "record_changed",
            action: "UPDATED",
            changes: {
              old: {
                serial_number: "SN-1",
                meta_data: { equipment: { warranty_until: "2020-01-31" } },
              },
              new: {
                serial_number: "SN-2",
                meta_data: { equipment: { warranty_until: null } },
              },
            },
          }),
        ],
      }),
    );

    render(<AssetTimeline item={item} />);

    expect(screen.getByText("Updated")).toBeInTheDocument();
    expect(screen.getByText(/SN-1 → SN-2/)).toBeInTheDocument();
    expect(screen.getByText(/Jan 31, 2020 → —/)).toBeInTheDocument();
  });

  it("names the places a move went between", async () => {
    const from = "11111111-1111-4111-8111-111111111111";
    const to = "22222222-2222-4222-8222-222222222222";
    useAssetTimelineMock.mockReturnValue(
      read({
        data: [
          event({
            kind: "record_changed",
            action: "MOVED",
            changes: { from, to },
          }),
        ],
      }),
    );
    server.use(
      http.get("/api/v1/locations", () =>
        HttpResponse.json({
          items: [
            { id: from, name: "Front desk" },
            { id: to, name: "Server room" },
          ],
          total: 2,
        }),
      ),
    );

    render(<AssetTimeline item={item} />);

    expect(screen.getByText("Moved")).toBeInTheDocument();
    expect(
      await screen.findByText("Front desk → Server room"),
    ).toBeInTheDocument();
  });
});
