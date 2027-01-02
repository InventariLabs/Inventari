import { beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, addWeeks, format } from "date-fns";
import { http, HttpResponse } from "msw";
import { act, render, screen, waitFor, within } from "@/test/utils";
import userEvent from "@testing-library/user-event";
import { server } from "@/test/mocks/server";
import { toast } from "sonner";
import { serveLocations } from "@/test/serveLocations";
import { pauseBeforeScan, scanIntoField } from "@/test/scanner";
import { formatDate } from "@/utils/formatters";
import { confirmMissing } from "@/test/confirmMissing";
import WmsReceivingView from "./WmsReceivingView";
import type {
  WmsReceiveLine,
  WmsReceiveScanResult,
  WmsReceiveSession,
} from "@/modules/warehouse/api/documents_receiving";
import { gate, nextTurn, settle, turns } from "@/test/time";
import {
  openedCounts,
  rememberOpenedCounts,
  rememberPendingCamera,
  rememberPendingFirstCount,
  rememberPendingScan,
} from "./pendingFirstCount";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

// The camera is a live device; the screen is what these tests read.
const camera = vi.hoisted(() => ({
  options: {} as {
    alreadyRead?: string | null;
    open?: boolean;
    onCodeScanned?: (code: string) => void;
  },
}));
vi.mock("@/hooks/useScanCamera", () => ({
  useScanCamera: (options: typeof camera.options) => {
    camera.options = options;
    return {
      scannerError: null,
      isCameraActive: false,
      isCameraRunning: false,
      setIsCameraActive: vi.fn(),
      restartCamera: vi.fn(),
      startCamera: vi.fn(),
      resumeCamera: vi.fn(),
      pauseCamera: vi.fn(),
      toggleTorch: vi.fn(),
      isTorchOn: false,
    };
  },
}));

const DOC = "doc-1";
const BASE = `/api/v1/warehouse/documents/${DOC}/receiving`;

/** Turns the phone into a wide window, telling whoever watches the query. */
let widen: () => void = () => undefined;

beforeEach(() => {
  // A phone: the session is worked one item at a time.
  let phone = true;
  const listeners = new Set<() => void>();
  widen = () => {
    phone = false;
    listeners.forEach((listener) => listener());
  };
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() {
      return phone && /^\(max-width: (639|767)px\)$/.test(query);
    },
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: (_type: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) =>
      listeners.delete(listener),
    dispatchEvent: vi.fn(),
  }));
});

function line(
  id: string,
  name: string,
  overrides: Partial<WmsReceiveLine> = {},
): WmsReceiveLine {
  return {
    id,
    document_line_id: `doc-${id}`,
    pick_order: 1,
    status: "pending",
    received_quantity: 0,
    product_name: name,
    lot_name: null,
    parts: [],
    expected_quantity: 10,
    uom_symbol: "pcs",
    from_order: true,
    expected_is_count: false,
    ...overrides,
  };
}

function session(
  lines: WmsReceiveLine[],
  status = "active",
): WmsReceiveSession {
  return {
    id: "session-1",
    document_id: DOC,
    assigned_to: null,
    status,
    started_at: "2026-10-22T08:00:00Z",
    completed_at: null,
    total_lines: lines.length,
    received_lines: 0,
    pending_lines: 0,
    shelf_scan_required: false,
    lines,
  };
}

/** A delivery opened again after the app was closed: the rice is done. */
const reopened = () =>
  session([
    line("rice", "Jasmine Rice", { status: "received", received_quantity: 40 }),
    line("plums", "Damson Plums", {
      planned_location_id: "loc-fridge",
      planned_location_name: "Fridge A",
      planned_source: "rule",
      planned_rule_match_key: "category",
      planned_rule_match_name: "Fruit",
    }),
    line("gouda", "Gouda Cheese", {
      expected_quantity: 12,
      planned_location_id: "loc-fridge-b",
      planned_location_name: "Fridge B",
      planned_source: "record",
    }),
  ]);

function serveDocument() {
  server.use(
    http.get(`/api/v1/warehouse/documents/${DOC}`, () =>
      HttpResponse.json({
        id: DOC,
        number: "PZ/2026/015",
        type: "IN",
        status: "CONFIRMED",
        partner_snapshot: { name: "Hurtownia Kowalski" },
        lines: [],
      }),
    ),
  );
}

