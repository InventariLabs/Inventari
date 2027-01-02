import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n/config";
import { renderWithProviders } from "@/test/utils";
import { DocumentCostVariancesSection } from "./DocumentCostVariancesSection";

const addMutate = vi.hoisted(() => vi.fn());
const removeMutate = vi.hoisted(() => vi.fn());
const rights = vi.hoisted(() => ({ manage: true }));

let view: Record<string, unknown> | undefined;

vi.mock("@/hooks/useCanWrite", () => ({
  useCanManage: () => rights.manage,
}));

vi.mock("@/modules/warehouse/hooks/useExtraCosts", () => ({
  useExtraCosts: () => ({ data: view }),
  useAddCostVariance: () => ({ mutate: addMutate, isPending: false }),
  useRemoveCostVariance: () => ({ mutate: removeMutate, isPending: false }),
}));

// The real DateInput is a popover with its own calendar; these tests only
// need to know which day was picked.
vi.mock("@/components/ui/DateInput", () => ({
  DateInput: (props: {
    label: string;
    value: string;
    max?: string;
    onChange: (value: string) => void;
  }) => (
    <input
      aria-label={props.label}
      max={props.max}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));

const posted = {
  costs: [],
  total: "0",
  currency: "USD",
  editable: false,
  fell_back: [],
  lines: [],
  variances: [
    {
      id: "v1",
      document_id: "doc-1",
      kind: "freight",
      amount: "200.00",
      currency: "USD",
      reason: "Invoiced after posting",
      occurred_on: "2026-11-10",
    },
  ],
  variance_total: "200.00",
};

describe("DocumentCostVariancesSection", () => {
  afterEach(async () => {
    vi.useRealTimers();
    await act(() => i18n.changeLanguage("en"));
  });

  beforeEach(() => {
    addMutate.mockClear();
    removeMutate.mockClear();
    rights.manage = true;
    view = { ...posted };
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 12, 12) });
  });

  it("pads its title like the document's other cards", () => {
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    const heading = screen.getByRole("heading", { level: 2 });
    const card = heading.closest("div.rounded-xl");
    expect(card?.className).toContain("p-4");
    expect(card?.className).toContain("sm:p-6");
  });

  it("lists what was recorded, with its reason, and adds it up", () => {
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    expect(screen.getByText(/Invoiced after posting/)).toBeInTheDocument();
    // The row and the total both carry the amount.
    expect(screen.getAllByText(/200[.,]00/)).toHaveLength(2);
    expect(
      screen.getByText(/never becomes part of the stock value/i),
    ).toBeTruthy();
  });

  it("names the receipt's currency in the amount box", () => {
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    expect(screen.getByLabelText(/^Amount/).parentElement).toHaveTextContent(
      "$",
    );
  });

  it("sends the variance with the reason the form was given", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    await user.type(screen.getByLabelText(/^Amount/), "50");
    await user.type(screen.getByLabelText(/^Reason/), "Late invoice");
    await user.click(
      screen.getByRole("button", { name: /record as variance/i }),
    );

    expect(addMutate).toHaveBeenCalledWith(
      {
        kind: "freight",
        amount: "50",
        reason: "Late invoice",
        occurred_on: "2026-11-12",
      },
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
      renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

      const box = screen.getByLabelText(
        i18n.t("warehouse:extraCosts.amountLabel"),
        { exact: false },
      );
      await user.type(box, typed);
      await user.type(
        screen.getByLabelText(i18n.t("warehouse:costVariances.reasonLabel"), {
          exact: false,
        }),
        "Late invoice",
      );
      await user.click(
        screen.getByRole("button", {
          name: i18n.t("warehouse:costVariances.record"),
        }),
      );

      expect(box).toHaveValue(typed);
      expect(addMutate).toHaveBeenCalledWith(
        expect.objectContaining({ amount: sent }),
        expect.anything(),
      );
    },
  );

  it("sends the day the cost belongs to, not the day it was typed", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    await user.type(screen.getByLabelText(/^Amount/), "50");
    await user.type(screen.getByLabelText(/^Reason/), "Freight bill");
    const day = screen.getByLabelText("Day it belongs to");
    await user.clear(day);
    await user.type(day, "2026-11-10");
    await user.click(
      screen.getByRole("button", { name: /record as variance/i }),
    );

    expect(addMutate).toHaveBeenCalledWith(
      expect.objectContaining({ occurred_on: "2026-11-10" }),
      expect.anything(),
    );
  });

  it("returns the day to today once a variance is recorded", async () => {
    addMutate.mockImplementation((_data, options) => options.onSuccess());
    const user = userEvent.setup();
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    await user.type(screen.getByLabelText(/^Amount/), "50");
    await user.type(screen.getByLabelText(/^Reason/), "Freight bill");
    const day = screen.getByLabelText("Day it belongs to");
    await user.clear(day);
    await user.type(day, "2026-11-10");
    await user.click(
      screen.getByRole("button", { name: /record as variance/i }),
    );

    expect(day).toHaveValue("2026-11-12");
    expect(screen.getByLabelText(/^Amount/)).toHaveValue("");
    expect(screen.getByLabelText(/^Reason/)).toHaveValue("");
  });

  it("will not record while the day is cleared", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    await user.type(screen.getByLabelText(/^Amount/), "50");
    await user.type(screen.getByLabelText(/^Reason/), "Freight bill");
    const record = screen.getByRole("button", { name: /record as variance/i });
    expect(record).toBeEnabled();
    await user.clear(screen.getByLabelText("Day it belongs to"));

    expect(record).toBeDisabled();
  });

  it("marks the two fields the button waits for as required", () => {
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    expect(screen.getByLabelText(/^Amount/)).toHaveAttribute(
      "aria-required",
      "true",
    );
    expect(screen.getByLabelText(/^Reason/)).toHaveAttribute(
      "aria-required",
      "true",
    );
  });

  it("does not offer a day after today", () => {
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    expect(screen.getByLabelText("Day it belongs to")).toHaveAttribute(
      "max",
      "2026-11-12",
    );
  });

  it("will not send an amount without a reason", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    await user.type(screen.getByLabelText(/^Amount/), "50");

    expect(
      screen.getByRole("button", { name: /record as variance/i }),
    ).toBeDisabled();
  });

  it("does not offer the form while the receipt is open — the cost goes into the goods", () => {
    view = { ...posted, editable: true, variances: [] };

    const { container } = renderWithProviders(
      <DocumentCostVariancesSection documentId="doc-1" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("is a read-only list for someone who cannot manage the module", () => {
    rights.manage = false;

    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    expect(screen.getByText(/Invoiced after posting/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Reason/)).toBeNull();
    expect(screen.queryByText(/Record it here/)).toBeNull();
    expect(
      screen.getByText("These amounts are not part of the stock value."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /remove/i })).toBeNull();
  });

  it("removes a variance", async () => {
    const user = userEvent.setup();
    renderWithProviders(<DocumentCostVariancesSection documentId="doc-1" />);

    await user.click(
      screen.getByRole("button", { name: /remove this variance/i }),
    );

    expect(removeMutate).toHaveBeenCalledWith("v1");
  });
});
