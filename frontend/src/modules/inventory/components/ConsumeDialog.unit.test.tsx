import { render, screen } from "@/test/utils";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import { ConsumeDialog } from "./ConsumeDialog";
import { buildItem } from "@/test/factories/item";
import type { Item } from "@/types";

vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => {
  const unit = (symbol: string, category: string, factor: string) => ({
    id: `uom-${symbol}`,
    name: symbol,
    symbol,
    factor,
    category_id: category,
    rounding: symbol === "pcs" ? "1.000000" : "0.001000",
  });
  const weight = [unit("g", "weight", "1"), unit("kg", "weight", "1000")];
  const count = [unit("pcs", "count", "1")];
  return {
    ...(await importOriginal<object>()),
    useFlatUoms: () => ({ data: [...weight, ...count] }),
    useUoms: () => ({
      data: [
        { id: "weight", name: "Weight", uoms: weight },
        { id: "count", name: "Unit", uoms: count },
      ],
    }),
  };
});

function record(quantity: string, symbol: string | null): Item {
  return buildItem({
    name: "White sugar",
    quantity,
    uom_id: symbol && `uom-${symbol}`,
    uom: symbol
      ? {
          id: `uom-${symbol}`,
          name: symbol,
          symbol,
          rounding: "0.001000",
          category_name: "Weight",
        }
      : null,
  });
}

function open(item: Item) {
  const onConfirm = vi.fn();
  render(
    <ConsumeDialog open item={item} onConfirm={onConfirm} onCancel={vi.fn()} />,
  );
  return { onConfirm, user: userEvent.setup() };
}

const field = () => screen.getByRole("spinbutton", { name: /to remove/i });
const unitPicker = () => screen.getByRole("combobox", { name: "Unit" });

async function type(user: ReturnType<typeof userEvent.setup>, amount: string) {
  await user.clear(field());
  await user.type(field(), amount);
}

describe("ConsumeDialog units", () => {
  it("prints the only unit of its kind inside the field and reads it with it", () => {
    open(record("4", "pcs"));

    expect(field()).toHaveAccessibleDescription("pcs.");
    expect(screen.queryByRole("combobox", { name: "Unit" })).toBeNull();
  });

  it("leaves no mark in the field of a record with no unit", () => {
    open(record("4", null));

    expect(field()).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByRole("combobox", { name: "Unit" })).toBeNull();
  });

  it("opens the picker on the record's unit and sends that amount as typed", async () => {
    const { onConfirm, user } = open(record("10.07", "kg"));

    expect(unitPicker()).toHaveValue("uom-kg");
    // The picker names it, so the field does not say it a second time.
    expect(field()).not.toHaveAttribute("aria-describedby");

    await type(user, "0.3");
    await user.click(screen.getByRole("button", { name: "Remove 0.3 kg" }));

    expect(onConfirm.mock.calls).toEqual([[0.3, "USED", undefined]]);
  });

  it("keeps the typed number when the unit changes and names what will leave", async () => {
    const { user } = open(record("10.07", "kg"));

    await user.selectOptions(unitPicker(), "uom-g");

    expect(field()).toHaveValue(1);
    expect(
      screen.getByRole("button", { name: "Remove 1 g" }),
    ).toBeInTheDocument();
  });

  it("takes 300 g off a record kept in kilograms", async () => {
    const { onConfirm, user } = open(record("10.07", "kg"));

    await user.selectOptions(unitPicker(), "uom-g");
    await type(user, "300");
    await user.click(screen.getByRole("button", { name: "Remove 300 g" }));

    expect(onConfirm).toHaveBeenCalledWith(0.3, "USED", undefined, {
      quantity: 300,
      uomId: "uom-g",
      symbol: "g",
      rounding: "0.001000",
    });
  });

  it("checks what is on hand in the picked unit", async () => {
    const { onConfirm, user } = open(record("10.07", "kg"));
    await user.selectOptions(unitPicker(), "uom-g");

    await type(user, "10071");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "There is only 10,070 g on the shelf.",
    );
    expect(
      screen.getByRole("button", { name: "Remove 10,071 g" }),
    ).toBeDisabled();

    await type(user, "10070");
    await user.click(screen.getByRole("button", { name: "Remove 10,070 g" }));
    expect(onConfirm.mock.calls[0][0]).toBe(10.07);
  });

  it("refuses an amount the record's unit cannot hold", async () => {
    const { user } = open(record("10.07", "kg"));
    await user.selectOptions(unitPicker(), "uom-g");

    await type(user, "0.5");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "0.5 g is not a whole number of steps of 0.001 kg",
    );
    expect(screen.getByRole("button", { name: "Remove 0.5 g" })).toBeDisabled();
  });
});
