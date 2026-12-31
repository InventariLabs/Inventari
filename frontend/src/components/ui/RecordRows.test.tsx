import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen, waitFor } from "@/test/utils";
import { FieldRows, FoldRow, LineRow } from "./RecordRows";

describe("FieldRows", () => {
  it("folds empty fields behind one line and keeps their order when open", async () => {
    render(
      <FieldRows
        fields={[
          { key: "a", label: "Model", value: null },
          { key: "b", label: "Category", value: "Laptop" },
          { key: "c", label: "Barcode", value: "" },
        ]}
      />,
    );
    expect(screen.getByText("Category")).toBeInTheDocument();
    expect(screen.queryByText("Model")).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Show 2 empty fields" }),
    );
    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual(
      ["Model", "Category", "Barcode"],
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Hide empty fields" }),
    );
    expect(screen.queryByText("Barcode")).not.toBeInTheDocument();
  });

  it("never folds a field that needs attention", () => {
    render(
      <FieldRows
        fields={[
          { key: "a", label: "Supplier", value: null, attention: true },
          { key: "b", label: "Category", value: "Laptop" },
        ]}
      />,
    );
    expect(screen.getByText("Supplier")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says in one sentence that nothing is filled in", () => {
    render(<FieldRows fields={[{ key: "a", label: "Model", value: null }]} />);
    expect(
      screen.getByText("Nothing has been filled in here."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Model")).not.toBeInTheDocument();
  });

  it("stays open when the screen is left and drawn again", async () => {
    const fields = [
      { key: "a", label: "Category", value: "Laptop" },
      { key: "b", label: "Model", value: null },
    ];
    const first = render(<FieldRows fields={fields} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Show 1 empty field" }),
    );
    first.unmount();

    render(<FieldRows fields={fields} />);
    expect(screen.getByText("Model")).toBeInTheDocument();
  });

  it("counts a zero as a value", () => {
    render(<FieldRows fields={[{ key: "a", label: "Weight", value: 0 }]} />);
    expect(screen.getByText("Weight")).toBeInTheDocument();
    expect(screen.getByText("0")).toBeInTheDocument();
  });
});

describe("LineRow", () => {
  it("opens what the line offers on a press", async () => {
    const remove = vi.fn();
    render(
      <LineRow name="Soy wax" detail="42.50 / kg" amount="180 g">
        <button type="button" onClick={remove}>
          Remove
        </button>
      </LineRow>,
    );
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    const line = screen.getByRole("button", { name: /Soy wax/ });
    expect(line).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(line);
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("is no button when the line has nothing behind it", () => {
    render(<LineRow name="Sugar" amount="15 g" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("FoldRow", () => {
  it("says what its rows add up to while it is closed", () => {
    render(
      <FoldRow title="Ingredients" amount="106.86" data-testid="fold">
        <p>Sugar</p>
      </FoldRow>,
    );

    expect(screen.getByTestId("fold-toggle")).toHaveTextContent(
      "Ingredients106.86",
    );
  });

  it("stays open when the screen is left and drawn again", async () => {
    const fold = (
      <FoldRow title="Files" data-testid="files">
        <p>invoice.pdf</p>
      </FoldRow>
    );
    const first = render(fold);
    await userEvent.click(screen.getByTestId("files-toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("files")).toHaveAttribute("open"),
    );
    first.unmount();

    render(fold);
    expect(screen.getByTestId("files")).toHaveAttribute("open");
  });

  it("leaves its state to a caller that holds it", async () => {
    const asked = vi.fn();
    render(
      <FoldRow title="Cost" open={false} onOpenChange={asked} data-testid="c">
        <p>12.00</p>
      </FoldRow>,
    );
    await userEvent.click(screen.getByTestId("c-toggle"));
    await waitFor(() => expect(asked).toHaveBeenCalledWith(true));
  });
});
