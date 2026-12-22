import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n/config";
import { renderWithProviders } from "@/test/utils";
import { signInWith } from "@/test/auth";
import { mockPhoneViewport } from "@/test/viewport";
import { DocumentExtraCostsSection } from "./DocumentExtraCostsSection";

const addMutate = vi.hoisted(() => vi.fn());
const removeMutate = vi.hoisted(() => vi.fn());

const receipt: Record<string, unknown> = {
  costs: [
    {
      id: "c1",
      document_id: "doc-1",
      kind: "freight",
      amount: "200.00",
      currency: null,
      allocation_method: "value",
      note: null,
    },
  ],
  total: "200.00",
  currency: "USD",
  editable: true,
  fell_back: [],
  lines: [
    {
      line_id: "l1",
      product_name: "Rye flour",
      quantity: "100.000",
      unit_price: "10.00",
      surcharge: "200.00",
      unit_cost_after: "12.00",
    },
  ],
};
let view: Record<string, unknown> | undefined = receipt;

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

vi.mock("@/modules/warehouse/hooks/useExtraCosts", () => ({
  useExtraCosts: () => ({ data: view }),
  useAddExtraCost: () => ({ mutate: addMutate, isPending: false }),
  useRemoveExtraCost: () => ({ mutate: removeMutate, isPending: false }),
}));

describe("DocumentExtraCostsSection", () => {
  beforeEach(() => {
    addMutate.mockClear();
    removeMutate.mockClear();
    view = receipt;
    signInWith(["warehouse:read", "warehouse:write", "warehouse:manage"]);
  });

  afterEach(async () => {
    await act(() => i18n.changeLanguage("en"));
  });

  it("pads its title like the document's other cards", () => {
    renderWithProviders(<DocumentExtraCostsSection documentId="doc-1" />);

    const heading = screen.getByRole("heading", { level: 2 });
    const card = heading.closest("div.rounded-xl");
    expect(card?.className).toContain("p-4");
    expect(card?.className).toContain("sm:p-6");
  });

  it("says what the unit cost becomes before anybody posts", () => {
    renderWithProviders(<DocumentExtraCostsSection documentId="doc-1" />);

    // The whole point of the section: 12.00 instead of 10.00, on screen,
    // while it can still be changed.
    expect(screen.getByText(/10[.,]00/)).toBeInTheDocument();
    expect(screen.getByText(/12[.,]00/)).toBeInTheDocument();
  });

  it("names the unit the prices on a line are per", () => {
    view = {
      ...receipt,
      lines: [{ ...(receipt.lines as object[])[0], uom_symbol: "kg" }],
    };
    renderWithProviders(<DocumentExtraCostsSection documentId="doc-1" />);

    // The price and the cost after both say what they are per, as the lines
    // of the same document do.
    expect(screen.getAllByText(/\/ kg/)).toHaveLength(2);
    view = receipt;
  });

  it("sends the cost the way the form was filled in", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DocumentExtraCostsSection documentId="doc-1" />);

    await user.type(screen.getByLabelText("Amount"), "50");
    await user.click(screen.getByRole("button", { name: /add/i }));

    expect(addMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "freight",
        amount: "50",
        allocation_method: "value",
      }),
      expect.anything(),
    );
  });

  it.each([
    ["pl", "12,5", "12.5"],
    ["en", "1,250", "1,250"],
  ])(
    "reads a comma in the amount as %s writes it",
    async (language, typed, sent) => {
      await act(() => i18n.changeLanguage(language));
      const user = userEvent.setup();
      renderWithProviders(<DocumentExtraCostsSection documentId="doc-1" />);

      const box = screen.getByLabelText(
        i18n.t("warehouse:extraCosts.amountLabel"),
      );
      await user.type(box, typed);
      await user.click(
        screen.getByRole("button", { name: i18n.t("common:actions.add") }),
      );

      // The field keeps what the reader typed.
      expect(box).toHaveValue(typed);
      expect(addMutate).toHaveBeenCalledWith(
        expect.objectContaining({ amount: sent }),
        expect.anything(),
      );
    },
  );

  it("stops offering the form once the receipt is posted", () => {
    view = { ...(view as object), editable: false };

    renderWithProviders(<DocumentExtraCostsSection documentId="doc-1" />);

    // What the goods cost stays readable; changing it does not, because the
    // goods may already have left.
    expect(screen.getAllByText(/200[.,]00/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /add/i })).toBeNull();
    expect(screen.queryByLabelText("Amount")).toBeNull();
  });

  it("states the costs in the receipt's currency, not the organization's", () => {
    // An organization that changed its currency keeps its older receipts in
    // the one they were written in; their costs are in that one too.
    view = { ...receipt, currency: "EUR" };

    renderWithProviders(<DocumentExtraCostsSection documentId="doc-1" />);

    expect(screen.getAllByText("€200.00")).toHaveLength(2);
    expect(screen.getByText("€10.00")).toBeInTheDocument();
    expect(screen.getByText("€12.00")).toBeInTheDocument();
    expect(screen.queryByText(/PLN/)).toBeNull();
    expect(screen.getByLabelText("Amount").parentElement).toHaveTextContent(
      "€",
    );
  });

  it("adds nothing to a posted receipt that never carried a cost", () => {
    view = { ...(view as object), editable: false, costs: [], lines: [] };

    const { container } = renderWithProviders(
      <DocumentExtraCostsSection documentId="doc-1" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["only reads", ["warehouse:read"]],
    ["writes without managing", ["warehouse:read", "warehouse:write"]],
    ["manages without writing", ["warehouse:read", "warehouse:manage"]],
  ])(
    "shows an account that %s the figures and nothing to press",
    (_who, permissions) => {
      signInWith(permissions);

      renderWithProviders(<DocumentExtraCostsSection documentId="doc-1" />);

      expect(screen.getByText(/12[.,]00/)).toBeInTheDocument();
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    },
  );

  it("draws nothing for a reader of a receipt that carries no cost", () => {
    signInWith(["warehouse:read"]);
    view = { ...receipt, costs: [] };

    const { container } = renderWithProviders(
      <DocumentExtraCostsSection documentId="doc-1" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("reads each line as labelled figures on a phone, with no table to cut off", () => {
    const realMatchMedia = vi.mocked(window.matchMedia).getMockImplementation();
    mockPhoneViewport("(max-width: 639px)");
    view = receipt;
    try {
      renderWithProviders(<DocumentExtraCostsSection documentId="doc-1" />);

      expect(screen.queryByRole("table")).toBeNull();
      const line = screen.getByText("Rye flour").closest("li")!;
      expect(line).toHaveTextContent("Unit price");
      expect(line).toHaveTextContent("12.00");
    } finally {
      vi.mocked(window.matchMedia).mockImplementation(realMatchMedia!);
    }
  });
});
