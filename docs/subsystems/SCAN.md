# Scanning

Status: reference. Owner: backend (Core scan chain).

## What a scan answers

One question reaches the application from the floor — *what is this code?* —
through `GET /api/v1/labels/scan/{short_code}`, and through `POST /vision/extract`
for a barcode read off a photograph. The registry runs the code past the
registered scan providers in priority order and returns the first answer
that comes back; a provider that returns `None` has passed.

## The provider order

Lower priority runs first.

| Priority | Provider | Answers |
|---|---|---|
| 10 | `StorageScanProvider` (Core) | a shelf's own short code — the storage context |
| 20 | `LabelPoolScanProvider` (Core) | a printed label's short code |
| 30 | `DocumentScanProvider` (warehouse) | a document number printed on a PDF |
| 50 | `OFFScanProvider` (nutrition) | a package code the Open Food Facts table knows |
| 100 | `BarcodeScanProvider` (Core) | everything left: the organization's catalogue and stock |

The order is the point of the last two rows. `BarcodeScanProvider` is the
fallback: it is what a scan of anything *else* resolves to, including the
new-product form for a code of 8 to 14 digits nobody has (any other text
nobody has stays unrecognized and the endpoint answers 404). `OFFScanProvider` runs before it so
that a package code the organization has never seen is enriched from the
products database before that blank form appears — and never for a code the
organization does know (see below). A module that registers a provider of
its own picks its priority against this table and says in its own docs what
it answers.

An archived place is not a storage context: its sticker still answers by
name, but as archived, so no scanning screen offers to put goods there or to
make it the context of the next scan.

## Identity: the catalogue row owns the code

A product's code belongs to its `ProductTemplate` — that is where a receipt
writes it, and a record created through the application stays bare whenever
its card holds the code. The record's own `barcode` column answers only for
records that have no card (or carry a unit's own tag): the precedence
`find_stock_row_async` applies to a delivery naming a product, which
`BarcodeScanProvider` follows too. Asking the item column "is this code
ours?" meant asking a column that is empty in practice — a product already
on the shelf scanned as "new product".

`ProductTemplate.barcode` is the main code, the one labels and documents
print. The same goods from another supplier or in a new package carry further
ones, which are rows of `product_barcodes` and `extra_barcodes` in the API. A
code names one product of an organization, so a lookup by code never compares
the main column alone: `app.services.product_barcodes.names_product` is the
condition for both, and `another_product_carries_async` the check of every
door that gives a product a code. `set_extra_barcodes_async` is the one writer
of the further codes.

## A supplier's GS1 code

A GS1 element string (bracketed, or raw with its FNC1 separators and the
symbology identifier a reader may send) and a GS1 Digital Link stand for the
GTIN they carry: `ScanRegistry.extract_scan_code` hands the providers that
GTIN, without the leading zero of a padded GTIN-13. A code whose GTIN is
missing or fails its check digit is looked up as the text it is.
`app.core.gs1.parse_gs1` is the one parser; it also returns the lot (10), the
best-before (15) and the expiry (17), which warehouse receiving and the
Inventory scan fill in for the person to confirm. A Digital Link is read from
its path and query alone, on any domain, with no request to it.

The answer of `GET /labels/scan/{code}` carries what the code states of the
pack next to the product: `expiry_date` (the expiry, or the best-before where
there is none), `lot_name` and `lot_unclear`. They are empty for every other
code, and no screen parses a code itself. The assign call takes the lot back as
`lot_name` and puts the record in that lot. A lot on record with another date
is refused with `LOT_EXPIRY_CONFLICT`, the question receiving asks, and the same
call goes again with the chosen `expiry_date` and the other as
`rejected_expiry_date`; `expiry_suggested` marks a date nobody read off the
pack, which gives way to the lot's own. Goods join a record already in stock
only when both are of the same lot, or both of none.

A carton's GTIN (indicator digit 1–9, `app.core.barcode.is_carton_gtin`) is no
product's barcode, and is refused as a further one: it would count as one
piece. A product that already carries it is found as by any code;
otherwise nothing offers it for a new product: the scan page says what it is,
and the two receiving screens have the person choose the product and type the
quantity, keeping the code's lot and date. The products database is not asked
about one.

A raw element string with no separator cannot show where a lot ends. One whose
lot ends in what reads as a best-before or expiry element is read with no lot
and `lot_unclear` set, and receiving and the add form ask for it.

## Enrichment skips what the organization already has

A provider that answers from data *outside* the organization — the products
database is one — skips when the organization already has the product: a
catalogue row naming the code, or a record wearing it. Stock and the
organization's own product sheet are the answer to a scan of what is already
here; the outside data exists to fill in a *new* product's form. Scoping the
question to the caller's organization is part of the same rule: what a
stranger keeps on their shelf must not change what a scan tells you.

The products database is also never asked about a GS1
restricted-circulation number — prefixes 02, 04 and 20–29 on a GTIN-13,
and a GTIN-8 beginning with 0 or 2. Those numbers are assigned by the
company that prints them, not by GS1, so the same digits stand for
different goods at every shop and a shared catalogue has no answer for
one. `app.core.barcode.is_restricted_circulation` owns the rule, and
`OpenFoodFactsService.fetch_product` refuses such a code for every caller:
the scan chain, the product form's barcode lookup and a document line's
scan. The rule is read through the padding a scan is stored with, so it is
the mark that matters, not the representation: an EAN-8 `20000004` reaches
the lookup as `0000020000004`, and a GTIN-14 carries the same marks one
place to the right behind its indicator digit — `00000020000004` and
`00200000000219` stay restricted too. A scan of one the organization does
not hold falls through to `BarcodeScanProvider` and gets the plain
new-product form; one it does hold answers from its own stock and catalogue
like any other code.
