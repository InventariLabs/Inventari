import { decimalForInput, typedDecimal, typedNumberError } from "@/module-sdk";

import type {
  LineInput,
  OrderDraftLine,
  OrderLine,
  PreviewLine,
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
         * The order currency the picker resolved `price` in, "" for the organization's
         * own. Absent on a draft, whose price the server resolves when the order is
         * saved.
         */
        priceCurrency?: string;
        /** The stock unit the picker named; absent on a draft. */
        unit?: string | null;
        /** Today's price of a line whose field is open, taken if it is left empty. */
        quoted?: string | null;
        /** Where the price comes from, once it is read for the line's quantity. */
        origin?: {
          source: string;
          name: string | null;
          /** The quantity the price list's step starts at. */
          from: string | null;
        };
      })
    | null;
  /** A service line's own name and net price. */
  name: string;
  unitPrice: string;
  quantity: string;
  discount: string;
  /**
   * From the customer's last order: the price is taken from today's prices when the
   * order is saved, so a typed one is only an override and the field says so.
   */
  pricePending?: boolean;
  /** Where the part the shelf lacks comes from; none leaves it a backorder. */
  promise?: PromiseChoice;
  /**
   * The line as the customer's message has it. Such a drafted line holds the save until
   * it names a product and a quantity.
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
 * Whether the price a picker found belongs to this order's currency. Base and customer
 * prices are in the organization's currency, so in another one the line asks for a
 * typed price.
 */
export function priceInCurrency(
  product: NonNullable<LineDraft["product"]>,
  currency: string | undefined,
): boolean {
  if (product.price === null) return false;
  // A draft carries no currency: its price is in the organization's, and the server
  // resolves it again on save.
  return product.priceCurrency === undefined
    ? !currency
    : product.priceCurrency === (currency ?? "");
}

/**
 * The line with the price its quantity gets the customer, as a save would give it. A
 * price typed where the line had none stays, and the field of a copied line stays open
 * for one, with the quoted price beside it.
 */
export function quotedLine(
  line: LineDraft,
  quote: PreviewLine,
  currency?: string,
): LineDraft {
  const { product } = line;
  if (!product) return line;
  if (line.unitPrice.trim() && !priceInCurrency(product, currency)) return line;
  const { list_price: price, price_source: source } = quote;
  const open = Boolean(line.pricePending) && price !== null;
  return {
    ...line,
    pricePending: open,
    product: {
      ...product,
      price: open ? null : price,
      price_source: open ? null : source,
      priceCurrency: currency ?? "",
      quoted: open ? price : undefined,
      origin: source
        ? {
            source,
            name: quote.price_source_name,
            from: quote.price_from_quantity,
          }
        : undefined,
    },
  };
}

/** Whether anything was chosen or typed on a line; an empty first line is not work. */
export function lineTouched(line: LineDraft): boolean {
  return (
    line.written !== undefined ||
    line.product !== null ||
    line.name.trim() !== "" ||
    line.unitPrice.trim() !== "" ||
    line.discount.trim() !== "" ||
    line.quantity !== "1"
  );
}

/** Why a figure the line would send cannot be read; nothing where all of them can. */
export function lineNumberError(
  line: LineDraft,
  currency?: string,
): string | undefined {
  const typesPrice =
    line.kind === "service" ||
    (line.product !== null && !priceInCurrency(line.product, currency));
  return [line.quantity, line.discount, typesPrice ? line.unitPrice : ""]
    .map(typedNumberError)
    .find(Boolean);
}

/** A line ready to send, or null while nothing is chosen on it. */
export function payloadOf(
  line: LineDraft,
  currency?: string,
): LineInput | null {
  const quantity = typedDecimal(line.quantity);
  if (!quantity || Number(quantity) <= 0) return null;
  const discount = typedDecimal(line.discount) || "0";
  if (line.kind === "service") {
    const price = typedDecimal(line.unitPrice);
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
  // A price found for another currency does not price this order: the field takes a
  // typed price, and empty asks the server to resolve again.
  const price = priceInCurrency(line.product, currency)
    ? ""
    : typedDecimal(line.unitPrice);
  return {
    product_template_id: line.product.id,
    quantity,
    discount_percent: discount,
    // Left out when empty: the server then resolves it from the customer's prices.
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
