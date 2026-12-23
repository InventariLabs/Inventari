import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import {
  act,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { server } from "@/test/mocks/server";
import { serveLocations } from "@/test/serveLocations";
import { onePage } from "@/test/mocks/page";
import { SAME_NAMED_SHELVES } from "@/test/factories/sameNamedShelves";
import type { WorkItem } from "@/modules/warehouse/types";
import { PutawaySheet } from "./PutawaySheet";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  }),
}));

vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => true,
}));

vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({
    enabledModules: ["warehouse"],
    isModuleEnabled: () => true,
    isLoading: false,
    refreshModules: vi.fn(),
  }),
}));

// The camera is a live device; the card is what these tests read.
const cameraMock = vi.hoisted(() => ({
  onCodeScanned: (_code: string) => {},
  scannerError: null as string | null,
  restartCamera: vi.fn(),
  setIsCameraActive: vi.fn(),
  toggleTorch: vi.fn(),
}));

vi.mock("@/hooks/useScanCamera", () => ({
  useTorchAvailable: () => false,
  useScanCamera: ({
    onCodeScanned,
  }: {
    onCodeScanned: (code: string) => void;
  }) => {
    cameraMock.onCodeScanned = onCodeScanned;
    return {
      scannerError: cameraMock.scannerError,
      isCameraActive: true,
      isCameraRunning: true,
      setIsCameraActive: cameraMock.setIsCameraActive,
      restartCamera: cameraMock.restartCamera,
      startCamera: vi.fn(),
      resumeCamera: vi.fn(),
      pauseCamera: vi.fn(),
      toggleTorch: cameraMock.toggleTorch,
      isTorchOn: false,
    };
  },
}));
const TREE_PATH = "/api/v1/locations/tree";
const POST_PATH = "/api/v1/warehouse/work-items/putaway/:lineId";
const SCAN_PATH = "/api/v1/labels/scan/:code";

function shelfTree() {
  return [
    {
      id: "wh-1",
      name: "Main Warehouse",
      parent_id: null,
      short_code: null,
      items_count: 0,
      children: [
        {
          id: "shelf-a",
          name: "Shelf A - Top",
          parent_id: "wh-1",
          short_code: "A-01-01",
          items_count: 0,
          children: [],
        },
        {
          id: "shelf-b",
          name: "Shelf B",
          parent_id: "wh-1",
          short_code: "A-02-01",
          items_count: 0,
          children: [],
        },
      ],
    },
  ];
}

function task(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    key: "putaway:line-1",
    kind: "putaway",
    state: "todo",
    source_kind: "putaway",
    source_id: "line-1",
    overdue: false,
    next_action: "put_away",
    subject: "Jasmine Rice",
    count: "40",
    unit: "kg",
    number: "PZ/1",
    shelf_scan_required: false,
    ...overrides,
  };
}

function render(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return rtlRender(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>{children}</BrowserRouter>
      </QueryClientProvider>
    ),
  });
}

function scannedShelf(id: string, code: string, name: string) {
  return {
    status: "storage_context",
    label_code: code,
    action: "set_storage_context",
    location: { id, name, icon: "shelf", type_code: "SHELF" },
  };
}

beforeEach(() => {
  cameraMock.scannerError = null;
  server.use(http.get(TREE_PATH, () => HttpResponse.json(shelfTree())));
});

