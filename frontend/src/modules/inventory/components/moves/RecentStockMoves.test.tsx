import { describe, expect, it, vi, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/utils";
import { RecentStockMoves } from "./RecentStockMoves";

const listSpy = vi.fn();
let page: { items: unknown[]; total: number; next_cursor?: string } = {
  items: [],
  total: 0,
};

/** What the mocked ledger query answers now: a stale re-read, a first read
 *  that failed, or a page of placeholder rows from the previous question. */
const query = vi.hoisted(() => ({
  failed: false,
  placeholder: false,
  hasData: true,
  refetch: vi.fn(),
  error: { message: "Network Error" },
}));

const MOVE = {
  id: "m1",
  organization_id: "org",
  product_template_id: "p1",
  from_location_id: "l1",
  to_location_id: null,
  quantity: "4.000",
  lot_id: null,
  state: "done",
  reference_type: "document",
  reference_id: "d1",
  created_by: "u1",
  created_at: "2026-06-20T10:00:00Z",
  updated_at: null,
  completed_at: "2026-06-20T10:00:00Z",
  product_name: "Rye flour",
  uom_symbol: "kg",
  from_location_name: "Aisle 1",
  to_location_name: null,
  lot_name: null,
  user_name: "Hanna Kowal",
};

vi.mock("@/modules/inventory/hooks/useStockMoves", () => ({
  useStockMoves: (filters: unknown) => {
    listSpy(filters);
    return {
      data: query.hasData
        ? {
            limit: 20,
            offset: 0,
            has_more: Boolean(page.next_cursor),
            next_cursor: null,
            ...page,
          }
        : undefined,
      isLoading: false,
      isError: query.failed,
      error: query.failed ? query.error : null,
      isPlaceholderData: query.placeholder,
      refetch: query.refetch,
    };
  },
}));

function renderPanel(props: Partial<Parameters<typeof RecentStockMoves>[0]>) {
  return renderWithProviders(
    <RecentStockMoves
      filters={{ product_template_id: "p1", location_id: "l1" }}
      caption="Movements of this product in Aisle 1"
      emptyTitle="Nothing moved"
      emptyDescription="Nothing yet."
      {...props}
    />,
  );
}

describe("RecentStockMoves", () => {
  beforeEach(() => {
    listSpy.mockClear();
    query.failed = false;
    query.placeholder = false;
    query.hasData = true;
    query.refetch.mockClear();
    page = { items: [MOVE], total: 1 };
  });

  it("asks the ledger only about its own subject", () => {
    renderPanel({});

    expect(listSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        product_template_id: "p1",
        location_id: "l1",
      }),
    );
  });

  it("says what the list is before showing it", () => {
    renderPanel({});

    expect(
      screen.getByText("Movements of this product in Aisle 1"),
    ).toBeInTheDocument();
  });

  it("drops the product column where every row is the same product", () => {
    renderPanel({ showProduct: false });

    const table = screen.getByRole("table");
    expect(
      within(table).queryByRole("columnheader", { name: "Product" }),
    ).not.toBeInTheDocument();
    // The rows are still there -- it is the repetition that goes, not the
    // movement.
    expect(within(table).getByText("Aisle 1")).toBeInTheDocument();
  });

  it("keeps the product column on a subject that is not a product", () => {
    renderPanel({});

    expect(
      screen.getByRole("columnheader", { name: "Product" }),
    ).toBeInTheDocument();
  });

  it("does not offer paging for a history that fits on one page", () => {
    renderPanel({});

    expect(
      screen.queryByRole("button", { name: /next/i }),
    ).not.toBeInTheDocument();
  });

  it("pages a long history by the cursor of the page on screen", async () => {
    page = { items: [MOVE], total: 45, next_cursor: "after-m1" };
    const user = userEvent.setup();
    renderPanel({});

    await user.click(screen.getByRole("button", { name: "Next page" }));

    expect(listSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: "after-m1", limit: 20 }),
    );
    expect(listSpy.mock.lastCall?.[0]).not.toHaveProperty("offset");
  });

  it("says its own kind of nothing", () => {
    page = { items: [], total: 0 };
    renderPanel({});

    expect(screen.getByText("Nothing moved")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("keeps the rows it already read when a re-read fails", async () => {
    query.failed = true;
    const user = userEvent.setup();
    renderPanel({});

    // The panel sits on a product's or a batch's page, whose record stays;
    // dropping the ledger would take away what the reader was reading.
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText("Aisle 1")).toBeInTheDocument();
    expect(
      screen.getByText(
        "These movements could not be refreshed. What you see may be out of date.",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(query.refetch).toHaveBeenCalledTimes(1);
  });

  it("reports a failed read that never produced rows", () => {
    query.failed = true;
    query.hasData = false;
    renderPanel({});

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("does not pass a previous question's rows off as this one's", () => {
    // A page left over while the new subject loads is placeholder data; if
    // that read fails, the rows belong to the product the reader left.
    query.failed = true;
    query.placeholder = true;
    renderPanel({});

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
