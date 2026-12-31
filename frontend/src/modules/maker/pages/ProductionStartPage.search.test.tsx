import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ProductionStartPage from "./ProductionStartPage";
import type { StartRequest } from "@/modules/maker/hooks/useStartForm";
import {
  makerProductsApi,
  type ProductOption,
} from "@/modules/maker/api/products";

vi.mock("@/modules/maker/api/products", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/maker/api/products")>();
  return {
    ...actual,
    makerProductsApi: {
      ...actual.makerProductsApi,
      search: vi.fn(),
      get: vi.fn(),
    },
  };
});

const mockedSearch = vi.mocked(makerProductsApi.search);

// What follows a pick is the page's own spec; here the first step is only
// named after what it was opened for.
vi.mock("@/modules/maker/hooks/useStartForm", () => ({
  useStartForm: (request: StartRequest) => ({ ready: true, request }),
}));
vi.mock("@/modules/maker/components/StartView", () => ({
  StartView: ({ form }: { form: { request: StartRequest } }) => (
    <p>Start of {form.request.name}</p>
  ),
}));
vi.mock("@/module-sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/module-sdk")>()),
  useLocationOffer: () => ({}),
}));
vi.mock("@/hooks/useCanWrite", () => ({ useCanWrite: () => true }));
const header = vi.hoisted(() => ({ setHeader: () => {} }));
vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => header,
}));

// The output search marks products that have a BOM; the marker's one
// request is not what these tests are about.
vi.mock("@/modules/maker/api/bom", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/maker/api/bom")>();
  return {
    ...actual,
    bomApi: {
      ...actual.bomApi,
      templateIdsWithBom: vi.fn().mockResolvedValue({ template_ids: [] }),
    },
  };
});

function product(overrides: Partial<ProductOption> = {}): ProductOption {
  return {
    product_template_id: "tpl-candle",
    name: "Lavender candle",
    sku: "STM-71FB66B9",
    barcode: null,
    brand: null,
    uom_id: null,
    uom_symbol: null,
    image_url: null,
    is_stub: false,
    ...overrides,
  };
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // No product in the address: the page asks what is being made.
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ProductionStartPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ProductionStartPage — product suggestion semantics", () => {
  beforeEach(() => {
    mockedSearch.mockReset();
  });

  it("opens a listbox of options under the combobox, like the recipe sheet", async () => {
    // The page answers its search with the shared picker's combobox: after a
    // query a screen reader hears the results, and the arrow keys walk them.
    // The shared picker owns the combobox/listbox/option semantics, so the test
    // pins them on this page too.
    mockedSearch.mockResolvedValue([product()]);
    renderPage();
    const input = screen.getByTestId("maker-create-search-input");
    expect(input).toHaveAttribute("role", "combobox");
    expect(input).toHaveAttribute("aria-expanded", "false");

    fireEvent.change(input, { target: { value: "lav" } });

    const listbox = await screen.findByRole("listbox", {}, { timeout: 3000 });
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveAttribute("aria-controls", listbox.id);

    const option = within(listbox).getByRole("option", {
      name: /Lavender candle/,
    });
    expect(option).toHaveAttribute("aria-selected", "false");
  });

  it("walks the suggestions with the arrow keys via aria-activedescendant", async () => {
    mockedSearch.mockResolvedValue([
      product({ product_template_id: "tpl-1", name: "Candle A", sku: "A-1" }),
      product({ product_template_id: "tpl-2", name: "Candle B", sku: "B-2" }),
    ]);
    renderPage();
    const input = screen.getByTestId("maker-create-search-input");
    fireEvent.change(input, { target: { value: "can" } });

    const options = await screen.findAllByRole("option", {}, { timeout: 3000 });
    expect(input).not.toHaveAttribute("aria-activedescendant");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    await waitFor(() =>
      expect(input).toHaveAttribute("aria-activedescendant", options[0].id),
    );
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    await waitFor(() =>
      expect(input).toHaveAttribute("aria-activedescendant", options[1].id),
    );
    expect(options[0]).toHaveAttribute("aria-selected", "false");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
  });

  it("opens the first step for the picked suggestion", async () => {
    mockedSearch.mockResolvedValue([product()]);
    vi.mocked(makerProductsApi.get).mockResolvedValue(product());
    renderPage();
    const input = screen.getByTestId("maker-create-search-input");
    fireEvent.change(input, { target: { value: "lav" } });

    const option = await screen.findByRole(
      "option",
      { name: /Lavender candle/ },
      { timeout: 3000 },
    );
    fireEvent.click(option);

    expect(
      await screen.findByText("Start of Lavender candle"),
    ).toBeInTheDocument();
    expect(makerProductsApi.get).toHaveBeenCalledWith("tpl-candle");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