describe("WmsReceivingView on a phone", () => {
  it("opens again on the next item, with the progress the delivery already has", async () => {
    serveDocument();
    server.use(http.post(`${BASE}/start`, () => HttpResponse.json(reopened())));

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

    const card = await screen.findByRole("region", { name: "Damson Plums" });
    expect(within(card).getByText("Still due 10 pcs.")).toBeInTheDocument();
    // The count starts at zero: confirming without counting records nothing.
    expect(
      within(card).getByRole("spinbutton", {
        name: "How many of Damson Plums arrived",
      }),
    ).toHaveValue(0);
    // The header names the document and every expected line, not only the
    // card in hand.
    expect(await screen.findByText("Document PZ/2026/015")).toBeInTheDocument();
    expect(screen.getByText("Confirmed lines are saved")).toBeInTheDocument();
    const headerLines = screen.getByRole("list", { name: "Lines" });
    const rows = within(headerLines).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Jasmine Rice");
    expect(rows[0]).toHaveTextContent("40/10 pcs.");
    expect(rows[1]).toHaveTextContent("Damson Plums");
    expect(rows[1]).toHaveTextContent("0/10 pcs.");
    expect(rows[2]).toHaveTextContent("Gouda Cheese");
    expect(rows[2]).toHaveTextContent("0/12 pcs.");
    expect(within(card).getByText("Put on")).toBeInTheDocument();
    expect(within(card).getByText("Fridge A")).toBeInTheDocument();
    expect(within(card).getByText(/Fruit/)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "33",
    );
    expect(screen.getAllByText("1 of 3").length).toBeGreaterThan(0);
    expect(
      await screen.findByRole("heading", {
        name: "Delivery from Hurtownia Kowalski",
      }),
    ).toBeInTheDocument();
  });

  it("shows each line's code to scan, on the card and in the list", async () => {
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("rice", "Jasmine Rice", { product_code: "5901234123457" }),
            line("plums", "Damson Plums", { product_code: "PLUM-1" }),
          ]),
        ),
      ),
    );

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

    const card = await screen.findByRole("region", { name: "Jasmine Rice" });
    expect(within(card).getByText("5901234123457")).toBeInTheDocument();
    const rows = within(
      screen.getByRole("list", { name: "Lines" }),
    ).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("5901234123457");
    expect(rows[1]).toHaveTextContent("PLUM-1");
  });

  it("records the first count that opened the receipt, once", async () => {
    serveDocument();
    const posted: Record<string, unknown>[] = [];
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(session([line("plums", "Damson Plums")])),
      ),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        posted.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: 7,
          expected_quantity: 10,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    rememberPendingFirstCount(DOC, {
      lineIndex: 0,
      quantity: 7,
      code: "SHORTAGE",
      reason: "Three left on the truck",
      replaceScans: false,
      heldQuantity: 0,
    });

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual(
      expect.objectContaining({
        line_id: "plums",
        received_quantity: 7,
        discrepancy_code: "SHORTAGE",
        discrepancy_reason: "Three left on the truck",
      }),
    );
    await settle();
    expect(posted).toHaveLength(1);
  });

  /**
   * A receipt whose first count waits behind its location label. `sent` is
   * what reaches the server, in order: each code, and "count".
   */
  function serveFirstCountBehindLabel(
    answerLabel: (nth: number) => Promise<string>,
  ) {
    const sent: string[] = [];
    let scans = 0;
    const answered = {
      line_id: null,
      product_name: null,
      received_quantity: 0,
      expected_quantity: 0,
      uom_symbol: null,
      message: "",
      session_complete: false,
    };
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("plums", "Damson Plums"),
            line("gouda", "Gouda Cheese"),
          ]),
        ),
      ),
      http.post(`${BASE}/session-1/scan`, async ({ request }) => {
        const { barcode } = (await request.json()) as { barcode: string };
        sent.push(barcode);
        return HttpResponse.json({
          ...answered,
          status: await answerLabel(scans++),
          shelf_id: "loc-a",
        });
      }),
      http.post(`${BASE}/session-1/short-receive`, () => {
        sent.push("count");
        return HttpResponse.json({
          ...answered,
          status: "short_receive_confirmed",
          line_id: "plums",
          received_quantity: 10,
          expected_quantity: 10,
        });
      }),
    );
    rememberPendingFirstCount(DOC, {
      lineIndex: 0,
      quantity: 10,
      code: "",
      replaceScans: false,
      shelfCode: "LOC-A",
      shelfId: "loc-a",
    });
    return sent;
  }

  it("holds the worker's scans until the count that opened the receipt has landed", async () => {
    const label = gate();
    const sent = serveFirstCountBehindLabel(async (nth) => {
      if (nth === 0) await label.promise;
      return "shelf_confirmed";
    });
    // Read while the receipt was being made.
    rememberPendingScan(DOC, "EARLY");

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await waitFor(() => expect(sent).toEqual(["LOC-A"]));
    await userEvent.type(
      screen.getByRole("textbox", { name: "Scan any product" }),
      "LATE{Enter}",
    );
    await turns();

    expect(sent).toEqual(["LOC-A"]);
    expect(screen.getByRole("button", { name: /^Correct/ })).toBeDisabled();

    label.open();
    await waitFor(() =>
      expect(sent).toEqual(["LOC-A", "count", "EARLY", "LATE"]),
    );
    expect(screen.getByRole("button", { name: /^Correct/ })).toBeEnabled();
  });

  it("takes the worker's scan when the replayed label was not accepted", async () => {
    const sent = serveFirstCountBehindLabel(async (nth) =>
      nth === 0 ? "wrong_shelf" : "shelf_confirmed",
    );

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await waitFor(() => expect(sent).toEqual(["LOC-A"]));
    await settle();
    await userEvent.type(
      screen.getByRole("textbox", { name: "Scan any product" }),
      "LOC-A{Enter}",
    );

    await waitFor(() => expect(sent).toEqual(["LOC-A", "LOC-A", "count"]));
  });

  it("keeps saying how much of a counted item went to quarantine, and why", async () => {
    // The card shows only the next open item; an item counted with part of
    // it quarantined left the screen with no trace of that part.
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("butter", "Butter Extra 82%", {
              status: "short",
              expected_quantity: 12,
              received_quantity: 10,
              held_quantity: 2,
              discrepancy_code: "DAMAGE",
            }),
            line("plums", "Damson Plums"),
          ]),
        ),
      ),
    );

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

    await screen.findByRole("region", { name: "Damson Plums" });
    // The received figure sits in the same entry as the quarantined part
    // and its reason, not on the next item's card.
    const entry = screen
      .getByText("2 pcs. in quarantine — Damage")
      .closest("li");
    expect(entry).not.toBeNull();
    expect(
      within(entry as HTMLElement).getByText("Butter Extra 82%"),
    ).toBeInTheDocument();
    expect(
      within(entry as HTMLElement).getByText("10/12 pcs."),
    ).toBeInTheDocument();
  });

  it("wraps a product name without spaces on the card and in the held list", async () => {
    // overflow-wrap needs the class on the text's own element: the card
    // would otherwise grow past a 390 px screen and scroll the sheet.
    const name =
      "Supercalifragilisticexpialidociousproductnamewithoutspaces123456";
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("held", `${name}-held`, {
              status: "short",
              expected_quantity: 12,
              received_quantity: 10,
              held_quantity: 2,
              discrepancy_code: "DAMAGE",
            }),
            line("open", `${name}-open`),
          ]),
        ),
      ),
    );

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

    const card = await screen.findByRole("region", { name: `${name}-open` });
    const heading = within(card).getByRole("heading", { name: `${name}-open` });
    expect(heading).toHaveClass("[overflow-wrap:anywhere]");
    const heldEntry = screen
      .getByText(/in quarantine/)
      .closest("li") as HTMLElement;
    const held = within(heldEntry).getByText(`${name}-held`);
    expect(held).toHaveClass("[overflow-wrap:anywhere]");
    expect(held).not.toHaveClass("truncate");
  });

  it("keeps a name's number on the line of its unit", async () => {
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([line("curd", "Cottage cheese 200 g, 4 in a tray")]),
        ),
      ),
    );

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

    const card = await screen.findByRole("region", {
      name: "Cottage cheese 200 g, 4 in a tray",
    });
    expect(within(card).getByRole("heading").textContent).toBe(
      "Cottage cheese 200\u00a0g, 4\u00a0in a tray",
    );
  });

  it("records the count set with the buttons as the line's total and moves to the next item", async () => {
    serveDocument();
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(reopened())),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: 8,
          expected_quantity: 10,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    const count = within(card).getByRole("spinbutton", {
      name: "How many of Damson Plums arrived",
    });
    await user.clear(count);
    await user.type(count, "8");

    expect(
      within(card).getByText("2 pcs. missing. It stays expected on the order."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Correct, next" }));
    await confirmMissing(user);

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      line_id: "plums",
      received_quantity: 8,
      replace_scans: false,
    });
    expect(
      await screen.findByRole("region", { name: "Gouda Cheese" }),
    ).toBeInTheDocument();
    // The last open item finishes the delivery instead of moving on.
    expect(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    ).toBeInTheDocument();
  });

  it("asks why a count is short on the card and sends the picked reason", async () => {
    serveDocument();
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(reopened())),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: 9,
          expected_quantity: 10,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    const count = within(card).getByRole("spinbutton", {
      name: "How many of Damson Plums arrived",
    });
    await user.clear(count);
    await user.type(count, "10");
    // A full count leaves nothing to explain.
    expect(
      within(card).queryByRole("combobox", { name: "Discrepancy" }),
    ).not.toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Decrease" }));
    const reason = within(card).getByRole("combobox", { name: "Discrepancy" });
    expect(reason).toHaveValue("SHORTAGE");
    await user.selectOptions(reason, "DAMAGE");
    await user.click(screen.getByRole("button", { name: "Correct, next" }));
    await confirmMissing(user);

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      received_quantity: 9,
      discrepancy_code: "DAMAGE",
    });
  });

  it("says the goods missing beside a held part are a shortage, and asks why when nothing is left to hold", async () => {
    serveDocument();
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("plums", "Damson Plums", {
              held_quantity: 2,
              discrepancy_code: "DAMAGE",
            }),
          ]),
        ),
      ),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: 0,
          expected_quantity: 10,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    const user = userEvent.setup();
    const said =
      "The missing goods are recorded as a shortage and stay expected. The reason above is only for the goods in quarantine.";

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    const count = within(card).getByRole("spinbutton", {
      name: "How many of Damson Plums arrived",
    });
    await user.clear(count);
    await user.type(count, "7");
    expect(within(card).getByText(said)).toBeInTheDocument();
    expect(
      within(card).queryByRole("combobox", { name: "Discrepancy" }),
    ).not.toBeInTheDocument();

    await user.clear(count);
    await user.type(count, "10");
    expect(within(card).queryByText(said)).not.toBeInTheDocument();

    // Nothing arrived, so nothing is held back and the reason is the gap's.
    await user.clear(count);
    await user.type(count, "0");
    expect(within(card).queryByText(said)).not.toBeInTheDocument();
    await user.selectOptions(
      within(card).getByRole("combobox", { name: "Discrepancy" }),
      "COUNT_VARIANCE",
    );
    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );
    await confirmMissing(user);
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      received_quantity: 0,
      discrepancy_code: "COUNT_VARIANCE",
    });
  });

  it("leaves the held part of a saved draft to the server on a plain count", async () => {
    serveDocument();
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("plums", "Damson Plums", {
              held_quantity: 2,
              discrepancy_code: "QUALITY_HOLD",
            }),
          ]),
        ),
      ),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: 10,
          expected_quantity: 10,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    expect(
      within(card).getByText(/in quarantine — Quality hold/),
    ).toBeInTheDocument();
    const count = within(card).getByRole("spinbutton", {
      name: "How many of Damson Plums arrived",
    });
    await user.clear(count);
    await user.type(count, "10");
    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).not.toHaveProperty("held_quantity");
    // Still said once the card has moved on.
    expect(await screen.findByText(/Quality hold/)).toBeInTheDocument();
  });

  it("records part of the count as damaged, with the reason, from the card", async () => {
    serveDocument();
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(reopened())),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: 10,
          expected_quantity: 10,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    const count = within(card).getByRole("spinbutton", {
      name: "How many of Damson Plums arrived",
    });
    await user.clear(count);
    await user.type(count, "10");
    await user.click(
      within(card).getByRole("button", {
        name: "Some of it is damaged or on hold",
      }),
    );

    // The sheet opens on the count already set on the card, not on the scans.
    const sheet = await screen.findByRole("dialog", {
      name: "Record received quantity",
    });
    expect(within(sheet).getByTestId("short-receive-qty")).toHaveValue(10);
    await user.type(within(sheet).getByTestId("short-receive-held"), "2");
    expect(within(sheet).getByRole("combobox")).toHaveDisplayValue("Damage");
    await user.click(within(sheet).getByRole("button", { name: /Confirm/ }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      line_id: "plums",
      received_quantity: 10,
      held_quantity: 2,
      discrepancy_code: "DAMAGE",
    });
  });

  it("does not call goods nobody ordered still due", async () => {
    // The phone's list of goods with no order hands its counts to the
    // session as the lines' expected quantities: three bolts written down
    // read as "Still due 3 pcs." on a card nobody had ordered anything for.
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("bolt", "Hex Bolt", {
              expected_quantity: 3,
              from_order: false,
            }),
          ]),
        ),
      ),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Hex Bolt" });

    expect(within(card).getByText("Expected 3 pcs.")).toBeInTheDocument();
    expect(within(card).queryByText(/Still due/)).not.toBeInTheDocument();
    expect(
      within(card).getByText("3 pcs. fewer than expected."),
    ).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Increase" }));
    expect(
      within(card).getByText("2 pcs. fewer than expected."),
    ).toBeInTheDocument();
  });

  it("names no expected figure for goods only the sheet counted", async () => {
    // A product added beside an order, or scanned on a receipt with none,
    // starts at the sheet's own count of one: nobody expected it, and the
    // card read "Expected 1 pcs.".
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("yoghurt", "Yoghurt", {
              expected_quantity: 1,
              from_order: false,
              expected_is_count: true,
            }),
          ]),
        ),
      ),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Yoghurt" });

    expect(within(card).queryByText(/Expected/)).not.toBeInTheDocument();
    // Nothing was awaited, so there is no rest to have stayed behind.
    expect(
      screen.queryByRole("button", { name: /The rest did not come/ }),
    ).not.toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Increase" }));
    await user.click(within(card).getByRole("button", { name: "Decrease" }));
    await user.click(within(card).getByRole("button", { name: "Decrease" }));
    expect(within(card).queryByText(/than expected/)).not.toBeInTheDocument();
  });

  it.each([
    { typedCount: true, warns: false },
    { typedCount: false, warns: true },
  ])(
    "warns about more than expected only for a promised figure (typed count: $typedCount)",
    async ({ typedCount, warns }) => {
      // The figure on the start card is a count somebody typed, not a
      // promise: raising it to what really arrived is the true count. A
      // delivery note's figure is a promise, and going past it says so.
      serveDocument();
      server.use(
        http.post(`${BASE}/start`, () =>
          HttpResponse.json(
            session([
              line("sugar", "Sugar", {
                expected_quantity: 1,
                from_order: false,
                expected_is_count: typedCount,
              }),
            ]),
          ),
        ),
      );
      const user = userEvent.setup();

      render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
      const card = await screen.findByRole("region", { name: "Sugar" });
      await user.click(within(card).getByRole("button", { name: "Increase" }));
      await user.click(within(card).getByRole("button", { name: "Increase" }));

      const note = within(card).queryByText("1 pcs. more than expected.");
      if (warns) expect(note).toBeInTheDocument();
      else expect(note).not.toBeInTheDocument();
    },
  );

  describe("goods counted on the sheet", () => {
    const typed = (id: string, name: string, quantity: number) =>
      line(id, name, {
        expected_quantity: quantity,
        from_order: false,
        expected_is_count: true,
      });
    const countOf = (name: string) =>
      screen.getByRole("spinbutton", { name: `How many of ${name} arrived` });
    const listed = () =>
      within(screen.getByRole("list", { name: "Lines" })).getAllByRole(
        "listitem",
      );
    /** Serves the lines, a scan that counts one sugar, and any count. */
    const serve = (lines: WmsReceiveLine[]) => {
      const counts: unknown[] = [];
      let scanned = 0;
      serveDocument();
      server.use(
        http.post(`${BASE}/start`, () => HttpResponse.json(session(lines))),
        http.post(`${BASE}/session-1/scan`, () => {
          scanned += 1;
          return HttpResponse.json({
            status: "received",
            line_id: "sugar",
            product_name: "Sugar",
            received_quantity: scanned,
            expected_quantity: 5,
            uom_symbol: "pcs",
            message: "",
            session_complete: false,
          });
        }),
        http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
          const asked = (await request.json()) as WmsReceiveScanResult;
          counts.push(asked.received_quantity);
          return HttpResponse.json({
            status: "short_receive_confirmed",
            line_id: asked.line_id,
            product_name: "Sugar",
            received_quantity: asked.received_quantity,
            expected_quantity: 5,
            uom_symbol: "pcs",
            message: "",
            session_complete: false,
          });
        }),
      );
      return counts;
    };

    it("receives the count typed there when it is confirmed untouched", async () => {
      const counts = serve([
        typed("sugar", "Sugar", 5),
        typed("tea", "Tea", 2),
      ]);
      const user = userEvent.setup();
      render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

      await screen.findByRole("region", { name: "Sugar" });
      expect(countOf("Sugar")).toHaveValue(5);
      // One figure: nobody expected these goods.
      expect(listed()[0]).toHaveTextContent(/^Sugar5 pcs\.$/);
      await user.click(screen.getByRole("button", { name: "Correct, next" }));

      await screen.findByRole("region", { name: "Tea" });
      expect(countOf("Tea")).toHaveValue(2);
      expect(counts).toEqual([5]);
    });

    it("keeps a count confirmed at nothing at nothing", async () => {
      serve([
        { ...typed("sugar", "Sugar", 5), status: "short" },
        typed("tea", "Tea", 2),
      ]);
      render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

      await screen.findByRole("region", { name: "Tea" });
      expect(listed()[0]).toHaveTextContent(/^Sugar0 pcs\.$/);
    });

    it("does not lower the count when the product is scanned to find its card", async () => {
      serve([typed("tea", "Tea", 2), typed("sugar", "Sugar", 5)]);
      const user = userEvent.setup();
      render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
      await screen.findByRole("region", { name: "Tea" });

      scanIntoField(
        "SUGAR",
        screen.getByRole("textbox", { name: "Scan any product" }),
      );
      const card = await screen.findByRole("region", { name: "Sugar" });
      expect(countOf("Sugar")).toHaveValue(5);
      expect(within(card).queryByText(/counted so far/)).toBeNull();

      // Corrected down, then scanned again: the correction stands.
      await user.click(within(card).getByRole("button", { name: "Decrease" }));
      pauseBeforeScan(400);
      scanIntoField(
        "SUGAR",
        screen.getByRole("textbox", { name: "Scan any product" }),
      );
      await screen.findByText("Scanned");
      expect(countOf("Sugar")).toHaveValue(4);
    });

    it("keeps a count corrected before the receipt was made", async () => {
      rememberOpenedCounts(DOC, [3, null]);
      serve([typed("sugar", "Sugar", 5), typed("tea", "Tea", 2)]);
      render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

      await screen.findByRole("region", { name: "Sugar" });
      expect(countOf("Sugar")).toHaveValue(3);
      expect(listed()[1]).toHaveTextContent(/^Tea2 pcs\.$/);
      expect(openedCounts(DOC)).toEqual([]);
    });
  });

  describe("finishing without the rest beside a card with an unsaved count", () => {
    const extra = () =>
      line("sugar", "Sugar", {
        expected_quantity: 5,
        from_order: false,
        expected_is_count: true,
      });
    const serve = (lines: WmsReceiveLine[]) => {
      const posted: Array<[unknown, unknown]> = [];
      let cancelled = false;
      serveDocument();
      server.use(
        http.post(`${BASE}/start`, () => HttpResponse.json(session(lines))),
        http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
          const asked = (await request.json()) as WmsReceiveScanResult;
          posted.push([asked.line_id, asked.received_quantity]);
          return HttpResponse.json({
            status: "short_receive_confirmed",
            session_complete: false,
          });
        }),
        http.get(`${BASE}/session-1`, () =>
          HttpResponse.json(
            session(
              lines.map((ln) =>
                posted.some(([id]) => id === ln.id)
                  ? { ...ln, status: "short" }
                  : ln,
              ),
            ),
          ),
        ),
        http.post(`${BASE}/session-1/cancel`, () => {
          cancelled = true;
          return HttpResponse.json({ status: "cancelled" });
        }),
      );
      return { posted, cancelled: () => cancelled };
    };
    const finishRest = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(
        screen.getByRole("button", { name: "The rest did not come — finish" }),
      );
      const ask = await screen.findByRole("alertdialog");
      expect(ask).toHaveTextContent(
        "1 line is not confirmed. What was scanned of it is received; the rest stays expected on the order. 1 line with a count not confirmed yet stays open for you to confirm.",
      );
      await user.click(
        within(ask).getByRole("button", { name: "Finish receiving" }),
      );
    };

    it("leaves goods counted on the sheet open, and puts nothing away", async () => {
      const asked = serve([line("plums", "Damson Plums"), extra()]);
      const onClose = vi.fn();
      const user = userEvent.setup();
      render(<WmsReceivingView documentId={DOC} onClose={onClose} />);
      await screen.findByRole("region", { name: "Damson Plums" });

      await finishRest(user);

      const card = await screen.findByRole("region", { name: "Sugar" });
      expect(within(card).getByRole("spinbutton")).toHaveValue(5);
      expect(asked.posted).toEqual([["plums", 0]]);
      expect(asked.cancelled()).toBe(false);
      expect(onClose).not.toHaveBeenCalled();
      // Nothing is left that was waited for.
      expect(
        screen.queryByRole("button", { name: /The rest did not come/ }),
      ).toBeNull();
    });

    it("leaves an ordered line open while its count is only on the card", async () => {
      const asked = serve([
        line("plums", "Damson Plums"),
        line("gouda", "Gouda Cheese"),
      ]);
      const user = userEvent.setup();
      render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
      const card = await screen.findByRole("region", { name: "Damson Plums" });
      await user.click(within(card).getByRole("button", { name: "Increase" }));

      await finishRest(user);

      await waitFor(() => expect(asked.posted).toEqual([["gouda", 0]]));
      expect(
        within(screen.getByRole("region", { name: "Damson Plums" })).getByRole(
          "spinbutton",
        ),
      ).toHaveValue(1);
    });
  });

  it("brings back a count typed and not confirmed after Back and resume", async () => {
    serveDocument();
    server.use(http.post(`${BASE}/start`, () => HttpResponse.json(reopened())));
    const user = userEvent.setup();

    const first = render(
      <WmsReceivingView documentId={DOC} onClose={vi.fn()} />,
    );
    let card = await screen.findByRole("region", { name: "Damson Plums" });
    await user.click(within(card).getByRole("button", { name: "Increase" }));
    await user.click(within(card).getByRole("button", { name: "Increase" }));
    expect(
      within(card).getByText("8 pcs. missing. It stays expected on the order."),
    ).toBeInTheDocument();
    // The count is only on this phone, so the header speaks of confirmed lines.
    expect(screen.getByText("Confirmed lines are saved")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back" }));
    first.unmount();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    card = await screen.findByRole("region", { name: "Damson Plums" });
    expect(
      within(card).getByText("8 pcs. missing. It stays expected on the order."),
    ).toBeInTheDocument();
  });

  it("asks before a count past the tolerance lands, then sends it confirmed", async () => {
    // A worker who may receive over tolerance is asked, not refused: the
    // session names the surplus, records nothing, and takes the same count
    // again with the answer.
    serveDocument();
    const confirmations: (string | null)[] = [];
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(reopened())),
      http.post(`${BASE}/session-1/short-receive`, ({ request }) => {
        const confirmed = new URL(request.url).searchParams.get(
          "confirm_surplus",
        );
        confirmations.push(confirmed);
        return confirmed === "true"
          ? HttpResponse.json({
              status: "short_receive_confirmed",
              line_id: "plums",
              product_name: "Damson Plums",
              received_quantity: 12,
              expected_quantity: 10,
              uom_symbol: "pcs",
              message: "",
              session_complete: false,
            })
          : HttpResponse.json(
              {
                detail: {
                  code: "SURPLUS_NEEDS_CONFIRMATION",
                  message:
                    "Damson Plums: receiving 12 is 2 more than the 10 left on order PO/2026/002, line 2. Receive the surplus?",
                },
              },
              { status: 409 },
            );
      }),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    const count = within(card).getByRole("spinbutton", {
      name: "How many of Damson Plums arrived",
    });
    await user.clear(count);
    await user.type(count, "12");
    await user.click(screen.getByRole("button", { name: "Correct, next" }));

    const question = await screen.findByRole("alertdialog");
    expect(question).toHaveTextContent(
      "receiving 12 is 2 more than the 10 left on order PO/2026/002, line 2",
    );
    // Nothing was recorded: the card behind the question is still the one
    // in hand.
    expect(
      screen.getByRole("region", { name: "Damson Plums", hidden: true }),
    ).toBeInTheDocument();

    await user.click(
      within(question).getByRole("button", { name: "Receive the surplus" }),
    );

    expect(
      await screen.findByRole("region", { name: "Gouda Cheese" }),
    ).toBeInTheDocument();
    expect(confirmations).toEqual([null, "true"]);
  });

  it("takes a scanned product in any order", async () => {
    serveDocument();
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(reopened())),
      http.post(`${BASE}/session-1/scan`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          status: "received",
          line_id: "gouda",
          product_name: "Gouda Cheese",
          received_quantity: 1,
          expected_quantity: 12,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Damson Plums" });
    scanIntoField(
      "8710000000001",
      screen.getByRole("textbox", {
        name: "Scan any product",
      }) as HTMLInputElement,
    );

    const card = await screen.findByRole("region", { name: "Gouda Cheese" });
    // The scan recorded one piece at once, with no identify-only mode.
    expect(body).toMatchObject({ barcode: "8710000000001", quantity: 1 });
    expect(body).not.toHaveProperty("identify");
    expect(within(card).getByText("Scanned")).toBeInTheDocument();
    expect(within(card).getByRole("spinbutton")).toHaveValue(1);
    // A plan no rule made still says why it chose the location.
    expect(within(card).getByText("Fridge B")).toBeInTheDocument();
    expect(
      within(card).getByText("Where the rest of it already is"),
    ).toBeInTheDocument();
  });

  it("counts a piece per scan, saves each scan at once, and resumes with what was saved", async () => {
    serveDocument();
    const received: { plums: number } = { plums: 0 };
    const scans: Record<string, unknown>[] = [];
    const current = () =>
      session([
        line("plums", "Damson Plums", {
          expected_quantity: 6,
          received_quantity: received.plums,
        }),
      ]);
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(current())),
      http.post(`${BASE}/session-1/scan`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        scans.push(body);
        received.plums += Number(body.quantity ?? 1);
        return HttpResponse.json({
          status: "received",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: received.plums,
          expected_quantity: 6,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    const field = () =>
      screen.getByRole("textbox", {
        name: "Scan any product",
      }) as HTMLInputElement;
    const first = render(
      <WmsReceivingView documentId={DOC} onClose={vi.fn()} />,
    );
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    expect(
      within(card).getByRole("spinbutton", {
        name: "How many of Damson Plums arrived",
      }),
    ).toHaveValue(0);

    scanIntoField("PLUMS-CODE", field());
    await waitFor(() =>
      expect(
        within(card).getByRole("spinbutton", {
          name: "How many of Damson Plums arrived",
        }),
      ).toHaveValue(1),
    );
    // A second deliberate scan, past the scanner's double-read window.
    pauseBeforeScan(400);
    scanIntoField("PLUMS-CODE", field());
    await waitFor(() =>
      expect(
        within(card).getByRole("spinbutton", {
          name: "How many of Damson Plums arrived",
        }),
      ).toHaveValue(2),
    );

    expect(scans).toEqual([
      { barcode: "PLUMS-CODE", quantity: 1 },
      { barcode: "PLUMS-CODE", quantity: 1 },
    ]);
    const rows = within(
      screen.getByRole("list", { name: "Lines" }),
    ).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("2/6 pcs.");

    // Leaving the session keeps the two scans: the server already holds them.
    const onClose = vi.fn();
    first.unmount();
    render(<WmsReceivingView documentId={DOC} onClose={onClose} />);
    const resumed = await screen.findByRole("region", {
      name: "Damson Plums",
    });
    expect(
      within(resumed).getByRole("spinbutton", {
        name: "How many of Damson Plums arrived",
      }),
    ).toHaveValue(2);
    expect(
      within(screen.getByRole("list", { name: "Lines" })).getByRole("listitem"),
    ).toHaveTextContent("2/6 pcs.");
  });

  it("sends the scans that opened the receipt, once and in order", async () => {
    serveDocument();
    const scanned: string[] = [];
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(session([line("plums", "Damson Plums")])),
      ),
      http.post(`${BASE}/session-1/scan`, async ({ request }) => {
        scanned.push(((await request.json()) as { barcode: string }).barcode);
        return HttpResponse.json({
          status: "received",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: scanned.length,
          expected_quantity: 10,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    rememberPendingScan(DOC, "FIRST");
    rememberPendingScan(DOC, "SECOND");

    const first = render(
      <WmsReceivingView documentId={DOC} onClose={vi.fn()} />,
    );
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    await waitFor(() =>
      expect(within(card).getByRole("spinbutton")).toHaveValue(2),
    );
    expect(within(card).getByText("Scanned")).toBeInTheDocument();

    first.unmount();
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Damson Plums" });
    await settle();
    expect(scanned).toEqual(["FIRST", "SECOND"]);
  });

  it("goes on scanning when the camera's scan made the receipt, and holds back the code still in view", async () => {
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(session([line("plums", "Damson Plums")])),
      ),
    );
    rememberPendingCamera(DOC, "PLUMS");

    const first = render(
      <WmsReceivingView documentId={DOC} onClose={vi.fn()} />,
    );
    const scanner = await screen.findByRole("dialog", {
      name: "Scanner",
    });
    // The card stands over the picture, with its button in reach.
    expect(
      within(scanner).getByRole("region", { name: "Damson Plums" }),
    ).toBeInTheDocument();
    expect(
      within(scanner).getByRole("button", { name: /^Correct/ }),
    ).toBeInTheDocument();
    expect(camera.options).toEqual(
      expect.objectContaining({ open: true, alreadyRead: "PLUMS" }),
    );

    // Opened again later, the session leaves the camera to its button.
    first.unmount();
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Damson Plums" });
    expect(
      screen.queryByRole("dialog", { name: "Scanner" }),
    ).not.toBeInTheDocument();
    expect(camera.options.open).toBe(false);
  });

  it("keeps the card after a scan that does not fill the line, until the count is confirmed", async () => {
    serveDocument();
    let shortReceived = false;
    let completed = false;
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([line("nut", "Hex Nut", { expected_quantity: 2 })]),
        ),
      ),
      // As the server answers: the scan counts one piece and the line still
      // waits for the second.
      http.get(`${BASE}/session-1`, () =>
        HttpResponse.json(
          session([
            line("nut", "Hex Nut", {
              expected_quantity: 2,
              received_quantity: 1,
            }),
          ]),
        ),
      ),
      http.post(`${BASE}/session-1/scan`, async ({ request }) => {
        const sent = (await request.json()) as Record<string, unknown>;
        expect(sent).toMatchObject({ quantity: 1 });
        return HttpResponse.json({
          status: "received",
          line_id: "nut",
          product_name: "Hex Nut",
          received_quantity: 1,
          expected_quantity: 2,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
      http.post(`${BASE}/session-1/short-receive`, () => {
        shortReceived = true;
        return HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "nut",
          product_name: "Hex Nut",
          received_quantity: 1,
          expected_quantity: 1,
          uom_symbol: "pcs",
          message: "",
          session_complete: true,
        });
      }),
      http.patch(`/api/v1/warehouse/documents/${DOC}/complete`, () => {
        completed = true;
        return HttpResponse.json({
          id: DOC,
          number: "PZ/2026/015",
          type: "IN",
          status: "COMPLETED",
          reversed_by_id: null,
          lines: [],
        });
      }),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Hex Nut" });
    scanIntoField(
      "RV-NUT",
      screen.getByRole("textbox", {
        name: "Scan any product",
      }) as HTMLInputElement,
    );

    const card = await screen.findByRole("region", { name: "Hex Nut" });
    expect(await within(card).findByText("Scanned")).toBeInTheDocument();
    expect(within(card).getByRole("spinbutton")).toHaveValue(1);
    expect(shortReceived).toBe(false);
    expect(completed).toBe(false);

    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );
    await confirmMissing(user);
    expect(
      await screen.findByRole("heading", { name: "Received 1 line" }),
    ).toBeInTheDocument();
    expect(shortReceived).toBe(true);

    // The phone is turned, or the window widened: the document is completed,
    // so no summary comes back offering to complete it.
    act(() => widen());
    expect(
      screen.getByRole("heading", { name: "Received 1 line" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Complete and post stock" }),
    ).not.toBeInTheDocument();
  });

  it("names the shelf by its code, and offers one when the plan is the whole warehouse", async () => {
    serveDocument();
    const order: string[] = [];
    // The plans are read again after the shelf is named, and that answer
    // may arrive after the count: it is the server's view from before it.
    let counted: () => void = () => undefined;
    const countLanded = new Promise<void>((resolve) => (counted = resolve));
    serveLocations([
      { id: "wh", name: "Main Warehouse", short_code: "MAIN", is_leaf: false },
      {
        id: "shelf-a2",
        name: "Aisle A, shelf 2",
        parent_id: "wh",
        short_code: "A-02-01",
      },
    ]);
    const bolts = line("bolts", "Hex Bolt M8", {
      expected_quantity: 5,
      planned_location_id: "wh",
      planned_location_name: "Main Warehouse",
      planned_source: "document",
      suggested_location_id: "shelf-a2",
      suggested_location_name: "Aisle A, shelf 2",
      suggested_source: "stock",
    });
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(session([bolts]))),
      http.patch(
        `/api/v1/warehouse/documents/${DOC}/lines/doc-bolts`,
        async ({ request }) => {
          const sent = (await request.json()) as Record<string, unknown>;
          order.push(`target:${String(sent.target_location_id)}`);
          return HttpResponse.json({ id: DOC, lines: [] });
        },
      ),
      http.get(`${BASE}/session-1`, async () => {
        const stale = session([{ ...bolts, target_location_id: "shelf-a2" }]);
        await countLanded;
        // After the count's own answer has reached the screen.
        await nextTurn(10);
        return HttpResponse.json(stale);
      }),
      http.post(`${BASE}/session-1/short-receive`, () => {
        order.push("count");
        counted();
        return HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "bolts",
          product_name: "Hex Bolt M8",
          received_quantity: 5,
          expected_quantity: 5,
          uom_symbol: "pcs",
          message: "",
          session_complete: true,
        });
      }),
      http.patch(`/api/v1/warehouse/documents/${DOC}/complete`, () =>
        HttpResponse.json({
          id: DOC,
          number: "PZ/2026/015",
          type: "IN",
          status: "COMPLETED",
          reversed_by_id: null,
          lines: [],
        }),
      ),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Hex Bolt M8" });
    expect(await within(card).findByText("A-02-01")).toBeInTheDocument();
    expect(within(card).getByText("Aisle A, shelf 2")).toBeInTheDocument();
    expect(
      within(card).getByText("The product already lies here"),
    ).toBeInTheDocument();
    expect(within(card).queryByText(/Main Warehouse/)).not.toBeInTheDocument();
    const count = within(card).getByRole("spinbutton", {
      name: "How many of Hex Bolt M8 arrived",
    });
    await user.clear(count);
    await user.type(count, "5");

    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );
    // What the card said is where the goods are booked: the shelf is named
    // on the line before the count lands.
    await waitFor(() => expect(order).toEqual(["target:shelf-a2", "count"]));
    // The late plans do not take the count back.
    expect(
      await screen.findByRole("heading", { name: "Received 1 line" }),
    ).toBeInTheDocument();
    await settle();
    expect(
      screen.getByRole("heading", { name: "Received 1 line" }),
    ).toBeInTheDocument();
  });

  it("says why the shelf was refused, and counts nothing onto it", async () => {
    // The catch here once returned quietly, trusting "the mutation's own
    // toast" — `mutateAsync` gets none, so the press simply did nothing.
    serveLocations([
      { id: "wh", name: "Main Warehouse", short_code: "MAIN", is_leaf: false },
      {
        id: "shelf-a2",
        name: "Aisle A, shelf 2",
        parent_id: "wh",
        short_code: "A-02-01",
      },
    ]);
    const bolts = line("bolts", "Hex Bolt M8", {
      expected_quantity: 5,
      planned_location_id: "wh",
      planned_location_name: "Main Warehouse",
      planned_source: "document",
      suggested_location_id: "shelf-a2",
      suggested_location_name: "Aisle A, shelf 2",
      suggested_source: "stock",
    });
    const counted = vi.fn();
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(session([bolts]))),
      http.patch(`/api/v1/warehouse/documents/${DOC}/lines/doc-bolts`, () =>
        HttpResponse.json({ detail: "This shelf is full" }, { status: 400 }),
      ),
      http.post(`${BASE}/session-1/short-receive`, () => {
        counted();
        return HttpResponse.json({});
      }),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Hex Bolt M8" });
    expect(await within(card).findByText("A-02-01")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );
    await confirmMissing(user);

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("This shelf is full"),
    );
    expect(counted).not.toHaveBeenCalled();
  });

  it("books a location label answered late on the item it was read for", async () => {
    serveDocument();
    serveLocations([
      { id: "wh", name: "Main Warehouse", is_leaf: false },
      {
        id: "shelf-a2",
        name: "Aisle A, shelf 2",
        parent_id: "wh",
        short_code: "A-02-01",
      },
    ]);
    const targeted: string[] = [];
    let release: (() => void) | undefined;
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(reopened())),
      http.get(`${BASE}/session-1`, () => HttpResponse.json(reopened())),
      http.get("/api/v1/labels/scan/:code", async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json({
          status: "storage_context",
          label_code: "A-02-01",
          action: "set_storage_context",
          location: { id: "shelf-a2", name: "Aisle A, shelf 2", icon: "shelf" },
        });
      }),
      http.patch(
        `/api/v1/warehouse/documents/${DOC}/lines/:lineId`,
        ({ params }) => {
          targeted.push(params.lineId as string);
          return HttpResponse.json({ id: DOC, lines: [] });
        },
      ),
      http.post(`${BASE}/session-1/short-receive`, () =>
        HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: 10,
          expected_quantity: 10,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        }),
      ),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    await user.click(
      within(card).getByRole("button", { name: "I'm putting it elsewhere" }),
    );
    await user.type(
      within(card).getByPlaceholderText("Scan the location label"),
      "A-02-01{Enter}",
    );
    await waitFor(() => expect(release).toBeDefined());

    // The worker does not wait: the plums are confirmed and the next card is
    // up when the label's lookup comes back.
    await user.click(screen.getByRole("button", { name: "Correct, next" }));
    await confirmMissing(user);
    await screen.findByRole("region", { name: "Gouda Cheese" });
    await act(async () => release!());

    await waitFor(() => expect(targeted).toEqual(["doc-plums"]));
  });

  it("says a scanned shelf label is archived, not that it is not a location", async () => {
    serveDocument();
    serveLocations([
      { id: "hala", name: "Hala B", settings: { archived: true } },
    ]);
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(reopened())),
      http.get(`${BASE}/session-1`, () => HttpResponse.json(reopened())),
      http.get("/api/v1/labels/scan/:code", () =>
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
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    await user.click(
      within(card).getByRole("button", { name: "I'm putting it elsewhere" }),
    );
    await user.type(
      within(card).getByPlaceholderText("Scan the location label"),
      "LOC-KIG9{Enter}",
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "This location is archived: Hala B",
      ),
    );
    expect(toast.error).not.toHaveBeenCalledWith(
      "That is not a location label",
    );
  });

  it("asks for a shelf when nothing names one, without the plan's jargon", async () => {
    serveDocument();
    serveLocations([
      { id: "wh", name: "Main Warehouse", is_leaf: false },
      {
        id: "shelf-a2",
        name: "Aisle A, shelf 2",
        parent_id: "wh",
        short_code: "A-02-01",
      },
    ]);
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("bolts", "Hex Bolt M8", {
              planned_location_id: "wh",
              planned_location_name: "Main Warehouse",
              planned_source: "document",
            }),
          ]),
        ),
      ),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Hex Bolt M8" });
    const choose = await within(card).findByRole("button", {
      name: "Choose a location",
    });
    // The destination chosen on the document is where the line is booked.
    expect(
      within(card).getByText("→ Main Warehouse · destination"),
    ).toBeInTheDocument();

    await user.click(choose);
    const picker = within(card).getByRole("combobox", {
      name: "Line location",
    });
    // The prompt is what the field says, not a row anybody can pick; and the
    // plan's own words are no choice for the person holding the box.
    expect(picker).toHaveTextContent("Choose a location");
    await user.click(picker);
    expect(
      await screen.findByRole("option", { name: /Aisle A, shelf 2/ }),
    ).toBeInTheDocument();

    expect(within(card).queryByText(/^Automatic/)).not.toBeInTheDocument();
  });

  describe("goods confirmed as missing", () => {
    const countField = (name: string) =>
      screen.findByRole("spinbutton", { name: `How many of ${name} arrived` });

    /** A delivery of `lines`, and what its session was asked to record. */
    function serve(lines: WmsReceiveLine[]) {
      serveDocument();
      const sent = { counts: [] as Record<string, unknown>[], completed: 0 };
      const held = new Map(lines.map((ln) => [ln.id, ln]));
      server.use(
        http.post(`${BASE}/start`, () =>
          HttpResponse.json(session([...held.values()])),
        ),
        http.post(`${BASE}/session-1/scan`, () => {
          const target = lines[0];
          const received = (held.get(target.id)?.received_quantity ?? 0) + 1;
          held.set(target.id, { ...target, received_quantity: received });
          return HttpResponse.json({
            status: "received",
            line_id: target.id,
            product_name: target.product_name,
            received_quantity: received,
            expected_quantity: target.expected_quantity,
            uom_symbol: "pcs",
            message: "",
            session_complete: false,
          });
        }),
        http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
          const body = (await request.json()) as {
            line_id: string;
            received_quantity: number;
          };
          sent.counts.push(body);
          const target = held.get(body.line_id)!;
          held.set(target.id, {
            ...target,
            received_quantity: body.received_quantity,
            status:
              body.received_quantity < target.expected_quantity
                ? "short"
                : "received",
          });
          return HttpResponse.json({
            status: "short_receive_confirmed",
            line_id: target.id,
            product_name: target.product_name,
            received_quantity: body.received_quantity,
            expected_quantity: target.expected_quantity,
            uom_symbol: "pcs",
            message: "",
            session_complete: [...held.values()].every(
              (ln) => ln.status !== "pending",
            ),
          });
        }),
        http.post(`${BASE}/session-1/complete`, () =>
          HttpResponse.json(session([], "completed")),
        ),
        http.patch(`/api/v1/warehouse/documents/${DOC}/complete`, () => {
          sent.completed += 1;
          return HttpResponse.json({
            id: DOC,
            number: "PZ/2026/015",
            type: "IN",
            status: "COMPLETED",
            reversed_by_id: null,
            lines: [...held.values()].map((ln) => ({
              id: ln.document_line_id,
              done_quantity: String(ln.received_quantity),
            })),
          });
        }),
      );
      render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
      return { sent, user: userEvent.setup() };
    }

    it("asks before the only line ends the receipt with nothing, and then does not say goods are in stock", async () => {
      const { sent, user } = serve([line("plums", "Damson Plums")]);
      await countField("Damson Plums");
      const finish = screen.getByRole("button", {
        name: "Correct, finish receiving",
      });

      await user.click(finish);
      const question = await screen.findByRole("alertdialog");
      expect(question).toHaveTextContent(
        "Nothing goes into stock and the receipt is completed.",
      );
      await user.click(
        within(question).getByRole("button", { name: "Keep receiving" }),
      );
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      await settle();
      expect(sent).toEqual({ counts: [], completed: 0 });

      await user.click(finish);
      await confirmMissing(user);

      expect(
        await screen.findByRole("heading", { name: "Nothing was received" }),
      ).toBeInTheDocument();
      expect(screen.getByText(/Stock did not change/)).toBeInTheDocument();
      expect(
        screen.queryByText(/The goods are in stock/),
      ).not.toBeInTheDocument();
      expect(sent.counts).toHaveLength(1);
      expect(sent.completed).toBe(1);
    });

    it("keeps the question up until the server has taken the count", async () => {
      const { sent, user } = serve([line("plums", "Damson Plums")]);
      let take!: () => void;
      const taken = new Promise<void>((resolve) => (take = resolve));
      server.use(http.post(`${BASE}/session-1/short-receive`, () => taken));
      await countField("Damson Plums");

      await user.click(
        screen.getByRole("button", { name: "Correct, finish receiving" }),
      );
      await confirmMissing(user);
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
      expect(sent.counts).toEqual([]);

      await act(async () => take());
      await waitFor(() => expect(sent.counts).toHaveLength(1));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("asks before a line is passed with part of it missing, and not again at a full last line", async () => {
      const { sent, user } = serve([
        line("plums", "Damson Plums"),
        line("gouda", "Gouda Cheese", { expected_quantity: 1 }),
      ]);
      const count = await countField("Damson Plums");
      await user.clear(count);
      await user.type(count, "8");
      await user.click(screen.getByRole("button", { name: "Correct, next" }));

      const question = await screen.findByRole("alertdialog", {
        name: "Confirm 2 pcs. missing?",
      });
      expect(question).toHaveTextContent("Damson Plums: 8 of 10 pcs. counted.");
      expect(sent.counts).toEqual([]);
      await confirmMissing(user);

      const last = await countField("Gouda Cheese");
      await user.clear(last);
      await user.type(last, "1");
      await user.click(
        screen.getByRole("button", { name: "Correct, finish receiving" }),
      );
      expect(
        await screen.findByRole("heading", { name: "Received 2 lines" }),
      ).toBeInTheDocument();
      expect(sent.counts).toHaveLength(2);
    });

    it("takes the question back when a scan changes the count under it", async () => {
      const { sent, user } = serve([
        line("plums", "Damson Plums"),
        line("gouda", "Gouda Cheese"),
      ]);
      const count = await countField("Damson Plums");
      await user.click(screen.getByRole("button", { name: "Correct, next" }));
      await screen.findByRole("alertdialog");

      act(() => camera.options.onCodeScanned?.("PLUMS-CODE"));

      await waitFor(() => expect(count).toHaveValue(1));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(sent.counts).toEqual([]);
    });
  });

  it("finishes without the rest with nothing counted: posts nothing and says so", async () => {
    // Nothing of the delivery came. Short-receiving every line and posting
    // the receipt read "Received 0 lines. The goods are in stock" and left a
    // numbered, completed receipt with nothing on it.
    serveDocument();
    let cancelled = false;
    let completed = false;
    let shortReceives = 0;
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("plums", "Damson Plums"),
            line("gouda", "Gouda Cheese"),
          ]),
        ),
      ),
      http.post(`${BASE}/session-1/short-receive`, () => {
        shortReceives += 1;
        return HttpResponse.json({ status: "short_receive_confirmed" });
      }),
      http.post(`${BASE}/session-1/cancel`, () => {
        cancelled = true;
        return HttpResponse.json({ status: "cancelled" });
      }),
      http.patch(`/api/v1/warehouse/documents/${DOC}/complete`, () => {
        completed = true;
        return HttpResponse.json({ id: DOC, status: "COMPLETED", lines: [] });
      }),
    );
    const onClose = vi.fn();
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={onClose} />);
    await screen.findByRole("region", { name: "Damson Plums" });
    await user.click(
      screen.getByRole("button", { name: "The rest did not come — finish" }),
    );
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Finish receiving",
      }),
    );

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(cancelled).toBe(true);
    expect(shortReceives).toBe(0);
    expect(completed).toBe(false);
    expect(toast).toHaveBeenCalledWith(
      "Nothing was received, so nothing was posted. The receipt stays open for the goods still expected.",
    );
    expect(screen.queryByText(/Received 0 lines/)).not.toBeInTheDocument();
  });

  it("finishes without the rest: books what came and offers the document and Undo", async () => {
    serveDocument();
    // A line nothing of which arrived is answered as a short receive of
    // nothing, not skipped: a skip carries no reason, and the completion
    // that follows at once would be refused for it.
    const answered: Array<{ line_id: string; received_quantity: unknown }> = [];
    let skips = 0;
    let completed = false;
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(reopened())),
      http.post(`${BASE}/session-1/skip`, () => {
        skips += 1;
        return HttpResponse.json({ status: "skipped" });
      }),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        answered.push(
          (await request.json()) as {
            line_id: string;
            received_quantity: unknown;
          },
        );
        return HttpResponse.json({
          status: "short_receive_confirmed",
          session_complete: false,
        });
      }),
      http.get(`${BASE}/session-1`, () =>
        HttpResponse.json(
          session(
            [
              line("rice", "Jasmine Rice", {
                status: "received",
                received_quantity: 40,
              }),
              line("plums", "Damson Plums", { status: "short" }),
              line("gouda", "Gouda Cheese", { status: "short" }),
            ],
            "completed",
          ),
        ),
      ),
      http.patch(`/api/v1/warehouse/documents/${DOC}/complete`, () => {
        completed = true;
        return HttpResponse.json({
          id: DOC,
          number: "PZ/2026/015",
          type: "IN",
          status: "COMPLETED",
          reversed_by_id: null,
          lines: [],
        });
      }),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Damson Plums" });
    await user.click(
      screen.getByRole("button", { name: "The rest did not come — finish" }),
    );
    const ask = await screen.findByRole("alertdialog");
    expect(
      within(ask).getByText(/2 lines are not confirmed/),
    ).toBeInTheDocument();
    await user.click(
      within(ask).getByRole("button", { name: "Finish receiving" }),
    );

    expect(
      await screen.findByRole("heading", { name: "Received 1 line" }),
    ).toBeInTheDocument();
    expect(answered.map((a) => [a.line_id, a.received_quantity])).toEqual([
      ["plums", 0],
      ["gouda", 0],
    ]);
    expect(skips).toBe(0);
    expect(completed).toBe(true);
    expect(
      screen.getByText("1 of 3 lines received in full."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The receipt is completed. What did not come stays expected on the order.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "PZ/2026/015" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Back to start" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /undo receipt/i }),
    ).toBeInTheDocument();
  });

  /**
   * A delivery whose lines were skipped on the desktop: the phone opens the
   * finished session on the summary. An answer says what a skipped line
   * became; the document is completed and the stock booked only by the
   * summary's own button.
   */
  async function answerSkippedLines(
    skipped: Array<{
      id: string;
      fromOrder: boolean;
      answer: "OTHER" | "SHORTAGE";
    }>,
    backorder?: { id: string; number: string },
  ) {
    serveDocument();
    const answered: Array<{ line_id: string; code: string }> = [];
    let completions = 0;
    const sessionNow = () =>
      HttpResponse.json(
        session(
          skipped.map((sk) =>
            line(sk.id, sk.id, {
              status: answered.some((a) => a.line_id === sk.id)
                ? "short"
                : "skipped",
              from_order: sk.fromOrder,
            }),
          ),
          "completed",
        ),
      );
    server.use(
      http.post(`${BASE}/start`, sessionNow),
      http.get(`${BASE}/session-1`, sessionNow),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        const body = (await request.json()) as {
          line_id: string;
          discrepancy_code: string;
        };
        answered.push({ line_id: body.line_id, code: body.discrepancy_code });
        return HttpResponse.json({
          status: "short_receive_confirmed",
          // The server counts a skipped line as resolved: answering one of
          // several leaves the finished session finished.
          session_complete: true,
        });
      }),
      http.patch(`/api/v1/warehouse/documents/${DOC}/complete`, () => {
        completions += 1;
        return HttpResponse.json({
          id: DOC,
          number: "PZ/2026/015",
          type: "IN",
          status: "COMPLETED",
          reversed_by_id: null,
          generated_backorder_id: backorder?.id ?? null,
          generated_backorder_number: backorder?.number ?? null,
          // The saved answer of each line, which is what the server acted on.
          lines: skipped.map((sk) => ({
            id: `doc-${sk.id}`,
            discrepancy_code: sk.answer,
          })),
        });
      }),
    );
    const user = userEvent.setup();
    const onClose = vi.fn();

    const first = render(
      <WmsReceivingView documentId={DOC} onClose={onClose} />,
    );
    expect(
      (await screen.findAllByRole("button", { name: /undo skip/i })).length,
    ).toBe(skipped.length);
    expect(completions).toBe(0);

    for (const [i, sk] of skipped.entries()) {
      await user.click(
        screen.getAllByRole("button", {
          name: sk.answer === "SHORTAGE" ? /backorder/i : /not coming/i,
        })[0],
      );
      await waitFor(() => expect(answered).toHaveLength(i + 1));
      expect(answered[i]).toEqual({ line_id: sk.id, code: sk.answer });
      // An answer is a decision about the line, not one to book the stock:
      // the summary stays and nothing is completed by the answer.
      expect(
        screen.getByText("Check and post the receipt"),
      ).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
      expect(completions).toBe(0);
    }

    return { onClose, completions, user, first };
  }

  /**
   * A phone session with its lines already counted short and no skip: the
   * worker's own Complete finishes it on this screen, the phone posts the
   * document at once, and says what became of what did not arrive.
   */
  async function finishShortPhoneSession(
    short: Array<{
      id: string;
      fromOrder: boolean;
      code: string;
      name?: string;
      received?: number;
      expected?: number;
    }>,
    backorder?: { id: string; number: string },
  ) {
    serveDocument();
    let completions = 0;
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session(
            short.map((sk) =>
              line(sk.id, sk.name ?? sk.id, {
                status:
                  (sk.received ?? 0) >= (sk.expected ?? 10)
                    ? "received"
                    : "short",
                from_order: sk.fromOrder,
                received_quantity: sk.received ?? 0,
                expected_quantity: sk.expected ?? 10,
              }),
            ),
          ),
        ),
      ),
      http.post(`${BASE}/session-1/complete`, () =>
        HttpResponse.json(session([], "completed")),
      ),
      http.patch(`/api/v1/warehouse/documents/${DOC}/complete`, () => {
        completions += 1;
        return HttpResponse.json({
          id: DOC,
          number: "PZ/2026/015",
          type: "IN",
          status: "COMPLETED",
          reversed_by_id: null,
          generated_backorder_id: backorder?.id ?? null,
          generated_backorder_number: backorder?.number ?? null,
          lines: short.map((sk) => ({
            id: `doc-${sk.id}`,
            done_quantity: sk.received ?? 0,
            discrepancy_code: sk.code,
          })),
        });
      }),
    );
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(<WmsReceivingView documentId={DOC} onClose={onClose} />);
    await user.click(
      await screen.findByRole("button", { name: "Complete receiving" }),
    );
    // With something received, each short line was asked about on its own card.
    if (!short.some((sk) => sk.received)) await confirmMissing(user);
    await waitFor(() => expect(completions).toBe(1));
    return { onClose, user };
  }

  it("keeps the summary after a skipped line is answered, and books nothing until its button", async () => {
    const { onClose, completions, user } = await answerSkippedLines([
      { id: "plums", fromOrder: true, answer: "OTHER" },
    ]);

    // The answer is behind the worker, and the summary is still the screen.
    expect(screen.getByText("Check and post the receipt")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(completions).toBe(0);

    await user.click(
      screen.getByRole("button", { name: "Complete and post stock" }),
    );
    expect(onClose).toHaveBeenCalledExactlyOnceWith(true);
    // Completing the document is the page's step, reached through onClose;
    // this screen posts nothing by itself.
    expect(completions).toBe(0);
  });

  it("stays on the summary while several skipped lines are answered", async () => {
    const { onClose, completions, user } = await answerSkippedLines([
      { id: "plums", fromOrder: true, answer: "OTHER" },
      { id: "gouda", fromOrder: false, answer: "SHORTAGE" },
    ]);

    expect(
      screen.queryAllByRole("button", { name: /undo skip/i }),
    ).toHaveLength(0);
    expect(screen.getByText("Check and post the receipt")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(completions).toBe(0);

    await user.click(
      screen.getByRole("button", { name: "Complete and post stock" }),
    );
    expect(onClose).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("opens the summary again after it was left without its button, and posts nothing", async () => {
    // The summary says every other way out keeps the document open. Leaving
    // it and scanning the receipt again hands back the finished session;
    // that is the summary's own screen, not the phone's automatic ending,
    // so nothing is completed behind it.
    const { completions, user, first, onClose } = await answerSkippedLines([
      { id: "plums", fromOrder: true, answer: "OTHER" },
    ]);

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledExactlyOnceWith(false);
    first.unmount();

    const onCloseAgain = vi.fn();
    render(<WmsReceivingView documentId={DOC} onClose={onCloseAgain} />);

    expect(
      await screen.findByText("Check and post the receipt"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Received 0 lines/ })).toBe(
      null,
    );
    expect(completions).toBe(0);

    await user.click(
      screen.getByRole("button", { name: "Complete and post stock" }),
    );
    expect(onCloseAgain).toHaveBeenCalledExactlyOnceWith(true);
    expect(completions).toBe(0);
  });

  it("shows the document when the number on the ending sheet is tapped", async () => {
    // The sheet lies over the document it names, so following the number
    // landed on the page already underneath it and the sheet stayed.
    const { onClose, user } = await finishShortPhoneSession([
      { id: "plums", fromOrder: false, code: "OTHER" },
    ]);
    const number = await screen.findByRole("link", { name: "PZ/2026/015" });
    expect(number).toHaveAttribute("href", "/warehouse/documents/doc-1");

    await user.click(number);

    expect(onClose).toHaveBeenCalled();
  });

  it("does not say the missing goods stay expected when no order stands behind them", async () => {
    await finishShortPhoneSession([
      { id: "plums", fromOrder: false, code: "OTHER" },
    ]);
    expect(
      await screen.findByText("0 of 1 lines received in full."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The receipt is completed. What did not come is closed: nothing is left expected.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/stays expected/)).not.toBeInTheDocument();
  });

  it("names the backorder opened for goods that came without an order", async () => {
    await finishShortPhoneSession(
      [{ id: "plums", fromOrder: false, code: "SHORTAGE" }],
      { id: "bo-1", number: "PZ/2026/016" },
    );
    expect(
      await screen.findByText("0 of 1 lines received in full."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /The receipt is completed\. What did not come waits on backorder:/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "PZ/2026/016" })).toHaveAttribute(
      "href",
      "/warehouse/documents/bo-1",
    );
  });

  it("names a backorder still in draft by its kind, not by its raw identifier", async () => {
    await finishShortPhoneSession(
      [{ id: "plums", fromOrder: false, code: "SHORTAGE" }],
      { id: "bo-1", number: "DRAFT-7FFC907ABBAB" },
    );
    expect(
      await screen.findByRole("link", { name: /– draft BBAB$/ }),
    ).toHaveAttribute("href", "/warehouse/documents/bo-1");
    expect(screen.queryByText(/DRAFT-/)).not.toBeInTheDocument();
  });

  it("lists what arrived and what is missing, linking the backorder draft", async () => {
    await finishShortPhoneSession(
      [
        {
          id: "milk",
          name: "UHT Milk 3.2%",
          fromOrder: false,
          code: "SHORTAGE",
          received: 8,
          expected: 10,
        },
        {
          id: "yoghurt",
          name: "Natural Yoghurt 400g",
          fromOrder: false,
          code: "DAMAGE",
          received: 5,
          expected: 6,
        },
        {
          id: "butter",
          name: "Butter Extra 82%",
          fromOrder: false,
          code: "OTHER",
          received: 4,
          expected: 4,
        },
      ],
      { id: "bo-1", number: "DRAFT-7FFC907ABBAB" },
    );
    expect(
      await screen.findByText("1 of 3 lines received in full."),
    ).toBeInTheDocument();
    expect(screen.getByText(/8\/10 pcs\./)).toHaveTextContent(
      /2 pcs\. fewer than expected\./,
    );
    expect(screen.getByText(/5\/6 pcs\./)).toHaveTextContent(
      /1 pcs\. fewer than expected\./,
    );
    expect(screen.getByText(/4\/4 pcs\./)).toBeInTheDocument();
    expect(
      screen.getByText(
        /The receipt is completed\. What did not come waits on backorder:/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /– draft BBAB$/ })).toHaveAttribute(
      "href",
      "/warehouse/documents/bo-1",
    );
    expect(
      screen.queryByText(/lines arrived and are in stock/),
    ).not.toBeInTheDocument();
  });

  it("does not attribute one line's backorder to a line that was closed", async () => {
    await finishShortPhoneSession(
      [
        { id: "plums", fromOrder: false, code: "OTHER" },
        { id: "gouda", fromOrder: false, code: "SHORTAGE" },
      ],
      { id: "bo-1", number: "PZ/2026/016" },
    );
    expect(
      await screen.findByText(
        "The receipt is completed. Part of what did not come is still expected, the rest is closed: the document shows which.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/waits on backorder/)).not.toBeInTheDocument();
  });

  it("does not call goods closed when one line stays on the order and the other is on a backorder", async () => {
    await finishShortPhoneSession(
      [
        { id: "plums", fromOrder: true, code: "OTHER" },
        { id: "gouda", fromOrder: false, code: "SHORTAGE" },
      ],
      { id: "bo-1", number: "PZ/2026/016" },
    );
    expect(
      await screen.findByText(
        /The receipt is completed\. What did not come is still expected: part on the order, part on backorder:/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "PZ/2026/016" })).toHaveAttribute(
      "href",
      "/warehouse/documents/bo-1",
    );
    expect(screen.queryByText(/is closed/)).not.toBeInTheDocument();
  });
});

