# Order link

## Job
"Let a customer order from me without phoning or writing, at their own prices, and let me say
yes before anything is promised."

## Whose job
A manager gives a customer a link, sends it again, replaces it or switches it off, and sets
which days may be asked for. The customer, with no account, orders from the page behind the
link. Whoever confirms sales orders answers the order in Sales.

## Inside the boundary
One private link per customer and its history; the page without an account behind it: the
customer's offer and prices, the wanted day, sending an order once, the customer's own orders
each saying "Paid" once Sales has it as paid in full and not overpaid, their confirmation and packing slips as
files, and taking back a waiting one; the earliest day an order may want; how availability is
shown, with the day goods on their way can cover an order; the link as a QR code on the printed
confirmation; telling the seller that an order arrived and the customer that it was received.

## Outside the boundary
**The order.** Sales prices it, keeps it waiting, confirms or refuses it and ships it; this
module asks through `sales_api` and writes nothing in its tables. **Prices and price lists**
are set in Sales. **Stock** belongs to the warehouse: the page reads what is free and
reserves nothing. **The customer's record and e-mail address** are the partner's.

## Own concepts / Borrowed
**Own:** link, the order's arrival through a link, the module's settings. **Borrowed:** the
partner and the product (CoreAPI); the order, offer and price (`sales_api`).

## Deliberately not done
- **No account and no password for the customer.** The link is the key; a seller who doubts
  who holds it replaces it.
- **No order confirms itself.** A waiting order reserves no stock until a person says yes.
- **No price from the page.** The server prices every line; what a browser sends is only
  products and quantities.
- **No link on a packing slip.** It travels with the parcel, and the link is the key.
- **One link per customer, not one per person** at the customer's company.
- **No payment on the page.** It takes no money and states no amount owed, due day or amount
  paid: the seller's records may lag behind the till, and a customer who has paid must not
  read that they still owe.

## Switched off
Every link stops answering, and the partner's tab and the module's screens are gone. Sales,
its orders and the orders that already came through a link stay as they are; links and their
history are kept and work again when the module is switched back on.
