import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { writeJson } from "@/lib/localStorage";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import ProductionListPage from "./ProductionListPage";
import type { ProductionOrder } from "@/modules/maker/types/maker";

import { signInWith } from "@/test/auth";
import { mockPhoneViewport, mockWideViewport } from "@/test/viewport";
import { withLanguage } from "@/test/mocks/i18n";

const header: { actions: ReactNode } = { actions: null };

// The page asks whether this account may write before it renders the
// form at all; rendering it signed out tests the denial instead.
beforeEach(() => {
  signInWith(["maker:write"]);
});

let listFailed = false;
const duplicateMutate = vi.fn();
const listAsks: Record<string, unknown>[] = [];

const order: ProductionOrder = {
  id: "ord-1",
  organization_id: "org-1",
  output_template_id: "tpl-1",
  output_template_name: "Jar",
  recipe_id: null,
  number: null,
  planned_qty: "5",
  planned_is_estimate: false,
  actual_qty: null,
  overproduced: false,
  scrap_qty: null,
  output_location_id: "loc-1",
  status: "DRAFT",
  total_cost: null,
  production_date: null,
  notes: null,
  created_by: null,
  completed_by: null,
  created_at: "2026-01-01T00:00:00Z",
  completed_at: null,
  cancel_reason: null,
  produced_item_id: null,
  produced_item_name: null,
  unit_cost_snapshot: null,
  reference_price_snapshot: null,
  result_per_unit: null,
  result_per_batch: null,
  lines: [],
  uncosted_ingredients: 0,
  good_batch: false,
};

let listData: {
  items: ProductionOrder[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
} = { items: [order], total: 1, limit: 50, offset: 0, has_more: false };

// The result's name follows the organization's setting; these screens read
// it through the settings hook, which needs the module and query providers.
vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerSettings: () => ({ data: { reference_direction: "SAVINGS" } }),
}));

vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useProductionOrders: (params: Record<string, unknown>) => {
    listAsks.push(params);
    return listFailed
      ? { isLoading: false, isError: true, error: new Error("Unavailable") }
      : { data: listData, isLoading: false, error: null };
  },
  useDuplicateProductionOrder: () => ({
    mutate: duplicateMutate,
    isPending: false,
  }),
}));

function renderPage(address = "/maker", beside: ReactNode = null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <PageHeaderContext.Provider
      value={{
        data: {},
        setHeader: (data: PageHeaderData) => {
          header.actions = data.actions ?? null;
        },
      }}
    >
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[address]}>
          <ProductionListPage />
          {beside}
        </MemoryRouter>
      </QueryClientProvider>
    </PageHeaderContext.Provider>,
  );
}

function Whereabouts() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="path">{pathname}</output>
      <button onClick={() => void navigate(-1)}>Browser back</button>
    </>
  );
}

