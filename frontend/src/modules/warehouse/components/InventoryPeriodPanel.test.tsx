import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { toast } from "sonner";
import { render, screen, within, fireEvent } from "@/test/utils";

import InventoryPeriodPanel from "./InventoryPeriodPanel";
import { signInWith, signOut } from "@/test/auth";

// This screen hides its actions from an account that cannot use them,
// so a spec about the actions has to say who is looking at them.
beforeEach(() => {
  signInWith(["warehouse:read", "warehouse:write", "warehouse:manage"]);
});

afterEach(() => {
  signOut();
});

const periods = vi.hoisted(() => ({ current: [] as unknown[] }));
const openDocuments = vi.hoisted(() => ({
  current: undefined as
    { count: number; documents: { id: string; number: string }[] } | undefined,
}));

const mutationFns = vi.hoisted(() => ({
  reopenMutate: vi.fn(),
}));

vi.mock("@/modules/warehouse/hooks/useInventoryPeriods", () => ({
  useInventoryPeriods: () => ({ data: periods.current, isLoading: false }),
  useOpenDocumentsInPeriod: () => ({ data: openDocuments.current }),
  useClosePeriod: () => ({ mutate: vi.fn(), isPending: false }),
  useReopenPeriod: () => ({
    mutate: mutationFns.reopenMutate,
    isPending: false,
  }),
}));

beforeEach(() => {
  periods.current = [];
  openDocuments.current = undefined;
});

/** The tile for a month of the year the panel opens on. */
function tileFor(month: number): HTMLElement {
  const name = new Date(new Date().getFullYear(), month - 1).toLocaleString(
    "en",
    { month: "long" },
  );
  const label = screen.getByText(new RegExp(`^${name}$`, "i"));
  return label.closest("[data-testid^='period-month-']") as HTMLElement;
}

