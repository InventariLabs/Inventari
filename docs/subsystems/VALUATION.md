# Valuation Subsystem (Stock Valuation Layers)

- **Service**: `app.services.valuation_service` (Core-owned; exposed to modules via `core_api.valuation`)
- **Model**: `StockValuationLayer` (`app/models/stock_valuation_layer.py`)

## The shape

Every priced arrival writes an **IN layer**: quantity, `unit_cost`
(`Numeric(14,6)` — a cost per gram keeps the grosz or cent of its kilogram), `total_value`,
currency, and `cost_basis` (see below). Every outflow consumes IN layers
first-in-first-out and writes an **OUT layer** worth exactly what the
layers it consumed cost (`cost_basis = fifo`, or `unknown` where the layers
could not cover it) — never recomputed, so a
report about March says the same thing in December. Outflows carry a
`reason` (`USED` / `DISPOSED` / …) which is what lets the consumption and
waste reports tell a use from a disposal.

## Consumption order: business date, not write order

FIFO consumes in **business-date order**:
`coalesce(document_date, the date of created_at)`, then `created_at`, then `id`.
`document_date` is the day of the document behind the layer, on the
organization's calendar, recorded at write time — a booking typed late cannot
push the goods it describes to the back of the queue. Outgoing layers carry it
too. Layers with no document behind them fall back to their write time.

**One exception, and it is the standard one.** When goods go back — a
negative correction of a receipt, a return to the supplier — the layer
that receipt wrote is drained first, at its own cost, and the queue
behind it only covers what that layer can no longer cover itself. Odoo
prices a return from the original move and ERPNext from the original
receipt's rate, for the same reason: those goods are identifiable, and
sending back the expensive pallet must not take the cheap one off the
books. The link is `document_lines.corrects_line_id`, set when the
correction or return is created.

**The same rule on the way back in.** When goods come back — a return
from a customer, a dispatch corrected downwards — the receipt layer is
priced at what the outflow it undoes cost (the OUT layer's
`total_value / quantity`, `cost_basis = fifo`), **not** at the price on
the return line. That price is what the customer paid; posting a return
at it put the margin on the shelf, once per return. An outflow the books
could not value (`unknown`) comes back unpriced, at the current rate. A
line that posted no outflow — a receipt corrected upwards — is not a
reversal and keeps its stated price. Both directions pass the reversed
line as `reverses_line_id`; the service decides which kind of layer it
finds behind it.

**A restored record comes back at the cost its deletion took out**, not at the
average. Where that outgoing layer states a cost, the restore opens one receipt
layer at it. Where it cannot (unpriced stock, another currency), the deletion's
history entry lists the drained layers and quantities (`drained_layers`, without
costs), and the restore opens one layer for each at the cost it had then.
The new layers are `internal` and dated now: the drained ones stay drained, or
a valuation of a day in between would count them twice.

**A layer can be named without a document line.** A production run opens a
layer of its own for the output it puts on the shelf, and undoing that run
takes the goods back off at what the run put in. No document line names
that layer, so the reversal passes it as `reverses_layer_id`, the
line-level rule's exact-layer counterpart: that layer is drained first,
and the queue behind it only covers what it can no longer cover. Draining
plain FIFO took the product's oldest layer instead — an earlier run at a
different cost — so undoing a run moved value between the product's lots
and the warehouse's total stopped matching its own receipts (PLN 0.95 lost
with every quantity back as before). A run filled in portions keeps one
layer per portion, and each portion's undo names its own.

## What a drain locks, and why the shelf cannot narrow it

A drain reads each layer's remainder, subtracts what it takes and writes
the remainder back, so it holds the rows while it does. **The lock is one
product in one organization: no narrower row exists to name.** A layer
records what a product cost and has no `storage_location_id`, so one FIFO
queue serves every shelf the product sits on, and two outflows from two
different warehouses serialize on it although they touch different
shelves. That grain is a settled choice, not an oversight: narrowing it
means putting a location on the layer — a model change with a valuation
consequence, not a `WHERE`. See
[ADR-020](../adr/ADR-020-cost-layers-lock-per-product-not-per-shelf.md).

The stock side locks at the shelf wherever it can: what it locks is the
anchor of a product on a shelf (`stock_anchors`, see
[STOCK.md](STOCK.md)). A draw on one shelf takes the anchor of the location
it was given; `take_from_the_records_async` with no shelf named — the draw a
production run makes when it does not care which shelf an ingredient sits
on — takes every anchor of the template in the organization, because it
cannot know which locations it will touch until it has taken the locks. It
waits for them rather than use `SKIP LOCKED` (a skipped shelf would leave
the draw short in silence) or `NOWAIT` (contention would become an error on
the movement path).

