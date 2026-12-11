import { describe, expect, it, vi } from "vitest";
import {
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from "axios";
import { fireEvent, render, screen } from "@/test/utils";
import { IngredientRunFields } from "./IngredientRunFields";
import type {
  IngredientRunForm,
  StatedRow,
} from "@/modules/maker/hooks/useIngredientRun";

vi.mock("@/modules/maker/components/ProductSearchInput", () => ({
  ProductSearchInput: () => null,
}));

function classLine(
  id: string,
  group: string,
  name: string,
  qty: string,
): StatedRow {
  return {
    line: {
      template_id: id,
      name,
      batch_qty: qty,
      uom_id: "kg",
      uom_symbol: "kg",
      group_name: group,
    },
    qty,
    uomId: "kg",
    product: null,
    edited: false,
    isBase: true,
  };
}

const run: IngredientRunForm = {
  error: null,
  retry: vi.fn(),
  isEmptyRecipe: false,
  recipeId: "r-1",
  rows: [
    classLine("t-1", "Class I", "Pork belly", "1.27"),
    classLine("t-2", "Class II", "Pork jowl", "0.53"),
  ],
  method: "LIMITING",
  planned: "0.77",
  input: null,
  isTouched: true,
  setMethod: vi.fn(),
  setQty: vi.fn(),
  setUnit: vi.fn(),
  setProduct: vi.fn(),
  follow: vi.fn(),
  isComplete: true,
  estimateError: null,
  estimate: {
    recipe_id: "r-1",
    method: "LIMITING",
    batch_yield_qty: "0.77",
    output_uom_symbol: "kg",
    class_split: [
      {
        group_name: "Class I",
        product_name: "Pork belly",
        recipe_percent: "60",
        percent: "63.5",
      },
      {
        group_name: "Class II",
        product_name: "Pork jowl",
        recipe_percent: "40",
        percent: "36.5",
      },
    ],
  },
};

describe("a run counted from its meat classes", () => {
  it("reads each class's share beside the BOM's, as a hint", () => {
    render(<IngredientRunFields run={run} />);

    const split = screen.getByTestId("maker-class-split");
    expect(split).toHaveTextContent("Split of the classes");
    expect(split).toHaveTextContent(/Class I\s*63\.5% \(60%\)/);
    expect(split).toHaveTextContent(/Class II\s*36\.5% \(40%\)/);
  });

  it("lets a class typed beside another follow the meat again", () => {
    const follow = vi.fn();
    render(
      <IngredientRunFields
        run={{
          ...run,
          follow,
          rows: [
            {
              ...classLine("t-1", "Class I", "Pork belly", "2.4"),
              edited: true,
            },
            { ...classLine("t-2", "Class II", "Pork jowl", "1"), edited: true },
          ],
        }}
      />,
    );

    fireEvent.click(screen.getByTestId("maker-ingredient-follow-t-2"));
    expect(follow).toHaveBeenCalledWith("t-2");
  });

  it("offers no way back on the only class typed: the meat is counted from it", () => {
    render(
      <IngredientRunFields
        run={{
          ...run,
          rows: [
            {
              ...classLine("t-1", "Class I", "Pork belly", "2.4"),
              edited: true,
            },
            classLine("t-2", "Class II", "Pork jowl", "1.2"),
          ],
        }}
      />,
    );

    expect(
      screen.queryByTestId("maker-ingredient-follow-t-1"),
    ).not.toBeInTheDocument();
  });

  it("names a class's unit field for the product that filled it", () => {
    const withUnits = (row: StatedRow): StatedRow => ({
      ...row,
      line: {
        ...row.line,
        unit_options: [
          { id: "kg", symbol: "kg" },
          { id: "g", symbol: "g" },
        ],
      },
    });
    render(
      <IngredientRunFields
        run={{
          ...run,
          rows: [
            {
              ...withUnits(classLine("t-1", "Class I", "Pork shoulder", "1")),
              product: { id: "t-neck", name: "Pork neck" },
            },
            withUnits(classLine("t-2", "Class II", "Pork jowl", "1")),
          ],
        }}
      />,
    );

    expect(
      screen.getByRole("combobox", { name: "Unit of Pork neck" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Unit of Pork jowl" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Unit of Pork shoulder" }),
    ).not.toBeInTheDocument();
  });
});

function refusal(code: string, message: string): AxiosError {
  return new AxiosError(
    "Request failed with status code 400",
    AxiosError.ERR_BAD_REQUEST,
    undefined,
    undefined,
    {
      data: { detail: { code, message } },
      status: 400,
      statusText: "Bad Request",
      headers: new AxiosHeaders(),
      config: {} as InternalAxiosRequestConfig,
    },
  );
}

const rawBacon = {
  product_template_id: "t-raw",
  name: "Raw bacon",
  sku: null,
  barcode: null,
  brand: null,
  uom_id: "kg",
  uom_symbol: "kg",
  image_url: null,
  is_stub: false,
};

describe("a run whose ingredients cannot be read", () => {
  it("names a product without a recipe and the way out", () => {
    render(
      <IngredientRunFields
        run={{
          ...run,
          rows: [],
          error: refusal("PRODUCTION_NO_RECIPE", "No recipe."),
        }}
        product={rawBacon}
      />,
    );

    expect(screen.getByText("“Raw bacon” has no recipe yet")).toBeVisible();
    expect(screen.getByText("Add one, or pick another product.")).toBeVisible();
    expect(screen.queryByText("An error occurred")).not.toBeInTheDocument();
  });

  it("says the server's own reason for any other refusal", () => {
    render(
      <IngredientRunFields
        run={{
          ...run,
          rows: [],
          error: refusal(
            "PRODUCTION_RECIPE_PRODUCT_MISMATCH",
            "This recipe makes another product.",
          ),
        }}
        product={rawBacon}
      />,
    );

    expect(
      screen.getByText("This recipe makes another product."),
    ).toBeVisible();
  });
});