describe("InventoryPeriodPanel", () => {
  it("offers no button on a month that has not happened yet", () => {
    const currentMonth = new Date().getMonth() + 1;
    if (currentMonth === 12) return; // December has no future month in its own year

    render(<InventoryPeriodPanel />);

    const future = tileFor(currentMonth + 1);
    expect(within(future).queryByRole("button")).toBeNull();
    expect(within(future).getByText("Not started yet")).toBeInTheDocument();
  });

  // Two columns on a phone leave a tile too narrow for a month name, which is
  // one word with nothing to break on. jsdom has no layout, so what is pinned
  // is the rule: one column until 480px.
  it("gives a month a column of its own on the narrowest phones", () => {
    render(<InventoryPeriodPanel />);

    const grid = tileFor(1).parentElement as HTMLElement;

    expect(grid.className).toContain("grid-cols-1");
    expect(grid.className).toContain("min-[480px]:grid-cols-2");
  });

  it("keeps the button on a month that is over", () => {
    const currentMonth = new Date().getMonth() + 1;
    if (currentMonth === 1) return; // January has no past month in its own year

    render(<InventoryPeriodPanel />);

    const past = tileFor(currentMonth - 1);
    expect(within(past).getByRole("button")).toBeInTheDocument();
  });

  it("marks which month is the current one", () => {
    render(<InventoryPeriodPanel />);

    const current = tileFor(new Date().getMonth() + 1);
    expect(within(current).getByText("Current")).toBeInTheDocument();
  });

  it("names an open month that is over instead of leaving it blank", () => {
    // Every other state of a month had a word — Closed, Reopened, Current,
    // Not started yet — and the one that takes documents again showed the
    // name and nothing else, the picture a reader takes for "nothing here".
    const currentMonth = new Date().getMonth() + 1;
    if (currentMonth === 1) return; // January has no past month in its own year

    render(<InventoryPeriodPanel />);

    const past = tileFor(currentMonth - 1);
    expect(within(past).getByText("Open")).toBeInTheDocument();
  });

  it("tells a month that was unlocked apart from one nobody touched", () => {
    // Both would look like an empty cell, although the API sends
    // `reopened_at`, `reopened_by` and the note.
    const month = new Date().getMonth() + 1 === 1 ? 2 : 1;
    periods.current = [
      {
        id: "p-1",
        year: new Date().getFullYear(),
        month,
        // Reopening keeps `closed_at` — the evidence of the closure — so the
        // state is its own field, and the screen reads that field, not the column.
        is_closed: false,
        closed_at: "2026-04-01T09:00:00Z",
        closed_by: "QA Many Admin",
        reopened_at: "2026-04-08T14:30:00Z",
        reopened_by: "QA Many Admin",
        notes: "Correction to the March count",
        history: [
          {
            closed: false,
            at: "2026-04-08T14:30:00Z",
            by: "QA Many Admin",
            notes: "Correction to the March count",
          },
          {
            closed: true,
            at: "2026-04-01T09:00:00Z",
            by: null,
            notes: null,
          },
        ],
      },
    ];

    render(<InventoryPeriodPanel />);

    const tile = tileFor(month);
    expect(within(tile).getByText("Reopened")).toBeInTheDocument();
    // Each act with its time and its person, the closing under the reopening.
    const acts = within(tile).getAllByRole("listitem");
    expect(acts).toHaveLength(2);
    expect(acts[0]).toHaveTextContent(
      /Reopened by QA Many Admin on .*\d{1,2}:30/,
    );
    expect(acts[0]).toHaveTextContent("Correction to the March count");
    expect(acts[1]).toHaveTextContent(/^Closed on .*\d{1,2}:00/);
  });

  it("hands the server sentence to the toast, in the language it arrived", () => {
    // The refusal is the server's own sentence — translated by the backend
    // catalog and carried in `detail.message`. The panel passes it through
    // `extractApiError` instead of hiding it behind the generic fallback, so
    // a Polish reader reads Polish.
    //
    // Scope, stated plainly: this is a control of the panel's own
    // pass-through, not of the backend translation. The envelope is built by
    // hand here, so reversing the backend service migration leaves this test
    // green (measured); the backend sentence's own coverage lives in the
    // documents integration tests.
    //
    // The screen reaches this refusal through stale client state — this
    // operator's browser still offers the button after another operator
    // has closed the period — which is exactly the path the translated
    // sentence exists for.
    const toastError = vi.spyOn(toast, "error").mockImplementation(() => "");
    const month = new Date().getMonth() + 1 === 1 ? 2 : 1;
    periods.current = [
      {
        id: "p-9",
        year: new Date().getFullYear(),
        month,
        is_closed: true,
        closed_at: "2026-04-01T09:00:00Z",
        closed_by: "QA Admin",
        reopened_at: null,
        reopened_by: null,
        notes: null,
        history: [],
      },
    ];

    render(<InventoryPeriodPanel />);

    const tile = tileFor(month);
    fireEvent.click(within(tile).getByRole("button"));

    // The button opens the shared confirm dialog; confirming is what fires
    // the mutation whose failure the toast will carry.
    const dialogButtons = screen.getAllByRole("button");
    fireEvent.click(dialogButtons[dialogButtons.length - 1] as HTMLElement);

    expect(mutationFns.reopenMutate).toHaveBeenCalled();
    const handlers = mutationFns.reopenMutate.mock.calls[0][1];
    handlers.onError({
      isAxiosError: true,
      response: {
        status: 409,
        data: {
          detail: {
            code: "PERIOD_CLOSED",
            message: "Okres 2026-09 nie jest zamknięty.",
            lang: "pl",
          },
        },
      },
    });

    expect(toastError).toHaveBeenCalledWith(
      "Okres 2026-09 nie jest zamknięty.",
    );
    toastError.mockRestore();
  });

  it("says how many documents closing the month would leave unfinished, and names them", () => {
    const month = new Date().getMonth() + 1 === 1 ? 2 : 1;
    openDocuments.current = {
      count: 3,
      documents: [
        { id: "d-1", number: "PZ/2026/10/0001" },
        { id: "d-2", number: "PZ/2026/10/0002" },
      ],
    };

    render(<InventoryPeriodPanel />);
    fireEvent.click(within(tileFor(month)).getByRole("button"));

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent(/3 documents dated in/i);
    expect(
      within(note).getByRole("link", { name: "PZ/2026/10/0001" }),
    ).toHaveAttribute("href", "/warehouse/documents/d-1");
    expect(note).toHaveTextContent(/and 1 more/i);
  });

  it("asks the plain question when nothing in the month is unfinished", () => {
    const month = new Date().getMonth() + 1 === 1 ? 2 : 1;
    openDocuments.current = { count: 0, documents: [] };

    render(<InventoryPeriodPanel />);
    fireEvent.click(within(tileFor(month)).getByRole("button"));

    expect(screen.queryByText(/not finished/i)).not.toBeInTheDocument();
  });

  it("labels each button with what it does, and names its month", () => {
    // An icon alone leaves open whether the click locks the month or unlocks
    // it. The accessible name starts with the visible words.
    const month = new Date().getMonth() + 1 === 1 ? 2 : 1;
    periods.current = [
      {
        id: "p-1",
        year: new Date().getFullYear(),
        month,
        is_closed: true,
        closed_at: "2026-04-01T09:00:00Z",
        closed_by: "QA Many Admin",
        reopened_at: null,
        reopened_by: null,
        notes: null,
        history: [],
      },
    ];

    render(<InventoryPeriodPanel />);

    const reopen = within(tileFor(month)).getByRole("button", {
      name: new RegExp(`^Reopen period: .+ ${new Date().getFullYear()}$`),
    });
    expect(reopen).toHaveTextContent("Reopen period");
    const open = within(tileFor(month === 1 ? 2 : 1)).queryByRole("button");
    if (open) expect(open).toHaveTextContent("Close period");
    expect(screen.getByLabelText("Year")).toBeInTheDocument();
  });

  it("tells a read-only account it can view the closures, not change them", () => {
    signInWith(["warehouse:read"]);
    render(<InventoryPeriodPanel />);

    expect(screen.getByRole("note")).toHaveTextContent(
      "You can view this, not change it",
    );
    expect(screen.getByRole("note")).not.toHaveTextContent(/reconfigure/);
  });

  it("tells an account that writes but may not close periods to ask a manager", () => {
    signInWith(["warehouse:read", "warehouse:write"]);
    render(<InventoryPeriodPanel />);

    expect(screen.getByRole("note")).toHaveTextContent(
      /You can use this, not reconfigure it/,
    );
  });
});