The two grains do not line up — a cost layer belongs to a product, an
anchor to a shelf — and an outflow is the one move where that mismatch lets
two unrelated warehouses wait for each other.

## The rate: layer average, honestly named

Stock **value** is FIFO — layers leave first-in-first-out. The **rate**
(`get_current_rate_async`, `get_rates_batch_async`) is the average cost
of the layers still on hand: an indicative figure that steps when a
layer empties, **not** a true running average (AVCO). Source fields keep
the historical `avco` label; the arithmetic is what IAS 2 requires
disclosed, and it is disclosed here.

A rate exists only while the layers behind it agree on one currency, and
only while that currency is the organization's own — stock bought in one
foreign currency is refused like a mixed batch, never handed out as a
bare number every reader would take for the house's money.

And a rate averages only the layers that carry a cost. An `unknown` layer
holds 0.00 where nobody named a price; averaged in, it handed the next
priceless receipt a zero to borrow as the organization's own rate.

## Work in progress

A started production run takes its ingredients off the layers at once and puts
nothing back until it finishes. The stock value would drop by what they cost
and return on the day the run ends. A feature that holds such work registers
a reader (`register_work_in_progress_provider`, `app/core/work_in_progress.py`,
exported by the module SDK) that answers the value held at a moment; Core adds
it to the stock value (`stock_value_async`) and to the as-of valuation
(`StockAsOfReportDTO.work_in_progress_value`, included in `total_value`). The
amount belongs to no product row and no shelf, so a report narrowed to a
location or a search leaves it out.

## Stock on a date

`GET /stock-as-of` (`app/services/stock_as_of_service.py`) takes quantity and
value from one basis: **what a document posted counts from the day the document
is filed under** (its own date, else the day it was written — the day the
closed-period check reads), and anything else counts from the moment it was
recorded. A movement and its cost layer carry that day in `document_date`; a
module posting a document passes it to `core_api.stock.posting_scope_async`.

- A document entered later with an earlier date changes the figures of that
  day, in quantity and value together. A closed period is what keeps a past
  figure still.
- A correction or a reversal is a document of its own and counts from its own
  day; the days before it keep what the original said.
- A transfer moves goods between places on its day; the total does not change.
- The differences of a stock count count from the moment the count is closed:
  the count moves the stock itself, and its adjustment in the register posts
  nothing.
- Production, picking for a recipe and a number edited by hand have no document
  behind them and count from the moment they were recorded.
- A document dated before the first entry moves the day the ledger can answer
  from back with it.
- An issue dated before the goods arrived shows that day below zero. It is not
  clamped; the row states no value and is counted among those without one.

The value replays the FIFO draw over the layers dated up to the day. An outgoing
layer that took goods back from a named receipt says which
(`drawn_from_line_id`, `drawn_from_layer_id`), and the replay takes them from
that receipt first, as the live drain did. The replay orders receipts by their
day, while an outflow already posted keeps what it cost: after a receipt is
entered late with an earlier date and another price, the report can value the
remaining goods differently from the stock list.

## The statement of a period

`GET /stock-value-movement` (`app/api/stock_as_of.py`, the layers read in
`layer_movements_async`) says what the stock was worth when a period opened,
what moved it, and what it was worth when it closed. The two ends are the
stock-on-a-date report itself, asked for the evening before the first day and
for the last — the closing is that report's figure, not a second
implementation. A bare date is a whole day on the organization's calendar
(`core_api.organizations.timezone_async`): the evening before the first day
and the end of the last are cut at the organization's midnight, not at
midnight UTC. Without `date_from` the period opens on the first day of the
month of `date_to`, or on the day after the ledger's first movement when that
is later. The lines between them come from the layers dated inside the
period, cut with the same expression as the report (`layer_dated_at`): inflows
split by `internal`, outflows by `reason` (used, disposed) and by whether a
document line stands behind them (dispatched), everything else last.
Each line is signed as it changes the value, so opening plus every line is the
closing. The ends replay the FIFO draw while the lines read the layers as
posted, so they can differ by a cost added after a receipt or a rounding cent;
that difference is the `other_changes` line, and the change in the value of
production runs under way is `work_in_progress_change`. A count's surpluses
carry the same `internal` mark a hand-set number does, so they appear as
internal receipts, and shortages as other issues. The statement is nothing but
value, so it follows the stats
module's `show_inventory_value` switch like the other stock-value surfaces: the
screen says the value is hidden and the spreadsheet is refused
(`STOCK_VALUE_HIDDEN`).

## A cost added after the receipt

