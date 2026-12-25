import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { useMemo, useState } from "react";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { act, renderRouted, screen, waitFor, within } from "@/test/utils";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { onePage } from "@/test/mocks/page";
import { useShellBack } from "@/hooks/useShellBack";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import i18n from "@/i18n/config";
import type { PutawayOccupancyOverview } from "@/modules/warehouse/api/putaway";
import {
  containerNode,
  entry,
  floor,
  overviewCell,
  shelfNode,
  shelfRead,
  stockRowsMatching,
} from "@/test/factories/occupancy";
import OccupancyPage from "./OccupancyPage";

/** Drive `useMediaQuery`: the map is for a desktop, a phone gets the tree. */
function setWide(wide: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: wide,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

/** The app around the page: its address, its header and the browser's Back. */
function Shell() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const shellBack = useShellBack("/warehouse", "/launcher");
  const [data, setHeader] = useState<PageHeaderData>({});
  const header = useMemo(() => ({ data, setHeader }), [data]);
  return (
    <PageHeaderContext.Provider value={header}>
      <output data-testid="at">{pathname + search}</output>
      <button onClick={() => navigate(-1)}>Browser back</button>
      <button onClick={shellBack}>Shell back</button>
      <PageHeader {...data} />
      <Routes>
        <Route
          path="/warehouse/occupancy/:locationId?"
          element={<OccupancyPage />}
        />
        <Route path="*" element={<p>Elsewhere</p>} />
      </Routes>
    </PageHeaderContext.Provider>
  );
}

const renderPage = (address = "/warehouse/occupancy") =>
  renderRouted(<Shell />, { address });

/**
 * The floor's overview, each shelf's own read and the stock list's search,
 * answered from the shelves the factory built.
 */
function serve(overview: PutawayOccupancyOverview = floor) {
  const reads = vi.fn();
  const shelfReads = vi.fn();
  const searches = vi.fn();
  server.use(
    http.get("/api/v1/warehouse/putaway/occupancy", () => {
      reads();
      return HttpResponse.json(overview);
    }),
    http.get("/api/v1/warehouse/putaway/occupancy/:id", ({ params }) => {
      shelfReads(params.id);
      return HttpResponse.json(shelfRead(String(params.id)));
    }),
    http.get("/api/v1/stock-quants", ({ request }) => {
      const search = new URL(request.url).searchParams.get("search") ?? "";
      searches(search);
      return HttpResponse.json(stockRowsMatching(search));
    }),
  );
  return Object.assign(reads, { shelfReads, searches });
}

beforeEach(() => {
  signInWith(["warehouse:read", "warehouse:write", "locations:write"]);
  setWide(true);
});

afterEach(() => {
  signOut();
});

const strip = () =>
  screen.queryByText("With a limit")?.parentElement?.parentElement
    ?.parentElement;

/** The figures at the top, as label and value; a phone's level has none. */
const figures = () =>
  [...(strip()?.children ?? [])].map((cell) =>
    [...cell.querySelectorAll("span")].map((span) => span.textContent),
  );

const rowOf = (name: string) => screen.getByText(name).closest("tr")!;
const findRow = async (name: string) =>
  (await screen.findByText(name)).closest("tr")!;

