import { describe, it, expect, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { signInWith, signOut } from "@/test/auth";
import { MissingRecipeNotice } from "./MissingRecipeNotice";
import type { ProductOption } from "@/modules/maker/api/products";

function renderNotice(product?: ProductOption) {
  render(
    <MemoryRouter>
      <MissingRecipeNotice product={product} />
    </MemoryRouter>,
  );
}

describe("MissingRecipeNotice", () => {
  afterEach(() => signOut());

  it("leads a manager to where a formula is created", () => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    renderNotice();

    expect(screen.getByRole("alert")).toHaveTextContent(/no recipe/i);
    expect(screen.getByTestId("missing-recipe-create-link")).toHaveAttribute(
      "href",
      "/maker/recipes/new",
    );
  });

  it("says there is no formula but leads a member nowhere they cannot save", () => {
    signInWith(["maker:read", "maker:write"]);
    renderNotice();

    expect(screen.getByRole("alert")).toHaveTextContent(/no recipe/i);
    expect(
      screen.queryByTestId("missing-recipe-create-link"),
    ).not.toBeInTheDocument();
  });

  it("names the product without a recipe and the two ways out", () => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    renderNotice({
      product_template_id: "tpl-belly",
      name: "Pork belly",
      sku: null,
      barcode: null,
      brand: null,
      uom_id: null,
      uom_symbol: null,
      image_url: null,
      is_stub: false,
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("“Pork belly” has no recipe yet");
    expect(alert).toHaveTextContent("Add one, or pick another product.");
    expect(screen.getByTestId("missing-recipe-create-link")).toHaveTextContent(
      "Add a recipe",
    );
  });
});
