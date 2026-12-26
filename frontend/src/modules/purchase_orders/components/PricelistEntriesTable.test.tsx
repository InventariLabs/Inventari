import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { render, screen, within } from "@/test/utils";
import { withLanguage } from "@/test/mocks/i18n";
import { PricelistEntriesTable } from "./PricelistEntriesTable";
import type { PartnerPricelist } from "../api/pricelist";

const phone = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/useMediaQuery", () => ({
  useMediaQuery: () => phone.value,
}));

/**
 * The validity column printed what the API sent and spelled the open end
 * with a mathematician's infinity: `2026-09-01 → ∞`. The form on the same
 * screen showed the same date as "01.09.2026" and an empty end as "Brak
 * daty" — one date in two notations, an inch apart.
 */
function entry(overrides: Partial<PartnerPricelist> = {}): PartnerPricelist {
  return {
    id: "price-1",
    organization_id: "org-1",
    partner_id: "partner-1",
    product_template_id: "template-1",
    product_name: "Mleko",
    unit_price: "4.5",
    currency: "PLN",
    uom_id: null,
    min_quantity: null,
    valid_from: "2026-09-01",
    valid_to: null,
    notes: null,
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

function renderTable(entries: PartnerPricelist[]) {
  render(
    <PricelistEntriesTable
      entries={entries}
      isLoading={false}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onCreate={vi.fn()}
      catalogEmpty={false}
    />,
  );
}

describe("the pricelist's validity column", () => {
  it("writes both dates the way the interface writes them", async () => {
    await withLanguage("pl", async () => {
      renderTable([entry({ valid_to: "2026-12-31" })]);

      expect(screen.getByText("01.09.2026 → 31.12.2026")).toBeInTheDocument();
      expect(screen.queryByText(/2026-09-01/)).toBeNull();
    });
  });

  it("says an open-ended price holds indefinitely", async () => {
    await withLanguage("pl", async () => {
      renderTable([entry()]);

      expect(screen.getByText("01.09.2026 → bezterminowo")).toBeInTheDocument();
      expect(screen.queryByText(/∞/)).toBeNull();
    });
  });
});

describe("the pricelist's price column", () => {
  it("keeps two offers whose prices differ in the fourth place apart", async () => {
    await withLanguage("pl", async () => {
      renderTable([
        entry({
          id: "price-a",
          unit_price: "0.0789",
          uom_id: "1",
          uom_symbol: "g",
        }),
        entry({
          id: "price-b",
          unit_price: "0.0781",
          uom_id: "1",
          uom_symbol: "g",
        }),
      ]);

      expect(await screen.findByText(/78,90\s*zł/)).toBeInTheDocument();
      expect(screen.getByText(/78,10\s*zł/)).toBeInTheDocument();
    });
  });

  it.each(["en", "pl", "de", "fr", "es", "pt"] as const)(
    "keeps the fourth place in %s's number format",
    async (language) => {
      await withLanguage(language, async () => {
        renderTable([
          entry({
            id: "price-a",
            unit_price: "0.0789",
            uom_id: "3",
            uom_symbol: "pcs",
          }),
          entry({
            id: "price-b",
            unit_price: "0.0781",
            uom_id: "3",
            uom_symbol: "pcs",
          }),
        ]);

        // English is the one maintained language that writes a decimal point;
        // the other five write a comma.
        const mark = language === "en" ? "\\." : ",";
        expect(
          await screen.findByText(new RegExp(`0${mark}0789`)),
        ).toBeInTheDocument();
        expect(
          screen.getByText(new RegExp(`0${mark}0781`)),
        ).toBeInTheDocument();
      });
    },
  );
});

describe("the pricelist's unit and quantity columns", () => {
  it("prints the unit the entry stores beside the price and the minimum quantity", () => {
    renderTable([entry({ uom_symbol: "l", min_quantity: "5.000" })]);

    expect(screen.getByText("/ l")).toBeInTheDocument();
    expect(screen.getByText("From 5 l")).toBeInTheDocument();
  });

  it("says an entry with no minimum quantity applies to any quantity", () => {
    renderTable([entry({ uom_symbol: "l" })]);

    expect(screen.getByText("Any quantity")).toBeInTheDocument();
  });

  it("shows a gram entry's price per kilogram", async () => {
    await withLanguage("pl", async () => {
      renderTable([
        entry({ unit_price: "0.0789", uom_id: "1", uom_symbol: "g" }),
      ]);

      expect(await screen.findByText(/78,90\s*zł/)).toBeInTheDocument();
      expect(screen.getByText(/\/\s*kg/)).toBeInTheDocument();
    });
  });
});

describe("the pricelist on a phone", () => {
  afterEach(() => {
    phone.value = false;
  });

  function renderPhone(entries: PartnerPricelist[], readOnly = false) {
    phone.value = true;
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    render(
      <PricelistEntriesTable
        entries={entries}
        isLoading={false}
        readOnly={readOnly}
        onEdit={onEdit}
        onDelete={onDelete}
        onCreate={vi.fn()}
        catalogEmpty={false}
      />,
    );
    return { onEdit, onDelete };
  }

  it("gives each price a row with its minimum, and deletes from its menu", async () => {
    const user = userEvent.setup();
    const milk = entry({ min_quantity: "10" });
    const { onEdit, onDelete } = renderPhone([milk]);

    const row = screen.getByRole("listitem");
    expect(row).toHaveTextContent(/From 10/);
    expect(screen.queryByRole("table")).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Mleko" }));
    expect(onEdit).toHaveBeenCalledWith(milk);
    await user.click(within(row).getByRole("button", { name: /^Actions/ }));
    await user.click(screen.getByRole("button", { name: /^Delete/ }));
    expect(onDelete).toHaveBeenCalledWith(milk);
  });

  it("finds a price by its product", async () => {
    const user = userEvent.setup();
    renderPhone([entry(), entry({ id: "price-2", product_name: "Flour" })]);

    await user.type(screen.getByRole("textbox"), "flo");
    expect(screen.getByRole("listitem")).toHaveTextContent("Flour");
  });

  it("gives a reader rows without actions", () => {
    renderPhone([entry()], true);
    expect(
      within(screen.getByRole("listitem")).queryByRole("button"),
    ).toBeNull();
  });
});

describe("an empty pricelist for an account that cannot write", () => {
  it("does not ask the reader to add prices", () => {
    render(
      <PricelistEntriesTable
        entries={[]}
        isLoading={false}
        readOnly
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCreate={vi.fn()}
        catalogEmpty={false}
      />,
    );

    expect(
      screen.getByText(
        "This supplier's prices appear here once somebody adds them.",
      ),
    ).toBeInTheDocument();
  });
});
