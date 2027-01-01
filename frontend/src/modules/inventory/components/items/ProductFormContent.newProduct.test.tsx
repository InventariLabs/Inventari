import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { render, screen, waitFor } from "@/test/utils";
import { serveLocations } from "@/test/serveLocations";
import { makeStorageSummary } from "@/test/factories/storage";
import { signInWith, signOut } from "@/test/auth";
import { computeFieldDefinitions } from "@/modules/inventory/hooks/computeFieldDefinitions";
import ProductFormContent from "./ProductFormContent";

const EDIT_HINT = /Changing this price also changes/;
const EMPTY_AMOUNT = "Left empty, the stock is saved as 0.";

// The form loads its scan buttons lazily: one for the product's code and, on a
// product that exists, one for its other barcodes. Left to finish on their own,
// they land inside whichever test is running, and the console gate fails that
// one on a slow machine. Render a form with both here and wait for them.
beforeAll(async () => {
  const { unmount } = renderForm({ existing: true });
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: /^Scan/ })).toHaveLength(2),
  );
  unmount();
});

beforeEach(() => {
  signInWith(["items:write", "locations:read"]);
  serveLocations([{ id: "loc-1", name: "Shelf A" }]);
});

afterEach(() => signOut());

function renderForm({
  formData = {},
  existing = false,
  warehouse = true,
  tracksOnly = [],
}: {
  formData?: Record<string, unknown>;
  existing?: boolean;
  warehouse?: boolean;
  /** A place that tracks some fields but no unit draws the amount on its own. */
  tracksOnly?: string[];
} = {}) {
  return render(
    <ProductFormContent
      formData={{ name: "", ...formData }}
      onChange={vi.fn()}
      errors={{}}
      product={existing ? { shared: false } : undefined}
      fieldDefinitions={computeFieldDefinitions({
        selectedCategory: undefined,
        selectedStorage: tracksOnly.length
          ? makeStorageSummary({ id: "loc-1", context_schema: tracksOnly })
          : undefined,
        uomCategoryName: null,
        warehouseWorkspace: warehouse,
        isCreate: !existing,
      })}
    />,
  );
}

describe("the help under the purchase price", () => {
  it("does not talk of changing a price a new product does not have yet", () => {
    renderForm();

    expect(screen.getByText(/^Purchase price/)).toBeInTheDocument();
    expect(screen.queryByText(EDIT_HINT)).not.toBeInTheDocument();
  });

  it("says what a change does on a product that exists", () => {
    renderForm({ existing: true });

    expect(screen.getByText(EDIT_HINT)).toBeInTheDocument();
  });
});

describe("an amount left empty", () => {
  it.each([
    ["beside its unit", []],
    ["on its own", ["price"]],
  ])("is said to be saved as 0, %s", (_how, tracksOnly) => {
    renderForm({ tracksOnly });

    const amount = screen.getByRole("spinbutton", { name: /^Quantity/ });
    expect(screen.getByText(EMPTY_AMOUNT)).toBeInTheDocument();
    expect(amount).toHaveAccessibleDescription(
      expect.stringContaining(EMPTY_AMOUNT),
    );
  });

  it.each([
    ["an amount is typed", { formData: { quantity: "0" } }],
    ["the amount has to be given", { warehouse: false }],
    ["the product exists, so its amount is required", { existing: true }],
  ])("is not mentioned when %s", (_when, props) => {
    renderForm(props);

    expect(
      screen.getByRole("spinbutton", { name: /^Quantity/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(EMPTY_AMOUNT)).not.toBeInTheDocument();
  });
});
