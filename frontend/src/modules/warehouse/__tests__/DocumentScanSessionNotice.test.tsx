import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/hooks/queries/keys";
import { QueryWrapper } from "@/test/queryWrapper";
import { signInWith, signOut } from "@/test/auth";
import { mockResizableViewport } from "@/test/viewport";
import { DocumentScanSessionNotice } from "../components/DocumentScanSessionNotice";
import type { DocumentScanSession } from "../hooks/useDocumentScanSession";
import type { WarehouseDocument } from "../types";

const api = vi.hoisted(() => ({
  receivingRelease: vi.fn(),
  pickingRelease: vi.fn(),
}));

// What the notice's own read answers, set per test: the component owns the
// query, so the test hands it the session the API would.
const read = vi.hoisted(() => ({
  data: undefined as DocumentScanSession | null | undefined,
}));

vi.mock("../hooks/useDocumentScanSession", () => ({
  useDocumentScanSession: vi.fn(() => ({ data: read.data })),
}));

vi.mock("../api/documents_receiving", () => ({
  documentsReceivingApi: { wmsReceivingRelease: api.receivingRelease },
}));

vi.mock("../api/documents_picking", () => ({
  documentsPickingApi: { wmsPickingRelease: api.pickingRelease },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

function session(kind: DocumentScanSession["kind"]): DocumentScanSession {
  return {
    kind,
    id: "session-1",
    status: "active",
    started_at: "2026-10-11T08:00:00Z",
    assigned_to: "user-1",
    doneLines: 2,
    totalLines: 3,
    assigned_to_name: "Picker",
    deliveries: [],
    skippedLines: 0,
    nothingCounted: false,
    shortLines: [],
  };
}

function renderNotice(
  kind: DocumentScanSession["kind"] = "receiving",
  overrides: Partial<DocumentScanSession> = {},
  document: {
    status?: WarehouseDocument["status"];
    type?: WarehouseDocument["type"];
  } = {},
) {
  read.data = { ...session(kind), ...overrides };
  const onResumeReceiving = vi.fn();
  const onResumePicking = vi.fn();
  const onComplete = vi.fn();
  render(
    <QueryWrapper>
      <DocumentScanSessionNotice
        document={{
          id: "doc-1",
          status: document.status ?? "CONFIRMED",
          type: document.type ?? (kind === "receiving" ? "IN" : "INT"),
          confirmed_at: null,
        }}
        onResumeReceiving={onResumeReceiving}
        onResumePicking={onResumePicking}
        onComplete={onComplete}
        isCompletePending={false}
      />
    </QueryWrapper>,
  );
  return { onResumeReceiving, onResumePicking, onComplete };
}

beforeEach(() => {
  vi.clearAllMocks();
  // Every branch of the notice asks for a write: the reader under test is
  // the one who can act on it.
  signInWith(["warehouse:read", "warehouse:write"]);
  read.data = session("receiving");
});

afterEach(() => {
  signOut();
});

describe("DocumentScanSessionNotice", () => {
  it("says nothing when the document has no open session", () => {
    read.data = null;
    render(
      <QueryWrapper>
        <DocumentScanSessionNotice
          document={{
            id: "doc-1",
            status: "CONFIRMED",
            type: "IN",
            confirmed_at: null,
          }}
          onResumeReceiving={vi.fn()}
          onResumePicking={vi.fn()}
          onComplete={vi.fn()}
          isCompletePending={false}
        />
      </QueryWrapper>,
    );

    expect(
      screen.queryByTestId("open-scan-session-notice"),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["receiving", "Receiving of this document", "lines received: 2/3"],
    ["picking", "Picking of this document", "lines picked: 2/3"],
  ] as const)(
    "tells a reader who may not write who holds the %s session, with no buttons",
    (kind, subject, progress) => {
      signOut();
      signInWith(["warehouse:read"]);

      renderNotice(kind);

      const notice = screen.getByTestId("open-scan-session-notice");
      expect(notice).toHaveTextContent(subject);
      expect(notice).toHaveTextContent(progress);
      expect(notice).toHaveTextContent("Held by: Picker.");
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    },
  );

  it("says nothing over a document somebody already completed", () => {
    // The last session's answer stays cached while the completed document
    // needs no continuation; the notice must not bring its doors back.
    renderNotice("receiving", {}, { status: "COMPLETED" });

    expect(
      screen.queryByTestId("open-scan-session-notice"),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["receiving", "lines received: 2/3"],
    ["picking", "lines picked: 2/3"],
  ] as const)(
    "says how far the %s session got and that its scans are kept",
    (kind, progress) => {
      renderNotice(kind);

      const notice = screen.getByTestId("open-scan-session-notice");
      expect(notice).toHaveTextContent(progress);
      expect(notice).toHaveTextContent("What was scanned is kept");
    },
  );

  it("resumes a receiving session through the receiving door", async () => {
    const { onResumeReceiving, onResumePicking } = renderNotice("receiving");

    await userEvent.click(
      screen.getByRole("button", { name: "Continue (2/3)" }),
    );

    expect(onResumeReceiving).toHaveBeenCalledTimes(1);
    expect(onResumePicking).not.toHaveBeenCalled();
  });

  it("resumes a picking session through the picking door", async () => {
    const { onResumeReceiving, onResumePicking } = renderNotice("picking");

    await userEvent.click(
      screen.getByRole("button", { name: "Continue (2/3)" }),
    );

    expect(onResumePicking).toHaveBeenCalledTimes(1);
    expect(onResumeReceiving).not.toHaveBeenCalled();
  });

  it("names whose scans a discard undoes, and on which deliveries", async () => {
    renderNotice("picking", {
      assigned_to: "somebody-else",
      assigned_to_name: "Ola Magazyn",
      deliveries: [
        {
          documentId: "doc-1",
          number: "OUT/2027/001",
          scanned: [{ name: "Widget", quantity: 2, unit: "pcs" }],
        },
        { documentId: "doc-2", number: "OUT/2027/002", scanned: [] },
      ],
    });

    await userEvent.click(
      screen.getByRole("button", { name: "Discard scans" }),
    );

    const question = screen.getByRole("alertdialog");
    expect(question).toHaveTextContent("saved in Ola Magazyn's session");
    expect(
      within(question)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "OUT/2027/001: Widget — 2 pcs.",
      "OUT/2027/002: nothing scanned",
    ]);
  });

  it("asks before it closes the session, and closes nothing on cancel", async () => {
    renderNotice();

    await userEvent.click(
      screen.getByRole("button", { name: "Discard scans" }),
    );
    expect(
      screen.getByText(/Discarding puts back every scan/),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(api.receivingRelease).not.toHaveBeenCalled();
    expect(api.pickingRelease).not.toHaveBeenCalled();
  });

  it("closes a receiving session through the receiving door", async () => {
    api.receivingRelease.mockResolvedValue(undefined);
    renderNotice("receiving");

    await userEvent.click(
      screen.getByRole("button", { name: "Discard scans" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Discard scans" }),
    );

    await waitFor(() =>
      expect(api.receivingRelease).toHaveBeenCalledWith("doc-1", "session-1"),
    );
    expect(api.pickingRelease).not.toHaveBeenCalled();
  });

  it("closes a picking session through the picking door", async () => {
    api.pickingRelease.mockResolvedValue(undefined);
    renderNotice("picking");

    await userEvent.click(
      screen.getByRole("button", { name: "Discard scans" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Discard scans" }),
    );

    await waitFor(() =>
      expect(api.pickingRelease).toHaveBeenCalledWith("doc-1", "session-1"),
    );
    expect(api.receivingRelease).not.toHaveBeenCalled();
  });

  it.each([
    ["Discard scans", /Discarding puts back every scan/],
    ["Complete and post stock", /Nothing was received/],
  ])(
    'keeps the question "%s" asks while the window narrows to a phone',
    async (button, question) => {
      const resize = mockResizableViewport();
      renderNotice("receiving", { status: "paused", nothingCounted: true });
      await userEvent.click(screen.getByRole("button", { name: button }));

      resize(true);

      expect(screen.getByRole("alertdialog")).toHaveTextContent(question);
    },
  );

  describe("a paused session", () => {
    it.each([
      ["receiving", "IN"],
      ["picking", "INT"],
    ] as const)(
      "completes the %s document with what was scanned in one step",
      async (kind, type) => {
        const { onComplete } = renderNotice(
          kind,
          { status: "paused" },
          { type },
        );

        await userEvent.click(
          screen.getByRole("button", { name: "Complete and post stock" }),
        );

        expect(onComplete).toHaveBeenCalledTimes(1);
      },
    );

    it("leaves a dispatch to its Packing step", () => {
      renderNotice("picking", { status: "paused" }, { type: "OUT" });

      expect(
        screen.queryByRole("button", { name: "Complete and post stock" }),
      ).not.toBeInTheDocument();
    });

    it("offers no completion while somebody is still scanning", () => {
      renderNotice("receiving", { status: "active" });

      expect(
        screen.queryByRole("button", { name: "Complete and post stock" }),
      ).not.toBeInTheDocument();
    });

    it.each([
      ["receiving", "IN", "active", 0],
      ["receiving", "IN", "paused", 1],
      ["picking", "INT", "active", 0],
      ["picking", "OUT", "paused", 0],
    ] as const)(
      "promises no completion it does not offer (%s %s, %s, %i skipped)",
      (kind, type, status, skippedLines) => {
        renderNotice(kind, { status, skippedLines }, { type });

        const notice = screen.getByTestId("open-scan-session-notice");
        expect(notice).toHaveTextContent(/is in progress/);
        expect(notice).not.toHaveTextContent(/complete the document/);
      },
    );

    it("asks before completing a receipt that received nothing", async () => {
      const { onComplete } = renderNotice("receiving", {
        status: "paused",
        nothingCounted: true,
      });

      await userEvent.click(
        screen.getByRole("button", { name: "Complete and post stock" }),
      );

      const question = screen.getByRole("alertdialog");
      expect(question).toHaveTextContent(/Nothing was received/);
      expect(question).toHaveTextContent(/Nothing will be booked/);
      expect(question).toHaveTextContent(/backorder/);
      expect(onComplete).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(onComplete).not.toHaveBeenCalled();

      await userEvent.click(
        screen.getByRole("button", { name: "Complete and post stock" }),
      );
      await userEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Complete and post stock",
        }),
      );

      expect(onComplete).toHaveBeenCalledTimes(1);
      await waitFor(() =>
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
      );
    });

    it("names the shortage before completing over lines counted short", async () => {
      const { onComplete } = renderNotice("receiving", {
        status: "paused",
        shortLines: [{ name: "Ham", missing: 200, unit: "g" }],
      });

      await userEvent.click(
        screen.getByRole("button", { name: "Complete and post stock" }),
      );

      const question = screen.getByRole("alertdialog");
      expect(question).toHaveTextContent(/as a shortage\. Ham: 200 g/);
      expect(onComplete).not.toHaveBeenCalled();
      await userEvent.click(
        within(question).getByRole("button", {
          name: "Complete and post stock",
        }),
      );
      expect(onComplete).toHaveBeenCalledTimes(1);
    });

    it("reads the session again once a refused discard is dismissed", async () => {
      api.receivingRelease.mockRejectedValue(new Error("no active session"));
      const reread = vi.spyOn(QueryClient.prototype, "invalidateQueries");
      renderNotice("receiving", { status: "paused" });

      await userEvent.click(
        screen.getByRole("button", { name: "Discard scans" }),
      );
      const question = screen.getByRole("alertdialog");
      await userEvent.click(
        within(question).getByRole("button", { name: "Discard scans" }),
      );
      await waitFor(() => expect(api.receivingRelease).toHaveBeenCalled());
      // The refusal is worded as the button that was pressed.
      expect(
        await within(question).findByText("The scans could not be discarded."),
      ).toBeInTheDocument();
      expect(reread).not.toHaveBeenCalled();
      await userEvent.click(
        within(question).getByRole("button", { name: "Cancel" }),
      );

      expect(reread).toHaveBeenCalledWith({
        queryKey: queryKeys.documents.detail("doc-1"),
      });
      reread.mockRestore();
    });

    it("offers no completion while a skipped line waits for its answer", () => {
      renderNotice("receiving", { status: "paused", skippedLines: 1 });

      expect(
        screen.queryByRole("button", { name: "Complete and post stock" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Continue (2/3)" }),
      ).toBeInTheDocument();
    });
  });

  describe("a finished scan over a document nobody completed", () => {
    it.each([
      ["receiving", "IN", /receiving scan is finished/],
      ["picking", "INT", /picking scan is finished/],
    ] as const)(
      "names the unbooked %s and completes it in one step",
      async (kind, type, sentence) => {
        const { onComplete } = renderNotice(
          kind,
          { status: "finished" },
          { type },
        );

        expect(screen.getByText(sentence)).toBeInTheDocument();
        expect(screen.getByText(/no stock is booked yet/)).toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: "Discard scans" }),
        ).not.toBeInTheDocument();
        await userEvent.click(
          screen.getByRole("button", { name: "Complete and post stock" }),
        );

        expect(onComplete).toHaveBeenCalledTimes(1);
      },
    );

    it("points a dispatch at its Packing step instead of a second completion", () => {
      renderNotice("picking", { status: "finished" }, { type: "OUT" });

      expect(screen.getByText(/in the Packing step below/)).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Complete and post stock" }),
      ).not.toBeInTheDocument();
    });

    it.each([
      ["receiving", "IN", "onResumeReceiving"],
      ["picking", "INT", "onResumePicking"],
    ] as const)(
      "leads a finished %s scan with a skipped line back to the summary",
      async (kind, type, door) => {
        const doors = renderNotice(
          kind,
          { status: "finished", skippedLines: 1 },
          { type },
        );

        expect(
          screen.queryByRole("button", { name: "Complete and post stock" }),
        ).not.toBeInTheDocument();
        await userEvent.click(
          screen.getByRole("button", { name: "Answer the skipped lines" }),
        );

        expect(doors[door]).toHaveBeenCalledTimes(1);
        expect(doors.onComplete).not.toHaveBeenCalled();
      },
    );

    it("asks before completing a finished receipt that received nothing", async () => {
      const { onComplete } = renderNotice("receiving", {
        status: "finished",
        nothingCounted: true,
      });

      await userEvent.click(
        screen.getByRole("button", { name: "Complete and post stock" }),
      );

      expect(screen.getByRole("alertdialog")).toHaveTextContent(
        /Nothing was received/,
      );
      expect(onComplete).not.toHaveBeenCalled();
    });

    it("says nothing while the document waits for approval", () => {
      renderNotice(
        "receiving",
        { status: "finished" },
        { status: "PENDING_APPROVAL" },
      );

      expect(
        screen.queryByTestId("unbooked-scan-session-notice"),
      ).not.toBeInTheDocument();
    });
  });
});
