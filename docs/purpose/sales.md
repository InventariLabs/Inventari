# Sales

## Job
"Take an order from a customer, hold the goods for it, ship it in as many parts as it takes,
and show what the customer owes now."

## Whose job
The person at the desk writes offers and orders, confirms them and records payments; whoever
packs ships through the warehouse; a manager sets prices, price lists and the dispatch place,
and is the one who sees what the goods cost and what a sale earns.

## Inside the boundary
Offers and orders with their lines, stock and non-stock; the price of a line, taken once and
kept with where it came from (the customer's own price, the customer's price list, the base
price); confirming, which holds the goods through a WZ; promising what is short from a planned
production run or a purchase order, planning a run for it, and the urgent mark that decides who
is served first when goods arrive; the state of an order, read from its
lines and its WZs; payments as records, marking an order paid in one press, and what is owed now; the data an invoicing program
needs, as a copy and as a CSV; a PDF confirmation and sending it; an import of orders from a
sheet; the partner's Sales tab; the start screen and what waits for a person; the sales and
margin report of a period, per product and per customer, for those who may see margin; and
settling with a partner who sells on commission, as an order shipped from their place;
goods sent back, recorded against the order they left on; standing orders, written for a
customer on their days; the shelf life a customer asks to have left on what they get; and
ordering a short line from a supplier.

## Outside the boundary
**Stock and its documents.** The warehouse owns the reservation, the WZ, the numbering and
the money of a line; sales asks it through `warehouse_api` and never writes its tables.
**Invoices and tax filings** are made in the customer's own program; sales hands over the
data and keeps the invoice's number. **Receiving a return** is the warehouse's work: sales
asks for the return and reads it back. **A page where the customer orders for themselves**
and **a link back from a WZ to its order** are later steps.

## Own concepts / Borrowed
**Own:** order, offer, order line, payment, base price, price list, customer price, a
customer's terms, promise, standing order. **Borrowed:** the partner and the product (CoreAPI); the document,
the reservation and the amounts of a line (`warehouse_api`); planned runs (`maker_api`) and
purchase order lines (`purchase_orders_api`), both optional.

## Deliberately not done
- **No stored shipping state.** An order is partly shipped, shipped or late because its lines
  and WZs say so; no job can leave it disagreeing with the warehouse.
- **No overpayment from an advance.** Paying before shipping is an advance; "owed now" never
  goes below zero, and a balance to return appears only once the order is closed or cancelled.
- **A promise holds no stock.** Only a WZ does; a promise says which arriving goods an order
  gets, and never takes what another order's WZ holds.
- **No margin on an unknown cost.** Goods shipped with no known cost, or a cost in other
  money than the organization's, count in sales and are shown apart; services and fees never
  raise the margin.
- **No order for a day that was missed.** A standing order whose days passed unwritten
  writes the latest one only, so a customer is not sent the same goods twice over.
- **Nothing undated for a customer who asks for shelf life.** A record with no expiry date
  cannot show that it meets the minimum.
- **No cost kept on the order.** The report reads what the dispatch posted
  (`core_api.valuation.get_document_line_costs_async`).
- **No upsert on a first save.** A first save of a price or a customer's terms is a plain
  insert; a change names the version it read and a stale one is refused.

## Switched off
The warehouse must stay on: an order has nothing to hold goods with without it. With sales
switched off, the warehouse keeps working as before and nothing in it depends on this module's
tables; the orders and prices are kept and come back when it is switched on again. With
production or purchase orders off, their runs and deliveries are not offered to a short line.
