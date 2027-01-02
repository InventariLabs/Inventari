import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { render as rtlRender, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "@/test/mocks/server";
import { withLanguage } from "@/test/mocks/i18n";
import WmsPickingView from "./WmsPickingView";
import type { WmsPickSession } from "@/modules/warehouse/api/documents";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const START_PATH = "/api/v1/warehouse/picking/start";
const IDS = ["doc-1", "doc-2"];

function line(
  id: string,
  documentId: string,
  documentNumber: string,
  product: string,
  status: "pending" | "picked" | "short" = "pending",
) {
  return {
    id,
    document_line_id: `dl-${id}`,
    document_id: documentId,
    document_number: documentNumber,
    pick_order: 1,
    status,
    picked_quantity: status === "pending" ? 0 : 1,
    unscanned_quantity: 0,
    bin_location: "A-01",
    product_name: product,
    lot_name: null,
    expected_quantity: 1,
    uom_symbol: "pcs",
  };
}

function buildSession(): WmsPickSession {
  return {
    id: "session-1",
    document_id: "doc-1",
    assigned_to: null,
    status: "active",
    started_at: "2026-04-05T08:00:00Z",
    completed_at: null,
    total_lines: 3,
    picked_lines: 0,
    pending_lines: 3,
    shelf_scan_required: false,
    documents: [doc("doc-1", "WZ/2026/001"), doc("doc-2", "WZ/2026/002")],
    lines: [
      line("l1", "doc-1", "WZ/2026/001", "Widget"),
      line("l2", "doc-2", "WZ/2026/002", "Gadget"),
      line("l3", "doc-2", "WZ/2026/002", "Gizmo"),
    ],
  };
}

function doc(documentId: string, number: string) {
  return {
    document_id: documentId,
    document_number: number,
    document_status: "CONFIRMED",
    status: "picking",
    total_lines: 0,
    picked_lines: 0,
    pending_lines: 0,
  };
}

function render(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return rtlRender(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    ),
  });
}

function view() {
  return (
    <WmsPickingView documentId={IDS[0]} documentIds={IDS} onClose={vi.fn()} />
  );
}