/**
 * A scanner reads faster than the server answers: a warehouse's wifi takes a
 * few hundred milliseconds a round trip, and the scanner fires every few
 * tens. The field stays live during each round trip, so a code read in between
 * goes to the field and is not lost to whatever holds the focus.
 */
describe("a burst of scans on a phone", () => {
  const PRODUCTS = [
    { id: "rice", name: "Jasmine Rice", barcode: "8710000000011" },
    { id: "plums", name: "Damson Plums", barcode: "8710000000028" },
    { id: "gouda", name: "Gouda Cheese", barcode: "8710000000035" },
  ];
  const lines = (expected = 10) =>
    session(
      PRODUCTS.map((product) =>
        line(product.id, product.name, { expected_quantity: expected }),
      ),
    );
  const field = () =>
    screen.getByRole("textbox", {
      name: "Scan any product",
    }) as HTMLInputElement;

  /** The server holds the counts; each scan adds one piece. */
  function serveScans({
    expected = 10,
    answerAfter = () => nextTurn(2) as Promise<void>,
    refuse = [] as string[],
    onScanned = (_barcode: string) => {},
  } = {}) {
    const received: Record<string, number> = {};
    const barcodes: string[] = [];
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(lines(expected))),
      http.post(`${BASE}/session-1/scan`, async ({ request }) => {
        const body = (await request.json()) as { barcode: string };
        barcodes.push(body.barcode);
        onScanned(body.barcode);
        await answerAfter();
        if (refuse.includes(body.barcode)) {
          return HttpResponse.json({ detail: "down" }, { status: 500 });
        }
        const product = PRODUCTS.find((p) => p.barcode === body.barcode)!;
        received[product.id] = (received[product.id] ?? 0) + 1;
        return HttpResponse.json({
          status: "received",
          line_id: product.id,
          product_name: product.name,
          received_quantity: received[product.id] ?? 0,
          expected_quantity: expected,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    return { received, barcodes };
  }

  it("takes every scan of 30 codes once, in order, and ends on the last card", async () => {
    serveDocument();
    const { received, barcodes } = serveScans({ expected: 100 });
    const onClose = vi.fn();
    render(<WmsReceivingView documentId={DOC} onClose={onClose} />);
    await screen.findByRole("region", { name: "Jasmine Rice" });

    const fired = Array.from(
      { length: 30 },
      (_, i) => PRODUCTS[i % PRODUCTS.length].barcode,
    );
    // No await between the codes: a scanner does not wait for the screen.
    for (const code of fired) scanIntoField(code, field());

    await waitFor(() => expect(barcodes).toHaveLength(30), { timeout: 5000 });
    expect(barcodes).toEqual(fired);
    // The last code read was the cheese's: its card is the one in hand.
    expect(
      await screen.findByRole("region", { name: "Gouda Cheese" }),
    ).toBeInTheDocument();
    // Every scan counted once, on the line its code named.
    expect(received).toEqual({ rice: 10, plums: 10, gouda: 10 });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says which scans the server did not record and keeps the counts it holds", async () => {
    serveDocument();
    const { barcodes } = serveScans({ refuse: [PRODUCTS[1].barcode] });
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Jasmine Rice" });

    for (const product of [PRODUCTS[0], PRODUCTS[1], PRODUCTS[2]]) {
      scanIntoField(product.barcode, field());
    }

    await waitFor(() => expect(barcodes).toHaveLength(3));
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent(
      `Not recorded, scan again: ${PRODUCTS[1].barcode}`,
    );
    // The scan after the refused one still went through.
    expect(
      await screen.findByRole("region", { name: "Gouda Cheese" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Still due 10 pcs\./)).toBeInTheDocument();
  });

  it("sends the scans still queued before it lets the worker leave", async () => {
    serveDocument();
    const user = userEvent.setup();
    const answers = gate();
    const { barcodes } = serveScans({ answerAfter: () => answers.promise });
    const onClose = vi.fn();
    render(<WmsReceivingView documentId={DOC} onClose={onClose} />);
    await screen.findByRole("region", { name: "Jasmine Rice" });

    scanIntoField(PRODUCTS[1].barcode, field());
    scanIntoField(PRODUCTS[2].barcode, field());
    await user.click(screen.getByRole("button", { name: "Back" }));
    await turns();
    expect(onClose).not.toHaveBeenCalled();
    answers.open();

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    // By the time the view closed, both scans had been answered.
    expect(barcodes).toEqual([PRODUCTS[1].barcode, PRODUCTS[2].barcode]);
  });
});

describe("a scan the delivery does not take, on a phone", () => {
  const field = () =>
    screen.getByRole("textbox", {
      name: "Scan any product",
    }) as HTMLInputElement;

  function serveAnswer(answer: Record<string, unknown>) {
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(session([line("plums", "Damson Plums")])),
      ),
      http.post(`${BASE}/session-1/scan`, () =>
        HttpResponse.json({
          line_id: null,
          received_quantity: 0,
          expected_quantity: 0,
          uom_symbol: null,
          message: "",
          session_complete: false,
          ...answer,
        }),
      ),
    );
  }

  beforeEach(() => {
    vi.mocked(toast.error).mockClear();
    Object.defineProperty(navigator, "vibrate", {
      value: vi.fn(),
      configurable: true,
    });
  });

  it("names the product that is not on the delivery beside the field, says where it is received, and buzzes", async () => {
    serveAnswer({
      status: "not_in_document",
      product_name: "APC Smart-UPS 3000VA",
    });
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Damson Plums" });

    scanIntoField("7000000000001", field());

    // A confirmed receipt takes no new line: the way on is a receipt of its own.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "APC Smart-UPS 3000VA is not on this delivery. Finish this one, then receive it on a new receipt from Receive goods.",
    );
    // Not a toast over the title: the sentence stays beside the field.
    expect(toast.error).not.toHaveBeenCalled();
    // A pattern, not the single short buzz a good scan gives.
    expect(navigator.vibrate).toHaveBeenCalledWith([80, 60, 80]);
  });

  it("asks the receiver to wait when the item scans come faster than the API takes them", async () => {
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(session([line("plums", "Damson Plums")])),
      ),
      http.post(`${BASE}/session-1/scan`, () =>
        HttpResponse.json(
          { detail: "Too many requests. Try again later." },
          { status: 429 },
        ),
      ),
    );
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Damson Plums" });

    scanIntoField("7000000000003", field());

    expect(
      await screen.findByText(
        "Too many scans in a minute. Wait a moment, then scan again.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Too many requests. Try again later."),
    ).not.toBeInTheDocument();
  });

  it("says over the camera that a scan never reached the server", async () => {
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(session([line("plums", "Damson Plums")])),
      ),
      http.post(`${BASE}/session-1/scan`, () => HttpResponse.error()),
    );
    rememberPendingCamera(DOC, "PLUMS");
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const scanner = await screen.findByRole("dialog", { name: "Scanner" });

    await act(async () => camera.options.onCodeScanned?.("999"));

    // Beside the notice naming the code to scan again, the reason it failed.
    await waitFor(() =>
      expect(
        within(scanner)
          .getAllByRole("alert")
          .map((alert) => alert.textContent),
      ).toContain("Cannot reach the server"),
    );
  });

  it("says how much of an already received line came", async () => {
    serveAnswer({
      status: "already_received",
      product_name: "ThinkPad T14s",
      received_quantity: 2,
      expected_quantity: 2,
      uom_symbol: "pcs",
    });
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Damson Plums" });

    scanIntoField("7000000000002", field());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "ThinkPad T14s already received: 2 of 2 pcs.",
    );
    expect(navigator.vibrate).toHaveBeenCalledWith([80, 60, 80]);
  });

  it("keeps a code that matches no product on the screen, without a toast", async () => {
    serveAnswer({ status: "not_found" });
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Damson Plums" });

    scanIntoField("0000000000000", field());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No product has the code 0000000000000",
    );
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });

  it("drops the refused scan's sentence once a count is confirmed on the card", async () => {
    serveAnswer({ status: "not_found" });
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(reopened())),
      http.post(`${BASE}/session-1/short-receive`, () =>
        HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: 10,
          expected_quantity: 10,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        }),
      ),
    );
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    scanIntoField("0000000000000", field());
    const notice = /No product has the code 0000000000000/;
    expect(await screen.findByText(notice)).toBeInTheDocument();

    const count = within(card).getByRole("spinbutton", {
      name: "How many of Damson Plums arrived",
    });
    await userEvent.clear(count);
    await userEvent.type(count, "10");
    await userEvent.click(
      screen.getByRole("button", { name: "Correct, next" }),
    );

    expect(
      await screen.findByRole("region", { name: "Gouda Cheese" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });
});