describe("PutawaySheet", () => {
  it("asks for the shelf label before it posts, when the profile asks", async () => {
    const posts: { lineId: string; body: unknown }[] = [];
    server.use(
      http.post(POST_PATH, async ({ params, request }) => {
        posts.push({
          lineId: params.lineId as string,
          body: await request.json(),
        });
        return HttpResponse.json(
          { id: "move-1", number: "MM/2026/006", status: "COMPLETED" },
          { status: 201 },
        );
      }),
      http.get(SCAN_PATH, () =>
        HttpResponse.json(scannedShelf("shelf-a", "A-01-01", "Shelf A - Top")),
      ),
    );
    const onClose = vi.fn();
    const rice = task({
      place: "Shelf A - Top",
      place_id: "shelf-a",
      place_code: "A-01-01",
      place_source: "rule",
      shelf_scan_required: true,
    });

    render(<PutawaySheet item={rice} queue={[rice]} onClose={onClose} />);

    const dialog = screen.getByRole("dialog", { name: "Put away" });
    expect(within(dialog).getByText("A-01-01")).toBeInTheDocument();
    expect(within(dialog).getByText("Shelf A - Top")).toBeInTheDocument();
    expect(
      within(dialog).getByText("A put-away rule sends it here"),
    ).toBeInTheDocument();
    // The card says the label is still owed, and the one button that posts
    // the carry waits for it.
    expect(
      within(dialog).getByText("Scan the location to confirm"),
    ).toBeInTheDocument();
    const putAway = within(dialog).getByRole("button", { name: "Put away" });
    expect(putAway).toBeDisabled();

    await userEvent.type(
      within(dialog).getByPlaceholderText("Scan the location label"),
      "A-01-01{Enter}",
    );

    expect(
      await within(dialog).findByText("Location confirmed"),
    ).toBeInTheDocument();
    expect(putAway).toBeEnabled();
    await userEvent.click(putAway);

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      lineId: "line-1",
      body: { location_id: "shelf-a", scanned_code: "A-01-01" },
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("says a scanned shelf label is archived, not that it is not a location", async () => {
    server.use(
      http.get(SCAN_PATH, () =>
        HttpResponse.json({
          status: "archived",
          label_code: "LOC-KIG9",
          action: "show_archived_info",
          location: {
            id: "hala",
            name: "Hala B",
            icon: "shelf",
            archived: true,
          },
        }),
      ),
    );
    const rice = task({
      place: "Shelf A - Top",
      place_id: "shelf-a",
      place_code: "A-01-01",
      place_source: "rule",
      shelf_scan_required: true,
    });

    render(<PutawaySheet item={rice} queue={[rice]} onClose={vi.fn()} />);
    act(() => cameraMock.onCodeScanned("LOC-KIG9"));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "This location is archived: Hala B",
      ),
    );
    expect(toast.error).not.toHaveBeenCalledWith(
      "That is not a location label",
    );
  });

  // Goods are carried from the receiving area, so naming it as the shelf
  // they go to was always refused.
  it("does not offer the receiving area as a shelf to carry to", async () => {
    serveLocations([
      { id: "shelf-a", name: "Shelf A - Top" },
      { id: "dock", name: "Receiving area" },
    ]);
    server.use(
      http.get("/api/v1/warehouse/putaway/receiving-modes", () =>
        HttpResponse.json(
          onePage([
            {
              warehouse_id: "wh-1",
              two_step: true,
              free_placement: false,
              receiving_location_id: "dock",
            },
          ]),
        ),
      ),
    );
    const rice = task({ place: null, place_id: null, place_code: null });

    render(<PutawaySheet item={rice} queue={[rice]} onClose={vi.fn()} />);

    await userEvent.click(
      screen.getByRole("button", { name: /choose|location/i }),
    );
    await userEvent.click(screen.getByRole("combobox"));

    // Both places come from one answer, so the dock would be listed by now.
    expect(await screen.findByText("Shelf A - Top")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText("Receiving area")).not.toBeInTheDocument(),
    );
  });

  it("says what failed, and what to do, when the move is not recorded", async () => {
    server.use(
      http.post(POST_PATH, () => HttpResponse.json({}, { status: 500 })),
    );
    const rice = task({
      place: "Shelf A - Top",
      place_id: "shelf-a",
      place_code: "A-01-01",
    });

    render(<PutawaySheet item={rice} queue={[rice]} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Put away" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Could not record the put-away. The task stays on the list: try again.",
      ),
    );
  });

  it("names the shelf on the phone's card by its path", async () => {
    serveLocations(SAME_NAMED_SHELVES);
    const rice = task({
      place: "Shelf A",
      place_id: "shelf-2",
      place_code: "A-02",
    });

    render(<PutawaySheet item={rice} queue={[rice]} onClose={vi.fn()} />);

    expect(
      await screen.findByText("Main Store › Room 2 › Shelf A"),
    ).toBeInTheDocument();
    expect(screen.getByText("A-02")).toBeInTheDocument();
  });

  it("names the shelf chosen instead, with one Cancel on the screen", async () => {
    serveLocations([
      { id: "shelf-a", name: "Shelf A - Top" },
      { id: "shelf-b", name: "Shelf B" },
    ]);
    const rice = task({
      place: "Shelf A - Top",
      place_id: "shelf-a",
      place_code: "A-01-01",
    });
    render(<PutawaySheet item={rice} queue={[rice]} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Put away" });
    expect(
      within(dialog).getByText("Put away 40 kg Jasmine Rice to Shelf A - Top"),
    ).toBeInTheDocument();

    await userEvent.click(
      within(dialog).getByRole("button", { name: "I'm putting it elsewhere" }),
    );
    // The footer's closes the task; the chooser's only steps back.
    expect(
      within(dialog).getAllByRole("button", { name: "Cancel" }),
    ).toHaveLength(1);
    expect(
      within(dialog).getByRole("button", { name: "Back" }),
    ).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("combobox"));
    await userEvent.click(await screen.findByText("Shelf B"));

    expect(
      await within(dialog).findByText(
        /^Put away 40 kg Jasmine Rice to .*Shelf B$/,
      ),
    ).toBeInTheDocument();
  });

  it("carries the shelf the previous task just filled to the next step", async () => {
    server.use(
      http.post(POST_PATH, () =>
        HttpResponse.json(
          { id: "move-1", number: "MM/2026/006", status: "COMPLETED" },
          { status: 201 },
        ),
      ),
    );
    const rice = task({
      place: "Shelf A - Top",
      place_id: "shelf-a",
      place_code: "A-01-01",
      place_source: "rule",
    });
    const beans = task({
      key: "putaway:line-2",
      source_id: "line-2",
      subject: "Black Beans",
      count: "12",
      unit: "pcs",
      number: "PZ/1",
      place: null,
      place_id: null,
      place_code: null,
      place_source: null,
    });
    const onClose = vi.fn();
    const { rerender } = render(
      <PutawaySheet item={rice} queue={[rice, beans]} onClose={onClose} />,
    );

    const dialog = screen.getByRole("dialog", { name: "Put away" });
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Put away" }),
    );

    // The list now reports the beans with the shelf the carry just filled.
    const offered = {
      ...beans,
      place: "Shelf A - Top",
      place_id: "shelf-a",
      place_code: "A-01-01",
      place_source: "zone" as const,
    };
    rerender(<PutawaySheet item={rice} queue={[offered]} onClose={onClose} />);

    expect(
      await within(dialog).findByText("Put away 2 of 2"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("A-01-01")).toBeInTheDocument();
    expect(
      within(dialog).getByText("The location of the last move here"),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Put away" }),
    ).toBeEnabled();
  });

  it("ends the walk when the tasks still queued were done elsewhere", async () => {
    server.use(
      http.post(POST_PATH, () =>
        HttpResponse.json(
          { id: "move-1", number: "MM/2026/007", status: "COMPLETED" },
          { status: 201 },
        ),
      ),
    );
    const rice = task({
      place: "Shelf A - Top",
      place_id: "shelf-a",
      place_code: "A-01-01",
      place_source: "rule",
    });
    const beans = task({
      key: "putaway:line-2",
      source_id: "line-2",
      subject: "Black Beans",
    });
    const onClose = vi.fn();
    const { rerender } = render(
      <PutawaySheet item={rice} queue={[rice, beans]} onClose={onClose} />,
    );

    const dialog = screen.getByRole("dialog", { name: "Put away" });
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Put away" }),
    );
    await within(dialog).findByText("Put away 2 of 2");
    expect(onClose).not.toHaveBeenCalled();

    // Someone else put the beans away meanwhile: the list has nothing left,
    // and the rice just posted must not come back as a step to post again.
    rerender(<PutawaySheet item={rice} queue={[]} onClose={onClose} />);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  describe("labels read faster than the lookups come back", () => {
    const rice = task({
      place: "Shelf A - Top",
      place_id: "shelf-a",
      place_code: "A-01-01",
      place_source: "rule",
      shelf_scan_required: true,
    });

    /** Each label's lookup stays out until the test lets it answer. */
    function heldShelfLookups() {
      const release: Record<string, () => void> = {};
      server.use(
        http.get(SCAN_PATH, async ({ params }) => {
          const code = params.code as string;
          await new Promise<void>((resolve) => (release[code] = resolve));
          return HttpResponse.json(
            code === "A-01-01"
              ? scannedShelf("shelf-a", code, "Shelf A - Top")
              : scannedShelf("shelf-b", code, "Shelf B"),
          );
        }),
      );
      return release;
    }

    async function answer(release: Record<string, () => void>, code: string) {
      await waitFor(() => expect(release[code]).toBeDefined());
      await act(async () => release[code]());
    }

    it("answers the wrong label and then the right one read behind it", async () => {
      const release = heldShelfLookups();
      render(<PutawaySheet item={rice} queue={[rice]} onClose={vi.fn()} />);
      const dialog = screen.getByRole("dialog", { name: "Put away" });
      await within(dialog).findByText("A-01-01");
      vi.mocked(toast.error).mockClear();

      act(() => cameraMock.onCodeScanned("A-02-01"));
      act(() => cameraMock.onCodeScanned("A-01-01"));

      await answer(release, "A-02-01");
      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      await answer(release, "A-01-01");
      expect(
        await within(dialog).findByText("Location confirmed"),
      ).toBeInTheDocument();
    });

    it("says a label is being checked while the posting waits for it", async () => {
      const release = heldShelfLookups();
      render(<PutawaySheet item={rice} queue={[rice]} onClose={vi.fn()} />);
      const dialog = screen.getByRole("dialog", { name: "Put away" });
      await within(dialog).findByText("A-01-01");
      expect(within(dialog).queryByText("Checking the label…")).toBeNull();

      act(() => cameraMock.onCodeScanned("A-01-01"));
      expect(within(dialog).getByRole("status")).toHaveTextContent(
        "Checking the label…",
      );

      await answer(release, "A-01-01");
      await waitFor(() =>
        expect(within(dialog).queryByText("Checking the label…")).toBeNull(),
      );
    });

    it("holds the posting until the label read last is answered", async () => {
      const release = heldShelfLookups();
      render(<PutawaySheet item={rice} queue={[rice]} onClose={vi.fn()} />);
      const dialog = screen.getByRole("dialog", { name: "Put away" });
      await within(dialog).findByText("A-01-01");
      const putAway = within(dialog).getByRole("button", { name: "Put away" });

      // The camera, so the field the confirmation hides plays no part.
      act(() => cameraMock.onCodeScanned("A-01-01"));
      act(() => cameraMock.onCodeScanned("A-02-01"));
      await answer(release, "A-01-01");
      await within(dialog).findByText("Location confirmed");
      expect(putAway).toBeDisabled();

      await answer(release, "A-02-01");
      await waitFor(() => expect(putAway).toBeEnabled());
    });
  });

  describe("the home location it learns", () => {
    const HOME_PATH = "/api/v1/warehouse/putaway/home-shelf";
    const SILENCE_PATH =
      "/api/v1/warehouse/putaway/home-shelf/silenced/:productId";

    const offer = (overrides: Record<string, unknown> = {}) => ({
      kind: "change",
      reason: null,
      product_template_id: "tpl-rice",
      product_name: "Jasmine Rice",
      location_id: "shelf-b",
      location_name: "Shelf B",
      usual_location_id: "shelf-a",
      usual_location_name: "Shelf A - Top",
      ...overrides,
    });

    function postReturns(homeShelf: unknown) {
      server.use(
        http.post(POST_PATH, () =>
          HttpResponse.json(
            {
              id: "move-1",
              number: "MM/2026/008",
              status: "COMPLETED",
              home_shelf: homeShelf,
            },
            { status: 201 },
          ),
        ),
      );
    }

    const rice = () =>
      task({
        place: "Shelf A - Top",
        place_id: "shelf-a",
        place_code: "A-01-01",
        place_source: "rule",
      });

    it("asks whether the location is the product's home, and yes writes it", async () => {
      postReturns(offer());
      const homes: unknown[] = [];
      server.use(
        http.put(HOME_PATH, async ({ request }) => {
          homes.push(await request.json());
          return HttpResponse.json({
            rule_id: "rule-1",
            product_template_id: "tpl-rice",
            location_id: "shelf-b",
          });
        }),
      );
      const onClose = vi.fn();
      const item = rice();
      render(<PutawaySheet item={item} queue={[item]} onClose={onClose} />);

      await userEvent.click(screen.getByRole("button", { name: "Put away" }));

      const ask = await screen.findByRole("dialog", { name: "Home location" });
      expect(
        within(ask).getByText(
          "Jasmine Rice's home location is Shelf A - Top. Make Shelf B its home location from now on?",
        ),
      ).toBeInTheDocument();
      // The question holds the walk: nothing closes until it is answered.
      expect(onClose).not.toHaveBeenCalled();

      await userEvent.click(
        within(ask).getByRole("button", { name: "Yes, make it the home" }),
      );

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(homes).toEqual([
        { product_template_id: "tpl-rice", location_id: "shelf-b" },
      ]);
    });

    it("keeps the question while the carry just posted leaves the list", async () => {
      postReturns(offer({ kind: "set" }));
      const onClose = vi.fn();
      const item = rice();
      const { rerender } = render(
        <PutawaySheet item={item} queue={[item]} onClose={onClose} />,
      );

      await userEvent.click(screen.getByRole("button", { name: "Put away" }));
      await screen.findByRole("dialog", { name: "Home location" });
      // The list refetches and no task is left.
      rerender(<PutawaySheet item={item} queue={[]} onClose={onClose} />);

      expect(
        screen.getByRole("dialog", { name: "Home location" }),
      ).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("remembers 'do not ask again' for the product, and no writes nothing", async () => {
      postReturns(offer());
      const silenced: string[] = [];
      let homeWrites = 0;
      server.use(
        http.put(SILENCE_PATH, ({ params }) => {
          silenced.push(params.productId as string);
          return new HttpResponse(null, { status: 204 });
        }),
        http.put(HOME_PATH, () => {
          homeWrites += 1;
          return HttpResponse.json({});
        }),
      );
      const onClose = vi.fn();
      const item = rice();
      render(<PutawaySheet item={item} queue={[item]} onClose={onClose} />);
      await userEvent.click(screen.getByRole("button", { name: "Put away" }));
      const ask = await screen.findByRole("dialog", { name: "Home location" });

      await userEvent.click(
        within(ask).getByRole("button", {
          name: "Don’t ask about this product again",
        }),
      );

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(silenced).toEqual(["tpl-rice"]);
      expect(homeWrites).toBe(0);
    });

    it("says why a location that cannot be a home is not offered", async () => {
      postReturns(
        offer({ kind: "refused", reason: "quarantine", location_name: "Hold" }),
      );
      const onClose = vi.fn();
      const item = rice();
      render(<PutawaySheet item={item} queue={[item]} onClose={onClose} />);
      await userEvent.click(screen.getByRole("button", { name: "Put away" }));

      const ask = await screen.findByRole("dialog", { name: "Home location" });
      expect(
        within(ask).getByText(
          "Hold is for goods set aside, so it cannot be the home location of Jasmine Rice.",
        ),
      ).toBeInTheDocument();
      expect(
        within(ask).queryByRole("button", { name: "Yes, make it the home" }),
      ).toBeNull();

      await userEvent.click(within(ask).getByText("Close"));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it("asks nothing when the put-away has no offer", async () => {
      postReturns(null);
      const onClose = vi.fn();
      const item = rice();
      render(<PutawaySheet item={item} queue={[item]} onClose={onClose} />);

      await userEvent.click(screen.getByRole("button", { name: "Put away" }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(
        screen.queryByRole("dialog", { name: "Home location" }),
      ).toBeNull();
    });
  });
});
