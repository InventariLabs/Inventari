# Gallery

Screens of the running application at twice the usual pixel density, from the
same two places as the [README's](../README.md#what-it-looks-like):

- **The warehouse** — Larkspur Trading Co., a fine-food wholesaler in
  Melbourne, set up through the onboarding wizard and a morning of its work
  entered through the application's own API. The application stamps each
  entry with the moment it was made; the morning was entered in one sitting,
  so the stamps were afterwards moved, in order, onto the hours between 07:44
  and 10:37. Nothing else was changed outside the application.
- **Sales, the order link, equipment, rentals, the kitchen, production and
  stock takes** — the demo seed, rebuilt with `make demo-reset` (see
  [DEMO.md](DEMO.md)) and shown as the
  [public demo](https://demo.inventari.app) shows it to every visitor, signed
  in as its administrator, with nothing edited beyond its notifications being
  marked as read. On the customer's order page two quantities, a day and a note
  were typed in and not sent.

The README shows the warehouse at work — the Start screen with its to-do list,
picking, a shipped delivery, occupancy, labels, statistics and the phone — two
orders from customers, one screen each of equipment, a recipe and a production
batch, and the module store; this page shows more, module by module.

These screens belong to applications built as Inventari modules. Kitchen,
equipment and production show different workflows using the shared core.
The warehouse shows the depth a module can reach, from receiving goods to
picking, packing and shipping them.

[Build your own application on Inventari](../README.md#build-on-inventari).

## Getting started

![The launcher: "Welcome, Olivia", the profile Equipment & Warehouse, and the wholesaler's modules grouped into essentials — inventory with one thing needing attention and the warehouse with five things to do today — and business: equipment tracking, approvals, purchase orders and partners, above settings, a Take an order tile and Browse Modules](images/launcher.webp)

**The launcher** — where signing in opens, unless the organization has
narrowed itself to a single module or you were sent to the sign-in page from
another address: the modules this organization has switched on, and what is
waiting in each.

## Warehouse

The Warehouse module owns the documents, sessions and packages shown here.
It uses Core for shared inventory operations and exposes public extension
points for a module with rules of its own, such as
[Lot certificates](../examples/lot_certificates/README.md).

![The documents list: two receipts from Highland Roasters and Olivar Groves and five deliveries to cafés, delis and grocers, each with its number, status, date, partner, location, the customer's order or the supplier's invoice or delivery note, its value and its lines; the two orders Priya Nair is picking show her name and their progress](images/documents.webp)

**Documents** — every receipt and delivery as a numbered document, with where
each one stands.

![Goods receipt IN/2026/001 from Highland Roasters, completed: created at 07:44 and completed at 08:01 by Sam Okafor against the supplier's reference HR-20931; its three coffees, each with its quantity, price, batch and expiry date and the shelf it was put away on](images/receipt.webp)

**A receipt** — who received what, into which batch and onto which shelf.

![The Packing step of delivery OUT/2026/001 to Harbour Street Deli, under a notice that the picking scan is finished and no stock is booked yet: everything picked is packed — the tomatoes and the spaghetti in package P1 weighing 25.8 kg, the olive oil in P2 weighing 5.1 kg — each with its packing slip and label, and below them the Shipping fields filled in with DHL and a tracking number above the Complete and post stock button](images/packing.webp)

**Packing** — the picked goods go into numbered packages, each with a slip and
a label carrying its code; the carrier and tracking number ride the
completion. The README shows a picking session, the step before this one, and
this delivery shipped, the step after it, and the
[user guide](USER_GUIDE.md#1010-from-pick-to-parcel) walks the whole path.

## Inventory

![The product list of the wholesaler, 19 positions, newest first: balsamic vinegar, two olive oils, three coffees and a loose-leaf tea, each with its brand, barcode, code and category, the shelf it is on, its quantity and its expiry date](images/products.webp)

**Products** — what is in stock, where and until when.

## Purchase orders

![Purchase order PO/2026/001 to Ortolana Imports, confirmed: the order details and its notes, the status so far, and four lines of pasta, passata, rice and chocolate with their quantity, their unit price with the unit — such as A$3.20 / pcs. — and their net, 10% tax and total in Australian dollars, none received yet](images/purchase-order.webp)

**A purchase order** — the order line by line, and how much of it has
arrived.

## Sales

The chapter of the [user guide](USER_GUIDE.md#16-sales) says how to do each of
these.

![The Start screen of Sales: one order to confirm, one late, none ready to hand over, one waiting for goods that have arrived and $7.00 owed; under it the to-do list with an order of two lines from Corner Deli to check and confirm and the goods that arrived for Rose Café, and the $7.00 Rose Café has to pay with a Record payment link](images/sales-start.webp)

**Start** — what waits for a person: orders to confirm, goods that arrived for
an order, and who owes what.

![Order ZK/2026/D001 for Rose Café, late and partly paid, with a button that reserves the goods that have arrived: 20 packs of almonds and 10 baking powders, five of each shipped, each line with its base price, its total and the buttons that find a source for the rest or order it from a supplier; below them $107.00 shipped, a $100.00 advance, $7.00 owed, and the shipped delivery OUT/2026/003](images/sales-order.webp)

**An order** — every line with its price, what has shipped and what is still to
go, and the money beside it.

![Order ZK/2026/D003 as Corner Deli sent it through their link, marked To confirm, with the Refuse and Confirm and reserve buttons and a note that no e-mail can reach this customer: 8 packs of almonds and 2 kg of bananas, each with what the customer asked for, the quantity to confirm and how much is available, wanted on December 26, $148.00 in all, with nothing reserved yet](images/sales-incoming-order.webp)

**An order a customer sent** — what they asked for beside what you confirm and
what is there; it holds no goods until you say yes.

![The Prices screen showing the price list Cafés and delis: almonds at $11.50, baking powder at $8.19, bananas at $22.08 and broccoli at $4.97, each marked as coming from the list, with its cost and the profit as a percent of the price — 57.8% on almonds, −3.4% on broccoli — and above the table the folded price lists and the location orders ship from](images/sales-prices.webp)

**A price list** — what one group of customers pays, with the cost and the
profit on each product.

![Sales and margin for December 2026: $107.00 of sales before tax, $44.40 of cost, a margin of $62.60 or 58.5% and $7.00 owed by one customer; by product, almonds with a margin of 65.8% and baking powder with 48.3%, and by customer, Rose Café](images/sales-report.webp)

**Sales and margin** — a month's sales, what the goods cost and what is left,
per product and per customer.

## Order link

Each customer gets a private link to a page of their own, and orders there
without an account. The [user guide](USER_GUIDE.md#17-order-link) says how to
give one out and take it back.

![Village Shop's order page on a phone, from Larkspur Trading Co.: baking powder at $8.90, bananas at $24.00 a kilogram, broccoli and almonds, all available now, with 4 baking powders and 6 packs of almonds typed in and the value of each](images/order-link-page.webp)

**The customer's order page** — the products with this customer's prices, ready
to take quantities.

![The lower half of Village Shop's order page on a phone: the wanted day, Friday 12/25, with the earliest day named under it, a field for the customer's own order number, the note “Please ring at the back door”, and two lines worth $110.60 above the Send order button, with the note that nothing is reserved until the seller confirms](images/order-link-send.webp)

**Sending the order** — the day they want it, a note, the total and one button.

## Equipment

![The asset register sorted by warranty, soonest first, with the Import, Export and Add Asset buttons above it: 91 assets, each with its serial number, location, who holds it, its warranty — expired, expiring or active, with the date — and its status](images/equipment-assets.webp)

**Assets** — serials, locations, warranties and who signed for what.

![The maintenance log of a UPS: a battery self-test and runtime check by Northgate IT Distribution, its cost of $120.00 and the next inspection due a year later](images/equipment-maintenance.webp)

**Maintenance** — every inspection and repair, its cost and the date of the next one.

![An attestation campaign, "Autumn equipment check": six people asked to confirm the equipment they hold — one confirmed, one disputed with the note "The hinge on the lid is cracked and the screen flickers", four still to answer](images/equipment-attestation.webp)

**Attestation** — ask everyone who holds equipment to confirm they still have
it, and hear back about what is broken.

## Rentals

The Rentals module books equipment for a window, hands it out and takes it
back. The demo seed keeps a loan that is late, a pickup and a return for the
day, a loan that came back last week, a unit in service and a kit whose
borrower has no account, so the module's first screen carries every state it
names.

![The Rentals Today tab for 23 December 2026: one thing to hand out, one to take back and one loan late; the late APC Smart-UPS 3000VA with James Walker and its Extend and Take back buttons, an APC reserved for Riverside Primary School to hand out, another due back from Green Garden Foundation, and in service a Cisco Catalyst 9200L until 27 December and a Dell PowerEdge R750 in repair with no return date](images/rentals-today.webp)

**Today** — the loans that are late, what is to be handed out and taken back
today, and what is in service.

![The Rentals calendar for 21 December 2026 to 3 January 2027, every category: the legend of reserved, handed out, late, returned, service block, maintenance and buffer time; an APC Smart-UPS 3000VA reserved for Riverside Primary School, one handed out to Green Garden Foundation and one late with James Walker, each with its buffer time; then the Cisco Catalyst 9200L with an any unit booking and a unit booking for James Walker and a service block reading returned damaged — display replaced, and the free Cisco Meraki and Dell Latitude units](images/rentals-calendar.webp)

**The calendar** — two weeks on one grid, one row per unit, grouped by model;
reserved, handed-out and late time beside service blocks and buffer hours.

![The booking of James Walker for an APC Smart-UPS 3000VA, 1 day 5 hours late: the Return form with the unit ticked and Working — back in circulation, Damaged — into repair, no date and Needs service — until the date given, a note field and Confirm the return; on the right the borrower, the period 20–22 December, the late loan note and the history from hand-out to booking](images/rentals-booking.webp)

**A booking** — who has what and when, its line, and the return form that
records each unit's condition.

![The New booking page: pickup Wednesday 30 December and return 1 January over a strip of days with 1 day, Weekend, Week and Other dates; tiles of equipment saying how many are available, the chosen Cisco Meraki MR46 with its price and the quantity stepper at 2; beside them the client Harper Catering, the bill with its total and deposit, the note and the Book button with the amount](images/rentals-new-booking.webp)

**New booking** — the period first, then the equipment taken from tiles of
models and kits, with the bill beside it.

![The client field of the new booking page with Harbour Street Deli typed and no client found: the New client button under the search, beside the equipment tiles with one Cisco Meraki MR46 chosen](images/rentals-new-partner.webp)

**A new borrower** — the client field searches the directory and, when the
name is not there yet, adds the client without leaving the page.

![The Hand out screen of the Riverside Primary School booking: the banner APC Smart-UPS 3000VA · SN-100083 scanned, the scan field, To hand out · 1 of 1 with the unit marked specific unit · ready, and Confirm the hand-out now enabled](images/rentals-hand-out.webp)

**Hand out** — scan each unit, or choose it; the button confirms only when
every line is covered.

![The Kits tab with its one kit, Loan kit: its code KIT-661313A3, its two members, both Cisco Catalyst 9200L, the note that the two units are handed out together with one scan, 2 members, and the New kit button](images/rentals-kits.webp)

**Kits** — named sets of units and models, booked as one line and taken out
with one scan of the kit's code.

## Kitchen

![The recipe list, nine recipes: the first three with their photographs, servings, cooking time and how many of their ingredients are on the shelf](images/recipes.webp)

**Recipes** — each card counts the ingredients on the shelf; **I can cook**
lists the recipes that are ready to cook and those nearly there.

![This week's meal plan: breakfast and dinner over seven days, the meal still to cook, from today on, marked Cook Now, and under the week each day's carbohydrates, protein, fat and calories for one serving of each planned meal, with a note on the days whose ingredients have nutrition data only in part](images/meal-plan.webp)

**Meal planner** — a week of meals cooked from stock, with what each day adds
up to.

## Production

![The production plan for December in its Month view, with the Week and Month buttons: one batch of plum butter in progress since the 21st, batches of 8, 12 and 10 kg planned for the 24th, 25th and 26th and marked Covered, and a batch of 12 kg on the 28th marked Partly covered, above the list of what the planned batches need — 13.23 kg of sugar against 10.07 kg in stock, 3.16 kg missing — with the Order what is missing button](images/production-plan.webp)

**Production plan** — the planned batches by day, each saying whether the shelf
and the batches before it cover it, and everything they need in one list, with a
button that orders what is missing.

![The list of batches as cards, under the Recipes, Batches, Plan and Settings tabs and with a button that starts a new one: three planned batches of plum butter covered and one partly covered, one batch in progress with $79.47 of ingredients taken so far under the label number DAMSON-A, and one completed batch with 11.4 kg made, its cost of $95.36 and a margin of $109.84](images/production-runs.webp)

**Batches** — what is planned, what is under way, what was made, what
it cost and what it was worth.

![A batch in progress: 10 kg of plum butter started on 21 December with an ingredient cost of $79.47, the buttons Cancel batch, Finish batch and Duplicate, two of its four steps ticked with the day each was done, the first 4 kg already on a shelf under the label number DAMSON-A, and the damson plums, sugar and cinnamon it took at their FIFO cost](images/production-run-in-progress.webp)

**A batch in progress** — the ingredients are off the shelves, the steps are
ticked with their days and the output comes in portions, each under a label number of its
own.

![A finished batch: 11.4 kg of plum butter made from a 12 kg plan, a total cost of $95.36 and a margin of $109.84, the buttons Undo finish, Especially good batch, Make again like this and Duplicate, and the label number 20261223-1 with the day it was made, its expiry date and the buttons Print batch labels, Batch record and Hold](images/production-run.webp)

**A finished batch** — its label number, with the labels, the batch record and a hold one
click away.

![The Batch labels dialog of the plum butter batch with Ingredients and allergens ticked: the ingredient list and may contain nuts under the name, the label number in bars, the day it was made and the best-before date](images/production-batch-labels.webp)

**Batch labels** — one label per unit made, or one to start from where the
output is a weight or a volume, with the ingredient list and the allergens when
the label is large enough for them.

![The batch record of the plum butter batch PR/2026/0001: the batch, the day it was made, planned and made quantity, each ingredient with the quantity taken and its cost, the costs, who planned and who closed the batch and the notes](images/production-batch-record.webp)

**Batch record** — one page for the batch, to print on A4 or read on a phone.

![The Label tab of the plum butter recipe: the ingredients, heaviest first; no allergen named by an ingredient's card; may contain nuts, declared on the product; and the nutrition declaration per 100 g — 956 kJ / 228 kcal, 0.7 g fat, 57 g carbohydrate, 53.3 g sugars, 1.6 g protein](images/production-bom-label.webp)

**The label of a recipe** — the ingredient list, the allergens and the nutrition
declaration, computed from the ingredients' cards.

![The cost of a plum butter recipe: $7.95 a unit against a sale price of $18.00, a margin of $10.05, and each ingredient's share of the cost](images/production-recipe-cost.webp)

**Recipe cost** — the cost of a unit from the prices of its ingredients,
against its sale price.

## Stock takes

![The report of the stock take "Dry Goods count": five items matched, one over and two under, each difference with its reason — damaged, an earlier count was wrong, found in another place](images/stock-take-report.webp)

**Stock take report** — the shelf against the system, and why each difference
happened.

## On a phone

![The wholesaler's documents on a phone: each with its number, status, date, partner, location and value, the orders being picked with their progress, above the warehouse's bottom bar of Start, Document, History and More](images/mobile-documents.webp)

**Warehouse** — the same list, laid out for a phone.