describe("ProductionListPage run card from the keyboard", () => {
  it("opens the run once, so one step back returns to the list", async () => {
    listData = {
      items: [order],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    const user = userEvent.setup();
    renderPage("/maker", <Whereabouts />);

    screen.getByRole("link", { name: "Jar" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByTestId("path")).toHaveTextContent(
      "/maker/production/ord-1",
    );
    await user.click(screen.getByRole("button", { name: "Browser back" }));

    expect(screen.getByTestId("path")).toHaveTextContent(/^\/maker$/);
  });
});

describe("ProductionListPage duplicate", () => {
  beforeEach(() => {
    listData = {
      items: [order],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
  });

  it("renders a duplicate button per card and calls the mutation", () => {
    renderPage();
    const buttons = screen.getAllByTestId("maker-card-duplicate-button");
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(duplicateMutate).toHaveBeenCalledWith(
      "ord-1",
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
  });
});

describe("ProductionListPage tools over an empty list", () => {
  beforeEach(() => {
    listData = { items: [], total: 0, limit: 50, offset: 0, has_more: false };
  });

  it("drops search, tabs and filters when there is not one run", () => {
    renderPage();

    expect(
      screen.queryByPlaceholderText("Search by what is made…"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Planned" }),
    ).not.toBeInTheDocument();
    // The empty state keeps its own way of putting something in the list.
    expect(screen.getByText("No batches yet")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /start making/i }),
    ).toBeInTheDocument();
  });

  it("does not tell a reader to schedule a run they cannot schedule", () => {
    signInWith(["maker:read"]);
    renderPage();

    expect(screen.getByText("No batches yet")).toBeInTheDocument();
    expect(
      screen.queryByText(/schedule a production run/i),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/appear here once someone plans or records them/i),
    ).toBeInTheDocument();
  });

  it("keeps the tools and says 'no match' once the reader has narrowed it", () => {
    listData = {
      items: [order],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    renderPage();

    fireEvent.change(screen.getByPlaceholderText("Search by what is made…"), {
      target: { value: "zzz" },
    });

    expect(screen.getByText("No batch matches")).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText("Search by what is made…"),
    ).toBeInTheDocument();
    // Creating a run is not the answer to a search that found nothing.
    expect(
      screen.queryByRole("button", { name: /new batch/i }),
    ).not.toBeInTheDocument();
  });
});

describe("ProductionListPage — a list that could not be read", () => {
  afterEach(() => {
    listFailed = false;
  });

  it.each(["desktop", "phone"])(
    "counts no results for a search, on a %s",
    (screenKind) => {
      if (screenKind === "phone") mockPhoneViewport();
      listFailed = true;
      renderPage("/maker?search=zzz");

      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(
        screen.getByPlaceholderText("Search by what is made…"),
      ).toHaveValue("zzz");
      expect(
        screen.queryByText(/^0 (results|batches)$/),
      ).not.toBeInTheDocument();
    },
  );
});

describe("ProductionListPage arrows beside the search count", () => {
  it("turns the page from the top of a searched list", async () => {
    mockWideViewport("(min-width: 1280px)");
    listData = {
      items: [order],
      total: 51,
      limit: 50,
      offset: 0,
      has_more: true,
    };
    const user = userEvent.setup();
    renderPage("/maker?search=Jar");

    const top = screen.getByRole("group", { name: "Pages, above the list" });
    expect(top).toHaveTextContent("1–50");
    await user.click(within(top).getByRole("button", { name: "Next page" }));
    expect(listAsks.at(-1)).toMatchObject({ skip: 50 });
  });
});

describe("ProductionListPage view toggle", () => {
  beforeEach(() => {
    localStorage.clear();
    listData = {
      items: [order],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
  });

  afterEach(() => {
    // Stored preference — clear it, or it decides the view of later tests.
    localStorage.clear();
  });

  it("switches the run cards for a table of rows", () => {
    renderPage();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "List view" }));

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Product" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Jar" })).toBeVisible();
  });

  it("duplicates from a row the same way a card does", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "List view" }));

    fireEvent.click(screen.getByTestId("maker-row-duplicate-button"));

    expect(duplicateMutate).toHaveBeenCalledWith(
      "ord-1",
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
  });

  it("shows no table header over a list narrowed to nothing", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "List view" }));

    fireEvent.change(screen.getByPlaceholderText("Search by what is made…"), {
      target: { value: "zzz" },
    });

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText("No batch matches")).toBeInTheDocument();
  });

  it("states an unknown cost as unknown in the row too", () => {
    listData = {
      ...listData,
      items: [
        {
          ...order,
          status: "COMPLETED",
          total_cost: "0.00",
          uncosted_ingredients: 1,
          uncosted_ingredient_names: ["Damson plums"],
        },
      ],
    };
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "List view" }));

    expect(screen.queryByText(/0\.00/)).toBeNull();
    expect(screen.getByText("No price yet: Damson plums")).toBeInTheDocument();
  });
});