describe("OccupancyPage — the tree", () => {
  it("reads the whole floor with one request and shows a bar and a number per limited shelf", async () => {
    const reads = serve();
    renderPage();

    await screen.findByText("Fridge A");
    expect(reads).toHaveBeenCalledTimes(1);
    // 26 of 50 kg: a bar, and always the number beside it.
    expect(
      within(rowOf("Fridge A")).getByRole("meter", { name: "Fridge A" }),
    ).toHaveAttribute("aria-valuenow", "52");
    expect(within(rowOf("Fridge A")).getByText("52%")).toBeInTheDocument();
    // Over the limit: the bar is full, the number says how far over.
    expect(
      within(rowOf("Fridge C")).getByRole("meter", { name: "Fridge C" }),
    ).toHaveAttribute("aria-valuenow", "100");
    expect(within(rowOf("Fridge C")).getByText("120%")).toBeInTheDocument();
  });

  it("draws no bar for a shelf without a limit and says so; an empty one says empty", async () => {
    serve();
    renderPage();

    await screen.findByText("Rack 1");
    const rack = within(rowOf("Rack 1"));
    expect(rack.queryByRole("meter")).not.toBeInTheDocument();
    expect(rack.getByText("No limit")).toBeInTheDocument();
    // Nothing on it is counted, so there is no rest to speak of.
    expect(
      rack.queryByText("Unlimited products are not counted"),
    ).not.toBeInTheDocument();
    expect(rack.getByText(/30\s*kg · Flour|30 kg · Flour/)).toBeInTheDocument();
    const empty = within(rowOf("Fridge D"));
    expect(empty.queryByRole("meter")).not.toBeInTheDocument();
    expect(empty.getAllByText("Empty").length).toBeGreaterThan(0);
  });

  it("summarises a zone and averages over its limited shelves only", async () => {
    serve();
    renderPage();

    await screen.findByText("Cold");
    const zone = within(rowOf("Cold"));
    expect(
      zone.getByText("83% avg., over the limit counts as 100%"),
    ).toBeInTheDocument();
    expect(
      zone.getByText(
        "4 locations · 3 with a limit · 1 full · 1 over the limit · 1 empty",
      ),
    ).toBeInTheDocument();
    // A zone with nothing limited has no average to show.
    expect(within(rowOf("Dry")).queryByText(/avg\./)).not.toBeInTheDocument();
  });

  it("says once that an empty location is empty", async () => {
    serve();
    renderPage();

    await screen.findByText("Fridge D");
    expect(within(rowOf("Fridge D")).getAllByText("Empty")).toHaveLength(1);
  });

  it("shows on a parent the goods standing directly on it", async () => {
    const nodes = floor.nodes.map((node) =>
      node.name === "Cold"
        ? {
            ...node,
            cell: overviewCell("Cold", "Cold", [
              entry("Salt", "3", null, "kg"),
            ]),
          }
        : node,
    );
    serve({ ...floor, nodes });
    renderPage();

    await screen.findByText("Cold");
    expect(
      within(rowOf("Cold")).getByText(/^here: 3 kg · Salt · 4 locations/),
    ).toBeInTheDocument();
  });

  it("shows the counters from the server's totals", async () => {
    serve();
    renderPage();

    await screen.findByText("Fridge A");
    expect(figures()).toEqual([
      ["Locations", "5"],
      ["With a limit", "3"],
      ["Full or nearly", "1"],
      ["Over the limit", "1"],
      ["Empty", "1"],
    ]);
    expect(document.querySelector("dl")).toBeNull();
    const cells = strip()!.children;
    expect(cells[2].querySelector(".text-on-warning")).toHaveTextContent("1");
    expect(cells[3].querySelector(".text-on-danger")).toHaveTextContent("1");
  });

  it("says what a fill leaves out where some products have no limit", async () => {
    serve();
    renderPage();

    await screen.findByText("Fridge B");
    // 12 of 40 Gouda, beside butter nobody limited.
    expect(
      within(rowOf("Fridge B")).getByText("Unlimited products are not counted"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("Unlimited products are not counted"),
    ).toHaveLength(1);
  });

  it("shows the whole tree on the address of one level, under its own title", async () => {
    serve();
    renderPage("/warehouse/occupancy/Cold");

    await screen.findByText("Rack 1");
    expect(rowOf("Main")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Occupancy" }),
    ).toBeInTheDocument();
  });

  it("folds a zone away", async () => {
    const user = userEvent.setup();
    serve();
    renderPage();

    await screen.findByText("Fridge A");
    await user.click(screen.getByRole("button", { name: "Collapse Cold" }));
    expect(screen.queryByText("Fridge A")).not.toBeInTheDocument();
    expect(screen.getByText("Rack 1")).toBeInTheDocument();
  });

  it("lists each product's share when a mixed shelf is opened", async () => {
    const user = userEvent.setup();
    const reads = serve();
    renderPage();

    await screen.findByText("Fridge B");
    expect(screen.queryByText("Butter")).not.toBeInTheDocument();
    // The floor's answer counts the shelf's products; the shelf is read on
    // its own when the reader opens it, and only then.
    expect(reads.shelfReads).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Expand Fridge B" }));
    expect(await screen.findByText("Butter")).toBeInTheDocument();
    expect(screen.getByText("30% of its limit")).toBeInTheDocument();
    expect(reads.shelfReads.mock.calls).toEqual([["Fridge B"]]);
  });

  it("names the products of a shelf it does not list", async () => {
    serve({
      nodes: [
        containerNode("Hall", null, 0, {
          shelves: 1,
          with_limit: 0,
          full: 0,
          over: 0,
          empty: 0,
          average_fill: null,
        }),
        shelfNode("Bin", "Hall", 1, 0, [
          entry("Salt", "7", null),
          entry("Rice", "3", null),
          entry("Oats", "2", null),
        ]),
      ],
      totals: floor.totals,
    });
    renderPage();

    await screen.findByText("Bin");
    expect(within(rowOf("Bin")).getByText("3 products")).toBeInTheDocument();
  });

  it("filters to the shelves over their limit and keeps the way to them", async () => {
    const user = userEvent.setup();
    serve();
    renderPage();

    await screen.findByText("Fridge A");
    await user.click(screen.getByRole("tab", { name: "Over the limit" }));
    expect(screen.getByText("Fridge C")).toBeInTheDocument();
    expect(screen.getByText("Cold")).toBeInTheDocument();
    expect(screen.queryByText("Fridge A")).not.toBeInTheDocument();
    expect(screen.queryByText("Rack 1")).not.toBeInTheDocument();
  });

  it("finds where a product lies, with its quantity, and hides the rest", async () => {
    const user = userEvent.setup();
    serve();
    renderPage();

    await screen.findByText("Fridge A");
    await user.type(
      screen.getByPlaceholderText("Where is… product name or code"),
      "gouda",
    );
    await waitFor(() =>
      expect(screen.queryByText("Fridge A")).not.toBeInTheDocument(),
    );
    expect(within(rowOf("Fridge B")).getByText("12 pcs.")).toBeInTheDocument();
    expect(within(rowOf("Fridge C")).getByText("48 pcs.")).toBeInTheDocument();
  });

  it("writes a searched product's quantity and unit in the reader's language", async () => {
    await act(() => i18n.changeLanguage("pl"));
    try {
      const user = userEvent.setup();
      serve();
      renderPage();

      await screen.findByText("Fridge A");
      await user.type(
        screen.getByPlaceholderText("Gdzie leży… nazwa lub kod produktu"),
        "gouda",
      );
      await waitFor(() =>
        expect(screen.queryByText("Fridge A")).not.toBeInTheDocument(),
      );
      expect(
        within(await findRow("Fridge B")).getByText("12 szt."),
      ).toBeInTheDocument();
      expect(
        within(await findRow("Fridge C")).getByText("48 szt."),
      ).toBeInTheDocument();
      expect(screen.queryByText(/pcs/)).not.toBeInTheDocument();

      // The products listed under an opened shelf take the same route.
      await user.click(screen.getByRole("button", { name: "Rozwiń Fridge B" }));
      expect(await screen.findByText("12 z 40 szt.")).toBeInTheDocument();
      expect(screen.getByText("14 szt.")).toBeInTheDocument();
      expect(screen.queryByText(/pcs/)).not.toBeInTheDocument();
    } finally {
      await act(() => i18n.changeLanguage("en"));
    }
  });

  it("shows the matching shelves of a folded zone while a search runs", async () => {
    const user = userEvent.setup();
    serve();
    renderPage();

    await screen.findByText("Fridge A");
    await user.click(screen.getByRole("button", { name: "Collapse Cold" }));
    expect(screen.queryByText("Fridge B")).not.toBeInTheDocument();
    await user.type(
      screen.getByPlaceholderText("Where is… product name or code"),
      "gouda",
    );
    expect(await screen.findByText("Fridge B")).toBeInTheDocument();
    expect(within(rowOf("Fridge B")).getByText("12 pcs.")).toBeInTheDocument();
    // The search over, the fold is back as the reader left it.
    await user.clear(
      screen.getByPlaceholderText("Where is… product name or code"),
    );
    await waitFor(() =>
      expect(screen.queryByText("Fridge B")).not.toBeInTheDocument(),
    );
  });

  it("asks the server where the product lies", async () => {
    const user = userEvent.setup();
    const reads = serve();
    renderPage();

    await screen.findByText("Fridge A");
    await user.type(
      screen.getByPlaceholderText("Where is… product name or code"),
      "gouda",
    );
    await waitFor(() => expect(reads.searches).toHaveBeenCalledWith("gouda"));
    // Typing is not a request per letter.
    expect(reads.searches).toHaveBeenCalledTimes(1);
  });

  it("says when the search found more than it marks", async () => {
    const user = userEvent.setup();
    serve();
    server.use(
      http.get("/api/v1/stock-quants", ({ request }) => {
        const search = new URL(request.url).searchParams.get("search") ?? "";
        return HttpResponse.json({
          ...stockRowsMatching(search),
          total: 900,
          has_more: true,
        });
      }),
    );
    renderPage();

    await screen.findByText("Fridge A");
    await user.type(
      screen.getByPlaceholderText("Where is… product name or code"),
      "gouda",
    );
    expect(
      await screen.findByText(
        "More than 500 matches — type more of the name to narrow the search.",
      ),
    ).toBeInTheDocument();
  });

  it("says the search failed, offers it again and does not show the whole floor instead", async () => {
    const user = userEvent.setup();
    serve();
    let fail = true;
    server.use(
      http.get("/api/v1/stock-quants", ({ request }) => {
        if (fail) return HttpResponse.json({}, { status: 500 });
        const search = new URL(request.url).searchParams.get("search") ?? "";
        return HttpResponse.json(stockRowsMatching(search));
      }),
    );
    renderPage();

    await screen.findByText("Fridge A");
    await user.type(
      screen.getByPlaceholderText("Where is… product name or code"),
      "gouda",
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The search could not be run");
    // A failed search is not an empty one: the floor it did not filter is
    // not shown as if it were the answer.
    expect(screen.queryByText("Fridge A")).not.toBeInTheDocument();
    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(
      within(await findRow("Fridge B")).getByText("12 pcs."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Fridge A")).not.toBeInTheDocument();
  });

  it("says a shelf's contents could not be read and offers to read them again", async () => {
    const user = userEvent.setup();
    serve();
    let fail = true;
    server.use(
      http.get("/api/v1/warehouse/putaway/occupancy/:id", ({ params }) =>
        fail
          ? HttpResponse.json({}, { status: 500 })
          : HttpResponse.json(shelfRead(String(params.id))),
      ),
    );
    renderPage();

    await screen.findByText("Fridge B");
    await user.click(screen.getByRole("button", { name: "Expand Fridge B" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "The location's contents could not be read",
    );
    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Butter")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says when nothing matches", async () => {
    const user = userEvent.setup();
    serve();
    renderPage();

    await screen.findByText("Fridge A");
    await user.type(
      screen.getByPlaceholderText("Where is… product name or code"),
      "zzz",
    );
    expect(await screen.findByText("No location matches.")).toBeInTheDocument();
  });

  it("asks for a floor to be set up when there is none", async () => {
    serve({ nodes: [], totals: floor.totals });
    renderPage();

    expect(await screen.findByText("No locations yet")).toBeInTheDocument();
  });
});

describe("OccupancyPage — the map", () => {
  async function openMap() {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Fridge A");
    await user.click(screen.getByRole("button", { name: /grid/i }));
    return user;
  }

  it("shows each zone as a block with a tile per shelf and its percentage", async () => {
    serve();
    await openMap();

    const block = screen.getByRole("region", { name: "Cold" });
    expect(
      within(block).getByRole("button", { name: "Fridge A: 52% full" }),
    ).toHaveTextContent("52%");
    expect(
      within(block).getByRole("button", { name: "Fridge D: Empty" }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Dry" })).getByRole("button", {
        name: "Rack 1: No limit",
      }),
    ).toBeInTheDocument();
  });

  it("shows what lies on a shelf, with the shares, when its tile is pressed", async () => {
    serve();
    const user = await openMap();

    await user.click(
      screen.getByRole("button", { name: "Fridge B: 30% full" }),
    );
    const panel = screen.getByRole("complementary");
    expect(within(panel).getByText("Gouda")).toBeInTheDocument();
    expect(within(panel).getByText("Butter")).toBeInTheDocument();
    expect(within(panel).getByText("Total fill 30%")).toBeInTheDocument();
    expect(
      within(panel).getByRole("button", {
        name: "Set limits for this location",
      }),
    ).toBeInTheDocument();
  });

  it("says when a picked shelf's contents could not be read", async () => {
    serve();
    let fail = true;
    server.use(
      http.get("/api/v1/warehouse/putaway/occupancy/:id", ({ params }) =>
        fail
          ? HttpResponse.json({}, { status: 500 })
          : HttpResponse.json(shelfRead(String(params.id))),
      ),
    );
    const user = await openMap();

    await user.click(
      screen.getByRole("button", { name: "Fridge B: 30% full" }),
    );
    const panel = screen.getByRole("complementary");
    const alert = await within(panel).findByRole("alert");
    expect(alert).toHaveTextContent(
      "The location's contents could not be read",
    );
    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await within(panel).findByText("Butter")).toBeInTheDocument();
  });

  it("switches a zone with many shelves to small tiles that keep their names", async () => {
    const crowded: PutawayOccupancyOverview = {
      nodes: [
        containerNode("Hall", null, 0, {
          shelves: 60,
          with_limit: 60,
          full: 0,
          over: 0,
          empty: 0,
          average_fill: 20,
        }),
        ...Array.from({ length: 60 }, (_, i) =>
          shelfNode(`S${i}`, "Hall", 1, i, [entry("Rice", "10", "50")]),
        ),
      ],
      totals: floor.totals,
    };
    serve(crowded);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("S0");
    await user.click(screen.getByRole("button", { name: /grid/i }));

    const tile = screen.getByRole("button", { name: "S7: 20% full" });
    // Dense: the percentage stays on the tile, the name moves to title/label.
    expect(tile).toHaveTextContent("20%");
    expect(tile).not.toHaveTextContent("S7");
    expect(tile).toHaveAttribute("title", "S7: 20% full");
  });

  it("keeps the quantity on small tiles: a shelf without a limit and a search hit", async () => {
    const crowded: PutawayOccupancyOverview = {
      nodes: [
        containerNode("Hall", null, 0, {
          shelves: 60,
          with_limit: 59,
          full: 0,
          over: 0,
          empty: 0,
          average_fill: 20,
        }),
        shelfNode("Open", "Hall", 1, 0, [entry("Salt", "7", null)]),
        ...Array.from({ length: 59 }, (_, i) =>
          shelfNode(`S${i}`, "Hall", 1, i + 1, [entry("Rice", "10", "50")]),
        ),
      ],
      totals: floor.totals,
    };
    serve(crowded);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("S0");
    await user.click(screen.getByRole("button", { name: /grid/i }));

    // Dense, no limit: the quantity is on the tile, not only in its label.
    expect(
      screen.getByRole("button", { name: "Open: No limit" }),
    ).toHaveTextContent("7 pcs.");

    await user.type(
      screen.getByPlaceholderText("Where is… product name or code"),
      "rice",
    );
    const hit = await screen.findByRole("button", {
      name: "S7: 20% full · 10 pcs.",
    });
    expect(hit).toHaveTextContent("20%");
    expect(hit).toHaveTextContent("10 pcs.");
  });

  it("says empty on the tile of an empty shelf that has a limit, and 0% nowhere", async () => {
    serve({
      nodes: [
        containerNode("Hall", null, 0, {
          shelves: 1,
          with_limit: 1,
          full: 0,
          over: 0,
          empty: 1,
          average_fill: 0,
        }),
        shelfNode("Bare", "Hall", 1, 0, [entry("Rice", "0", "50")]),
      ],
      totals: floor.totals,
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Bare");
    await user.click(screen.getByRole("button", { name: /grid/i }));

    const tile = screen.getByRole("button", { name: "Bare: Empty" });
    expect(tile).toHaveTextContent("Empty");
    expect(tile).not.toHaveTextContent("0%");
  });

  it("prints the quantity on the tile of a shelf without a limit", async () => {
    serve();
    await openMap();

    expect(
      screen.getByRole("button", { name: "Rack 1: No limit" }),
    ).toHaveTextContent("30 kg");
  });

  it("prints the quantity the search found on each matching tile", async () => {
    serve();
    const user = await openMap();

    await user.type(
      screen.getByPlaceholderText("Where is… product name or code"),
      "gouda",
    );
    const b = await screen.findByRole("button", {
      name: "Fridge B: 30% full · 12 pcs.",
    });
    expect(b).toHaveTextContent("12 pcs.");
    expect(
      screen.getByRole("button", { name: "Fridge C: 120% full · 48 pcs." }),
    ).toHaveTextContent("48 pcs.");
  });

  it("brings the panel into view when a tile is picked, and gives a dense zone the full row", async () => {
    const crowded: PutawayOccupancyOverview = {
      nodes: [
        containerNode("Hall", null, 0, {
          shelves: 60,
          with_limit: 60,
          full: 0,
          over: 0,
          empty: 0,
          average_fill: 20,
        }),
        ...Array.from({ length: 60 }, (_, i) =>
          shelfNode(`S${i}`, "Hall", 1, i, [entry("Rice", "10", "50")]),
        ),
      ],
      totals: floor.totals,
    };
    serve(crowded);
    const scroll = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    onTestFinished(() => {
      HTMLElement.prototype.scrollIntoView = original;
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("S0");
    await user.click(screen.getByRole("button", { name: /grid/i }));

    // Sixty shelves are a screenful at one third of the row; across it they
    // are a few rows.
    expect(screen.getByRole("region", { name: "Hall" }).className).toContain(
      "xl:col-span-3",
    );

    expect(scroll).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "S7: 20% full" }));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(screen.getByRole("complementary"));
  });

  it("counts the matching shelves in the singular when one holds the product", async () => {
    const small: PutawayOccupancyOverview = {
      nodes: [
        containerNode("Hall", null, 0, {
          shelves: 2,
          with_limit: 2,
          full: 0,
          over: 0,
          empty: 0,
          average_fill: 20,
        }),
        shelfNode("S1", "Hall", 1, 0, [entry("Rice", "10", "50")]),
        shelfNode("S2", "Hall", 1, 1, [entry("Salt", "10", "50")]),
      ],
      totals: floor.totals,
    };
    serve(small);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("S1");

    await user.type(
      screen.getByPlaceholderText("Where is… product name or code"),
      "rice",
    );
    await waitFor(() =>
      expect(screen.queryByText("S2")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("1 location")).toBeInTheDocument();
  });

  it("marks the shelves that hold the searched product", async () => {
    serve();
    const user = await openMap();

    await user.type(
      screen.getByPlaceholderText("Where is… product name or code"),
      "gouda",
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Fridge A/ }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: "Fridge B: 30% full · 12 pcs." })
        .className,
    ).toContain("outline-yellow-400");
    // A class name is not a drawn ring: tailwind-merge dropped the bare
    // `outline` beside the arbitrary width once, leaving a width and no style.
    // The style has to survive in the merged class list.
    expect(
      screen.getByRole("button", { name: "Fridge B: 30% full · 12 pcs." })
        .className,
    ).toContain("[outline-style:solid]");
  });
});

/**
 * A warehouse four levels deep, with goods standing on a location that holds
 * others, a full shelf, one over its limit, an empty one and one without a
 * limit, and a second warehouse with nothing in it.
 */
const deep: PutawayOccupancyOverview = {
  totals: { ...floor.totals, shelves: 6 },
  nodes: [
    containerNode("Hall", null, 0, {
      ...floor.totals,
      shelves: 5,
      with_limit: 2,
      full: 1,
      over: 1,
      empty: 1,
    }),
    {
      ...containerNode("Aisle", "Hall", 1, {
        ...floor.totals,
        shelves: 4,
        with_limit: 1,
        full: 0,
        over: 1,
        empty: 1,
      }),
      short_code: "AISLE-1",
      cell: overviewCell("Aisle", "Aisle", [entry("Pallets", "7", null)]),
    },
    containerNode("Rack", "Aisle", 2, {
      ...floor.totals,
      shelves: 3,
      with_limit: 1,
      full: 0,
      over: 1,
      empty: 1,
    }),
    {
      ...shelfNode("Bay", "Rack", 3, 10, [
        entry("Gouda", "48", "40"),
        entry("Butter", "14", null),
      ]),
      short_code: "BAY-10",
    },
    shelfNode("Free bin", "Rack", 3, 20, []),
    shelfNode("Loose bin", "Rack", 3, 30, [entry("Flour", "30", null, "kg")]),
    shelfNode("Full bin", "Hall", 1, 40, [entry("Gouda", "38", "40")]),
    shelfNode("Yard", "", 0, 50, []),
  ],
};
// The goods on the aisle itself, as its own read lists them.
const serveDeep = () => {
  const reads = serve(deep);
  server.use(
    http.get("/api/v1/warehouse/putaway/capacity", () =>
      HttpResponse.json(onePage([])),
    ),
    http.get("/api/v1/warehouse/putaway/capacity-settings/:id", ({ params }) =>
      HttpResponse.json({ location_id: params.id, single_product: false }),
    ),
    http.get("/api/v1/warehouse/putaway/occupancy/Aisle", () =>
      HttpResponse.json({
        locations: [
          {
            ...deep.nodes[1].cell,
            entries: [entry("Pallets", "7", null)],
          },
        ],
        signals: [],
      }),
    ),
  );
  return reads;
};

const at = () => screen.getByTestId("at").textContent;
const names = () =>
  screen
    .queryAllByRole("link")
    .filter((link) => link.closest("li"))
    .map((link) => link.querySelector("span span")?.textContent);
const row = (name: string) =>
  screen.getAllByRole("link").find((link) => {
    const [first] = link.querySelectorAll("span span");
    return link.closest("li") && first?.textContent === name;
  })!;
const title = () => screen.getByRole("heading", { level: 1 }).textContent;
const OCC = "/warehouse/occupancy";

describe("OccupancyPage — on a phone", () => {
  beforeEach(() => setWide(false));

  it("starts with the figures and the top-level locations only", async () => {
    serveDeep();
    renderPage();

    await screen.findByText("Hall");
    expect(names()).toEqual(["Hall", "Yard"]);
    expect(row("Hall")).toHaveTextContent(
      "5 locations · 1 full · 1 over the limit · 1 empty",
    );
    expect(row("Yard")).toHaveTextContent("YardEmpty");
    expect(figures()).toHaveLength(5);
    expect(document.querySelector("dl")).toBeNull();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /grid/i }),
    ).not.toBeInTheDocument();
  });

  it("shows a level's locations in walk order, unindented and without codes", async () => {
    serveDeep();
    renderPage(`${OCC}/Rack`);

    await screen.findByText("Free bin");
    expect(title()).toBe("Rack");
    // The shell leaves a subtitle out on a phone unless the page asks for it.
    expect(
      screen.getByText(
        "3 locations · 1 with a limit · 1 over the limit · 1 empty",
      ),
    ).not.toHaveClass("hidden");
    expect(names()).toEqual(["Bay", "Free bin", "Loose bin"]);
    expect(row("Bay")).toHaveTextContent(/2 products.*120%/);
    expect(row("Free bin")).toHaveTextContent("Free binEmpty");
    expect(row("Loose bin")).toHaveTextContent(/30\s*kg · Flour.*No limit/);
    expect(screen.queryByText("BAY-10")).not.toBeInTheDocument();
    for (const li of document.querySelectorAll("li")) {
      expect(li.querySelector("[style*=padding]")).toBeNull();
    }
    // The figures are the whole warehouse's, so they stay at the start.
    expect(figures()).toEqual([]);
  });

  it("goes down four levels and comes back through the same ones", async () => {
    serveDeep();
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Hall");

    for (const name of ["Hall", "Aisle", "Rack", "Bay"]) {
      await user.click(row(name));
      expect(at()).toBe(`${OCC}/${name}`);
      expect(title()).toBe(name);
    }
    const back = screen.getByRole("button", { name: "Browser back" });
    for (const name of ["Rack", "Aisle", "Hall"]) {
      await user.click(back);
      expect(title()).toBe(name);
    }
    await user.click(back);
    expect(at()).toBe(OCC);
    expect(names()).toEqual(["Hall", "Yard"]);
  });

  it("goes up by the link over the title without adding to the history", async () => {
    serveDeep();
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Hall");
    for (const name of ["Hall", "Aisle", "Rack"]) await user.click(row(name));

    await user.click(screen.getByRole("link", { name: /Back.*Aisle/ }));
    expect(title()).toBe("Aisle");
    // Browser back goes on from there, it does not return to the rack.
    await user.click(screen.getByRole("button", { name: "Browser back" }));
    expect(title()).toBe("Hall");
    await user.click(screen.getByRole("link", { name: /Back.*Occupancy/ }));
    expect(at()).toBe(OCC);
    expect(title()).toBe("Occupancy");
  });

  it("opens on the level its address names, with the way up", async () => {
    serveDeep();
    const user = userEvent.setup();
    renderPage(`${OCC}/Bay`);

    await screen.findByText("BAY-10");
    expect(title()).toBe("Bay");
    await user.click(screen.getByRole("link", { name: /Back.*Rack/ }));
    expect(at()).toBe(`${OCC}/Rack`);
  });

  it("shows a shelf's code, its products with shares, and opens its limits", async () => {
    const reads = serveDeep();
    const user = userEvent.setup();
    renderPage(`${OCC}/Bay`);

    const butter = await screen.findByText("Butter");
    expect(reads.shelfReads).toHaveBeenCalledWith("Bay");
    expect(screen.getByText("BAY-10")).toBeInTheDocument();
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuetext", "120%");
    const gouda = screen.getByText("Gouda").closest("li")!;
    expect(gouda).toHaveTextContent(/48 of 40.*120% of its limit/);
    expect(butter.closest("li")).toHaveTextContent(/14.*No limit/);
    expect(
      screen.getByText("Unlimited products are not counted"),
    ).toBeInTheDocument();
    // Nothing is inside a shelf, so there is nothing to search there.
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Set limits for this location" }),
    );
    expect(await screen.findByRole("dialog")).toHaveTextContent("Bay");
  });

  it("closes a shelf's limits when the reader goes back from it", async () => {
    serveDeep();
    const user = userEvent.setup();
    renderPage(`${OCC}/Rack`);
    await user.click(
      await screen.findByText("Bay").then((name) => name.closest("a")!),
    );
    const open = { name: "Set limits for this location" };
    await user.click(await screen.findByRole("button", open));
    await screen.findByRole("dialog");
    // The open sheet hides the page from the accessibility tree.
    await user.click(screen.getByText("Browser back"));

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(title()).toBe("Rack");
  });

  it("does not speak of products left out where a shelf has no limit", async () => {
    serveDeep();
    renderPage(`${OCC}/Loose bin`);

    await screen.findByText("Flour");
    expect(screen.getAllByText("No limit")).toHaveLength(1);
    expect(
      screen.queryByText("Unlimited products are not counted"),
    ).not.toBeInTheDocument();
  });

  it("shows on a level the goods standing on the location itself, with its limits", async () => {
    serveDeep();
    const user = userEvent.setup();
    renderPage(`${OCC}/Aisle`);

    const here = within(
      await screen.findByRole("region", { name: "Directly here" }),
    );
    expect(here.getByText("Pallets")).toBeInTheDocument();
    expect(here.getByText("No limit")).toBeInTheDocument();
    expect(here.getByText("AISLE-1")).toBeInTheDocument();
    expect(names()).toEqual(["Rack"]);
    await user.click(
      here.getByRole("button", { name: "Set limits for this location" }),
    );
    expect(await screen.findByRole("dialog")).toHaveTextContent("Aisle");
  });

  it.each([
    ["Full and nearly full", "full", ["Bay", "Full bin"]],
    ["Over the limit", "over", ["Bay"]],
    ["Empty", "empty", ["Free bin", "Yard"]],
    ["No limit", "noLimit", ["Aisle", "Loose bin"]],
  ])(
    "lists every shelf of the warehouse that is: %s, from any level, and returns to it",
    async (label, value, shelves) => {
      serveDeep();
      const user = userEvent.setup();
      renderPage(`${OCC}/Rack`);
      await screen.findByText("Free bin");

      await user.click(screen.getByRole("tab", { name: label }));
      expect(at()).toBe(`${OCC}/Rack?show=${value}`);
      expect(names()).toEqual(shelves);
      expect(title()).toBe("Occupancy");
      expect(
        screen.getByText(new RegExp(`^${shelves.length}\\b.*location`)),
      ).toBeInTheDocument();

      await user.click(screen.getByRole("tab", { name: "Everything" }));
      expect(title()).toBe("Rack");
      expect(names()).toEqual(["Bay", "Free bin", "Loose bin"]);
    },
  );

  it("finds a product in the whole warehouse from any level, with the way to each shelf", async () => {
    serveDeep();
    const user = userEvent.setup();
    renderPage(`${OCC}/Aisle`);
    await screen.findByText("Rack");

    await user.type(screen.getByRole("textbox"), "gouda");
    await waitFor(() => expect(names()).toEqual(["Bay", "Full bin"]));
    expect(row("Bay")).toHaveTextContent(/Hall › Aisle › Rack.*48.*Gouda/);
    expect(row("Full bin")).toHaveTextContent(/Hall.*38.*Gouda.*95%/);

    await user.clear(screen.getByRole("textbox"));
    await waitFor(() => expect(title()).toBe("Aisle"));
    expect(names()).toEqual(["Rack"]);
  });

  it("shows no location until the search has answered", async () => {
    serveDeep();
    server.use(http.get("/api/v1/stock-quants", () => new Promise(() => {})));
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Hall");

    await user.type(screen.getByRole("textbox"), "gouda");
    await waitFor(() => expect(names()).toEqual([]));
    expect(screen.queryByText("No location matches.")).not.toBeInTheDocument();
  });

  it("leads from a found shelf to the level it is on, and Back to the results", async () => {
    serveDeep();
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Hall");
    await user.click(screen.getByRole("tab", { name: "Over the limit" }));
    await user.click(row("Bay"));
    expect(title()).toBe("Bay");

    await user.click(screen.getByRole("button", { name: "Browser back" }));
    expect(names()).toEqual(["Bay"]);
    expect(at()).toBe(`${OCC}?show=over`);

    // The link names the rack, so it goes to the rack and not to the results —
    // and from there on up, although the results are still the entry before.
    await user.click(row("Bay"));
    await user.click(screen.getByRole("link", { name: /Back.*Rack/ }));
    expect(at()).toBe(`${OCC}/Rack`);
    await user.click(screen.getByRole("link", { name: /Back.*Aisle/ }));
    expect(at()).toBe(`${OCC}/Aisle`);
    // The top level shares its path with the results, but it is not them.
    await user.click(screen.getByRole("link", { name: /Back.*Hall/ }));
    await user.click(screen.getByRole("link", { name: /Back.*Occupancy/ }));
    expect(at()).toBe(OCC);
    expect(names()).toEqual(["Hall", "Yard"]);
  });

  it("reads a filter it does not know as no filter", async () => {
    serveDeep();
    renderPage(`${OCC}?show=nothing`);

    await screen.findByText("Hall");
    expect(names()).toEqual(["Hall", "Yard"]);
  });

  it("says that an address leads to no location and offers the top level", async () => {
    serveDeep();
    const user = userEvent.setup();
    renderPage(`${OCC}/archived-one`);

    await screen.findByText("Location not found");
    await user.click(screen.getByRole("link", { name: "Show all locations" }));
    expect(at()).toBe(OCC);
    expect(names()).toEqual(["Hall", "Yard"]);
  });

  it("keeps a location at the top when the one above it is not on the floor", async () => {
    serve({
      ...floor,
      nodes: [shelfNode("Orphan", "archived", 0, 1, [])],
    });
    renderPage();

    await screen.findByText("Orphan");
    expect(names()).toEqual(["Orphan"]);
  });

  it("asks for a warehouse to be set up when there is none", async () => {
    serve({ nodes: [], totals: { ...floor.totals, shelves: 0 } });
    renderPage();

    expect(await screen.findByText("No locations yet")).toBeInTheDocument();
  });

  it("offers a shelf's products again when they could not be read", async () => {
    serveDeep();
    server.use(
      http.get(
        "/api/v1/warehouse/putaway/occupancy/Bay",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    renderPage(`${OCC}/Bay`);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /try again|retry/i }),
    ).toBeInTheDocument();
  });
});
