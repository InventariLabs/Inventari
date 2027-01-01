import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { render } from "@/test/utils";
import { signInWith, signOut } from "@/test/auth";
import { withLanguage } from "@/test/mocks/i18n";
import { useScopedCategories } from "@/modules/shared/hooks/useCategories";
import BulkEditModal from "./BulkEditModal";
import { buildCategory } from "@/test/factories/category";
import { makeStorageSummary } from "@/test/factories/storage";
import type { StorageLocationSummary } from "@/types";

type MutateOptions = {
  onSuccess?: (data: unknown) => void;
  onError?: (error: unknown) => void;
};

const mocks = vi.hoisted(() => ({ mutate: vi.fn() }));
const places = vi.hoisted(() => new Map<string, StorageLocationSummary>());

// The stats module's "Show inventory value" switch, on unless a test turns
// it off — as it is for an organization without the stats module.
const inventoryValue = { shown: true };

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));

vi.mock("@/modules/inventory/hooks/useItemMutations", () => ({
  useBulkUpdateItems: () => ({ mutate: mocks.mutate, isPending: false }),
}));

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

vi.mock("@/modules/shared/hooks/useShowInventoryValue", () => ({
  useShowInventoryValue: () => inventoryValue.shown,
}));

vi.mock("@/modules/shared/hooks/useCategories", () => ({
  useScopedCategories: vi.fn(),
}));

// The location picker searches the server; here it is the value it hands back.
vi.mock("@/module-sdk", async () => {
  const actual =
    await vi.importActual<typeof import("@/module-sdk")>("@/module-sdk");
  return {
    ...actual,
    useLocationsById: () => ({ byId: places, isLoading: false }),
    LocationCombobox: ({
      onChange,
      error,
      "aria-label": label,
    }: {
      onChange: (id: string) => void;
      error?: string;
      "aria-label": string;
    }) => (
      <>
        <button
          type="button"
          aria-label={label}
          onClick={() => onChange("loc-9")}
        >
          pick location
        </button>
        {error && <p role="alert">{error}</p>}
      </>
    ),
  };
});

const MISSING = "Fill this in, or untick the field.";

const pantry = buildCategory({
  id: "cat-pantry",
  name: "Pantry",
  is_module_owned: false,
});
const laptops = buildCategory({
  id: "cat-laptops",
  name: "Laptops",
  is_module_owned: true,
  module_name: "equipment",
});

function lastPayload() {
  return mocks.mutate.mock.calls.at(-1)?.[0] as {
    item_ids: string[];
    update_data: Record<string, unknown>;
  };
}

function lastOptions(): MutateOptions {
  return mocks.mutate.mock.calls.at(-1)?.[1] as MutateOptions;
}

/**
 * The bulk edit writes only the fields whose box is ticked, into every
 * selected record. A payload that carries an unticked field overwrites it
 * across the whole selection; a price typed with a comma that arrives as
 * text (or NaN) is refused or stored wrong; an apply with nothing ticked
 * that still sends a request writes nothing and says it did.
 */