A cost that is only known after goods were received — the corks and labour of a
production run whose bottles went on the shelf before the run closed — is put on
the receipt's layer with `core_api.valuation.add_value_to_layer_async`. *amount*
is for the whole receipt; the units already drained left at the cost they had,
so only the units still on the layer carry their share. A negative *amount* is a
cost found lower — a production run that turned out to use less than its
portions were booked at: the units still on the layer give up their share, never
more than they carry, and the call answers what it took off as a negative
figure. A layer takes such a cost once (a second call places nothing), and a
layer nobody priced (`unknown`) that takes one has a `stated` cost from then on.
A receipt that will be given its cost this way is posted with
`unpriced_stays_unknown` on `record_receipt_async`: with no price it is
`unknown` instead of taking the rate of the product's older stock, which the
added cost would otherwise sit on top of.

The layer reads what it is worth now, which is what the stock value, the
rates and the next drain need. A report about an earlier instant must not read
a cost that was not yet known, so the write also keeps `revalued_at` and what
the layer read just before (`unit_cost_before`, `cost_basis_before`); the as-of
valuation takes those for an instant before `revalued_at`. The report about an
instant therefore says the same on the day it is asked and in a month: the added
cost belongs to the day it became known, not to the day the goods came in. The
journal says what was added on the product (`cost_added`, negative when value
was taken off).

## Cost basis

### Estimates share one price policy

`core_api.valuation.estimate_unit_cost_async` batches indicative costs for
recipes and production planning. It prefers the organization's priced-layer
average, including a stated zero; without a rate it asks the registered
supplier-price provider, then reports unknown. The result carries `unit_cost`,
`currency` and `source` (`layers`, `supplier`, `unknown`). Existing HTTP source
fields keep `avco` for the layer estimate and `none` for unknown.

The `purchase_orders` module registers the provider at import. Its batch query
uses current offers in the organization's currency and converts them to the
product's stock unit before comparing prices. Incompatible units and foreign
currency are not bare rates. With the module absent or disabled, no supplier
fallback applies. Core imports no feature module to do this.

A record's `purchase_price` is not read as a valuation rate: prices belong to
receipt layers. Correcting it on a record moves that record's open receipt
layers by the price difference (`restate_open_layers_for_price_change_async`,
dated from now through `revalued_at`), keeping any freight or added cost
already on them, so stock on hand, stock value and every estimate that reads
the layers follow the correction; another record of the same product keeps its
own layers and value, and what already left stock keeps its cost. Receipts
carry their record's id, a layer older than that is claimed by the record when
the product has no other, or up to the quantity the record holds when their
prices match. A partial transfer or an opened package splits the open layers
between the two records, so each moves only its own share, and clearing the
price restates nothing. A manually entered recipe ingredient price remains that
module's final fallback, outside the shared product policy.
Three reports are estimates from it, and say so: the stock value per category
on the dashboard (`get_stats_by_category_async`,
`app/services/analytics/dashboard.py`), the spend per category in the cost
report (`_compute_category_costs_async`,
`app/services/analytics/cost.py`) and the top cost-driver categories of the
spending forecast (`_get_top_cost_drivers_async`,
`app/services/analytics/forecast.py`). All three multiply each record's
purchase price by a quantity: the dashboard by what the record holds now, the
two spend reports by what was bought (the quantity a purchased record was born
with, plus what receipts, upward receipt corrections, rescans and a module's
declared purchases added to records in the period; customer returns and
quantities edited by hand are left out, and a downward receipt correction
takes nothing off, as it takes nothing off the total spent). They mark their
rows `value_source: purchase_price` and count the records that carry none
(`unpriced_count`). A category belongs to the record, while a layer knows only
the product, so the layers have no figure per category to give; none of the
reports is read back into the cost history. A purchase is recognised by the
history rows of a hand entry, an import, a scan, an agent's add and a warehouse
receipt; a module declares an inflow of its own a purchase by passing
`purchase: true` in the record history it writes through Core, and the spend
reports count it. Opening a unit, using part of it, moving it, discarding it
or using it up leaves that figure alone; the purchase was the spend.

Every layer of a customer's return is `internal`, so none of it counts as
spent: the lines that reverse an outflow, lines added to the return by hand and
later corrections of the return alike. A quantity raised by hand or by a count
posts an `internal` layer too — a correction of the shelf, not goods bought —
so the total spent, the monthly trend and the spending forecast leave it out.
The one raise by number that is spending is a module's declared purchase:
`core_api.items.update_quantity_async` with `purchase: true` in
`history_changes` posts a layer that is not `internal`.
Completed production still costs its consumed FIFO layers; estimates never
write accounting cost history.

