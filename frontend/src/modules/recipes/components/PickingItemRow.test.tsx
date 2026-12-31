import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PickingItemRow from "./PickingItemRow";
import type { PickingItem } from "@/modules/recipes/types/core";

const baseItem: PickingItem = {
  ingredient_id: "i1",
  name: "Flour",
  quantity_to_pick: 2,
  quantity_picked: 0,
  uom_symbol: "kg",
  recommended_item_id: "item-1",
  location: "Shelf A",
  fefo_days_left: null,
  fefo_expiry_date: null,
  status: "pending",
  is_linked: true,
};

const renderRow = (item: PickingItem, onTap = vi.fn(), onUndo = vi.fn()) =>
  render(<PickingItemRow item={item} onTap={onTap} onUndo={onUndo} />);

describe("PickingItemRow", () => {
  it("picks on tap when the row has a recommended item", () => {
    const onTap = vi.fn();
    renderRow(baseItem, onTap);
    fireEvent.click(screen.getByRole("button"));
    expect(onTap).toHaveBeenCalledWith(baseItem);
  });

  it("stops being a button when nothing can be done to it", () => {
    const onTap = vi.fn();
    const unlinked: PickingItem = {
      ...baseItem,
      recommended_item_id: null,
      is_linked: false,
      status: "unknown",
    };
    renderRow(unlinked, onTap);

    // No role="button" on the row: it carries a link control of its own now,
    // and a control nested in a button is not reachable as its own thing.
    expect(screen.queryByRole("button", { name: /Flour/ })).toBeNull();
    fireEvent.click(screen.getByText("Flour"));
    expect(onTap).not.toHaveBeenCalled();

    expect(screen.getByText("Not linked")).toBeInTheDocument();
  });

  it("says nothing about linking when a linked ingredient ran out", () => {
    renderRow({
      ...baseItem,
      recommended_item_id: null,
      is_linked: true,
      status: "missing",
    });

    expect(screen.queryByText("Not linked")).not.toBeInTheDocument();
  });

  it("says why a missing ingredient cannot be taken", () => {
    renderRow({
      ...baseItem,
      recommended_item_id: null,
      status: "missing",
    });

    expect(screen.getByText("Nothing usable in stock")).toBeInTheDocument();
  });

  it("keeps an unlinked row pickable when its name found stock", () => {
    const onTap = vi.fn();
    const unlinkedButStocked: PickingItem = { ...baseItem, is_linked: false };
    renderRow(unlinkedButStocked, onTap);

    expect(screen.queryByText("Not linked")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Flour/ }));
    expect(onTap).toHaveBeenCalledWith(unlinkedButStocked);
  });

  it("keeps saying the scan took nothing", () => {
    // The toast carrying this news is gone in seconds, and the checklist is
    // read for as long as the cooking takes, so the row keeps saying the scan
    // took nothing.
    renderRow(baseItem);
    expect(screen.queryByText(/Not taken/)).not.toBeInTheDocument();

    render(
      <PickingItemRow
        item={baseItem}
        refusal="unit_mismatch"
        onTap={vi.fn()}
        onUndo={vi.fn()}
      />,
    );

    expect(
      screen.getByText("Not taken — the units do not match"),
    ).toBeInTheDocument();
  });

  it("activates from the keyboard with Enter and Space", () => {
    const onTap = vi.fn();
    renderRow(baseItem, onTap);
    const row = screen.getByRole("button");
    expect(row.className).toContain("focus-visible:ring-2");

    fireEvent.keyDown(row, { key: "Enter" });
    expect(onTap).toHaveBeenCalledWith(baseItem);

    onTap.mockClear();
    fireEvent.keyDown(row, { key: " " });
    expect(onTap).toHaveBeenCalledWith(baseItem);
  });
});

describe("PickingItemRow — a partial take", () => {
  const partial: PickingItem = {
    ...baseItem,
    quantity_to_pick: 375,
    quantity_picked: 250,
    status: "picked",
    recommended_item_id: "item-2",
  };

  it("shows what came off the shelf and what the recipe still needs", () => {
    renderRow(partial);

    expect(screen.getByText("250/375 kg")).toBeInTheDocument();
    expect(screen.getByText("125 kg still needed")).toBeInTheDocument();
    expect(screen.getByText("Partly picked")).toBeInTheDocument();
  });

  it("takes the rest from another record when tapped", () => {
    const onTap = vi.fn();
    renderRow(partial, onTap);

    fireEvent.click(screen.getByRole("button", { name: /Flour/ }));

    expect(onTap).toHaveBeenCalledWith(partial);
  });

  it("still lets the part already taken be put back", () => {
    const onUndo = vi.fn();
    renderRow(partial, vi.fn(), onUndo);

    fireEvent.click(screen.getByTitle("Undo"));

    expect(onUndo).toHaveBeenCalledWith(partial);
  });

  it("puts the take back from the keyboard without taking more", async () => {
    const onTap = vi.fn();
    const onUndo = vi.fn();
    const user = userEvent.setup();
    renderRow(partial, onTap, onUndo);

    screen.getByTitle("Undo").focus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");

    expect(onUndo).toHaveBeenCalledTimes(2);
    expect(onTap).not.toHaveBeenCalled();
  });

  it("folds the take, state and undo under the name on a phone", () => {
    // The partial row carries an amount, a longer badge and an undo control
    // beside the name. On a phone that right side took the width the name
    // needs, leaving a few letters of it. Below `sm` the row folds into a
    // column, with the controls on their own line at the right edge.
    renderRow(partial);

    const row = screen.getByRole("button", { name: /Flour/ });
    expect(row.className).toContain("flex-col");
    expect(row.className).toContain("sm:flex-row");

    const actions = screen.getByTitle("Undo").parentElement;
    expect(actions?.className).toContain("self-end");
    expect(actions?.className).toContain("sm:self-auto");
  });
});

describe("PickingItemRow — a line renamed over its link", () => {
  it("names the linked product the take will come from", () => {
    renderRow({
      ...baseItem,
      name: "Sól morska gruboziarnista z delikatesów",
      template_name: "Sól kłodawska kamienna niejodowana",
    });

    expect(
      screen.getByText("Linked product: Sól kłodawska kamienna niejodowana"),
    ).toBeInTheDocument();
  });
});

describe("PickingItemRow — status badge case", () => {
  it("lets the dictionary's case stand on the status badge", () => {
    // CSS `capitalize` rewrote every word of a multi-word label: "Do
    // zebrania" showed as "Do Zebrania", "À sélectionner" worse. The
    // badge renders the translated text exactly as the dictionary wrote
    // it.
    renderRow(baseItem);

    const badge = screen.getByText("To pick");
    expect(badge.className).not.toContain("capitalize");
    expect(badge.textContent).toBe("To pick");
  });

  it("says nothing in the row beyond its name, place, amount and status", () => {
    // A `//` written inside JSX children is not a comment: React prints it
    // as text, a sibling of the badge, and the badge's own node never sees
    // it. Only the whole row's text does.
    renderRow(baseItem);

    expect(screen.getByRole("button").textContent).toBe(
      "FlourShelf A2 kgTo pick",
    );
  });

  it("asks for the substitute, and says what it stands in for", () => {
    renderRow({
      ...baseItem,
      substitute_name: "Spelt flour",
      template_name: "Wheat flour 1 kg",
    });

    expect(screen.getByText("Spelt flour")).toBeInTheDocument();
    expect(screen.getByText("instead of: Flour")).toBeInTheDocument();
    // The linked product is not what is taken.
    expect(screen.queryByTestId("linked-product")).not.toBeInTheDocument();
  });
});
