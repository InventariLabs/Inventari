import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@/test/utils";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { ProductDefinitionSheet } from "./ProductDefinitionSheet";

const units = [
  { id: "l", symbol: "l", name: "Liter", category_id: "v", factor: 1000 },
  { id: "kg", symbol: "kg", name: "Kilogram", category_id: "w", factor: 1000 },
  { id: "g", symbol: "g", name: "Gram", category_id: "w", factor: 1 },
];
const categories = [
  { id: "v", name: "Volume", uoms: [units[0]] },
  { id: "w", name: "Weight", uoms: [units[1], units[2]] },
];

function serve({
  hasRecords = false,
  hasUsedUpRecords = false,
  totalQuantity = "0",
  organizationId = "org" as string | null,
} = {}) {
  const sent: unknown[] = [];
  const water = {
    id: "water",
    organization_id: organizationId,
    name: "Water",
    uom_id: "l",
    weight_value: null,
    weight_uom_id: null,
    volume_value: null,
    volume_uom_id: null,
  };
  server.use(
    http.get("/api/v1/uoms/categories", () =>
      HttpResponse.json({ items: categories, has_more: false }),
    ),
    http.get("/api/v1/items/product-templates/water", () =>
      HttpResponse.json(water),
    ),
    http.get("/api/v1/items/product-templates/water/stock", () =>
      HttpResponse.json({
        product_template_id: "water",
        total_quantity: totalQuantity,
        uom_symbol: "l",
        has_records: hasRecords,
        has_used_up_records: hasUsedUpRecords,
      }),
    ),
    http.patch("/api/v1/items/product-templates/water", async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json(water);
    }),
  );
  return sent;
}

describe("ProductDefinitionSheet", () => {
  it("records what one litre of a product with no records weighs", async () => {
    const sent = serve();
    const onClose = vi.fn();
    render(<ProductDefinitionSheet templateId="water" onClose={onClose} />);

    fireEvent.change(await screen.findByLabelText("What 1 l weighs"), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toEqual([
      {
        name: "Water",
        weight_value: 1,
        weight_uom_id: "kg",
        volume_value: null,
        volume_uom_id: null,
      },
    ]);
    // A litre needs no volume of its own.
    expect(screen.queryByLabelText("What 1 l holds")).not.toBeInTheDocument();
  });

  it("sends nothing while a weight cannot be read", async () => {
    const sent = serve();
    render(<ProductDefinitionSheet templateId="water" onClose={vi.fn()} />);

    fireEvent.change(await screen.findByLabelText("What 1 l weighs"), {
      target: { value: "a lot" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a number above zero",
    );
    expect(sent).toEqual([]);
  });

  it("sends a product with stock to the list instead of a form", async () => {
    serve({ hasRecords: true, totalQuantity: "2" });
    render(<ProductDefinitionSheet templateId="water" onClose={vi.fn()} />);

    expect(
      await screen.findByText(
        /has stock records; its stock and details such as weight/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Find it on the Products list" }),
    ).toHaveAttribute("href", "/inventory/items?search=Water");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("sends a used-up product to the list view that has its record", async () => {
    serve({ hasRecords: true, hasUsedUpRecords: true });
    render(<ProductDefinitionSheet templateId="water" onClose={vi.fn()} />);

    expect(
      await screen.findByText(
        /no stock on hand; its stock and details such as weight/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Find it on the Products list" }),
    ).toHaveAttribute("href", "/inventory/items?search=Water&filter=used-up");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("names the history when the list has no record of the product", async () => {
    serve({ hasRecords: true });
    render(<ProductDefinitionSheet templateId="water" onClose={vi.fn()} />);

    expect(
      await screen.findByText(
        /Only its stock history remains, so it is not changed/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Find it on the Products list" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("offers no form for a shared catalogue product", async () => {
    serve({ organizationId: null });
    render(<ProductDefinitionSheet templateId="water" onClose={vi.fn()} />);

    expect(
      await screen.findByText(/comes from the shared catalogue/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("closes with a header button and names what did not load", async () => {
    server.use(
      http.get("/api/v1/items/product-templates/water", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
      http.get("/api/v1/items/product-templates/water/stock", () =>
        HttpResponse.json({
          product_template_id: "water",
          total_quantity: "0",
          uom_symbol: "l",
          has_records: false,
          has_used_up_records: false,
        }),
      ),
    );
    const onClose = vi.fn();
    render(<ProductDefinitionSheet templateId="water" onClose={onClose} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the product.");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("names the product in the read-only view and says how much is in stock", async () => {
    serve({ hasRecords: true, totalQuantity: "2" });
    const onClose = vi.fn();
    render(<ProductDefinitionSheet templateId="water" onClose={onClose} />);

    expect(
      await screen.findByRole("heading", { name: "Water" }),
    ).toBeInTheDocument();
    expect(screen.getByText("In stock: 2 l")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