describe("BulkEditModal — what the apply sends", () => {
  afterEach(() => signOut());

  beforeEach(() => {
    vi.clearAllMocks();
    signInWith(["items:read", "items:write", "locations:read"]);
    inventoryValue.shown = true;
    places.clear();
    vi.mocked(useScopedCategories).mockReturnValue({
      all: [pantry, laptops],
      scoped: [pantry, laptops],
    } as unknown as ReturnType<typeof useScopedCategories>);
  });

  function open(locationIds: string[] = []) {
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    render(
      <BulkEditModal
        itemIds={["a", "b"]}
        locationIds={locationIds}
        onClose={onClose}
        onSuccess={onSuccess}
      />,
    );
    return { onClose, onSuccess };
  }

  it("offers no location to a role that cannot read locations", () => {
    signInWith(["items:read", "items:write"]);
    open();

    expect(
      screen.queryByRole("checkbox", { name: /Location/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Brand/ })).toBeInTheDocument();
  });

  it("offers no apply until a field is ticked", async () => {
    const user = userEvent.setup();
    open();

    // Pressable with nothing ticked, the button answered the press with a
    // toast saying what the subtitle above it already asks for.
    const apply = screen.getByRole("button", { name: "Apply changes" });
    expect(apply).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    expect(apply).toBeEnabled();
    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    expect(apply).toBeDisabled();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("sends exactly the ticked fields, the price as a number", async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("checkbox", { name: /Location/ }));
    await user.click(screen.getByRole("button", { name: "Location" }));
    await user.click(screen.getByRole("checkbox", { name: /Category/ }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category" }),
      "cat-pantry",
    );
    await user.click(screen.getByRole("checkbox", { name: /Price \(PLN\)/ }));
    await user.type(screen.getByRole("textbox", { name: "Price" }), "12.50");
    expect(
      screen.getByRole("textbox", { name: "Price" }),
    ).toHaveAccessibleDescription(/stock on hand and its value change/);
    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    await user.type(screen.getByRole("textbox", { name: "Brand" }), "Acme");

    await user.click(screen.getByRole("button", { name: "Apply changes" }));

    expect(lastPayload()).toEqual({
      item_ids: ["a", "b"],
      update_data: {
        location_id: "loc-9",
        category_id: "cat-pantry",
        purchase_price: 12.5,
        brand: "Acme",
        unit_confirmed_over_template: false,
      },
    });
  });

  it("names each ticked field left blank and writes nothing at all", async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("checkbox", { name: /Location/ }));
    await user.click(screen.getByRole("checkbox", { name: /Category/ }));
    await user.click(screen.getByRole("checkbox", { name: /Price \(PLN\)/ }));
    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    await user.click(screen.getByRole("checkbox", { name: /Expiry Date/ }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Apply changes" }));

    expect(screen.getAllByText(MISSING)).toHaveLength(5);
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("does not drop a blank field beside a filled one", async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("checkbox", { name: /Category/ }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category" }),
      "cat-pantry",
    );
    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    const brand = screen.getByRole("textbox", { name: "Brand" });
    // Spaces are no brand.
    await user.type(brand, "  ");
    await user.click(screen.getByRole("button", { name: "Apply changes" }));

    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(brand).toHaveAccessibleDescription(MISSING);
    await waitFor(() => expect(brand).toHaveFocus());

    await user.type(brand, "Acme");
    expect(screen.queryByText(MISSING)).not.toBeInTheDocument();
    await user.clear(brand);
    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    // Ticked anew, the field has not been asked for yet.
    expect(screen.queryByText(MISSING)).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    await user.click(screen.getByRole("button", { name: "Apply changes" }));

    expect(lastPayload().update_data).toEqual({
      category_id: "cat-pantry",
      unit_confirmed_over_template: false,
    });
  });

  it("counts two records of one product as positions, not products", async () => {
    await withLanguage("pl", async () => {
      open();

      expect(
        screen.getByRole("dialog", { name: "Masowa edycja (2 pozycje)" }),
      ).toHaveTextContent("na 2 zaznaczone pozycje");
    });
  });

  it("offers and sends the price with the switch off where a selected location, or one above it, tracks it", async () => {
    inventoryValue.shown = false;
    places.set("loc-plain", makeStorageSummary({ id: "loc-plain" }));
    places.set(
      "loc-rack",
      makeStorageSummary({
        id: "loc-rack",
        inherited_context_schema: [
          { key: "price", from_id: "rack", from_name: "Rack" },
        ],
      }),
    );
    const user = userEvent.setup();
    open(["loc-plain", "loc-rack"]);

    await user.click(screen.getByRole("checkbox", { name: /Price \(PLN\)/ }));
    await user.type(screen.getByRole("textbox", { name: "Price" }), "8");
    await user.click(screen.getByRole("button", { name: "Apply changes" }));

    expect(lastPayload().update_data.purchase_price).toBe(8);
  });

  it("leaves the price row out with the switch off where no selected location tracks it", () => {
    inventoryValue.shown = false;
    places.set(
      "loc-plain",
      makeStorageSummary({ id: "loc-plain", context_schema: ["notes"] }),
    );

    open(["loc-plain"]);

    expect(
      screen.queryByRole("checkbox", { name: /Price \(PLN\)/ }),
    ).toBeNull();
  });

  it("sends nothing while the price has a thousands separator", async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("checkbox", { name: /Price \(PLN\)/ }));
    const price = screen.getByRole("textbox", { name: "Price" });
    await user.type(price, "1,250");

    expect(price).toHaveAccessibleDescription(
      /Write the number like 1200\.5, without a thousands separator\./,
    );
    const apply = screen.getByRole("button", { name: "Apply changes" });
    expect(apply).toBeDisabled();
    // Enter in the box submits the form past the disabled button.
    await user.type(price, "{Enter}");
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("reads a price with a decimal comma in Polish", async () => {
    await withLanguage("pl", async () => {
      const user = userEvent.setup();
      open();

      await user.click(screen.getByRole("checkbox", { name: /\(PLN\)/ }));
      await user.type(screen.getByRole("textbox", { name: "Cena" }), "1,25");
      await user.click(screen.getByRole("button", { name: "Zastosuj zmiany" }));

      expect(lastPayload().update_data.purchase_price).toBe(1.25);
    });
  });

  it("drops a price that is not a number, and a field ticked off again", async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("checkbox", { name: /Price \(PLN\)/ }));
    await user.type(screen.getByRole("textbox", { name: "Price" }), "abc");
    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    await user.type(screen.getByRole("textbox", { name: "Brand" }), "Acme");
    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));

    // An unreadable price holds the save while it is ticked, not after.
    const apply = screen.getByRole("button", { name: "Apply changes" });
    expect(apply).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /Price \(PLN\)/ }));
    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    await user.click(apply);

    expect(lastPayload().update_data).toEqual({
      brand: "Acme",
      unit_confirmed_over_template: false,
    });
  });

  it("sets an expiry date from a preset", async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("checkbox", { name: /Expiry Date/ }));
    await user.click(screen.getByRole("combobox", { name: "Expiry Date" }));
    await user.click(screen.getByRole("button", { name: "In a week" }));
    await user.click(screen.getByRole("button", { name: "Apply changes" }));

    expect(lastPayload().update_data.expiry_date).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
  });

  it("warns that a module's category moves the records into that module", async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("checkbox", { name: /Category/ }));
    expect(screen.queryByTestId("category-module-warning")).toBeNull();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Category" }),
      "cat-laptops",
    );

    expect(screen.getByTestId("category-module-warning")).toHaveTextContent(
      "Laptops",
    );
  });

  it("reports the count the server updated and hands back, or the refusal", async () => {
    const user = userEvent.setup();
    const { onSuccess } = open();

    await user.click(screen.getByRole("checkbox", { name: /Brand/ }));
    await user.type(screen.getByRole("textbox", { name: "Brand" }), "Acme");
    await user.click(screen.getByRole("button", { name: "Apply changes" }));

    lastOptions().onSuccess?.({ updated: 2 });
    expect(toast.success).toHaveBeenCalledWith("Updated 2 positions");
    expect(onSuccess).toHaveBeenCalled();

    lastOptions().onError?.(new Error("x"));
    expect(toast.error).toHaveBeenCalledWith(
      "Could not change the selected positions",
    );
  });

  it("closes from the cancel button", async () => {
    const user = userEvent.setup();
    const { onClose } = open();
    const sheet = screen.getByRole("dialog");

    await user.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
