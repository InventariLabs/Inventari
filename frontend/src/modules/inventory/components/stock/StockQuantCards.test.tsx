import { render, screen, within } from "@/test/utils";
import { describe, it, expect } from "vitest";
import { withLanguage } from "@/test/mocks/i18n";
import { serveLocations } from "@/test/serveLocations";
import type { StockQuantRow } from "@/lib/api/stockQuants";
import { StockQuantCards } from "./StockQuantCards";

/** A batch on hold: 24 on the shelf, none of it free to pick. */
const held: StockQuantRow = {
  id: "q-1",
  product_template_id: "t-1",
  location_id: "shelf-a",
  lot_id: "lot-1",
  quantity: "24",
  reserved_quantity: "0",
  available_quantity: "0",
  product_name: "Sanitary silicone",
  uom_symbol: "pcs",
  location_name: "Shelf A",
  lot_name: "B-24",
  lot_status: "held",
  expiry_date: null,
  expiry_date_varies: false,
  at_partner_name: null,
};

function renderCards(row: StockQuantRow) {
  serveLocations([{ id: "shelf-a", name: "Shelf A" }]);
  return render(<StockQuantCards rows={[row]} />);
}

describe("StockQuantCards — a batch whose available share differs", () => {
  it("names both the quantity on hand and the quantity available", () => {
    renderCards(held);

    const card = screen.getByRole("listitem");
    expect(within(card).getByText("On hand")).toBeInTheDocument();
    expect(within(card).getByText(/^24\b/)).toBeInTheDocument();
    expect(within(card).getByText("Available")).toBeInTheDocument();
    expect(within(card).getByText(/^0\b/)).toBeInTheDocument();
    expect(within(card).getByText("Held")).toBeInTheDocument();
  });

  const labels = {
    en: ["On hand", "Available"],
    pl: ["Na stanie", "Dostępne"],
    de: ["Bestand", "Verfügbar"],
    fr: ["En stock", "Disponible"],
    es: ["En existencia", "Disponible"],
    pt: ["Em estoque", "Disponível"],
  } as const;

  for (const [language, [onHand, available]] of Object.entries(labels)) {
    it(`says both in ${language}`, async () => {
      await withLanguage(language as Parameters<typeof withLanguage>[0], () => {
        renderCards(held);
        const card = screen.getByRole("listitem");
        expect(within(card).getByText(onHand)).toBeInTheDocument();
        expect(within(card).getByText(available)).toBeInTheDocument();
      });
    });
  }

  it("labels a single figure when everything on hand is available", () => {
    renderCards({ ...held, available_quantity: "24", lot_status: "active" });

    const card = screen.getByRole("listitem");
    expect(within(card).queryByText("On hand")).toBeNull();
    expect(within(card).getByText("Available")).toBeInTheDocument();
    expect(within(card).getByText(/^24\b/)).toBeInTheDocument();
  });
});

describe("StockQuantCards — a row whose date does not hold for all of it", () => {
  it("says the date is the earliest, not the whole quantity's", () => {
    renderCards({
      ...held,
      expiry_date: "2027-01-23",
      expiry_date_varies: true,
    });

    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Earliest expiry Jan 23, 2027, not for the whole quantity",
    );
  });
});
