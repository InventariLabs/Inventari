# Sales: the hand-off to an invoicing program

Inventari issues no invoice. It writes down what an invoicing program needs, one
record per shipment, and takes back what became of it.

## When a record is written

- Each completed WZ of an order writes one record.
- The order's services are billed with the first record written after they were
  added. An order with services and nothing to ship writes its record when it is
  closed (or cancelled after something shipped).
- A record is built from the order (prices, discounts, tax rates, currency,
  rate, payment term) and from the customer's partner record as it is at that
  moment. It never reads prices from the WZ.
- A record is frozen. Editing the order or the partner afterwards does not
  change it.
- The one exception is goods that come back: while a record is `ready` or
  `failed`, a completed return takes its goods off that shipment's record, which
  keeps its own prices and tax rates. A record left with no line is deleted. A
  record that is `sent`, `invoiced` or `settled` stays as it is; reopening it,
  or reporting that it failed, applies the returns then.

A number typed on the order before its first record exists means the order was
already invoiced by hand: that record is written as `settled` and is not
announced.

## States

| State | Means | Set by |
|---|---|---|
| `ready` | Waiting to be invoiced | Writing the record, or reopening it |
| `sent` | Taken by a program or a flow; no answer yet | An outcome report |
| `invoiced` | The program made the invoice; its number, link and id are kept | An outcome report |
| `failed` | The program refused; the reason and whether a retry may help are kept | An outcome report |
| `settled` | A person made the invoice and typed its number | The order screen or an outcome report |

A failure that a retry will not mend is something to do on the Sales start
screen and in the work list.

## The record, version 1

`GET /api/v1/sales/invoice-records/{record_id}` answers with the state fields
(`state`, `invoice_number`, `invoice_url`, `invoice_id`, `failure_reason`,
`retry_may_help`), a plain `text` copy and `record`:

| Field | Meaning |
|---|---|
| `version` | Version of this shape: `1` |
| `order_number`, `customer_order_number` | The order's number and the customer's own |
| `shipment`, `shipment_document_id` | The WZ; both `null` for services billed with no shipment |
| `shipment_date` | The day the goods left, or the order ended |
| `currency`, `exchange_rate` | The order's currency; the rate is set when it differs from the organization's |
| `payment_terms_days` | Days to pay, or `null` |
| `customer` | `name`, `tax_id`, `email`, `street`, `postal_code`, `city`, `country`, `is_private_person`, `delivery_address` |
| `lines[]` | `order_line_id`, `line_number`, `shipment`, `is_service`, `product_code`, `name`, `quantity`, `unit`, `unit_price_net`, `tax_rate_percent`, `tax_zero_reason`, `net`, `tax`, `gross` |
| `total_net`, `total_tax`, `total_gross` | Sums of the lines |

- Money and quantities are decimal strings.
- `unit_price_net` has two decimals, and up to six where the price is finer than
  a cent. `net` is the quantity times that price, rounded to the cent.
- `unit_price_net` is the price of one unit **after** the discount. Do not apply
  a discount to it again.
- `tax_rate_percent` is a percentage. When it is zero, `tax_zero_reason` is
  `not_charged` (the order line names no rate) or `zero_rate` (a rate of 0%).
  Inventari keeps no exemption reason; where your program needs one, set it
  there.
- Each line names its `shipment`, so lines of several records can go on one
  invoice.

A field is added only together with a new `version`; a snapshot test holds the
shape.

The same record downloads as CSV
(`GET /api/v1/sales/invoice-records/{record_id}/csv`), one row per line. A
program reads it, so it is separated by commas and writes a decimal dot whatever
the language of the request:

```
order_number, customer_order_number, shipment, shipment_date, payment_terms_days,
currency, exchange_rate, customer_name, customer_tax_id, customer_email,
customer_street, customer_postal_code, customer_city, customer_country,
customer_private_person, delivery_address, line, product_code, description,
is_service, quantity, unit, unit_price_net, tax_rate_percent, tax_zero_reason,
line_net, line_tax, line_gross
```

## For an automation tool

Create an API key with the **Invoicing** scope (`sales_invoicing`, permission
`sales:invoicing`). It reads records and reports outcomes and does nothing else.
Send it in the `X-API-Key` header.

| Call | Use |
|---|---|
| `GET /api/v1/sales/invoice-records` | Records still to invoice: `ready`, or `failed` with a retry that may help (keyset pages: `limit`, `cursor`) |
| `GET /api/v1/sales/invoice-records/{record_id}` | One record |
| `GET /api/v1/sales/invoice-records/{record_id}/csv` | The same as CSV |
| `POST /api/v1/sales/invoice-records/{record_id}/outcome` | Report what happened |

The outcome body:

```json
{"outcome": "invoiced", "invoice_number": "FV/2026/17",
 "invoice_url": "https://books.example/invoices/17", "invoice_id": "17"}
```

```json
{"outcome": "failed", "reason": "Unknown tax id", "retry_may_help": false}
```

`outcome` is `sent`, `invoiced`, `failed` or `settled`. `invoiced` and `settled`
need `invoice_number`; `failed` needs `reason`; `invoice_url` must start with
`http://` or `https://`.

Since a return can change a record that was announced, or remove it (`404`),
read the record when you make the invoice and do not keep a copy from earlier.

Repeating a report changes nothing. A record that already carries a number
refuses any other report with `409` (`sales_invoice_already_invoiced`) until
somebody with the right to write sales reopens it. Reopening makes it `ready`,
forgets the answers and announces it again.

### The event

`sales.invoice_ready` is delivered by the [webhooks module](WEBHOOKS.md), signed
when the endpoint has a secret. Its `data` is `record_id`, `order_id` and
`order_number`; read the record for the rest.

### A flow in n8n

1. **Webhook** node (POST). Add its address as a webhook in Inventari for the
   event `sales.invoice_ready`, with a signing secret. Verify
   `X-Inventari-Signature-256` (`sha256=` followed by the HMAC-SHA256 of the raw
   body) in a **Code** node; turn on the Webhook node's *Raw Body* option.
2. **HTTP Request**:
   `GET /api/v1/sales/invoice-records/{{ $json.body.data.record_id }}` with
   `X-API-Key`.
3. **If**: go on only when `state` is `ready`. The same event can arrive twice.
4. Optionally report `{"outcome": "sent"}`.
5. Your invoicing program's node: create a **draft** invoice. Take the buyer
   from `record.customer`, the positions from `record.lines`, the currency from
   `record.currency` and the due date from `record.payment_terms_days`. Put the
   record's `id` in a note or external-id field, and look it up before creating,
   so that a run repeated halfway cannot make a second invoice.
6. **HTTP Request**: `POST .../outcome` with `invoiced`, the number, link and id.
7. On the error branch: `POST .../outcome` with `failed`, the program's message
   and `retry_may_help` (`true` for a timeout or an outage, `false` when the
   data has to be corrected).

Without a public address for webhooks, start the flow with a **Schedule**
trigger, read `GET /api/v1/sales/invoice-records` and run steps 4–7 for each.