describe("a line that arrived in several lots", () => {
  const delivery = () => session([line("plums", "Damson Plums")]);

  function serve(bodies: Record<string, unknown>[], conflict = false) {
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(delivery())),
      http.get(`${BASE}/session-1`, () => HttpResponse.json(delivery())),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        bodies.push(body);
        return HttpResponse.json({
          status:
            conflict && bodies.length === 1
              ? "lot_expiry_conflict"
              : "short_receive_confirmed",
          line_id: "plums",
          product_name: "Damson Plums",
          lot_name: "L-2",
          expiry_date: null,
          known_expiry_date: "2020-03-01",
          received_quantity: 10,
          expected_quantity: 10,
          uom_symbol: "pcs",
          session_complete: false,
          message: "",
        });
      }),
    );
  }

  async function shareOut() {
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    await userEvent.click(
      within(card).getByRole("button", { name: "Several lots" }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "Lots in this delivery",
    });
    const [first, second] = within(sheet).getAllByRole("group");
    const count = (group: HTMLElement) =>
      within(group).getByRole("spinbutton", { name: /Quantity/ });
    await userEvent.type(within(first).getByLabelText("Lot"), "L-1");
    await userEvent.clear(count(first));
    await userEvent.type(count(first), "6");
    await userEvent.type(within(second).getByLabelText("Lot"), "L-2");
    return { sheet, second: count(second) };
  }

  it("sends each lot with its quantity, and their sum as the count", async () => {
    const bodies: Record<string, unknown>[] = [];
    serve(bodies);

    const { sheet, second } = await shareOut();
    await userEvent.type(second, "4");
    expect(within(sheet).getByRole("status")).toHaveTextContent(
      "In total: 10 pcs.",
    );
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Receive" }),
    );

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      received_quantity: 10,
      replace_scans: true,
      parts: [
        { batch_number: "L-1", quantity: "6" },
        { batch_number: "L-2", quantity: "4" },
      ],
    });
    await waitFor(() => expect(sheet).not.toBeInTheDocument());
  });

  it("sends nothing while a lot has no quantity", async () => {
    const bodies: Record<string, unknown>[] = [];
    serve(bodies);

    const { sheet } = await shareOut();
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Receive" }),
    );

    expect(within(sheet).getByRole("alert")).toHaveTextContent(
      "Enter how many arrived in each lot.",
    );
    expect(bodies).toHaveLength(0);
  });

  it("puts the chosen date on the one lot that was asked about", async () => {
    const bodies: Record<string, unknown>[] = [];
    serve(bodies, true);

    const { sheet, second } = await shareOut();
    await userEvent.type(second, "4");
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Receive" }),
    );
    const question = await screen.findByRole("dialog", {
      name: "Which expiry date is right?",
    });
    await userEvent.click(
      within(question).getByRole("button", { name: /^Keep / }),
    );

    await waitFor(() => expect(bodies).toHaveLength(2));
    const [first, other] = bodies[1].parts as Record<string, unknown>[];
    expect(first.rejected_expiry_date).toBeNull();
    expect(other).toMatchObject({
      batch_number: "L-2",
      expiry_date: "2020-03-01",
    });
  });
});

