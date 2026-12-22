import type { components } from "@/module-public-sdk";

type Product = components["schemas"]["PageProduct"];

export type WantedLine = components["schemas"]["WantedLine"];

/** A typed quantity as the API takes it; `null` when it is not one. */
function parseQuantity(text: string): string | null {
  const cleaned = text.trim().replace(",", ".");
  if (cleaned === "") return "";
  return /^\d{1,9}(\.\d{1,3})?$/.test(cleaned) ? cleaned : null;
}

/**
 * Whether the offer adds tax. A profile that charges none sends equal net and
 * gross prices, and the page then shows one price and names no tax.
 */
export function addsTax(products: Product[]): boolean {
  return products.some(
    (product) =>
      product.gross_price !== product.net_price ||
      product.breaks.some((step) => step.gross_price !== step.net_price),
  );
}

/** What is wrong with one product's field, if anything. */
export function quantityProblem(
  text: string,
  product: Product,
): "badQuantity" | "belowMinimum" | null {
  const quantity = parseQuantity(text);
  if (quantity === null) return "badQuantity";
  const number = Number(quantity);
  if (!number || !product.min_quantity) return null;
  return number < Number(product.min_quantity) ? "belowMinimum" : null;
}

/** The lines the fields ask for, in the offer's order. */
export function wantedLines(
  products: Product[],
  typed: Record<string, string>,
): WantedLine[] {
  return products.flatMap((product) => {
    const text = typed[product.product_id] ?? "";
    const quantity = parseQuantity(text);
    return quantity && Number(quantity) && !quantityProblem(text, product)
      ? [{ product_id: product.product_id, quantity }]
      : [];
  });
}

/** The next `count` delivery days from `earliest`, never past `latest`. */
export function deliveryDates(
  earliest: string,
  deliveryDays: number[],
  latest: string,
  count = 60,
): string[] {
  const days: string[] = [];
  const cursor = new Date(`${earliest}T00:00:00Z`);
  for (let step = 0; step < count * 7 && days.length < count; step += 1) {
    const day = cursor.toISOString().slice(0, 10);
    if (day > latest) break;
    // The API numbers Monday 0; `getUTCDay` numbers Sunday 0.
    if (deliveryDays.includes((cursor.getUTCDay() + 6) % 7)) {
      days.push(day);
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/** A key one order is sent under; `randomUUID` needs HTTPS, this does not. */
export function sendingKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
