import { decimalForInput, type components } from "@/module-public-sdk";

type Product = components["schemas"]["PageProduct"];
type Order = components["schemas"]["PageOrder"];
type Line = Pick<
  components["schemas"]["PageOrderLine"],
  "product_id" | "name" | "quantity"
>;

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

/**
 * What of an order's lines is on offer now, one entry per product with its
 * quantity summed, and the names of what is not.
 */
export function offeredLines(lines: Line[], products: Product[]) {
  const offered = new Map(
    products.map((product) => [product.product_id, product]),
  );
  const totals = new Map<string, { product: Product; total: number }>();
  const leftOut: string[] = [];
  for (const line of lines) {
    // A line the seller took off stays listed, with nothing ordered on it.
    if (!Number(line.quantity)) continue;
    const product = line.product_id ? offered.get(line.product_id) : undefined;
    if (!product) {
      leftOut.push(line.name);
      continue;
    }
    const total = totals.get(product.product_id)?.total ?? 0;
    totals.set(product.product_id, {
      product,
      total: total + Number(line.quantity),
    });
  }
  const again = [...totals.values()].map(({ product, total }) => ({
    product,
    quantity: String(Number(total.toFixed(3))),
  }));
  return { again, leftOut };
}

/** The quantity fields as those lines fill them, in the reader's decimals. */
export function typedFrom(
  again: ReturnType<typeof offeredLines>["again"],
): Record<string, string> {
  return Object.fromEntries(
    again.map(({ product, quantity }) => [
      product.product_id,
      decimalForInput(quantity),
    ]),
  );
}

/**
 * What the form opens with: empty, or a sent order's own fields together with
 * what of that order is not on offer now.
 */
export function draftOf(order: Order | null, content: { products: Product[] }) {
  const { again, leftOut } = offeredLines(order?.lines ?? [], content.products);
  return {
    typed: typedFrom(again),
    leftOut,
    // A new order starts with none: a filled-in day is sent without being read.
    day: order?.promised_date ?? order?.wanted_date ?? "",
    reference: order?.customer_reference ?? "",
    note: order?.note ?? "",
  };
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

/** What a form held, with the key it would be sent under. */
export interface FormContents {
  typed: Record<string, string>;
  day: string;
  reference: string;
  note: string;
  key: string;
}

/**
 * What of `held` is still to send once `sent` has arrived. Another key leaves
 * it as it is. The same contents are all sent, so nothing is left. Contents
 * edited since the send was made are still unsent, under a key of their own:
 * the arrived key now names the other contents.
 */
export function afterSend<T extends FormContents>(
  held: T,
  sent: {
    key: string;
    wanted_date: string;
    customer_reference: string | null;
    note: string | null;
    lines: WantedLine[];
  },
  products: Product[],
): T | null {
  if (held.key !== sent.key) return held;
  const same =
    JSON.stringify(wantedLines(products, held.typed)) ===
      JSON.stringify(sent.lines) &&
    held.day === sent.wanted_date &&
    (held.reference.trim() || null) === sent.customer_reference &&
    (held.note.trim() || null) === sent.note;
  return same ? null : { ...held, key: sendingKey() };
}