describe("the lots a line is in", () => {
  it("are listed on its card with their dates and quantities", async () => {
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("plums", "Damson Plums", {
              received_quantity: 7,
              parts: [
                { batch_number: "L-1", quantity: "4" },
                {
                  batch_number: "L-2",
                  expiry_date: "2020-03-01",
                  quantity: "3",
                },
              ],
            }),
          ]),
        ),
      ),
    );

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

    const lots = await screen.findByRole("list", {
      name: "Lots in this delivery",
    });
    const [first, second] = within(lots).getAllByRole("listitem");
    expect(first).toHaveTextContent("L-1 · 4 pcs.");
    expect(second).toHaveTextContent(/L-2 · expires .*2020.* · 3 pcs\./);
  });
});

// The year after this one, so that the date read is never a past one.
const EXPIRY = `${new Date().getFullYear() + 1}-12-31`;

describe("a supplier's GS1 code on a phone", () => {
  /** As the server answers: it asks about the lot, and books the scan sent
   *  again with the answer. */
  function serve(
    answer: Record<string, unknown> = { lot_name: "LOT-7" },
    confirmed: Record<string, unknown> = {
      status: "received",
      received_quantity: 1,
    },
  ) {
    const scans: Record<string, unknown>[] = [];
    let booked = 0;
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(session([line("plums", "Damson Plums")])),
      ),
      http.get(`${BASE}/session-1`, () =>
        HttpResponse.json(
          session([
            line("plums", "Damson Plums", { received_quantity: booked }),
          ]),
        ),
      ),
      http.post(`${BASE}/session-1/scan`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        scans.push(body);
        const asking = body.batch_number === undefined;
        if (!asking && confirmed.status === "received") booked += 1;
        return HttpResponse.json({
          line_id: "plums",
          product_name: "Damson Plums",
          expected_quantity: 10,
          session_complete: false,
          ...(asking
            ? {
                status: "confirm_lot",
                expiry_date: EXPIRY,
                received_quantity: 0,
                ...answer,
              }
            : confirmed),
        });
      }),
    );
    return scans;
  }

  async function scanned() {
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", { name: "Damson Plums" });
    scanIntoField(
      "0109506000134352",
      screen.getByRole("textbox", { name: "Scan any product" }),
    );
    const question = await screen.findByRole("dialog", {
      name: "Lot and expiry",
    });
    return { card, question };
  }

  beforeEach(() => sessionStorage.clear());

  it("asks for the lot before it counts, then saves the scan under it", async () => {
    const scans = serve();
    const { card, question } = await scanned();
    expect(within(question).getByLabelText("Lot")).toHaveValue("LOT-7");
    expect(within(card).getByRole("spinbutton")).toHaveValue(0);

    await userEvent.click(
      within(question).getByRole("button", { name: "Receive" }),
    );

    await waitFor(() =>
      expect(within(card).getByRole("spinbutton")).toHaveValue(1),
    );
    expect(scans[1]).toMatchObject({
      batch_number: "LOT-7",
      expiry_date: EXPIRY,
    });
  });

  it("says when the confirmed scan is refused", async () => {
    serve(undefined, { status: "over_quantity", received_quantity: 10 });
    const { question } = await scanned();

    await userEvent.click(
      within(question).getByRole("button", { name: "Receive" }),
    );

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalled());
  });

  it("says why the lot is empty", async () => {
    serve({ lot_name: null, expiry_date: null, lot_unclear: true });
    const { question } = await scanned();

    expect(
      within(question).getByText(/does not show where the lot number ends/),
    ).toBeInTheDocument();
    expect(within(question).getByLabelText("Lot")).toHaveValue("");
  });
});