describe("WmsPickingView over several dispatches", () => {
  it("starts one session over all the documents, in the order given", async () => {
    let body: unknown = null;
    server.use(
      http.post(START_PATH, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(buildSession());
      }),
    );

    render(view());

    await screen.findByText("Gadget");
    expect(body).toEqual({ document_ids: IDS });
  });

  it("names the document on every line and shows progress per document", async () => {
    server.use(http.post(START_PATH, () => HttpResponse.json(buildSession())));

    render(view());

    await screen.findByText("Gadget");
    const progress = screen.getByRole("list", {
      name: "Documents in this session",
    });
    expect(within(progress).getByText("WZ/2026/001 · 0/1")).toBeInTheDocument();
    expect(within(progress).getByText("WZ/2026/002 · 0/2")).toBeInTheDocument();
    // The row of each line carries its document's number — as text, not in
    // the link colour of the summary's numbers, since nothing here opens.
    const numbers = screen.getAllByText("WZ/2026/002");
    expect(numbers.length).toBeGreaterThanOrEqual(2);
    for (const number of numbers) {
      expect(number.closest("a, button")).toBeNull();
      expect(number.className).not.toMatch(/text-primary/);
    }
  });

  it("summarises each document with a link to it when the session ends", async () => {
    const session = buildSession();
    session.lines = [
      line("l1", "doc-1", "WZ/2026/001", "Widget"),
      line("l2", "doc-2", "WZ/2026/002", "Gadget"),
    ];
    server.use(
      http.post(START_PATH, () => HttpResponse.json(session)),
      http.post(
        "/api/v1/warehouse/documents/doc-1/picking/session-1/skip",
        () => HttpResponse.json({ status: "skipped", line_id: "l1" }),
      ),
      http.post(
        "/api/v1/warehouse/documents/doc-1/picking/session-1/short-pick",
        async ({ request }) => {
          const body = (await request.json()) as { picked_quantity: number };
          return HttpResponse.json({
            status: "short_pick_confirmed",
            line_id: "l2",
            session_complete: true,
            // Nothing picked is the skipped line answered as not sent.
            remainder: body.picked_quantity === 0 ? "closed" : null,
          });
        },
      ),
    );

    render(view());
    await screen.findByText("Gadget");

    // doc-1's line is skipped, doc-2's comes up short.
    await userEvent.click(screen.getAllByRole("button", { name: "Skip" })[0]);
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Skip",
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Short pick" }),
    );
    await userEvent.clear(screen.getByLabelText("Final picked quantity"));
    await userEvent.type(screen.getByLabelText("Final picked quantity"), "1");
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));

    const second = await screen.findByRole("region", { name: "WZ/2026/002" });
    expect(
      within(second).getByRole("link", { name: "WZ/2026/002" }),
    ).toHaveAttribute("href", "/warehouse/documents/doc-2");
    const first = screen.getByRole("region", { name: "WZ/2026/001" });
    expect(within(first).getByText("1 skipped")).toBeInTheDocument();
  });

  it("refreshes the documents list when the summary is closed", async () => {
    const session = buildSession();
    session.lines = [
      line("l1", "doc-1", "WZ/2026/001", "Widget"),
      line("l2", "doc-2", "WZ/2026/002", "Gadget"),
    ];
    server.use(
      http.post(START_PATH, () => HttpResponse.json(session)),
      http.post(
        "/api/v1/warehouse/documents/doc-1/picking/session-1/skip",
        () => HttpResponse.json({ status: "skipped", line_id: "l1" }),
      ),
      http.post(
        "/api/v1/warehouse/documents/doc-1/picking/session-1/short-pick",
        async ({ request }) => {
          const body = (await request.json()) as { picked_quantity: number };
          return HttpResponse.json({
            status: "short_pick_confirmed",
            line_id: "l2",
            session_complete: true,
            // Nothing picked is the skipped line answered as not sent.
            remainder: body.picked_quantity === 0 ? "closed" : null,
          });
        },
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const onClose = vi.fn();

    rtlRender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <WmsPickingView
            documentId={IDS[0]}
            documentIds={IDS}
            onClose={onClose}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("Gadget");
    await userEvent.click(screen.getAllByRole("button", { name: "Skip" })[0]);
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Skip",
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Short pick" }),
    );
    await userEvent.clear(screen.getByLabelText("Final picked quantity"));
    await userEvent.type(screen.getByLabelText("Final picked quantity"), "1");
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await screen.findByRole("region", { name: "WZ/2026/002" });
    // The summary does not close over a skipped line nobody answered.
    await userEvent.click(screen.getByRole("button", { name: "Not sent" }));
    await screen.findByText(/will not be sent$/);

    invalidate.mockClear();
    await userEvent.click(
      screen.getByRole("button", { name: /complete|done|close/i }),
    );

    expect(onClose).toHaveBeenCalledWith(false, undefined);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["documents"] });
  });

  it("does not ask the document page to complete a document when the session spans several", async () => {
    const session = buildSession();
    session.lines = [
      line("l1", "doc-1", "WZ/2026/001", "Widget"),
      line("l2", "doc-2", "WZ/2026/002", "Gadget"),
    ];
    server.use(
      http.post("/api/v1/warehouse/documents/doc-1/picking/start", () =>
        HttpResponse.json(session),
      ),
      http.post(
        "/api/v1/warehouse/documents/doc-1/picking/session-1/skip",
        () => HttpResponse.json({ status: "skipped", line_id: "l1" }),
      ),
      http.post(
        "/api/v1/warehouse/documents/doc-1/picking/session-1/short-pick",
        async ({ request }) => {
          const body = (await request.json()) as { picked_quantity: number };
          return HttpResponse.json({
            status: "short_pick_confirmed",
            line_id: "l2",
            session_complete: true,
            // Nothing picked is the skipped line answered as not sent.
            remainder: body.picked_quantity === 0 ? "closed" : null,
          });
        },
      ),
    );
    const onClose = vi.fn();

    // Opened from one of the documents, resumed rather than started together.
    render(<WmsPickingView documentId={IDS[0]} onClose={onClose} />);
    await screen.findByText("Gadget");
    await userEvent.click(screen.getAllByRole("button", { name: "Skip" })[0]);
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Skip",
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Short pick" }),
    );
    await userEvent.clear(screen.getByLabelText("Final picked quantity"));
    await userEvent.type(screen.getByLabelText("Final picked quantity"), "1");
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await screen.findByRole("region", { name: "WZ/2026/002" });
    await userEvent.click(screen.getByRole("button", { name: "Not sent" }));
    await screen.findByText(/will not be sent$/);
    await userEvent.click(
      screen.getByRole("button", { name: /complete|done|close/i }),
    );

    expect(onClose).toHaveBeenCalledWith(false, undefined);
  });

  it("leaves a dispatch already completed out of a finished round's summary", async () => {
    const session = buildSession();
    session.status = "completed";
    session.pending_lines = 0;
    session.documents = [
      { ...doc("doc-1", "WZ/2026/001"), document_status: "COMPLETED" },
      doc("doc-2", "WZ/2026/002"),
    ];
    session.lines = [
      line("l1", "doc-1", "WZ/2026/001", "Widget", "picked"),
      line("l2", "doc-2", "WZ/2026/002", "Gadget", "picked"),
    ];
    server.use(
      // Opened from the completed dispatch: what is left to finish is the
      // other one, and that is the one the caller has to be told.
      http.post("/api/v1/warehouse/documents/doc-1/picking/start", () =>
        HttpResponse.json(session),
      ),
    );
    const onClose = vi.fn();

    render(<WmsPickingView documentId="doc-1" onClose={onClose} />);

    await screen.findByText("Picking complete");
    expect(screen.queryByText(/WZ\/2026\/001/)).not.toBeInTheDocument();
    expect(screen.queryByText("Widget")).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Complete and post stock" }),
    );
    expect(onClose).toHaveBeenCalledWith(true, undefined, "doc-2");
  });

  describe("a session over one document, however it was opened", () => {
    // A list passes the ids it ticked even when it ticked one, and Resume
    // passes the row's id: the rule is how many documents the session
    // covers, not whether ids were passed.
    function oneDocument() {
      const session = buildSession();
      session.documents = [doc("doc-1", "WZ/2026/001")];
      session.lines = [line("l1", "doc-1", "WZ/2026/001", "Widget")];
      server.use(
        http.post("/api/v1/warehouse/documents/doc-1/picking/start", () =>
          HttpResponse.json(session),
        ),
        http.post(
          "/api/v1/warehouse/documents/doc-1/picking/session-1/short-pick",
          () =>
            HttpResponse.json({
              status: "short_pick_confirmed",
              line_id: "l1",
              product_name: "Widget",
              picked_quantity: 1,
              expected_quantity: 1,
              uom_symbol: "pcs",
              session_complete: true,
              message: "",
            }),
        ),
      );
    }

    async function pickIt() {
      await userEvent.click(
        await screen.findByRole("button", { name: "Pick full amount" }),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Confirm all" }),
      );
      await screen.findByText("Picking complete");
    }

    it("completes the document it was opened from a list over", async () => {
      oneDocument();
      const onClose = vi.fn();
      render(
        <WmsPickingView
          documentId="doc-1"
          documentIds={["doc-1"]}
          onClose={onClose}
          onPack={vi.fn()}
        />,
      );
      await pickIt();

      // The shipping box is on the summary, and closing it completes.
      await userEvent.type(screen.getByLabelText("Carrier"), "DHL");
      await userEvent.click(
        screen.getByRole("button", { name: "Complete and post stock" }),
      );

      expect(onClose).toHaveBeenCalledWith(true, { carrier: "DHL" }, "doc-1");
    });

    it("offers Pack, which names the document to pack", async () => {
      oneDocument();
      const onPack = vi.fn();
      render(
        <WmsPickingView
          documentId="doc-1"
          documentIds={["doc-1"]}
          onClose={vi.fn()}
          onPack={onPack}
        />,
      );
      await pickIt();

      await userEvent.click(screen.getByRole("button", { name: "Pack" }));

      expect(onPack).toHaveBeenCalledWith(
        expect.objectContaining({ carrier: "" }),
        "doc-1",
      );
    });
  });

  it("shows the backend's sentence when the start is refused, in the reader's language", async () => {
    server.use(
      http.post(START_PATH, () =>
        HttpResponse.json(
          { detail: "Dokument WZ/2026/002 nie jest potwierdzony." },
          { status: 409 },
        ),
      ),
    );

    await withLanguage("pl", async () => {
      render(view());

      expect(
        await screen.findByText("Dokument WZ/2026/002 nie jest potwierdzony."),
      ).toBeInTheDocument();
    });
  });

  describe("when a document of the selection is already in a session", () => {
    /** The held session, as the lists of the held document answer it. */
    function heldLists(holder: string) {
      const session = buildSession();
      session.id = "held-1";
      session.assigned_to = "user-2";
      session.assigned_to_name = holder;
      session.documents = [
        doc("doc-2", "WZ/2026/002"),
        doc("doc-3", "WZ/2026/003"),
      ];
      session.lines = [
        line("l2", "doc-2", "WZ/2026/002", "Gadget", "picked"),
        line("l3", "doc-3", "WZ/2026/003", "Gizmo"),
      ];
      server.use(
        http.get("/api/v1/warehouse/documents/doc-2/picking", () =>
          HttpResponse.json({ items: [session], has_more: false }),
        ),
        http.get("/api/v1/warehouse/documents/doc-2/receiving", () =>
          HttpResponse.json({ items: [], has_more: false }),
        ),
        http.get("/api/v1/warehouse/documents/doc-1", () =>
          HttpResponse.json({ id: "doc-1", number: "WZ/2026/001" }),
        ),
      );
    }

    /** Opens the discard question and waits for its contents. */
    async function askToDiscard(name: string) {
      await userEvent.click(await screen.findByRole("button", { name }));
      const question = await screen.findByRole("alertdialog");
      await within(question).findByRole("list");
      return question;
    }

    const held = (code: string) =>
      HttpResponse.json(
        {
          detail: {
            code,
            message: "Document WZ/2026/002 is already being picked.",
            held_session_id: "held-1",
            held_by: "Ola Magazyn",
            held_document_id: "doc-2",
          },
        },
        { status: 409 },
      );

    it("calls the caller's own session theirs and offers Continue and Discard scans", async () => {
      let listStarts = 0;
      const released: string[] = [];
      heldLists("Me");
      server.use(
        http.post(START_PATH, () => {
          listStarts += 1;
          return listStarts === 1
            ? held("SESSION_HELD_BY_YOU")
            : HttpResponse.json(buildSession());
        }),
        // The release door addresses the session through the held document,
        // not the first of the selection.
        http.post(
          "/api/v1/warehouse/documents/doc-2/picking/held-1/release",
          () => {
            released.push("doc-2");
            return new HttpResponse(null, { status: 204 });
          },
        ),
      );

      render(view());

      expect(
        await screen.findByText(/You already have a picking session open/),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      expect(screen.queryByRole("button", { name: /Take over/ })).toBeNull();
      const question = await askToDiscard("Discard scans");
      // One tap asks; nothing is released until the question is answered.
      expect(released).toEqual([]);
      await userEvent.click(
        within(question).getByRole("button", { name: "Discard scans" }),
      );

      await screen.findByText("Gadget");
      expect(released).toEqual(["doc-2"]);
      expect(listStarts).toBe(2);
    });

    it("names what the held session covers and what it leaves out", async () => {
      heldLists("Me");
      server.use(http.post(START_PATH, () => held("SESSION_HELD_BY_YOU")));

      render(view());

      expect(
        await screen.findByText(
          "This session covers: WZ/2026/002, WZ/2026/003.",
        ),
      ).toBeInTheDocument();
      expect(
        await screen.findByText(
          "Not in this session, start separately: WZ/2026/001.",
        ),
      ).toBeInTheDocument();
    });

    it.each([
      ["the session", "/api/v1/warehouse/documents/doc-2/receiving"],
      ["a left-out document", "/api/v1/warehouse/documents/doc-1"],
    ])("says so when %s cannot be read", async (_what, path) => {
      heldLists("Me");
      server.use(
        http.get(path, () => new HttpResponse(null, { status: 500 })),
        http.post(START_PATH, () => held("SESSION_HELD_BY_YOU")),
      );

      render(view());

      expect(
        await screen.findByText("What the session holds could not be read."),
      ).toBeInTheDocument();
    });

    it("asks before discarding a colleague's scans, naming every delivery", async () => {
      heldLists("Ola Magazyn");
      let released = 0;
      server.use(
        http.post(START_PATH, () => held("SESSION_HELD_BY_OTHER_USER")),
        http.post(
          "/api/v1/warehouse/documents/doc-2/picking/held-1/release",
          () => {
            released += 1;
            return new HttpResponse(null, { status: 204 });
          },
        ),
      );

      render(view());

      const question = await askToDiscard(
        "Discard Ola Magazyn's scans and start over",
      );
      expect(question).toHaveTextContent("saved in Ola Magazyn's session");
      expect(
        within(question)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([
        "WZ/2026/002: Gadget — 1 pcs.",
        "WZ/2026/003: nothing scanned",
      ]);
      await userEvent.click(
        within(question).getByRole("button", { name: "Cancel" }),
      );
      expect(released).toBe(0);
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("continues the own session through the held document", async () => {
      heldLists("Me");
      server.use(
        http.post(START_PATH, () => held("SESSION_HELD_BY_YOU")),
        http.post("/api/v1/warehouse/documents/doc-2/picking/start", () =>
          HttpResponse.json(buildSession()),
        ),
      );

      render(view());

      await userEvent.click(
        await screen.findByRole("button", { name: "Continue that session" }),
      );

      expect(await screen.findByText("Gadget")).toBeInTheDocument();
    });

    it("offers Take over and Release when someone else holds the document", async () => {
      let listStarts = 0;
      const tookOver: string[] = [];
      heldLists("Ola Magazyn");
      server.use(
        // Once the session is the caller's, the list start over a selection
        // that only partly covers it answers with the own-session refusal.
        http.post(START_PATH, () => {
          listStarts += 1;
          return listStarts === 1
            ? held("SESSION_HELD_BY_OTHER_USER")
            : held("SESSION_HELD_BY_YOU");
        }),
        http.post("/api/v1/warehouse/documents/doc-2/picking/start", () =>
          HttpResponse.json(buildSession()),
        ),
        http.post(
          "/api/v1/warehouse/documents/doc-2/picking/held-1/take-over",
          () => {
            tookOver.push("doc-2");
            return HttpResponse.json(buildSession());
          },
        ),
      );

      render(view());

      expect(
        await screen.findByText(/Ola Magazyn has an active picking session/),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      // A holder's name makes the label wrap: the button grows with it.
      expect(
        screen.getByRole("button", {
          name: "Discard Ola Magazyn's scans and start over",
        }),
      ).toHaveClass("h-auto");
      await userEvent.click(
        screen.getByRole("button", {
          name: "Take over Ola Magazyn's session and continue",
        }),
      );

      await screen.findByText("Gadget");
      expect(tookOver).toEqual(["doc-2"]);
      // The taken-over session opens in the same click: no own-session dialog.
      expect(listStarts).toBe(1);
      expect(
        screen.queryByText(/You already have a picking session open/),
      ).toBeNull();
    });
  });

  it("names the delivery and the quantity in the skip question", async () => {
    const session = buildSession();
    // The same product on both deliveries, one already part scanned.
    session.lines = [
      line("l1", "doc-1", "WZ/2026/001", "Widget"),
      {
        ...line("l2", "doc-2", "WZ/2026/002", "Widget"),
        expected_quantity: 3,
        picked_quantity: 1,
      },
    ];
    server.use(http.post(START_PATH, () => HttpResponse.json(session)));
    render(view());
    await screen.findAllByText("Widget");

    const ask = async (index: number) => {
      await userEvent.click(
        screen.getAllByRole("button", { name: "Skip" })[index],
      );
      return screen.findByRole("alertdialog");
    };
    let question = await ask(0);
    expect(question).toHaveTextContent(
      "WZ/2026/001: Widget (1 pcs.) will not be picked",
    );
    expect(question).not.toHaveTextContent("already scanned");
    await userEvent.click(
      within(question).getByRole("button", { name: "Cancel" }),
    );
    question = await ask(1);
    expect(question).toHaveTextContent(
      "WZ/2026/002: Widget (3 pcs.) will not be picked",
    );
    expect(question).toHaveTextContent(
      "The 1 pcs. already scanned is discarded",
    );
  });

  it("offers no retry for a refusal that would only repeat itself", async () => {
    server.use(
      http.post(START_PATH, () =>
        HttpResponse.json(
          { detail: "Document WZ/2026/002 is not confirmed." },
          { status: 400 },
        ),
      ),
    );

    render(view());

    await screen.findByText("Document WZ/2026/002 is not confirmed.");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });
});
