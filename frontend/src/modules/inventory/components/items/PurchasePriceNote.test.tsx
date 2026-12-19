import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { serveLocations } from "@/test/serveLocations";
import { signInWith, signOut } from "@/test/auth";
import { settle } from "@/test/time";
import ProductFormContent from "./ProductFormContent";
import { PurchasePriceNote } from "./PurchasePriceNote";

const shows = vi.hoisted(() => ({ value: false }));

vi.mock("@/modules/shared/hooks/useShowInventoryValue", () => ({
  useShowInventoryValue: () => shows.value,
}));

const PLACE = /add “Price” to this location's tracked fields/;

beforeEach(() => {
  shows.value = false;
  signInWith(["admin:access"]);
  serveLocations([
    { id: "plain", name: "Pantry" },
    { id: "listed", name: "Fridge", context_schema: ["barcode"] },
    { id: "priced", name: "Cellar", context_schema: ["price"] },
  ]);
});

afterEach(() => signOut());

describe("PurchasePriceNote", () => {
  it("points at the place's fields even when it lists none yet", async () => {
    render(<PurchasePriceNote locationId="plain" />);

    expect(await screen.findByText(PLACE)).toBeInTheDocument();
    expect(screen.queryByText(/Show inventory value/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Configure location" }),
    ).toHaveAttribute("href", "/inventory/locations/plain?configure=true");
  });

  it("points at the place's own fields where it lists some", async () => {
    render(<PurchasePriceNote locationId="listed" />);

    expect(await screen.findByText(PLACE)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Configure location" }),
    ).toHaveAttribute("href", "/inventory/locations/listed?configure=true");
  });

  it.each([
    ["the place tracks Price", "priced", false],
    ["values are shown", "plain", true],
  ])("says nothing when %s", async (_case, locationId, value) => {
    shows.value = value;
    render(<PurchasePriceNote locationId={locationId} />);
    await settle();

    expect(screen.queryByText(PLACE)).not.toBeInTheDocument();
  });
});

describe("the product form", () => {
  it("carries the note under its place picker", async () => {
    render(
      <ProductFormContent
        formData={{ name: "", location_id: "plain" }}
        onChange={vi.fn()}
        errors={{}}
        fieldDefinitions={[]}
      />,
    );

    expect(await screen.findByText(PLACE)).toBeInTheDocument();
  });
});
