import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import i18n from "@/i18n/config";
import type { UnitConversionCreate } from "@/modules/recipes/types/nutrition-defaults";
import { ConversionAddForm, categoryLabel } from "./ConversionAddForm";

const t = i18n.getFixedT("en", "recipes");

/** The catalogue as the server lists it: two cups share a symbol. */
const UNITS = ["g", "ml", "cup", "cup", "pinch"].map((symbol, index) => ({
  id: String(index),
  symbol,
}));

const catalogue = vi.hoisted(() => ({ current: {} as object }));
vi.mock("@/modules/shared/hooks/useUoms", () => ({
  useFlatUoms: () => catalogue.current,
}));

beforeEach(() => {
  catalogue.current = { data: UNITS, isLoading: false, isError: false };
});

/** Holds the form state the page would, and exposes it for assertions. */
function Harness({
  onAdd,
  onCancel,
  seen,
}: {
  onAdd: () => void;
  onCancel: () => void;
  seen: (form: Partial<UnitConversionCreate>) => void;
}) {
  const [form, setForm] = useState<Partial<UnitConversionCreate>>({});
  seen(form);
  return (
    <ConversionAddForm
      form={form}
      onFormChange={setForm}
      onAdd={onAdd}
      onCancel={onCancel}
      t={t}
    />
  );
}

const setup = () => {
  const onAdd = vi.fn();
  const onCancel = vi.fn();
  let latest: Partial<UnitConversionCreate> = {};
  render(
    <Harness
      onAdd={onAdd}
      onCancel={onCancel}
      seen={(f) => {
        latest = f;
      }}
    />,
  );
  return { onAdd, onCancel, form: () => latest };
};

describe("categoryLabel", () => {
  it("uses the translation when there is one", () => {
    expect(categoryLabel(t, "dry")).toBe("Dry goods");
  });

  it("falls back to the raw category when it is not translated", () => {
    expect(categoryLabel(t, "spices")).toBe("spices");
  });
});

/**
 * The "add a unit conversion" row. Each input must write its own field of the
 * draft, and only that field; the page sends the draft as typed.
 */
describe("ConversionAddForm", () => {
  it("writes each input to its own field and keeps the others", () => {
    const { form } = setup();
    fireEvent.change(screen.getByLabelText(/^Display name/), {
      target: { value: "Flour, wheat" },
    });
    fireEvent.change(screen.getByLabelText(/^Source unit/), {
      target: { value: "cup" },
    });
    fireEvent.change(screen.getByLabelText(/^Metric quantity/), {
      target: { value: "120" },
    });
    fireEvent.change(screen.getByLabelText("Metric unit"), {
      target: { value: "ml" },
    });
    fireEvent.change(screen.getByLabelText("Category"), {
      target: { value: "fat" },
    });
    expect(form()).toEqual({
      ingredient_name: "Flour, wheat",
      source_unit: "cup",
      metric_quantity: "120",
      metric_unit: "ml",
      category: "fat",
    });
  });

  it("leaves a cleared amount empty rather than turning it into zero", () => {
    const { form } = setup();
    const amount = screen.getByLabelText(/^Metric quantity/);
    fireEvent.change(amount, { target: { value: "120" } });
    fireEvent.change(amount, { target: { value: "" } });

    expect(amount).toHaveDisplayValue("");
    expect(form().metric_quantity).toBe("");
  });

  it("marks required the three fields the Add button waits for", () => {
    setup();
    for (const label of [/^Display name/, /^Source unit/, /^Metric quantity/]) {
      expect(screen.getByLabelText(label)).toHaveAttribute(
        "aria-required",
        "true",
      );
    }
    expect(screen.getByLabelText(/^Display name/)).toHaveAttribute(
      "placeholder",
      "e.g. Flour, wheat",
    );
  });

  it("offers the catalogue's units once each, without the metric ones", () => {
    setup();
    const options = Array.from(
      (screen.getByLabelText(/^Source unit/) as HTMLSelectElement).options,
    ).map((o) => o.value);
    expect(options).toEqual(["", "cup", "pinch"]);
  });

  it("says the units are loading instead of offering none", () => {
    catalogue.current = { isLoading: true, isError: false };
    setup();
    const source = screen.getByLabelText(/^Source unit/);
    expect(source).toBeDisabled();
    expect(source).toHaveDisplayValue("Loading…");
  });

  it("says the units did not load and asks for them again", () => {
    const refetch = vi.fn();
    catalogue.current = {
      isLoading: false,
      isError: true,
      error: new Error("boom"),
      refetch,
    };
    setup();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again|retry/i }));
    expect(refetch).toHaveBeenCalled();
  });

  it("asks for no technical key: the name is the key", () => {
    setup();
    expect(screen.queryByLabelText(/Ingredient key/)).not.toBeInTheDocument();
  });

  it("starts on grams and dry goods when the draft says nothing", () => {
    setup();
    expect(screen.getByLabelText("Metric unit")).toHaveValue("g");
    expect(screen.getByLabelText("Category")).toHaveValue("dry");
  });

  it("offers every category, translated", () => {
    setup();
    const options = Array.from(
      (screen.getByLabelText("Category") as HTMLSelectElement).options,
    ).map((o) => o.textContent);
    expect(options).toEqual(["Dry goods", "Liquids", "Fats", "Other"]);
  });

  it("adds and cancels through its own buttons", () => {
    const { onAdd, onCancel } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Add conversion" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