describe("the lot and expiry fields on a phone card", () => {
  beforeEach(() => sessionStorage.clear());

  const suggestedExpiry = () => format(addDays(new Date(), 730), "yyyy-MM-dd");

  function serveStarted(
    proposed: string | null = suggestedExpiry(),
    overrides: Partial<WmsReceiveLine> = {},
  ) {
    const bodies: Record<string, unknown>[] = [];
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () =>
        HttpResponse.json(
          session([
            line("paste", "Thermal paste 4 g", {
              proposed_expiry_date: proposed,
              ...overrides,
            }),
          ]),
        ),
      ),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "paste",
          product_name: "Thermal paste 4 g",
          received_quantity: 10,
          expected_quantity: 10,
          uom_symbol: "pcs",
          message: "",
          session_complete: false,
        });
      }),
    );
    return bodies;
  }

  it("shows the lot and expiry fields with the date the product card proposes", async () => {
    const proposed = suggestedExpiry();
    serveStarted(proposed);

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    expect(within(card).getByLabelText("Lot")).toHaveValue("");
    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent(formatDate(proposed));
    expect(
      within(card).getByText(/suggested from the product's shelf life/i),
    ).toBeInTheDocument();
  });

  it("sends the proposed date when the count is confirmed untouched", async () => {
    const proposed = suggestedExpiry();
    const bodies = serveStarted(proposed);

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    await screen.findByRole("region", { name: "Thermal paste 4 g" });
    await userEvent.click(
      screen.getByRole("button", { name: /Correct, finish/ }),
    );
    await confirmMissing(userEvent);

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      expiry_date: proposed,
      expiry_suggested: true,
    });
    expect(bodies[0]).not.toHaveProperty("batch_number");
  });

  it("drops the proposed date when a scanned lot is already on record", async () => {
    const proposed = suggestedExpiry();
    const bodies = serveStarted(proposed);
    server.use(
      http.post(`${BASE}/session-1/scan`, () =>
        HttpResponse.json({
          status: "identified",
          line_id: "paste",
          product_name: "Thermal paste 4 g",
          lot_name: "B-7",
          expiry_date: null,
          lot_known: true,
          received_quantity: 0,
          expected_quantity: 10,
          session_complete: false,
        }),
      ),
    );

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    scanIntoField(
      "0109506000134352",
      screen.getByRole("textbox", { name: "Scan any product" }),
    );

    await waitFor(() =>
      expect(within(card).getByLabelText("Lot")).toHaveValue("B-7"),
    );
    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent("No date");
    expect(
      within(card).queryByText(/suggested from the product's shelf life/i),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByText(/already on record, this date is not used/i),
    ).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: /Correct, finish/ }),
    );
    await confirmMissing(userEvent);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      batch_number: "B-7",
      expiry_date: null,
    });
    expect(bodies[0]).not.toHaveProperty("expiry_suggested");
  });

  it("keeps the proposed date when the worker names a new lot on the card", async () => {
    const proposed = suggestedExpiry();
    const bodies = serveStarted(proposed);
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    await user.type(within(card).getByLabelText("Lot"), "B-7");

    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent(formatDate(proposed));
    expect(
      within(card).getByText(/suggested from the product's shelf life/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Correct, finish/ }));
    await confirmMissing(user);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      batch_number: "B-7",
      expiry_date: proposed,
      expiry_suggested: true,
    });
  });

  it("sends a typed lot for the whole count, the scanned pieces included", async () => {
    const bodies = serveStarted(null, { received_quantity: 1 });
    // Naming a lot over goods the line holds reads the lots back.
    server.use(
      http.get(`${BASE}/session-1`, () => HttpResponse.json(session([]))),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    await user.type(within(card).getByLabelText("Lot"), "CH-4711");
    await user.click(screen.getByRole("button", { name: /Correct, finish/ }));
    await confirmMissing(user);

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      batch_number: "CH-4711",
      whole_count: true,
    });
  });

  it("says beside a typed lot that a lot on record does not take the suggested date", async () => {
    serveStarted(suggestedExpiry());
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    const notUsed = () =>
      within(card).queryByText(/already on record, this date is not used/i);
    expect(notUsed()).not.toBeInTheDocument();

    await user.type(within(card).getByLabelText("Lot"), "B-7");
    expect(notUsed()).toBeInTheDocument();

    // A date the worker picks is stated, not suggested: it is not dropped.
    await user.click(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    );
    await user.click(screen.getAllByTestId("date-preset")[0]);
    expect(notUsed()).not.toBeInTheDocument();
  });

  it("sends no expiry date when the worker clears the suggested one", async () => {
    const bodies = serveStarted(suggestedExpiry());
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    await user.click(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    );
    await user.click(screen.getByRole("button", { name: "Clear" }));

    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent("No date");
    await user.click(screen.getByRole("button", { name: /Correct, finish/ }));
    await confirmMissing(user);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ expiry_date: null });
    expect(bodies[0]).not.toHaveProperty("expiry_suggested");
  });

  it("sends the lot and the date changed on the card", async () => {
    const bodies = serveStarted();
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    await user.type(within(card).getByLabelText("Lot"), "LOT-9");
    await user.click(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    );
    await user.click(screen.getAllByTestId("date-preset")[0]);
    await user.click(screen.getByRole("button", { name: /Correct, finish/ }));
    await confirmMissing(user);

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      batch_number: "LOT-9",
      expiry_date: format(addWeeks(new Date(), 1), "yyyy-MM-dd"),
    });
    expect(bodies[0]).not.toHaveProperty("expiry_suggested");
  });

  it("passes the card's suggestion to the lots sheet", async () => {
    const proposed = suggestedExpiry();
    const bodies = serveStarted(proposed);
    server.use(
      http.get(`${BASE}/session-1`, () => HttpResponse.json(session([]))),
    );
    const user = userEvent.setup();

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    await user.click(
      within(card).getByRole("button", { name: "Several lots" }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "Lots in this delivery",
    });
    const [first, second] = within(sheet).getAllByRole("group");
    await user.type(within(first).getByLabelText("Lot"), "B-7");
    const quantity = within(first).getByLabelText("Quantity");
    await user.clear(quantity);
    await user.type(quantity, "10");
    await user.click(
      within(second).getByRole("button", { name: "Remove lot 2" }),
    );
    await user.click(within(sheet).getByRole("button", { name: "Receive" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      received_quantity: 10,
      replace_scans: true,
      parts: [
        {
          batch_number: "B-7",
          expiry_date: proposed,
          quantity: "10",
          expiry_suggested: true,
        },
      ],
    });
  });

  it("keeps the proposed date when a scanned code names only the lot", async () => {
    const proposed = suggestedExpiry();
    serveStarted(proposed);
    server.use(
      http.post(`${BASE}/session-1/scan`, () =>
        HttpResponse.json({
          status: "identified",
          line_id: "paste",
          product_name: "Thermal paste 4 g",
          lot_name: "LOT-7",
          expiry_date: null,
          received_quantity: 0,
          expected_quantity: 10,
          session_complete: false,
        }),
      ),
    );

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    scanIntoField(
      "0109506000134352",
      screen.getByRole("textbox", { name: "Scan any product" }),
    );

    expect(await within(card).findByLabelText("Lot")).toHaveValue("LOT-7");
    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent(formatDate(proposed));
    expect(
      within(card).getByText(/suggested from the product's shelf life/i),
    ).toBeInTheDocument();
  });

  it("does not give a newly scanned lot the date of the lot already held", async () => {
    const heldExpiry = format(addDays(new Date(), 30), "yyyy-MM-dd");
    serveStarted(null, {
      received_quantity: 4,
      expiry_date: heldExpiry,
      parts: [{ batch_number: "L-1", expiry_date: heldExpiry, quantity: "4" }],
    });
    server.use(
      http.post(`${BASE}/session-1/scan`, () =>
        HttpResponse.json({
          status: "identified",
          line_id: "paste",
          product_name: "Thermal paste 4 g",
          lot_name: "LOT-7",
          expiry_date: null,
          received_quantity: 4,
          expected_quantity: 10,
          session_complete: false,
        }),
      ),
    );

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    scanIntoField(
      "0109506000134352",
      screen.getByRole("textbox", { name: "Scan any product" }),
    );

    await waitFor(() =>
      expect(within(card).getByLabelText("Lot")).toHaveValue("LOT-7"),
    );
    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).not.toHaveTextContent(formatDate(heldExpiry));
  });

  it("shows the lot and date the receipt names without calling them a suggestion", async () => {
    const named = format(addDays(new Date(), 45), "yyyy-MM-dd");
    const bodies = serveStarted(null, {
      batch_number: "PAPER-1",
      expiry_date: named,
    });

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });

    expect(within(card).getByLabelText("Lot")).toHaveValue("PAPER-1");
    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent(formatDate(named));
    expect(
      within(card).queryByText(/suggested from the product's shelf life/i),
    ).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: /Correct, finish/ }),
    );
    await confirmMissing(userEvent);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      batch_number: "PAPER-1",
      expiry_date: named,
    });
  });

  it("offers no single lot and date for a line already in several lots", async () => {
    const bodies = serveStarted(null, {
      received_quantity: 4,
      batch_number: "L-1",
      expiry_date: suggestedExpiry(),
      lot_name: "L-2",
      parts: [
        { batch_number: "L-1", expiry_date: suggestedExpiry(), quantity: "2" },
        { batch_number: "L-2", expiry_date: null, quantity: "2" },
      ],
    });
    // A booking on a line in several lots reads the lots back.
    server.use(
      http.get(`${BASE}/session-1`, () => HttpResponse.json(session([]))),
    );

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });

    expect(within(card).queryByLabelText("Lot")).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: /Correct, finish/ }),
    );
    await confirmMissing(userEvent);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("batch_number");
    expect(bodies[0]).not.toHaveProperty("expiry_date");
  });

  it("starts from the single lot the line already holds", async () => {
    const heldExpiry = format(addDays(new Date(), 30), "yyyy-MM-dd");
    serveStarted(null, {
      received_quantity: 4,
      parts: [
        {
          batch_number: "L-1",
          expiry_date: heldExpiry,
          quantity: "4",
        },
      ],
    });

    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);

    const card = await screen.findByRole("region", {
      name: "Thermal paste 4 g",
    });
    expect(within(card).getByLabelText("Lot")).toHaveValue("L-1");
    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent(formatDate(heldExpiry));
  });
});

