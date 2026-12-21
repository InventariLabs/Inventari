import { decimalForInput } from "@/module-sdk";

import type {
  LineInput,
  OrderDraftLine,
  OrderLine,
  PromiseChoice,
  SalesProductHit,
} from "../api/sales";

/** One line of the order being typed: a product from the catalogue, or a fee or service. */
export interface LineDraft {
  key: number;
  kind: "product" | "service";
  product:
    | (Pick<SalesProductHit, "id" | "name" | "price" | "price_source"> & {
        /**
         * The order currency the picker resolved `price` in, "" for the
         * organization's own. Absent on a draft, whose price the server
         * resolves again when the order is saved.
         */
        priceCurrency?: string;
        /** The stock unit the picker named; absent on a draft. */
        unit?: string | null;
      })
    | null;
  /** A service line's own name and net price. */
  name: string;
  unitPrice: string;
  quantity: string;
  discount: string;
  /**
   * The line comes from the customer's last order: its price is taken again
   * from today's prices when the order is saved, so a typed price is only an
   * override and the field says so.
   */
  pricePending?: boolean;
  /** Where the part the shelf lacks comes from; none leaves it a backorder. */
  promise?: PromiseChoice;
  /**
   * The line as the customer's message has it. Such a line was drafted for the
   * person to check: it holds the save until it names a product and a quantity.
   */
  written?: string;
}

let nextKey = 1;

export function emptyLine(kind: LineDraft["kind"] = "product"): LineDraft {
  return {
    key: nextKey++,
    kind,
    product: null,
    name: "",
    unitPrice: "",
    quantity: "1",
    discount: "",
  };
}

/**
 * Whether the price a picker found belongs to this order's currency.
 *
 * A base price and a customer's own price are in the organization's currency,
 * so they do not price an order in another one; the picker looks the product
 * up for the order's currency and the line then asks for a price to be typed.
 */
export function priceInCurrency(
  product: NonNullable<LineDraft["product"]>,
  currency: string | undefined,
): boolean {
  if (product.price === null) return false;
  // A draft carries no currency: it is the organization's price, and the
  // server resolves it again when the order is saved.
  return product.priceCurrency === undefined
    ? !currency
    : product.priceCurrency === (currency ?? "");
}

/** A line ready to send, or null while nothing is chosen on it. */
export function payloadOf(
  line: LineDraft,
  currency?: string,
): LineInput | null {
  const quantity = line.quantity.trim().replace(",", ".");
  if (!quantity || Number(quantity) <= 0) return null;
  const discount = line.discount.trim().replace(",", ".") || "0";
  if (line.kind === "service") {
    const price = line.unitPrice.trim().replace(",", ".");
    if (!line.name.trim() || price === "") return null;
    return {
      name: line.name.trim(),
      is_stock: false,
      quantity,
      unit_price: price,
      discount_percent: discount,
    };
  }
  if (!line.product) return null;
  // A price found for another currency does not price this order: the field
  // takes a typed price, and leaving it empty asks the server to resolve again.
  const price = priceInCurrency(line.product, currency)
    ? ""
    : line.unitPrice.trim().replace(",", ".");
  return {
    product_template_id: line.product.id,
    quantity,
    discount_percent: discount,
    // A product nothing prices for this customer takes a typed price; the
    // server resolves it from the customer's prices when this stays empty.
    ...(price ? { unit_price: price } : {}),
    ...(line.promise ? { promise: line.promise } : {}),
  };
}

/** A run chosen for a line still has no day to be planned for. */
export function needsRunDay(lines: LineDraft[]): boolean {
  return lines.some(
    (line) => line.promise?.source_type === "new_run" && !line.promise.day,
  );
}

/** Lines of the customer's last order, as drafts to be priced again today. */
export function draftsFrom(lines: LineInput[]): LineDraft[] {
  return lines.map((line) => ({
    ...emptyLine(),
    product: line.product_template_id
      ? {
          id: line.product_template_id,
          name: line.name ?? "",
          price: null,
          price_source: null,
        }
      : null,
    quantity: decimalForInput(line.quantity ?? 1),
    discount:
      line.discount_percent && Number(line.discount_percent) > 0
        ? decimalForInput(line.discount_percent)
        : "",
    // The old order's price is not today's; the server prices the line again.
    pricePending: Boolean(line.product_template_id),
  }));
}

/** Whether a drafted line still lacks what an order line needs. */
export function needsFixing(line: LineDraft): boolean {
  return line.written !== undefined && payloadOf(line) === null;
}

/** The lines read from a message, as drafts for the person to check. */
export function draftsFromMessage(lines: OrderDraftLine[]): LineDraft[] {
  return lines.map((line) => ({
    ...emptyLine(),
    written: line.written,
    product: line.product_template_id
      ? {
          id: line.product_template_id,
          name: line.product_name ?? line.name,
          price: line.price ?? null,
          price_source: line.price_source ?? null,
        }
      : null,
    quantity: line.quantity === null ? "" : decimalForInput(line.quantity),
  }));
}

/** What a line's quantities say it is: waiting, available, ready or handed over. */
export function lineStateOf(line: OrderLine): string | null {
  if (!line.is_stock) return null;
  if (line.fulfillment_state) return line.fulfillment_state;
  const quantity = Number(line.quantity);
  const delivered =
    Number(line.quantity_shipped) + Number(line.quantity_returned ?? 0);
  const reserved = Number(line.quantity_reserved);
  const available = Number(line.goods_available ?? 0);
  const sentBack = Number(line.quantity_sent_back ?? 0);
  if (delivered >= quantity) return "handed_over";
  if (delivered > 0) return "partly_handed_over";
  if (reserved >= quantity) return "ready";
  if (reserved > 0) return "partly_ready";
  if (sentBack >= quantity) return "sent_back";
  if (available >= quantity) return "available";
  if (available > 0) return "partly_available";
  return "waiting";
}