describe("ProductionListPage run card result", () => {
  beforeEach(() => {
    listData = {
      items: [
        {
          ...order,
          status: "COMPLETED",
          actual_qty: "5",
          result_per_unit: "2",
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
  });

  it("writes the definition on the card, where a finger can read it", () => {
    // It was a hover title on the card, which no phone ever shows.
    renderPage();

    expect(
      screen.getByText("Shop price minus the cost to make it"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^Savings vs shop price:/).closest("[title]"),
    ).toBeNull();
  });

  it("keeps a gram run's result per unit below a grosz", () => {
    listData = {
      ...listData,
      items: [
        {
          ...listData.items[0],
          actual_qty: "675",
          result_per_unit: "0.0093",
          output_uom_symbol: "g",
        },
      ],
    };
    renderPage();

    const note = screen.getByText(/per g/);
    expect(note).toHaveTextContent(/0[.,]0093/);
    expect(note).not.toHaveTextContent(/0[.,]01\b/);
  });

  it("names a counted unit in the reader's word on the card", async () => {
    listData = {
      ...listData,
      items: [{ ...listData.items[0], output_uom_symbol: "pcs" }],
    };
    await withLanguage("pl", () => {
      renderPage();
      expect(screen.getByText(/za szt\.\)/)).toBeInTheDocument();
      expect(screen.queryByText(/za pcs/)).not.toBeInTheDocument();
    });
  });
});

describe("ProductionListPage — what a completed run made", () => {
  it("shows the quantity that came out, not only the plan", () => {
    listData = {
      items: [
        {
          ...order,
          status: "COMPLETED",
          planned_qty: "10",
          actual_qty: "12",
          output_uom_symbol: "pcs",
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    renderPage();

    expect(screen.getByText(/^Made: 12 pcs\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/^Planned:/)).not.toBeInTheDocument();
  });
});

describe("ProductionListPage run numbers", () => {
  beforeEach(() => {
    listData = {
      items: [{ ...order, number: "PR/2026/0007" }],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
  });

  it("shows the run number beside the product name on a card", () => {
    renderPage();

    expect(screen.getByTestId("maker-order-number")).toHaveTextContent(
      "PR/2026/0007",
    );
  });

  it("says on the card of what is being made what to do next", () => {
    listData = {
      ...listData,
      items: [
        {
          ...order,
          status: "IN_PROGRESS",
          started_on: "2026-03-24",
          steps: [{ text: "Rinse and dry", done_on: null }],
        },
      ],
    };
    renderPage();

    expect(screen.getByTestId("maker-order-next-step")).toHaveTextContent(
      /^Next: Rinse and dry · /,
    );
  });

  it("keeps the whole run number on a card, beside the day and out of the heading", () => {
    // Truncated, two drafts of one recipe read "PR/2…" at 390 px and could not
    // be told apart.
    renderPage();

    const number = screen.getByTestId("maker-order-number");
    expect(screen.getByRole("heading", { level: 2 })).not.toContainElement(
      number,
    );
    expect(number.parentElement?.className).not.toContain("truncate");
    expect(number.className).toContain("whitespace-nowrap");
  });

  it("wraps a long product name on the card instead of cutting it", () => {
    listData = {
      items: [
        {
          ...order,
          number: "PR/2026/0007",
          output_template_name:
            "Sok jabłkowy tłoczony na zimno z sadu pod Warszawą",
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    renderPage();

    const link = screen.getByRole("link", { name: /Sok jabłkowy/ });
    expect(link).toHaveClass("break-words");
    expect(link).not.toHaveClass("truncate");
  });

  it("finds a run by its number", () => {
    renderPage();

    fireEvent.change(screen.getByPlaceholderText("Search by what is made…"), {
      target: { value: "PR/2026/0007" },
    });

    expect(screen.getByTestId("maker-order-number")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Search by what is made…"), {
      target: { value: "PR/2026/9999" },
    });
    expect(screen.queryByTestId("maker-order-number")).not.toBeInTheDocument();
  });

  it("leaves a legacy run at the short UUID instead of inventing a number", () => {
    listData = {
      items: [order],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    renderPage();

    expect(screen.queryByTestId("maker-order-number")).not.toBeInTheDocument();
  });

  it("reads what a run in progress has taken so far, not a dash", () => {
    listData = {
      items: [{ ...order, status: "IN_PROGRESS", material_cost: "9.00" }],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    renderPage();

    expect(screen.getByText(/Ingredient cost:/)).toHaveTextContent(/9[.,]00/);
  });
});

describe("ProductionListPage run card day and cost note", () => {
  const showing = (item: ProductionOrder) => {
    listData = {
      items: [item],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    renderPage();
  };

  it("shows a draft's planned day on its card", () => {
    showing({ ...order, production_date: "2026-03-27" });

    expect(screen.getByText(/Planned for/)).toHaveTextContent(/27/);
  });

  it("calls an estimated output estimated on its card", () => {
    showing({ ...order, planned_is_estimate: true });

    expect(screen.getByText(/Estimated: /)).toBeInTheDocument();
    expect(screen.queryByText(/Planned: /)).not.toBeInTheDocument();
  });

  it("leaves the cost note off a cancelled run, which has no total to explain", () => {
    showing({ ...order, status: "CANCELLED", uncosted_ingredients: 1 });

    expect(screen.queryByText(/only ingredient/)).not.toBeInTheDocument();
  });

  it("keeps the cost note on a completed run that left an ingredient out", () => {
    showing({
      ...order,
      status: "COMPLETED",
      total_cost: "4.00",
      uncosted_ingredients: 1,
    });

    expect(screen.getByText(/has no price/)).toBeInTheDocument();
  });

  it("states an unknown total as unknown and names what lacked a price", () => {
    showing({
      ...order,
      status: "COMPLETED",
      total_cost: "0.00",
      uncosted_ingredients: 1,
      uncosted_ingredient_names: ["Damson plums"],
    });

    const cost = screen.getByText(/^Cost:/);
    expect(cost).toHaveTextContent("—");
    expect(cost).not.toHaveTextContent("0.00");
    expect(cost).toHaveTextContent("No price yet: Damson plums");
  });
});

describe("ProductionListPage — the card carries the shortage", () => {
  const shortOrder: ProductionOrder = {
    ...order,
    id: "ord-2",
    output_template_name: "Big Jar",
    shortage_count: 2,
  };

  afterEach(() => {
    localStorage.clear();
  });

  it("names the shortage the detail page would call a blocker", () => {
    listData = {
      items: [shortOrder],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    renderPage();

    expect(screen.getByTestId("maker-order-shortage")).toHaveTextContent(
      "Short of stock: 2 ingredients",
    );
  });

  it("says nothing when the order carries no shortage", () => {
    listData = {
      items: [order],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    renderPage();

    expect(
      screen.queryByTestId("maker-order-shortage"),
    ).not.toBeInTheDocument();
  });

  it("the table view names it too — the row a planner scans says as much as the card", () => {
    listData = {
      items: [shortOrder],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "List view" }));

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByTestId("maker-order-shortage")).toHaveTextContent(
      "Short of stock: 2 ingredients",
    );
  });

  it("keeps the row quiet when there is nothing short", () => {
    listData = {
      items: [order],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "List view" }));

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-order-shortage"),
    ).not.toBeInTheDocument();
  });
});

describe("ProductionListPage — a read-only account", () => {
  beforeEach(() => {
    header.actions = null;
    signInWith(["maker:read"]);
    listData = {
      items: [order],
      total: 1,
      limit: 50,
      offset: 0,
      has_more: false,
    };
  });

  it("is offered no way to start a run, in the header or the empty state", async () => {
    const { unmount } = renderPage();
    expect(await screen.findByText("Jar")).toBeInTheDocument();
    // The header action the shell would render.
    expect(header.actions).toBeNull();
    unmount();

    listData = { items: [], total: 0, limit: 50, offset: 0, has_more: false };
    renderPage();
    expect(await screen.findByText("No batches yet")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /new batch/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/you can view this, not change it/i),
    ).toBeInTheDocument();
  });

  it("keeps Duplicate away from the rows", async () => {
    renderPage();
    await screen.findByText("Jar");

    expect(
      screen.queryByTestId("maker-card-duplicate-button"),
    ).not.toBeInTheDocument();
  });
});

describe("ProductionListPage — the list lives in the address", () => {
  beforeEach(() => {
    listAsks.length = 0;
    listData = {
      items: [order],
      total: 120,
      limit: 50,
      offset: 0,
      has_more: true,
    };
  });

  it("asks for what is being made first when the address names no order", () => {
    renderPage("/maker");

    expect(listAsks[0]).toMatchObject({ sort: "stage" });
  });

  it("opens on the status, order, day and page the address names", () => {
    renderPage(
      "/maker?status=DRAFT&sort=oldest&date_from=2026-01-01&search=ja&page=2",
    );

    expect(listAsks[0]).toMatchObject({
      status: "DRAFT",
      sort: "oldest",
      date_from: "2026-01-01",
      skip: 50,
    });
    expect(screen.getByDisplayValue("ja")).toBeInTheDocument();
  });

  it("orders by cost from the table's heading", () => {
    writeJson("maker:production-view", "list");
    try {
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "Cost" }));

      expect(listAsks[listAsks.length - 1].sort).toBe("cost_desc");
      expect(
        screen.getByRole("columnheader", { name: "Cost" }),
      ).toHaveAttribute("aria-sort", "descending");
    } finally {
      window.localStorage.removeItem("maker:production-view");
    }
  });
});

describe("ProductionListPage on a phone", () => {
  beforeEach(() => {
    mockPhoneViewport();
    listAsks.length = 0;
    listData = {
      items: [
        {
          ...order,
          number: "PR/2026/0007",
          status: "COMPLETED",
          actual_qty: "4",
          output_uom_symbol: "kg",
          total_cost: "12.50",
          output_lot_name: "LOT-7",
          completed_at: "2026-07-02T10:00:00Z",
        },
        { ...order, id: "ord-2", shortage_count: 2, coverage: "partial" },
      ],
      total: 70,
      limit: 50,
      offset: 0,
      has_more: true,
    };
  });

  it("is rows that open the batch, whatever view a wide screen remembers", () => {
    writeJson("maker:production-view", "list");
    renderPage();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const [made, planned] = screen.getAllByRole("listitem");
    expect(within(made).getByRole("link", { name: "Jar" })).toHaveAttribute(
      "href",
      "/maker/production/ord-1",
    );
    expect(made).toHaveTextContent("PR/2026/0007");
    expect(made).toHaveTextContent("LOT-7");
    expect(made).toHaveTextContent("4 kg");
    expect(made).toHaveTextContent("12.50");
    expect(made).toHaveTextContent("Done");
    expect(within(made).queryByRole("button")).not.toBeInTheDocument();
    expect(planned).toHaveTextContent("Partly covered");
    expect(planned).toHaveTextContent(
      "2 ingredients short, completing will be refused",
    );
    expect(planned).not.toHaveTextContent("—");
  });

  it("counts every page, and says that a search covers this one alone", () => {
    renderPage();
    expect(screen.getByText("70 batches")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "0007" },
    });
    expect(screen.getByText("Found on this page: 1")).toBeInTheDocument();
  });

  it("filters by status from the chips and counts only the days as filters", () => {
    renderPage("/maker?sort=oldest&date_from=2026-07-01");
    expect(screen.getByTestId("list-filters")).toHaveTextContent("1");
    fireEvent.click(screen.getByRole("button", { name: "In progress" }));
    expect(listAsks.at(-1)).toMatchObject({
      status: "IN_PROGRESS",
      sort: "oldest",
      date_from: "2026-07-01",
    });
  });
});