describe("the lot of goods already counted on a phone", () => {
  beforeEach(() => sessionStorage.clear());

  const held = { batch_number: "LOT-7", expiry_date: EXPIRY, quantity: "1" };

  /**
   * The server's side of a code with a lot: the scan asks, the answer books one
   * piece under it, and the session read back names the lot.
   */
  function serve(
    start: Partial<WmsReceiveLine> = {},
    read: Promise<void> = Promise.resolve(),
  ) {
    const bodies: Record<string, unknown>[] = [];
    let booked = false;
    const stored = () =>
      session([
        line("plums", "Damson Plums", {
          ...start,
          ...(booked && {
            received_quantity: 1,
            batch_number: "LOT-7",
            expiry_date: EXPIRY,
            parts: [held],
          }),
        }),
      ]);
    serveDocument();
    server.use(
      http.post(`${BASE}/start`, () => HttpResponse.json(stored())),
      http.get(`${BASE}/session-1`, async () => {
        await read;
        return HttpResponse.json(stored());
      }),
      http.post(`${BASE}/session-1/scan`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        booked = body.batch_number !== undefined;
        return HttpResponse.json({
          status: booked ? "received" : "confirm_lot",
          line_id: "plums",
          product_name: "Damson Plums",
          lot_name: "LOT-7",
          expiry_date: EXPIRY,
          received_quantity: booked ? 1 : 0,
          expected_quantity: 10,
          session_complete: false,
        });
      }),
      http.post(`${BASE}/session-1/short-receive`, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({
          status: "short_receive_confirmed",
          line_id: "plums",
          product_name: "Damson Plums",
          received_quantity: 6,
          expected_quantity: 10,
          session_complete: false,
        });
      }),
    );
    return bodies;
  }

  async function open() {
    render(<WmsReceivingView documentId={DOC} onClose={vi.fn()} />);
    return screen.findByRole("region", { name: "Damson Plums" });
  }

  async function acceptScannedLot() {
    scanIntoField(
      "0109506000134352",
      screen.getByRole("textbox", { name: "Scan any product" }),
    );
    const question = await screen.findByRole("dialog", {
      name: "Lot and expiry",
    });
    await userEvent.click(
      within(question).getByRole("button", { name: "Receive" }),
    );
  }

  const more = async (card: HTMLElement, times: number) => {
    for (let tap = 0; tap < times; tap += 1) {
      await userEvent.click(
        within(card).getByRole("button", { name: "Increase" }),
      );
    }
  };

  const next = () => screen.getByRole("button", { name: /Correct, finish/ });

  it("shows the accepted lot and date, and gives them to the pieces added with +", async () => {
    const bodies = serve();
    const card = await open();

    await acceptScannedLot();

    await waitFor(() =>
      expect(within(card).getByLabelText("Lot")).toHaveValue("LOT-7"),
    );
    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent(formatDate(EXPIRY));

    await more(card, 5);
    await userEvent.click(next());
    await confirmMissing(userEvent);

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      received_quantity: 6,
      batch_number: "LOT-7",
      expiry_date: EXPIRY,
      whole_count: true,
    });
  });

  it("holds the confirm button until the accepted lot is read", async () => {
    const read = gate();
    serve({}, read.promise);
    const card = await open();

    await acceptScannedLot();

    await waitFor(() =>
      expect(within(card).getByRole("spinbutton")).toHaveValue(1),
    );
    await turns();
    expect(next()).toBeDisabled();

    read.open();
    await waitFor(() => expect(next()).toBeEnabled());
    expect(within(card).getByLabelText("Lot")).toHaveValue("LOT-7");
  });

  it("drops what was typed on the card once a scan books the goods under a lot", async () => {
    serve();
    const card = await open();
    await userEvent.type(within(card).getByLabelText("Lot"), "OLD-1");

    await acceptScannedLot();

    await waitFor(() =>
      expect(within(card).getByLabelText("Lot")).toHaveValue("LOT-7"),
    );
  });

  it("states no date for empty fields nobody touched", async () => {
    const bodies = serve();
    await open();

    await userEvent.click(next());
    await confirmMissing(userEvent);

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("expiry_date");
    expect(bodies[0]).not.toHaveProperty("batch_number");
  });

  const twoLots = {
    received_quantity: 4,
    parts: [
      { batch_number: "L-1", expiry_date: EXPIRY, quantity: "2" },
      { batch_number: "L-2", expiry_date: EXPIRY, quantity: "2" },
    ],
  };

  it("asks which lot the added pieces are of on a line in several lots", async () => {
    const bodies = serve(twoLots);
    const card = await open();

    await more(card, 2);
    await userEvent.click(next());
    await confirmMissing(userEvent);

    const sheet = await screen.findByRole("dialog", {
      name: "Lots in this delivery",
    });
    expect(sheet).toHaveTextContent(
      "Which lot are the other goods (2 pcs.) from?",
    );
    expect(bodies).toHaveLength(0);
    const added = within(sheet).getAllByRole("group")[2];
    expect(within(added).getByRole("spinbutton")).toHaveValue(2);

    await userEvent.type(within(added).getByLabelText("Lot"), "L-3");
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Receive" }),
    );

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      received_quantity: 6,
      // Still short of the order: the card's reason goes with the count.
      discrepancy_code: "SHORTAGE",
      parts: [
        { batch_number: "L-1", quantity: "2" },
        { batch_number: "L-2", quantity: "2" },
        { batch_number: "L-3", quantity: "2" },
      ],
    });
  });

  it("puts what the card counts beyond the one lot held on the new row", async () => {
    serve({ received_quantity: 1, parts: [held] });
    const card = await open();

    await more(card, 5);
    await userEvent.click(
      within(card).getByRole("button", { name: "Several lots" }),
    );

    const sheet = await screen.findByRole("dialog", {
      name: "Lots in this delivery",
    });
    const [first, second] = within(sheet).getAllByRole("group");
    expect(within(first).getByRole("spinbutton")).toHaveValue(1);
    expect(within(second).getByRole("spinbutton")).toHaveValue(5);
  });
});