| `cost_basis` | Meaning |
|---|---|
| `stated` | Somebody named the price (invoice, priced document line). |
| `average` | Nobody named it; the organization's current rate was used. |
| `unknown` | Nobody named it and there was no rate. The quantity is real; the value is not known and must not be read as zero. An outflow the layers could not fully cover, one whose layers disagree on a currency, or one that drained `unknown` layers, is marked this way too. |
| `fifo` | An outflow, valued at what the layers it actually consumed cost. Outflows written before this column existed were posted at the average of the layers on hand, and are marked `stated` with the rest of the older history (the migration that added the column did not tell them apart). |

An unpriced inflow is **posted, not skipped** — a receipt is a receipt
whether or not somebody typed a price. Posting it at zero diluted the
average; posting nothing broke the equality between the shelf and the
sum of the layers.

**Whether a layer carries a cost is one question with one answer:**
`StockValuationLayer.carries_a_cost`, a hybrid that reads the same in a
`WHERE` and on a loaded row. Every rate, the list footer, the drain and
the reports asking whether an outflow was priced ask it there. Readers
used to decide it one by one, and the one that did not ask — the rate a
priceless receipt borrows — turned stock nobody priced into stock that
cost 0.00.

## Value per product, quantity per lot

Quantities go down to the lot: a count, a pick and a dispatch all know
which batch they touched. **Value does not.** `StockValuationLayer` has
no `lot_id`, so a correction on batch B can take cost off the layer batch
A arrived on.

This is deliberate, and it is the default in the systems our users arrive
from — Odoo and ERPNext both track quantity per lot and value per
product; batch-specific valuation is an SAP-class option. IAS 2 requires
specific identification only for inventories that are **not** ordinarily
interchangeable, and batches of one product usually are. Splitting the
layers per lot would multiply them, and every rate query, every report
and every reconciliation with them, for an answer almost nobody needs.

**The condition for revisiting it**: a real user for whom the gap is
felt — stock rotated FEFO by quantity while its value leaves FIFO, on
batches whose costs genuinely differ enough to matter. Until then the
rule stands, and this paragraph is the answer to "why does the batch
column not reach the cost history".

## Accounting requirements arrive with the module that owns them

A rule the Core enforces globally is a rule every installation pays for,
including the ones that never asked for accounting. So an accounting
requirement lives with the module that owns it and switches on with it.

The worked example is the **inventory period lock**. The model, the table
and the close/reopen workflow belong to the `warehouse` module; Core's
stock-mutating paths still have to honour it, but Core must never import a
feature module. The module therefore *registers* its guard at startup
(`app/core/period_guard.py`) and Core calls it through that registry. With
the module absent, the check is a no-op — there is no period to be closed,
so nothing is being skipped. Once the module has loaded, its guard applies to
every organization, whether or not that organization still has the module
enabled: a period already closed stays closed.

The same shape applies to anything else an accountant would recognise:
the requirement is a module's, the hook is the Core's, and the default
without the module is "this does not apply here" rather than "this passed".

**The consequence worth stating.** A module can move stock without ever
naming a price — nothing forces one. Those arrivals post `unknown` layers
(see above), and a report covering them has to say it does not know rather
than print a total that is short by an amount nobody can name. That is what
`window_is_valued_async` (`app/services/analytics/_outflow_value.py`) is for
and why the consumption and waste values are nullable in the API. A zero
where the honest answer is "no idea" is the failure this whole subsystem is
shaped to avoid.

## Reconciliation and coverage

The scheduled reconciliation (`app.services.reconciliation_job`, every
6h) measures two pairs, among them **cost layers vs the shelf** — a gap
means the quantities in the layers and on the shelf differ. An unpriced
arrival still has an `unknown` layer, so this comparison does not measure
how much stock has a known price. See [STOCK.md](STOCK.md).

## A cost that reached no product

A delivery cost can only be spread over the goods while the receipt is
unposted (`extra_costs_service`). Afterwards the layers are written and some
of the goods may be gone, so the cost is refused — and the refusal names the
alternative: a **cost variance** (`DocumentCostVariance`, owned by the
`warehouse` module; `cost_variance_service`).

A variance is a figure with a reason: amount, currency (the document's, or
refused — never converted), kind, reason and the day it belongs to. It is
**not part of any stock value**. No valuation report, layer or total reads the
`document_cost_variances` table, and there is no counter-account, double entry
or chart of accounts behind it; a system with a general ledger books the same
figure to a price-variance account, this one keeps the figure. It is listed
and summed per currency at `GET /warehouse/cost-variances`, and per document
in the extra-costs view. The day it belongs to asks the period guard first,
when it is recorded and when it is removed, so a cost cannot be dated in a
closed month. Recording or removing one writes a cost change on the receipt
in the audit log, with that day. The test that pins the promise adds a
variance and asserts the stock-on-a-date report is identical before and
after.
