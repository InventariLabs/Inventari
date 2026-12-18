import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@/test/utils";
import { withLanguage } from "@/test/mocks/i18n";
import { PricelistComparisonCard } from "./PricelistComparisonCard";
import type { CatalogueSearchResult } from "@/modules/warehouse/moduleApi";
import type { PartnerPricelist } from "../api/pricelist";

const phone = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => phone.value,
}));

vi.mock("@/components/ui/ProductCombobox", () => ({
  ProductCombobox: () => <div data-testid="product-combobox-stub" />,
}));

const entry = (
  id: string,
  partner_id: string,
  unit_price: string,
  currency: string,
): PartnerPricelist => ({
  id,
  organization_id: "org-1",
  partner_id,
  product_template_id: "tpl-gadget",
  product_name: "Gadget",
  unit_price,
  currency,
  valid_from: "2026-01-01",
  valid_to: null,
});

const gadget: CatalogueSearchResult = {
  product_template_id: "tpl-gadget",
  name: "Gadget",
  is_stub: false,
};

describe("PricelistComparisonCard", () => {
  it("lists the offers in the order the server gave, never re-sorted by the bare number", () => {
    // The server puts the house currency first; 4.00 EUR is not "cheaper"
    // than 5.00 in the organization's own money.
    render(
      <PricelistComparisonCard
        compareProduct={gadget}
        entries={[
          entry("a", "p-local", "5.00", "USD"),
          entry("b", "p-abroad", "4.00", "EUR"),
        ]}
        supplierNames={
          new Map([
            ["p-local", "Local Supply Co"],
            ["p-abroad", "Abroad Ltd"],
          ])
        }
        searchProducts={vi.fn()}
        onSelect={vi.fn()}
        onClear={vi.fn()}
      />,
    );

    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("Local Supply Co")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Abroad Ltd")).toBeInTheDocument();
  });

  it("keeps two offers whose prices differ in the fourth place apart", async () => {
    await withLanguage("pl", async () => {
      render(
        <PricelistComparisonCard
          compareProduct={gadget}
          entries={[
            {
              ...entry("a", "p-local", "0.0789", "PLN"),
              uom_id: "1",
              uom_symbol: "g",
            },
            {
              ...entry("b", "p-cheaper", "0.0781", "PLN"),
              uom_id: "1",
              uom_symbol: "g",
            },
          ]}
          supplierNames={
            new Map([
              ["p-local", "Local Supply Co"],
              ["p-cheaper", "Cheaper Supply Co"],
            ])
          }
          searchProducts={vi.fn()}
          onSelect={vi.fn()}
          onClear={vi.fn()}
        />,
      );

      expect(await screen.findByText(/78,90\s*zł/)).toBeInTheDocument();
      expect(screen.getByText(/78,10\s*zł/)).toBeInTheDocument();
    });
  });

  it("shows a gram offer's price per kilogram", async () => {
    await withLanguage("pl", async () => {
      render(
        <PricelistComparisonCard
          compareProduct={gadget}
          entries={[
            {
              ...entry("a", "p-local", "0.0789", "PLN"),
              uom_id: "1",
              uom_symbol: "g",
            },
          ]}
          supplierNames={new Map([["p-local", "Local Supply Co"]])}
          searchProducts={vi.fn()}
          onSelect={vi.fn()}
          onClear={vi.fn()}
        />,
      );

      expect(await screen.findByText(/78,90\s*zł/)).toBeInTheDocument();
      expect(screen.getByText(/\/\s*kg/)).toBeInTheDocument();
    });
  });
});

describe("PricelistComparisonCard quantity tiers", () => {
  afterEach(() => {
    phone.value = false;
  });

  const tiers = () => (
    <PricelistComparisonCard
      compareProduct={gadget}
      entries={[
        entry("a", "p-local", "5.00", "USD"),
        { ...entry("b", "p-local", "4.00", "USD"), min_quantity: "100" },
      ]}
      supplierNames={new Map([["p-local", "Local Supply Co"]])}
      searchProducts={vi.fn()}
      onSelect={vi.fn()}
      onClear={vi.fn()}
    />
  );

  it("says from what quantity each offer applies", () => {
    render(tiers());

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("Any quantity");
    expect(rows[1]).toHaveTextContent(/From 100/);
  });

  it("gives a phone a card per offer", () => {
    phone.value = true;
    render(tiers());

    const cards = screen.getAllByRole("listitem");
    expect(cards[1]).toHaveTextContent("Local Supply Co");
    expect(cards[1]).toHaveTextContent(/From 100/);
    expect(screen.queryByRole("table")).toBeNull();
  });
});
