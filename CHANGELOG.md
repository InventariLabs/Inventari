# Changelog

All notable changes to Inventari are documented in this file. Releases are
published as tags and [GitHub Releases](https://github.com/InventariLabs/Inventari/releases)
of the public repository; a release's notes are its section below.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
the project follows [Semantic Versioning](https://semver.org/). A version
heading carries the date it was cut. The history starts at 0.11.0, the first
public release: the versions before it were never published, so its section
says what the release does rather than what changed since them.

## Unreleased

### Added

- For a module: `@/modules/inventory/moduleApi` exports `useCountsAsFood`
  and, for many products at once, `useFoodRule`, which answer whether a product
  counts as food by the rule the product form asks an expiry date by;
  `core_api.items.filing_by_template_async` answers where each product's
  records are filed and stand; and a product's label facts, and the unchecked
  ingredients of a recipe's label, list in `used_in` the same for everything
  made from the product.
- `@/module-sdk` exports `typedDecimal`, which reads a number typed into a
  text box the way the reader's language writes it, and `readSessionJson` and
  `writeSessionJson`, which remember a value for the browser tab.
- Equipment has **Inspections**: plans that repeat every few months, for one
  asset or a whole category, a list of what is overdue and coming up, and a
  record of each inspection with its result, cost, performer, note and file.
  Several assets can be recorded from one visit. A failed inspection takes the
  asset **Out of Use**: it cannot be checked out or booked until a passing one
  is recorded. Administrators are reminded ahead of a date and when it is
  overdue.
- A shipment with Hermes links to the parcel's tracking page without any setup.
- Assistants: an account for an AI agent or an automation, with its own name,
  what it may do and its own keys, and no e-mail or password. With the API Keys
  module on, an administrator adds one under **Settings → General → People**,
  switches it off with one press, and history and the audit log name it, marked
  as an assistant. It can never be an administrator, approve or reject. What it
  may hold is a fixed list, so a permission a module brings is closed to it
  until listed.
- An assistant prepares a goods receipt from a supplier's delivery note or
  invoice, through the new MCP tool `prepare_receipt`, and a person decides
  about it. The document page says who prepared it and takes one answer for
  the whole receipt: approve, correct, or reject with a reason, which the
  assistant can read back. A line it could not match to a product is marked
  for you, and the same supplier document prepared twice is one receipt. Where
  an approval workflow for documents is active, the receipt waits for its
  approver.
- The customer's page behind an Order link says from which day a product that
  is not in stock can come: the first planned batch or open purchase that
  nobody was promised yet. Without one it stays "on order". A confirmed line
  that waits for goods says when they are due.
- The customer downloads the order confirmation from their page once the order
  is confirmed, and a packing slip for each shipment sent out in packages. A
  note you wrote on the order stays off their copy of the confirmation.
- The printed order confirmation carries the customer's Order link as a QR
  code, so the paper leads back to their page. A packing slip never does,
  because it travels with the parcel. Whoever holds the confirmation can order
  in the customer's name. Another module adds its own block to the printout
  with `sales_api.register_confirmation_print_block`.
- The first setup of **Equipment & Warehouse** offers Sales and Order link. A
  module ticked there brings what it needs, and its row says so before you
  tick it: Order link also turns on Sales. A module that a ticked one needs
  stays on and names the one that needs it, so a new organization no longer
  starts with Purchase Orders on and Warehouse off.
- The public demo has a **Write to us** window, opened from the strip above
  every screen. It gives contact@inventari.app with a button that copies it,
  says what to write so that we can help, and opens your mail program; the app
  itself sends and stores nothing. The strip's two links to GitHub Discussions
  are now one.
- In a home organization a new order asks only for the customer, what and how
  many, at what price, for when, collected or delivered, and a note, in plain
  words. The rest is under **More details**, whose line names every value it
  holds, such as the customer's days to pay. The delivery address appears when
  you choose delivery, and an order that is collected is saved without one.
- A price typed on an order for a product that has none can be kept as the
  product's price with one button under the line. Only people who may set
  prices see it, and it never changes a price that exists.
- The search box finds an order by its number and by the customer's name.
- The installer names where to write when something is unclear or does not
  work, at the end of an installation and of an update.
- An order for goods made to order is finished in one step. **Made, hand over**
  shows what will be recorded as made and what goes out, then writes the
  receipt and the goods issue together. Only what is missing is added to what
  is on the shelf, and a product with a recipe is sent to production instead.
  The rest of the order is listed beside it, and is finished when the run is
  done.
- An order says what is left to pay on the whole of it. With 50 paid ahead on
  an order of 200 it says 150 before anything is handed over.
- At home, a product's card lists each pack with its amount, best-before date
  and place, marks the one to eat first and totals them. **Add pack** asks the
  amount, the date and an optional price.

### Changed

- **Mark as paid** on a sales order records everything still missing in one
  press, as a payment dated today, whether or not the goods have left. **Record
  a payment** stays for an advance or a part and no longer asks for the method;
  payments recorded with one still show it.
- The customer's page behind an Order link says **Paid** once your records have
  the order as paid in full, and otherwise says nothing about money beyond the
  order's value and its lines: no amount owed, due day, amount paid or balance
  to return.
- A product import says which stock it will overwrite. In **Overwrite** mode,
  still the default, a file that would change the quantity of anything already
  here lists the changes before it is imported: product, place, the number now
  and after. A row that leaves the quantity as it is is not listed.
- The logs name an import and its file. What an import added or changed reads
  **Import from** the file in the history, an overwritten quantity is a
  movement with the source **Import** instead of **Correction** alone, and the
  audit log gets one entry per import with its mode and counts. This covers
  product sheets, Grocy databases and equipment sheets. Earlier entries stay as
  they were. For a script reading the movements: such a row now carries
  `reference_type` `import` with `reason` `correction`.
- From a tablet up, the warehouse list **To do** lines up. Its rows stand in one
  frame with thin lines between them, everyone's name starts at the same place,
  and the step buttons share one width and are outlined. The person is chosen
  by pressing the name, which no longer has a frame or a label, and a draft's
  **Discard** stands where other rows name the person. An own task is ticked
  done with a round mark, so it is not mistaken for the box that selects a
  dispatch, and the bar for selected dispatches is inside the list. Where the
  window is too narrow for both, the day's activity moves below the list.
- A product opens the same way from the product list, from a place's contents
  and after a scan: as a card with its quantity, place, batch and date and its
  actions in words. The rows carry no action buttons any more. On a wide
  computer screen the card stays docked at the right and the list beside it
  stays usable: a click on another row swaps the card, and Escape or the close
  button closes it. On a narrower screen it opens as a sheet, and on a phone as
  a sheet from the bottom, with removing and adding first, then moving, the
  stock alert, editing, the product's page and deleting. A scanned product's
  barcode still lists every place it stands in and takes a new delivery there; a
  tap on one of them now opens its card over the list. In the list the codes
  are one quiet line under the name, and the name is a link, so a middle or
  Ctrl click opens the product's page in a new tab. Removing from a place's
  contents asks for the amount and the reason, and deleting from there takes
  the permission to delete products. The product's page offers the stock alert
  on a computer too. For a module: `DockedPanel` in `@/module-sdk` docks such
  a card beside its own list.
- On a phone, the start screens of the warehouse, Sales and Rentals look alike.
  The four warehouse actions are lower tiles, and the work is one list: what a
  task is, its date, number and line count, and one button that says the step.
  Discarding a draft and giving a task back are behind the row's three dots, a
  short place name opens to its whole path on a tap, and a link above the list
  appears while something waits for approval. Sales and Rentals show their
  counts in one strip, a late count red only above zero, and keep **New**
  beside the title with their other actions behind the three dots. Sales lists
  what is to do as rows that open the order, and Rentals draws only the
  sections that have something in them. The execution summary of a document is
  a strip too. Wider screens keep their layout.
- `POST /sales/orders` with `"delivery_address": null` saves the order without
  an address. Leaving the key out takes the customer's address.
- On a phone, an asset, a production recipe and a production batch read as rows
  instead of a card per field and per ingredient. An asset folds its empty
  fields behind one line and keeps purchase, warranty and value in one frame;
  what you unfold stays open when you come back from editing. A recipe lists
  each ingredient in less than half the height, and a tap on one opens its edit
  and remove. Its **Cost** tab shows unit cost and price side by side with the
  fixed costs and ingredients as rows, **Label** puts each subject in a frame,
  and **History** lists each run as a row that opens it. A batch is titled by
  its number, shows its cost and date side by side and lists what went into it
  right below; the ready part, stock changes, photos, notes and the produced
  item are one row each. Wider screens look as before.
- On a phone, a product, a stock batch, a partner, a rental booking, a sales
  order, a kitchen recipe and a shopping list read as rows too. The figures
  that matter stand side by side at the top: stock and value, the two dates of
  a booking, what an order costs and what is owed. Empty fields fold behind one
  line. An ingredient, an order line or an invoice is a row, and a tap opens
  its buttons; what a line still waits for stays in sight. On a return you tick
  a unit, and a tap on it sets its condition and note. An order's history is
  one row that opens. Wider screens look as before.
- On a phone, Order link moves between **Links** and **Settings** from the bar
  at the bottom, as other modules do, instead of a row of links above each
  page. The Rentals bar also holds **Kits**, which stood under **More**.
- On a phone, a row of tabs stays on one line. Where it does not fit, as on
  stock movements, the warehouse history and settings, and the document types
  of the register, it scrolls sideways with an arrow at the cut end. Those rows
  used to break onto several lines.
- On a phone, a settings screen names itself once, in the section picker under
  the top bar, instead of in the picker and again below it.
- CSV files you download for a spreadsheet open in columns where the interface
  language writes a decimal comma, such as German or Polish: semicolons between
  columns, a comma in numbers, and accented letters that read right. That is the
  document register and document list exports, the sales report, the stock take
  report, the audit log, the ingredient values and the equipment import
  template. In English they are written as before, and the invoice record's CSV,
  which a program reads, is the same in every language. A script that reads one
  of the others and sends such a language in `Accept-Language`, or none where
  `DEFAULT_LANGUAGE` is such a language, gets the new form. For a module:
  `rows_to_csv(..., for_reader=True)` writes it; without the argument nothing
  changes.
- `manage.py user create-admin` without `--lang` no longer pins a new account
  to English: while `DEFAULT_LANGUAGE` is `en`, the account takes the language
  of the browser that first signs in. `--lang en` keeps English, and any other
  `DEFAULT_LANGUAGE` is given to the account as before. Until that sign-in,
  `preferred_language` in the API's answers about the account is `null`.
- The other modules' screens follow the same order on a phone. A header is one
  row, with a three-dots menu and, on a list, the button that adds one. On a
  single record the step that is due stands in a bar at the bottom of the
  screen: **Confirm** or **Hand over** on a sales order, **Finish batch** on a
  production run, **Check out** or **Check in** on a piece of equipment,
  **Add 1** and **Remove 1** on a product, **Confirm** or **Receive delivery**
  on a purchase order, **Cook step by step** on a recipe. No action is gone:
  what is not in the bar is in the menu. Wider screens look as before.
- The buttons of the warehouse's screens have one order on a phone. A
  document's header is one row: its number, its status and a three-dots menu.
  The step that is due stands in a bar at the bottom of the screen, such as
  **Complete the issue** beside **Pack** once everything is picked, and it
  changes as the document moves on; a finished document has no bar, and the
  module's navigation stays there. The other actions are in the menu, and
  cancelling or deleting is last, in red. The lines come right after the
  details, and packing, notes and the status history after them. On the
  document list, the templates and the put-away rules the button that adds one
  stays beside the title. Wider screens keep their buttons. For a module:
  `PageActions` and `ActionBar` in `@/module-sdk` give its screens the same
  header and bar, and `actions` still takes any element.
- **Occupancy** in the warehouse shows one level at a time on a phone. It
  starts with the top-level locations; tap one to see the locations inside it
  and what stands directly on it, and tap a shelf for its products and its
  limits. The link above the name and the phone's back button both go one
  level up, and a reload stays where you were. A search or a filter lists the
  matching shelves of the whole warehouse, each with its path. Wider screens
  keep the tree and the map. A shelf without any limit no longer says that a
  part of it is not counted. For a module: a page's header takes `parent`, a
  link naming the screen one level up.
- On a phone, counting stock, sales prices, the meal plan and the reorder rules
  are rows, and only the one you tap opens.
  - Counting shows progress in one line and the search beside the camera. Only
    the product being counted has its field open; **Save** opens the next
    uncounted one with the cursor in its field, and a difference is visible on
    the row. The place filter, adding a product and cancelling are in the `⋯`
    menu, finishing is the button at the bottom. An amount that was not saved
    is still there when the browser reloads the page. **Count a place** lists
    its places the same way.
  - Prices have the price field at the end of each product's row. Tax and where
    the price comes from open with a tap on the name, a refused price says why
    on its row, and the line above the rows names the price list shown. The
    place orders ship from is in the `⋯` menu.
  - The meal plan is a frame per day with a row per meal, and it opens on today.
    A tap on a dish shows cooking, removing and moving it.
  - A reorder rule shows its minimum and maximum on the row, and the rest with
    a tap.
- On a phone the product list and the document list start higher and show about
  three times as many records. The header is one row, and every filter and the
  sorting are in one sheet, opened by the button at the end of the search field,
  which shows how many filters are on. Records are rows in one frame: a product
  has its quantity, a document its amount, its status and its menu. A product's
  code and menu are no longer on its row, and search still finds the code. The
  note about hidden products is now a short count
  beside the number of records; tap it for the explanation. On the document
  list, selecting and opening stock are under the three dots. For a module:
  `PhoneListTop`, `PhoneList`, `PhoneListRow` and `Switch` in `@/module-sdk`
  draw its lists the same way.
- On a phone, partners, equipment and production have the same list as products
  and documents: one search with the filters and the order behind the button at
  its end, the number of records above them, and rows in one frame, so six or
  more fit where two or three cards did. This covers partners, production
  recipes and batches, and in Equipment Tracking the assets, places,
  categories, your own equipment, attestations, templates and models. A tap
  opens the record. Edit, delete and the like are behind the three dots of a
  row or on the record's page. **Select** for several assets, and import and
  export, are behind the three dots at the top. `@/module-sdk` exports
  `ActionMenu`, the menu a row carries.
- On a phone, a long name in a list row wraps whole instead of ending in an
  ellipsis after two lines, so similar names can be told apart. Products and
  documents included, and rows that open in place, as in counting and prices.
- The button that takes stock off has a plain minus, on a phone and on a
  computer. The minus in a circle read as "not allowed" or "delete".
- On an iPhone the top bar, the bar at the bottom, sheets and full screens
  such as the camera and cooking mode keep clear of the status bar, the notch
  and the home indicator, also when the phone is held sideways.
- On an iPhone or an iPad, touching a field no longer zooms the page in and
  leaves it there: the text you type is a little larger on a phone and on a
  touch screen, while the hint in an empty field keeps its size. You can still
  zoom with two fingers.
- A row, a card or a button no longer stays highlighted after a tap on a phone
  or a tablet. The buttons that a mouse uncovers, such as the one that removes
  a line, a member or a notification, are always visible on a touch screen.
- Full screens and tall forms on a phone take the height the browser leaves
  free, so its address bar no longer covers a form's buttons. Pulling down in
  an open sheet does not move the page behind it or reload it. The phone's
  status bar has the colour of the top bar, in the dark theme too, and the
  keyboard for an amount shows digits. For a module: its fields and its
  `hover:` classes follow without a change. A control that a hover brings back
  is hidden with `hoverable:md:opacity-0` instead of `md:opacity-0`, or a
  tablet never shows it.
- An attached file opens from its name on an asset's card, by touch and by
  keyboard. Only a file the browser cannot show, such as a spreadsheet,
  says **Download**, and the download arrow beside images and PDF files is
  gone. The files of a production batch, on its page and on its batch
  record, and a product's file field follow the same rule, and the
  product's page links the file where it printed its address. Save a PDF or
  a picture from the tab it opens in. For a module: `AttachmentLink` in
  `@/module-sdk` is that link.
- At home, the product list has one row per product instead of one per pack.
- At home, the product forms ask what a person knows about a thing; brand,
  codes, alerts, stock-rotation and category fields wait under **More
  details**, and a new product's price is the price of the whole amount.
- New home organizations issue food that expires first.
- The explanation of FIFO and FEFO opens from a "?" beside the question. For a
  module: `HelpField` in `@/module-sdk` is a labelled field with that "?".

### Fixed

- A thing that is not food is no longer asked about food. The product form
  showed **Shelf life** on a printer, and a screw used in the recipe of a shelf
  got **On the label** with *Allergens not checked yet*. Both now follow the
  category and the location, as the expiry date does, as do the nutrition boxes
  of the form. Shelf life stays where a product already has one of its numbers.
  The label box stays on food, on everything that goes into food through any
  recipe, such as the box of a cake, and on a card already answered. The
  **Label** tab of a recipe no longer names an ingredient without that box as
  not checked, nor says that no ingredient's card names an allergen.
- A rented unit taken back on the Equipment screen, or retired there, is now
  returned on its booking too. The booking no longer stays handed out with
  nothing to close it, and one already stuck that way is finished by taking the
  unit back in Rentals.
- An asset with no stock left (issued out, scrapped, consumed) can no longer be
  checked out, booked or put in a kit. The equipment register shows it as
  **Gone**, with what happened to it, until its stock is back, and the fleet
  valuation no longer counts it.
- The customer's order page no longer warns that not everything comes at once
  about a product with none in stock, which is made to order. The warning stays
  where some is in stock and more is asked for.
- The first location's setup keeps the cursor in the name field on a slow
  connection. It was lost when the screen went full size, so the first letters
  typed went nowhere.
- **Add as a new product** on a line of a goods receipt scrolls the form to the
  panel it opens, whose button could start hidden below the edge of the form.
  Closing the form while that panel is open asks before it discards what the
  panel holds.
- **Late** in the filter on the Sales start screen lists every order its tile
  counts, also one whose next step is something else, such as goods that have
  arrived or a changed delivery. The note about confirming customers' orders
  shows only while such an order is listed.
- In a language that writes a decimal comma, a new sales order in another
  currency accepts a rate typed as *4,30* instead of refusing it as not a
  number.
- On a phone, the create button beside a page's title no longer flickers
  between its words and its icon alone. It happened where the two only just
  did not fit, as on **Document templates** at 390 px with reduced motion on.
- The column headings of the offer on the customer's Order link page no longer
  break inside a word, such as *Disponibilidade* on a wide screen or
  *Verfügbarkeit* on a narrower one.
- Sales takes goods from the place orders ship from **and every place under
  it**, as a warehouse delivery does. A warehouse or a zone whose goods
  stand on its shelves no longer reserves nothing when chosen. Receiving and quarantine
  areas under the chosen place are left out, and the delivery names the shelf
  of each line. A module can ask for the same with `hold_on_records_shelf` on
  `warehouse_api.create_and_confirm_document_async`.
- Confirming a warehouse delivery whose source has shelves under it passes
  over stock too short-dated for a line that asks for a shelf life, such as a
  Sales delivery sent back to draft and confirmed again.
- On a computer, a list of 50 or more products no longer jumps while you
  scroll it. The table counted every row as equally tall; it now takes the
  height each row really has.
- The Portuguese name of the Order link module is *Pedidos por link*. The
  former *Encomendas por ligação* read in Brazil as orders taken by phone
  call; the module's screens, the customer's page, its refusal messages and
  its audit entries now say *link* and *pedido*.
- On a narrow phone, the Inventari wordmark in the top bar of the settings
  and other screens outside a module no longer runs into the search button.
  A subtitle that does not fit ends in an ellipsis.
- A DPD shipment of an organization outside Poland links to DPD Germany's
  tracking page instead of DPD Poland's, which does not find it. The country is
  the organization's; with none set the link stays DPD Poland's.
- In the CSV of the stock take report, the audit log and the document list, a
  name or note that starts with `=`, `+`, `-` or `@` is read as text and no
  longer run as a formula.
- The first setup opens in your browser's language after an installation from
  a terminal that names no language, as most servers' do. It opened in English,
  whatever language the sign-in page was in.
- A home installation without Tailscale no longer ends at a `.local` address no
  other device can open. When nothing on the computer announces the name to the
  home network, the installer says so and offers to install Avahi, which does;
  without a terminal it names the command.
- The installer and its `update` no longer end with *cannot open /dev/tty* when
  they run without a terminal, from a script or over `ssh` without `-t`.
- A file you download stays available until you save the next one. It used to
  be withdrawn right after the press, too early for a phone browser that asks
  first, such as Safari on an iPhone.
- For a module: one that `requires` a module marked `not_released` is kept off
  a production instance together with it.
- An order line no longer says how much will be reserved while it is not known
  where the goods ship from. It says how much is in stock and that the
  reservation depends on the place. `GET /sales/supply` names that place in
  `dispatch_location_id`, empty when there is none.
- In the demo, confirming the order a customer sent through their link reserves
  its goods and writes the delivery. The demo set no place to ship from, so
  confirming asked for one, and the first place offered reserved nothing.
- An id of another organization's place, unit, product, category, print template
  or AI connection is refused as an unknown one is. Sales settings and orders
  took such a dispatch place, products, records and recipes such a unit, and a
  production order, a document line, a document type's defaults and a label batch
  such a place. An equipment model took such a category, and an attestation such
  a place or category.
- A standing order writes no order for a customer who was deactivated; it wrote
  and confirmed one and reserved its goods. The day stays due, and **Standing
  orders that need you** on the Sales start screen says that the customer is
  inactive and how to go on. After you activate the customer, only the latest
  missed day is written. Production planning leaves an inactive customer's
  standing orders out.

## v0.15.0 - 2026-12-24

The fourth release under the two-week rhythm. The lead is selling. A new
module, Sales, takes customer orders and offers, holds the goods for them and
follows each one to its shipment and its payment, and with a second one, Order
link, a customer orders from a private page of their own without an account.
Around them, receiving reads the GS1 code on a supplier's label, cooking takes
the amounts really used and puts the leftovers away, and Inventari installs as
an app from the browser.

**For people using it**, an order is priced from the customer's own price or
price list, confirming it draws the goods through a WZ so that they cannot be
sold twice, and what is short can be promised from a production run or an open
purchase order. An order can also be drafted from a pasted message or a photo
of a list, and a report gives sales, cost and margin. A receipt line takes
several lots, each with its own expiry date. Cameras fill the screen on a
phone, a role that may not open a screen is told which permission it lacks,
labels have sizes for 24 mm tape, and Russian arrives as a community
translation. The fixes are many, in production, stock values, documents,
phones and the way each form ends: typed input survives more often, and
quantities, prices and dates agree from screen to screen.

**For instance administrators**, the update takes the same steps as before.
It runs 20 database migrations, moves Valkey to 9.1.5, and the request log now
says why a request was refused. Order link is the one part that opens
addresses to people without an account, and only where an organization
switches it on. The list of what to do on the way from 0.14.0 is below.

**For module authors**, a module can serve a page that opens without an
account, add its own panels and data to production's recipes and batches,
describe its events to the webhook catalog and use Sales through `sales_api`.
The core's services now raise domain errors instead of HTTP exceptions; the
list below says what to change.

### Upgrading from 0.14.0

Update as DEPLOYMENT.md's *Updating* says, or with `install.sh ... update` on
an installation that runs the published images. Seven changes break a client, a
module or a script, and each says what the affected party must do:

**Module authors, and instances that run a community module**

- **Errors from the core.** A module that catches `NotFoundException`,
  `ConflictException`, `ValidationException` or `HTTPException` around a
  `core_api` call catches `EntityNotFoundError` or `ServiceRejectionError`
  instead, and `LimitReachedError` for a spent AI budget. A plain
  `ValueError('…')` no longer shows its text to the user: raise
  `ServiceRejectionError`, `ConflictRejectionError` or a `ValueError` subclass
  of the module's own. All of these come from `app.core.module_sdk`.

**The REST API and its clients**

- **Write-offs.** A client or a module that creates a write-off sends
  `source_location_id`; it is now required.
- **The document register.** `GET /warehouse/register`, `/register/summary` and
  `/register/rows` without a `status` now include confirmed, cancelled and
  other unfinished documents. Send `status=COMPLETED` for the previous answer.
  `status=PENDING_APPROVAL` now returns the documents waiting for approval
  instead of being ignored.
- **Moves in the audit log.** `GET /audit-log` states each side of a move as
  `storage_location_id` and `storage_location_name` where it had `location`.
  Entries already written keep `location`, so a script reads both.
- **The product import.** `POST /items/import` without `on_label_match` now
  overwrites the records it matches; send `add` to keep adding new ones.
- **Item webhooks.** Quantities are strings with three decimal places, and
  `data.item` and `data.changes` no longer carry `organization_id`,
  `deleted_by` or `uom_id`. Read quantities as decimal strings and take the
  organization from the `organization_id` of the envelope.
- **Refusals.** A name, barcode, SKU or serial number that is already taken
  answers 409 where some routes answered 400, and so do deleting a location
  that still has items and a write refused by a closed inventory period, whose
  `code` is now always `PERIOD_CLOSED`. A client that branched on 400 for these
  accepts 409. `POST /warehouse/product-search/quick-create` answers 400 rather
  than 409 to a refusal that is not a conflict.

Not marked **Breaking**, but worth a look before you update:

- **Order link opens addresses to the internet** once an organization switches
  it on: the page at `/public/order` and the calls under
  `/public/order-link/`. Read DEPLOYMENT.md's *The order link* first. Sales and
  Order link are switched off until an organization switches them on.
- The names `sales` and `order_link` now belong to modules this release ships;
  rename a community module of either name before you update.
- Valkey moves from 9.1.3 to 9.1.5 and loads its data in place. Stay on the 9.1
  line: 9.2 writes data that 9.1 cannot read.
- The backend's `command` in `docker-compose.prod.yml` now runs gunicorn
  through `/bin/sh -c "exec …"`. An override file that replaces the command
  keeps the `exec`, so that Docker's stop signal reaches gunicorn.
- The update applies **20 database migrations**. The backend runs them when it
  starts, and `db upgrade` shows the result.
- A script that reads a CSV export of documents gets the type and status in
  words, in your language, where it got codes. The movement export gains the
  `API key` and `Note` columns.
- The over-receipt ceiling of the warehouse configuration reads 0 as no surplus
  at all. A 0 saved before the update, which meant no limit, is carried over as
  an empty field, which means the same.
- The equipment attestation endpoints moved to
  `/public/equipment/attestation/...`. Links already sent keep opening; a
  script that called the endpoints uses the new address.
- A module's build and checks are stricter: `ScanCameraPanel` no longer takes
  `pinned`, `arch lint` refuses a stock record's quantity assigned directly,
  ESLint refuses an import that climbs three or more levels, and a translation
  with only some of its language's plural forms is refused.

### Known issues

These are found and not fixed in this release.

- **Stock on date after a late receipt.** The report counts quantity by when a
  movement was posted and value by the date on the document. A receipt posted
  now with an earlier date therefore adds to the value of an earlier day but
  not to its quantity, and the two columns disagree for that day.
- **A role that may change products but not see locations** is still offered
  **Move** on the scanner, the product page and a place's sheet, which opens a
  form with a location field that the role cannot use.

### Added

#### For people using it

- A Sales module takes customer orders and offers and holds the goods for them
  through a WZ. An offer reserves nothing; confirming checks the customer's
  tax id, draws the stock from the dispatch place and creates and confirms the
  WZ, so what is promised cannot be sold twice. A WZ held by approvals shows
  as reserved and waiting for approval, and a line with nothing on the shelf
  waits, with "reserve what is there now" offered when the goods arrive. The
  price of a line is taken once and kept with where it came from: the
  customer's own price, then the customer's price list (a lower price from a
  quantity beats a percent rule), then the base price. Prices are net and
  lists show gross. Shipping follows the WZ, in parts if need be, and what has
  shipped stays put. Payments are records, an advance is not an overpayment, a
  refund is a negative payment, and "owed now" is the shipped value less
  payments. The invoice is made in your own program: each shipment leaves one
  frozen, versioned record to copy or download as CSV or JSON, and an
  automation tool can take it through the `sales.invoice_ready` webhook and an
  API key for invoicing, then report the invoice's number, link and id, or why
  it failed. A confirmation can be taken as a PDF and sent by e-mail, orders
  come in from a sheet and are answered once, and the partner's page has a
  Sales tab with "Order as last time", which also shows the goods left at a
  partner who sells on commission: type what remains and "Settle what sold"
  writes the order and its WZ at the partner's prices. A Sales and margin
  report, for those who may see margin, gives a period's sales, the cost of
  what was shipped, the margin and what is owed, per product and per customer,
  with CSV; goods whose cost is not known and services never raise the margin.
  The module needs the warehouse and Partners, the register its orders are
  addressed to, is switched off on its own and ships in the six maintained
  languages with demo data and a guide page.
- The Sales module drafts an order from a pasted e-mail or text message, or
  from a photo of a list, also a handwritten one. Each of the two has its own
  connection in the AI settings, and without one its way in is not shown. The
  draft fills the new order with the customer, when one customer answers to
  the sender, and with lines matched to products and quantities; a line that
  fits no single product says so and waits for you. Nothing is saved until you
  save the order.
- Sales has the seller's side of an order a customer sends. It waits with what
  was asked (quantities, day and total) beside what you confirm, and confirming
  never overwrites it. The order's screen says what the shelf is short of and
  offers what to do about it, and adds a delivery line; the confirmation e-mail
  and PDF say what you changed. Refusing needs a reason the customer is sent.
  Start counts these orders and lists them first. The page a customer orders
  from is the Order link module's.
- Orders can be handed over from the order page itself: one action takes
  what is on the shelf, or what the order's goods issue holds, out of stock
  and completes the goods issue, leaving whatever is still missing owed.
  Orders record whether they are delivered or collected in person, with
  pickup wording for ready and collected states, and their lines show their
  true state from the quantities — waiting, on the shelf, ready or handed
  over — rather than still "reserved" after they left. The order list names
  the promised day and the lines, and a payment chooses its method from a
  list instead of free text.
- Sales promises what is short. A line can take part now and the rest from a
  dated production run or an open purchase order, or plan a run for it on the
  spot; when the run or the delivery comes in, the WZ for the promised
  quantity is made by itself. "Urgent", then the promised date, then the order
  date decide who is served first, and no order loses goods its WZ already
  holds. A run or delivery that is moved, cancelled or short is shown on the
  order and on the sales Start screen. Without the production or purchase
  order modules their choices are not offered.
- Sales takes goods back. **Record a return** on a shipped order writes a
  customer return that waits in the warehouse; once the goods are received,
  the order shows less shipped and the Sales and margin report lowers the
  month they came back in.
- Sales writes standing orders: the same goods for a customer every so many
  days or weeks, up to an end date if there is one. Each due order is written
  as an offer or confirmed, as the customer's terms say, at that day's prices,
  and Start names one that could not be written. With Production on, its plan
  lists what these orders will ask for before they are written.
- Sales keeps short-dated goods from a customer who asks for a minimum of the
  shelf life left, set in the customer's terms: neither the WZ's reservation
  nor its completion takes a record below it, and confirming says what is left
  waiting. With purchase orders on, one step writes a draft purchase order for
  a short line, to the supplier with the best price, and promises the line from
- The settings no longer offer *Export* to a role that may not read products,
  nor a search over a member list the role may not see.
- A role that may add products but not see locations is no longer offered *Add
  product*, whose form it could not save. Opened by its address, or from a
  scanned code, the form names the missing permission. The same goes for adding
  equipment and for receiving, issuing and moving goods. A new recipe asks for
  the rights to write and manage recipes; a role that may not read them returns
  to the screen it came from after saving.
- A role that may change products but not see locations is no longer offered
  *Move* on a product, or a new location in the bulk edit: both led to a
  location field with nothing to choose from.
- A print template whose document type the module does not know no longer
  shows the stored code, such as "DEFAULT", under its name. It reads "Unknown
  document type", the editor offers it under those words, and renaming such an
  equipment template saves instead of being refused.
- The stock reconciliation page says when it was last checked instead of
  "just now", counts plain differences instead of "product-location pairs",
  and says under the table that its total mixes units.
- The product search on *Sales prices* looks like the other searches, with a
  magnifier and its name inside the box instead of a label above it. In
  Polish, the choice to dispatch from the warehouse's default place reads
  “Domyślne miejsce magazynu”.
- The line above a list that leaves module records out says they belong to
  modules and that showing them is turned off, without naming a setting the
  reader may never have opened. The Grocy import says where the file is in two
  sentences, without Docker paths; the user guide keeps those.
- The places on the inventory overview and the location lists count a change
  at once: a product added, deleted or restored, or stock received. They could
  keep the earlier number, and say "In order" for an emptied place, until a
  reload.
- The stock take in the demo data no longer counts fewer than nothing: a shelf
  holding one of a product could be shown as counted at -1.
- Long names, amounts and labels stay whole on narrow screens. The value tiles
  on Equipment and in the sales report move to the next row before an amount
  loses its currency, *Safety stock* in the reorder rules and the MCP Server
  address no longer break inside a word, and a production ingredient that is
  short says so across the card. A long shopping list or place name wraps
  inside its card or window, and a place's name stops at 100 characters while
  you type it. The roles list shows every area a role works with.
- On a phone, a place opens on its contents. *Add location inside* stays a
  button, and adding a product, the label and moving the place are in the menu
  beside it. Ingredients without a product are a list of cards, each with the
  recipe's name and a **Link to product** button in words.
- The sales order list has the search field and status filter of the other
  lists, and the privacy notice reads in a wide column of its own instead of a
  narrow one beside a picture.
- For a module: `@/module-sdk` exports `ListControlBar`, the bar with a list's
  search and filters.
- Statistics no longer says the stock looks good while a product is running
  low. With no other alert, *Analytics* names how many products are low on
  stock and links to them.
- The inventory overview says "No products" when there are none, where it
  showed a green "All under control", and a place that holds nothing says the
  same instead of "In order". A module that draws `AttentionCard` can ask for
  this line without the green check with `quiet.neutral`.
- The settings page of a module that is not enabled says so and links to the
  Modules page, where it can be enabled. It said the module had no settings.
  An address with an unknown module is titled "Module settings", not with the
  word from the address.
- The question before showing only one module gives its reasons in the reader's
  language and with the names the app shows, such as "The “Order link” module
  does not work without “Sales”." It listed English sentences with technical
  names. The focus preview in the API returns the same as `cascade_reasons`,
  which maps such a module to the one it requires.
- The audit log says in words what happened to rental kits, service blocks and
  buffer rules. A kit lists its equipment by name where it printed raw data, a
  rule is titled by its model or category where it showed part of an
  identifier, and an edit shows the old value beside the new one. Saving
  without a change no longer adds an entry. Entries already in the log keep
  what was written; a category or a place they hold only the identifier of is
  now shown by its name.
- A greyed-out button says what it waits for. Adding a product, saving a
  location, finishing a batch and renaming a recipe tag name the field still
  to fill in, or ask for a quantity greater than zero. A product form marks an
  emptied name and a negative quantity at the field while you type. An asset's
  page prints why Retire and Archive are unavailable on a wide screen too, not
  only on a phone.
- *Codes and labels* no longer says there are no locations above a list that
  shows one. A top-level location with nothing inside is named, with why the
  template gives it no number. A shelf with nothing inside, which can take a
  number, gets *Renumber by template* instead of that message.
- Inviting an address that already has an unused invitation renews that
  invitation instead of adding a second one beside it. The link stays the same,
  the role is the one chosen last, and the seven days start again.
- Counts of stock are named the same way on every screen that shows them. The
  products list, the places, the search and the notice about hidden rows say
  "position" instead of "record", and the products list explains the two
  numbers it shows: "161 positions · 78 different products". A place names its
  positions beside its products when the two differ, so its header agrees with
  the number in the tree. The product import, its refusals and the exported
  workbook say "position" too, and the workbook's column with the identifier is
  headed "Position ID". In French and Spanish the line under the products
  list no longer calls its positions products.
- A shipment picked together with others in one session counts only its own
  lines in the notice about the open picking. It counted the lines of the whole
  session, so a one-line shipment read "0/2". Skipped and short lines of the
  other shipments no longer show up on it either, and discarding the scans now
  says that the other documents lose theirs.
- On a phone, a row of status filters or tabs that does not fit shows an arrow
  at the edge, and a tap on it brings the rest into view. The last options were
  cut off there and looked missing. The filter button beside the row stays in
  place, and the Statistics tabs keep to one line, level with the settings gear.
- On a phone, the line above the list of labels says "Select all" beside its
  checkbox, where it said only "labels".
- The exported item sheet heads the column of an opened package **Opened**, in
  the reader's language, as the screens name it. It was headed "Custom:
  opened", as if it were a field a person had added.
- Undo no longer says a document was already reversed when a return or a
  correction that is not posted yet holds what is left of it. It names that
  document and says what to do with it, and no longer offers “Correct”, which
  had nothing to take off.
- The unit price box on *Receive goods* is wider, so an amount such as
  4200000.00 is no longer cut off behind the currency and unit written inside
  it.
- A new customer can be added where one is picked: on a new sales order, on a
  customer's prices and in the order link dialog, for an account that may add
  partners. The new partner starts as a customer and is chosen in the field.
  Before anything is typed, an empty list says there are no customers yet.
- Taking an order can be found. While Sales is off an administrator sees “Take
  an order” on the start screen and in search, and search answers “order” with
  the new order form once it is on. Activating a module that needs others
  offers to switch them all on in one step instead of refusing.
- Sales: a price list's form asks before leaving as the price list, not as the
  order; a price list row's product picker keeps showing the chosen product
  before the row is added; an order in another currency with no price for a
  product asks for the price to be typed instead of refusing the save;
  clearing a base price or a customer's own price on the Prices screen removes
  it so the price falls back to the customer's price list or base price; a
  long order number stays inside its row on a phone; and the new-order sheet
  cannot change while its save is in flight, so it keeps showing the customer
  it is saving.
- The Sales and margin report shows a dash for a product whose goods all came
  back and no costed sale is left to take a percentage of, and a customer who
  bought only a service says "service", while goods whose cost is genuinely
  unknown keep the "no cost" badge.
- Sales: a customer's waiting order shows only the payment terms it carries,
  such as "14 days from shipment", instead of naming a bank transfer nobody
  agreed to.
- Sales: the first order on a fresh organization is dispatched from its only
  place, so confirming it no longer stops for a dispatch place to be chosen on
  Prices first.
- The audit log's Sales entries read in your language: an order's act is a
  word in the Action column, a customer's terms show the old and the new
  value, a price row names its product and minimum quantity, and a dispatch
  location is named rather than printed as an identifier. The list of fields
  an order or line edit changed is translated as well.
- Sample data: a freshly seeded organization's shipped orders now have the
  dispatch documents behind them, so the sales report and a product's history
  show what went out; the demo has a second order link; and seeded order tax
  follows the organization's country instead of always 23%.
- An Order link module, needing the sales module, gives each customer a
  private page to order from without an account: their own prices, what is in
  stock in words or exact quantities, "Same as last time", the day they want
  the goods by your lead days, cutoff hour and delivery days, and their
  earlier orders. An order waits until you confirm it and reserves nothing
  before that; you are notified, and the customer is told it arrived and
  later sees what you changed. A link is issued, sent, replaced and switched
  off on the partner's page, and the module lists all of them. It works only
  on a server a customer can reach from the internet; DEPLOYMENT.md says what
  it exposes.
- Order link page: orders that wait for confirmation now stand above the
  order form. Each can be changed: the form opens with its quantities, day and
  notes, and sending it writes the new order and withdraws the old one in one
  step, unless the seller answered first. What was typed for a new order and
  not sent comes back once the change is sent or dropped. A second order sent
  beside a waiting one says so before it goes, and the seller's notification
  and e-mail name the order a new one replaces.
- The customer's order-link page says where the money stands on each order:
  what is owed and by which day, what has been paid, what is to be returned,
  or that nothing is due yet. The figures are the ones Sales records; the page
  takes no payment and sends the customer to the seller for how to pay. The
  Sales module API's customer orders carry the same fields (`payment_state`,
  `paid`, `owed_now`, `balance_to_return`, `due_on`).
- In the order link list, Issue link now issues the customer's link and copies
  it in one step instead of leading to a second button on the customer's page;
  a customer who already has a working link is still opened, not replaced.
- Order link page: each product's price is shown gross with the net price
  beside it, its quantity breaks show both prices, and each line's value and
  quantity line sum are gross, matching the total below. The offer hint says
  prices include tax when tax is charged and net prices with no tax added when
  the profile charges none, in all six languages.
- Order link holds up at the edges. A customer withdrawing an order the seller
  has just confirmed, refused or cancelled reads the refusal beside the order,
  and the view shown right after sending follows the order's new state. An
  order whose quantity or total is larger than one order can carry, or whose
  wanted day is more than a year after the earliest delivery day, is refused
  in words, and the page offers only the days the server accepts. After a
  refused send, changing a quantity, the order number, the notes or "Same as
  last time" clears the refusal. Quantities in the customer's mails and on
  their page carry the translated unit and the reader's decimal separator, and
  the page asks search engines not to index it.
- The order link's entries in the audit log name the customer, word each link
  event and its settings changes in the reader's language, say when an action
  came through the customer's link instead of reading as an unknown user, and
  name the person who saved the settings.
- Order link: the partner tab's **Last used** row pairs the time and order
  number of the same link, shows "not yet" alone for a new link, and keeps
  the order number on one line.
- Receiving reads the GS1 code on a supplier's label: a GS1-128, a GS1
  DataMatrix or a GS1 Digital Link. Its GTIN finds the product, and its lot
  and expiry or best-before date are filled in for you to check before the
  goods are booked; a different lot or date becomes a further lot of the line.
  A GTIN no product has yet is offered as the new product's code.
  Scanning such a code in **Inventory → Scan** fills in the lot and the date
  too: the sheet of a product you have names them, the add form starts with
  them for you to check, and the lot is saved with the record. A pack scanned
  while the form is open brings its own lot and date, and another product's
  code starts a new form. A lot already on record with another date is asked
  about, as in receiving, and goods added without a lot no longer join a record
  that has one. Elsewhere a scan of such a code finds the product by its GTIN.
  The camera and keyboard-wedge scanners keep the separators between a code's
  elements, and the Digital Link is read from the address itself, without
  opening it.
  A carton's code (a GTIN-14 with indicator digit 1–9) is never offered or
  added as a product's barcode: you are told what it is, choose the product
  and type how many arrived, and its lot and date are kept. Where a code with
  no separator leaves it open where the lot number ends, the lot is left for
  you to type.
- One receipt line can be received in several lots, each with its own expiry
  date and quantity: **Add another lot** on the receive form, **Several lots**
  on the phone. Each lot arrives in stock on its own, and a short or over
  delivery is judged on their sum.
- A lot that arrives with another expiry date than the one it is known with is
  asked about, naming both dates. The lot carries the chosen date, and the
  audit log records the choice. An API client that posts such a receipt is
  refused with `LOT_EXPIRY_CONFLICT`, one row per line in `detail.lines`, and
  sends the call again with the chosen `expiry_date` and the other as
  `rejected_expiry_date`. Modules restate a lot's date with
  `core_api.stock.set_lot_expiry_async`.
- Settling with a partner shows the money the priced sales come to before
  they are booked, and names the currency at each price.
- The document list, the register and a document say why an amount is in a
  currency other than the organization's: it stays as written, and nothing
  converts it.
- Label preparation offers two presets for 24 mm tape, which prints 18 mm
  across: 20 x 18 for a QR square or short code alone, and 50 x 18 for a
  label with a description. Switching content moves between the two tape
  presets, and a size typed too narrow for a description says so while one
  is selected.
- The label preview remembers the size a label was last printed or
  downloaded at, separately for labels with a description and labels with
  only the code, and opens at that size next time in the same browser.
  "Send to printer" outside the preview uses the remembered size for what
  it prints, while barcode and shelf labels with bars keep their wide
  default.
- Label sheets with barcodes offer a size for 24 mm tape: 18 mm high and as
  wide as its longest code needs for two dots a module, including a QR
  square when one is printed. The preview and the print job carry that same
  width, so the label prints at its size without a shrink note; content that
  cannot fit 18 mm is refused in words.
- Cooking takes the amount you really used. While taking the ingredients
  from stock, **Take another amount** on a line takes more, less or part of
  what the recipe says, and stock moves by what you type.
- **Put leftovers away**, at the end of cooking step by step or from a
  recipe's cooking history, puts what is left into stock as portions of the
  dish: in any location, dated by the product's shelf life or a date you type,
  and valued at their share of the ingredients. The recipe remembers which
  product the dish is. Neither needs the Production module.
- Rentals announce what happens to a booking, so a webhook, a calendar or a
  chat can follow it: `rentals.booking_created`, `rentals.booking_cancelled`,
  `rentals.booking_extended` (with the old and the new end),
  `rentals.picked_up`, `rentals.returned` (with each unit's condition) and
  `rentals.overdue`, sent once, when a handed-out booking first runs past its
  end. Each names the booking, its window, its borrower (never the e-mail) and
  its lines; a hand-out and a return also name the units. The webhook form
  offers them in all six languages and marks them unavailable while Rentals is
  off. `equipment.checkout` and `equipment.checkin` still fire for each unit.
- Inventari installs as an app from Chrome and Edge: the browser offers
  **Install**, the installed app has its own icon and opens in its own window
  without the address bar, on desktop and on Android. On an iPhone, *Add to
  Home Screen* opens it without Safari's interface. It is online only: there
  is no offline mode and no precache, and every open loads the current
  version from the server.
- Russian is available as a community translation, written by a speaker of
  it: about two thirds of the interface, with the rest shown in English until
  it is translated. The language menu shows its share next to its name.
  Russian is set in Golos Text, which comes with the application, because Red
  Hat has no Cyrillic letters; it loads only on a page that shows Cyrillic, so
  no other language downloads more than before.

#### For instance administrators

- A module's `manifest.json` takes `"not_released": true` for a module that
  ships in the code but is not part of a release yet. On an instance that does
  not set `ALLOW_UNRELEASED_MODULES` (the default, and the production compose)
  such a module is absent from the module list, cannot be switched on by the
  modules toggle, a product-profile switch, onboarding or focus mode, and its
  routes answer as for a module that is off; an organization that had it
  enabled finds it off and keeps its data. The development compose file and
  the CI workflow turn the setting on. Changes to a module with the mark are
  listed under *Not yet released* in this file until the module's last step
  removes the mark. See `MODULES_GUIDE.md`.

#### For module authors

- **For module authors**: Production opens entry points for a trade's own
  add-ons. A module that lists `maker` under `requires` can draw a panel on the
  recipe page and a section on the batch page (`maker_recipe_extra`,
  `maker_batch_extra`); hear `maker.batch_started`, `maker.portion_added` and
  `maker.batch_finished`, with what went in, what came out and the loss; keep
  its own fields on a recipe, a recipe line and a batch (the REST reads return
  them as `meta_data`); supply label rules for its products; and create a
  recipe with its lines, or a batch sized from a base ingredient, under the
  same checks as the screens. Stock posting, costing and batch numbering stay
  with Production. `examples/cured_meats` is a worked example. The upgrade
  adds a `meta_data` column to three Production tables.
- A module can have a page that opens without an account, from a link: it
  declares the page in `modules/<name>/public.ts`, gets its endpoints from
  `define_module(public_router=...)` under `/public/<module>/`, and writes the
  page with `@/module-public-sdk`. The example widgets module shows one: its
  "Copy link" button gives anyone holding the link the widget's name and
  quantity. For such an endpoint `app.core.module_sdk` now exports `limiter`
  and `catalogue_status_refusal`, and `core_api.settings.public_address()`
  gives the address to start the link with.
- A module describes its own events to the webhook catalog.
  `core_api.events.register_payload` takes an optional third argument, the key
  of a sentence in the module's own i18n catalog; the catalog and the webhook
  form show that sentence in the reader's language, and mark the event
  unavailable, with an endpoint listening only to it shown as silent, while
  the registering module is off. An event registered without one still shows
  its name and can still be subscribed to. Existing calls keep working. The
  scaffold's notes and the module guide say that a module's manifest
  permissions are what an API key can be given.
- For a module: `sales_api` answers a customer's offer at their own prices,
  prices a basket, writes a waiting order once per key, withdraws it and reads
  a partner's orders, and `register_confirmation_block` adds a block at the end
  of the order confirmation e-mail.
- For a module: `app.core.module_sdk` also exports `after_commit` and
  `acquire_advisory_lock`; `core_api.product_templates.category_names_async`
  answers the category each product is mostly filed under; `@/module-sdk`
  exports `ChoiceGroup`, and `@/module-public-sdk` `NativeSelect`, `Textarea`,
  `useDebounce` and `extractApiErrorCode`. Every answer under `/public/`
  carries `Cache-Control: no-store` and `X-Robots-Tag: noindex`.
- For a module: `app.core.module_sdk` exports `require_any_permission`, for a
  route that more than one grant opens. A settings field may be `nullable`, so
  an empty value is an answer of its own (the form saves null instead of
  refusing the box), and `define_module(on_upgrade_async_hook=...)` runs a
  per-organization settings migration without a `BaseModule` subclass.
- For module authors: the item, stock and location reads of `core_api` that
  answer a general list take `hidden_tags`, the organization's hide setting as
  `hidden_module_tags_async` reads it; `core_api.locations.paths_async` gives
  each place's full path and
  `core_api.queries.count_hidden_from_general_lists_async` counts what the
  setting leaves out.
- For module authors: `@/module-sdk` exports `AuthLayout`, the frame of a page
  a visitor reaches without the app shell, with the product name, the language
  choice and the privacy link.
- For module authors: `FormSheetFooter` and `ConfirmDialog` take a `missing`
  list of field labels and say beside the waiting button what is still to be
  filled in, and `@/module-sdk` exports `MissingFieldsNote` for a form that
  draws its own buttons.
- For module authors: `@/module-sdk` exports `unitLabel`, so a module screen
  can write a unit symbol in the reader's language on its own.
- For module authors, `app.core.module_sdk` exports `Language`,
  `get_unit_label` and `stated_quantity`, so a module can write quantities and
  unit labels in the reader's language.
- For module authors, `app.core.module_sdk` gives `parse_gs1` and `Gs1Code`,
  which read the GTIN, lot, best-before and expiry from a GS1 element string
  or Digital Link.
- For module authors: `maker_api` reads planned output by product and day and
  what became of a run, and announces `maker.batch_moved` and
  `maker.batch_cancelled` beside `maker.batch_finished`;
  `purchase_orders_api` reads open order lines and announces
  `purchase_order.received_short`.
- For module authors: `warehouse_api.create_customer_return_async` writes a
  customer return against the lines of a shipped WZ;
  `warehouse_api.shelf_life_meta` marks a dispatch line that takes only goods
  with so many days left; the stock API's draw takes `expires_from` for the
  same; and `maker_api.register_demand_provider` adds demand that no order
  states yet to Production's plan.
- The stock API reads one batch by its id, one batch of a product by the name
  its label carries, and several batches by id in a single read, so a module
  that knows which batch it needs never lists the product's batches to find
  it.
- The frontend module SDK exports `Table` and `Th` for a list's table and its
  sortable headings, `TableOrCards` for the switch to cards on a phone, and
  `useFilteredList` for search, filters and page held in the address.
- The frontend module SDK exports `useTorchAvailable`, so a module view that
  draws its own torch button reads it without loading the camera reader.
- A customer return is announced as `document.returned`, so a webhook or an
  automation can follow it.
- Every item event that can change stock carries `previous_quantity`,
  `new_quantity` and `quantity_change`, in the webhook body and in the event
  payload a module receives.
- For a module: `@/module-sdk` exports `ListControlBar`, the bar with a list's
  search and filters.
- For a module: `app.core.module_sdk` exports `is_marked_open`, which tells an
  opened package from its attributes, and `@/module-sdk` exports
  `useModuleLabels`, a module's name in the reader's language.

### Changed

#### For people using it

- A role that may not open a screen gets one answer in its place, in the same
  words in every module and in the settings, naming the permission the role
  lacks. Search, filters and buttons that could only be refused are gone from
  there, and so are the messages that called the refusal a failed load. A
  module from outside gets the same by declaring `readPermission`.
- On a phone every camera that scans into a screen now fills the screen, as the
  scanner of *Inventory* does, and closes back onto that screen with everything
  typed still there: receiving, picking, counting, stock takes, equipment and
  the barcode fields. For a module: `ScanCameraPanel` does this by itself below
  768 px, takes the answer to a code as its `children` and `actions`, and no
  longer takes `pinned`.
- *Receive goods* on a phone keeps **Scan** and **Enter a name** in a bar at
  the bottom of the screen, and scanning may start before the supplier and the
  place are chosen. The camera stays open from one product to the next: each
  one is shown with its quantity, lot and date to correct, and a new product, a
  carton or a lot that cannot be read is settled there too. What was scanned
  then stands above the form, and the bar receives it.
- *Issue goods* and *Move* on a phone keep **Scan** in the same bottom bar,
  beside **Enter a name** while the list is empty and beside the button that
  posts it after. Closing the camera shows the list.
- Receiving goods without an order on a phone no longer asks for the same count
  twice. The card that says where each product goes starts at the quantity
  already set on *Receive goods*, still open to correction, and scanning the
  product there does not lower it. Goods from an order are still counted from
  zero. *The rest did not come* leaves open a line whose card shows a count not
  confirmed yet, and says so before it finishes.
- A receiving scan that carries another lot or expiry date than its line
  already holds is kept as a further lot of the line. It used to be added to
  the quantity, and the lot and date it carried were dropped.
- Inventory overview: what needs attention is one compact strip with a chip
  per cause and a total, each opening the products list filtered to that
  cause, beside the reorder button (the low-stock chip counts products and
  says so, while the list it opens shows each of their records); places are
  tiles showing each place's record count, place count and what needs
  attention in it instead of bars whose length carried no meaning. The
  Equipment overview keeps its list.
- A location tile on the inventory start screen says what its number counts
  (“4 on the product list”).
- The lists of products, stock levels, stock moves, batches, archived
  products, partners, purchase orders, equipment, maker recipes and
  production runs keep their search, filters, order and page in the address,
  so Back returns a list as it was left and a copied link opens the same
  view. Their column headings share one style, and the columns a list can be
  ordered by there can be clicked. Searching partners waits until the typing
  pauses instead of asking the server at every key.
- Adding or editing a product asks for the quantity and unit right after the
  name and location, so they are on screen without scrolling. On a phone the
  photo box sits above the name instead of squeezing it, and the two bars at
  the bottom of the screen are shorter.
- In the product list a quantity is only a number: **Set stock alert** is a
  bell button on each row (on a phone, in the row's menu), and **Remove 1
  unit** is drawn as a minus instead of a check mark.
- In the equipment list the two filters have one width and type size, and the
  Active and Archive tabs stay in place when you switch between them.
- In the product list the Active and Archived tabs no longer jump across the
  page when you switch between them, also while either list loads or is empty.
  “Show out of stock” in the archive is a chip under the search, where the
  active list has it.
- A location search names the places a module keeps that the field does not
  offer, such as equipment's server room, and the module — beside other
  matches as well as instead of "No results".
- The "Created" line of a product's change history says what quantity the
  record started with, for records created from now on, and the tab says what
  it lists.
- Choosing a location keeps the tree's search and the branches you opened.
- Moving from one record to another starts its detail page fresh, so a note
  that failed to save no longer follows you to the next document.
- Quick add keeps a name you type while a barcode lookup is running, and asks
  the catalogue about each barcode once.
- A custom description typed in the label print preview survives a refresh of
  the label pool.
- The pricing calculator keeps the margin you type, even when you type it
  before the stored default has loaded.
- The rental return form accepts a unit that joins the booking after the form
  has opened.
- The unit picker offers the seeded can, bottle, box and bag, and any other
  unit the catalogue holds for the field, beside the units it already listed.
- A line that moves goods words its stock figure as that of the record it
  takes (“Available from this record at Rack A: 2 pcs”). It read as all the
  place holds, though other records there may hold more. A dispatch or
  write-off line counts all it can take from the place, not just the record
  picked: the whole batch or serial number it names (“In stock at Rack A with
  number L-1: 5 kg”), else all of the product there. A write-off of a summed
  row or of stock with no batch counts that part alone (“Available to this
  line at Rack A: 16 kg”). In German, a refusal about a line of a warehouse
  document says “Position”, as the screens do.
- A record with nothing left reads **Out of stock** instead of **Consumed** or
  **Used up**, on the product list, the product's page and in search, and the
  chip that brings such records back is **Show out of stock**. Goods that were
  sold no longer read as if they had been used up.
- The product page says in words which stock leaves first instead of FIFO
  or FEFO, and the code hint no longer names the standards behind in-house
  codes.
- Interface wording is plainer, in every maintained language. Internal codes
  are gone from the screens: equipment categories lose their Code column, and
  the built-in warehouse templates carry translated names. Sales says
  "delivery" where it used the document code "WZ", hints say what to do rather
  than how the app works, and awkward or ungrammatical Polish is rewritten.
  Figures that only looked like data are left out until there is something to
  show, such as a batch yield before its product is chosen, and the booking
  form names the hours kept free around bookings only where some are set.
  Locations, statistics and the overview give a count without calling it
  "records", and Sales speaks of prices before and with tax, of profit and of
  where goods ship from.
- One thing now has one name across screens, in every maintained language.
  Counts say products or assets where that is what they count, a batch that is
  planned reads “Planned” and no longer “Draft”, the batch the goods are filed
  under is the “output batch”, and an empty task list is headed like the full
  one. In Polish a stock take is “inwentaryzacja”, a document line “pozycja”,
  a purchase order “zamówienie zakupu”, a business partner “partner”, and a
  revoked API key “odwołany”.
- A correction or write-off draft is named on screen by its short draft label,
  not by its internal number.
- The Settings screen called “Organization modules” is now “Workspace mode”, so
  it is no longer mistaken for the “Modules” store.
- Brazilian Portuguese: the Production module calls its recipes fórmulas and
  its new-recipe button Nova fórmula instead of listas and Nova lista, so they
  no longer read as shopping lists. The module blurb, audit log target, product
  empty states and server refusals use the same word.
- On a phone, the actions on an asset's page carry their names beside the
  icons, and a location's tile says how many assets are on it and how many with
  the locations inside it. A read-only account is told so on the equipment
  overview.
- On a product page opened on a phone, **Delete** stands apart from **Edit**.
  The settings sidebar shows "Organization modules" whole, the open
  Statistics tab is marked in bold as well as colour, and the confirm button
  of a warning dialog has readable contrast.
- The *Equipment & Warehouse* workspace shows Warehouse beside Inventory at
  the top of the home screen.
- The overview pages of the modules read as one product. The figures at the
  top of Equipment, Statistics and a stock take's report are one ruled strip
  with the label above the number and everything aligned left, instead of
  grey boxes with centred captions, coloured tints and icons. The "needs
  attention" list on the Inventory and Equipment overviews is a plain card
  with coloured dots, not a yellow slab, and the Equipment overview no longer
  repeats its warranty and maintenance counts in two banners under the strip.
  The bars of "My locations" and "Fleet by category" stop at a readable
  length with the count right beside them, instead of running across the whole
  card with the number at the far edge.
- The shopping list card on the overview keeps its progress bar to the same
  readable length, with the count right beside it instead of at the card's
  far edge.
- Labels and templates: a refused label delete keeps the question open with
  the reason; the barcode sheet names the products it left out for want of a
  code, its buttons no longer break their words on a phone, and a printed name
  keeps a figure with its unit ("10 W"); the scan page of a label no longer
  scrolls on a phone and prints no placeholder for a missing brand; a long
  product name fits the attach-label list, and the free-label field asks for a
  label. A read-only account gets no product checkboxes and is not told to
  generate, create or copy. Volumes are labelled as volumes, the copies
  suggestion reads in your language, two more template placeholders are
  described, and the Purchase Orders bottom tabs fit a phone.
- Labels: the copies button is offered only for a product counted in whole
  units, so a weight such as 1.2 kg or 750 g no longer becomes that many
  stickers; a counted quantity above the field's limit sets 200 copies and
  says so, and the preview and the download then work instead of hanging and
  failing.
- Every statistics answer follows a stock write, not only the overview:
  the split by location and by category, the expiry forecast, the cost
  analysis, purchase patterns and reconciliation no longer keep showing the
  stock from before the write for five minutes.
- The Analytics tab says when the spend forecast or the purchase patterns
  could not be loaded, with a retry, instead of leaving the section blank.
- The start path downloads only the reader's own language: English is fetched
  when a key is missing, which takes about 148 KiB off a Polish reader's first
  screen. Document screens load the camera reader when the camera opens, not
  when the screen does, which takes about 149 KiB off the start, issue and
  history screens.
- The sign-in, registration, invitation and password-reset pages download only
  the translations they share with every screen, not those of every module:
  about 120 KiB less for a Polish reader, and half a second sooner on a slow
  phone. The equipment confirmation page opened from an e-mail adds the
  equipment translations alone.
- After signing in, the application downloads the translations of the modules
  your organization has switched on, not those of every module: about 45 KiB
  less for a Polish reader on the warehouse profile, and more with fewer
  modules. A module switched on later brings its translations with it, and a
  screen that names a switched-off module, such as the audit log, fetches them
  when it needs them.
- The events of a webhook are grouped by subject, can be searched and say in
  plain words what raises them, with a note that following stock takes more
  than one of them.
- The crash report a page without an account offers to copy no longer carries
  the part of the address after `#`.
- A public demo greets every visit the same way and does not tell a visitor
  that they set the demo company up.
- The module store shows new version numbers. Rentals, Partners, Shopping Lists
  and Statistics are at 0.6.0, where the new Sales and Order link start too;
  Stock Takes is at 0.7.0, Approvals and Production at 0.8.0, and Label
  Printing at 0.5.0. Warehouse (0.9.1) and MCP Server (0.4.0) moved with their
  own changes since 0.14.0. The number says how mature a module is, not how
  many changes it had. Nothing has to be done: a server takes the new numbers
  at its next start, and the modules stay switched on.

#### For instance administrators

- The stack runs Valkey 9.1.5, with the security fixes of 9.1.4 and 9.1.5,
  and the demo's Mailpit is 1.34.0. Data written by Valkey 9.1.3 loads in
  place; Valkey stays on the 9.1 line because 9.2 writes an RDB version 9.1
  cannot read, so rolling back would leave the redis containers restarting.
- The backend's request log says why a request was refused. The line of a 4xx
  answer now carries the refusal's code and the field it names (`409
  code=PERIOD_CLOSED`, `400 code=VALIDATION_ERROR field=quantity`), or for a
  request that failed validation the location and type of each failing field
  (`422 fields=body.rate:int_parsing`). The sentence shown to the user and the
  values that were sent are not written to the log. A tool that reads the
  line by its status keeps working: the new words follow the status and
  nothing else moves.

#### For module authors, API clients and contributors

- **Breaking** (module authors): the core's services raise domain errors, not
  HTTP exceptions. A module that catches `NotFoundException`,
  `ConflictException`, `ValidationException` or `HTTPException` around a
  `core_api` call catches `EntityNotFoundError` or `ServiceRejectionError`
  (whose `status_code` says which refusal it is) instead, and a spent AI
  budget raises `LimitReachedError`. A plain `ValueError('…')` no longer
  shows its text to the user: raise `ServiceRejectionError`,
  `ConflictRejectionError` or a `ValueError` subclass of the module's own.
  All of these come from `app.core.module_sdk`.
- **Breaking:** quantities in the body of an item webhook are now strings with
  three decimal places everywhere, where `item.used` and `item.disposed` sent
  numbers, and `data.item` and `data.changes` no longer carry
  `organization_id`, `deleted_by` or `uom_id`. A receiver reads quantities as
  decimal strings and takes the organization from the `organization_id` of the
  envelope.
- **Breaking** (API clients): a name or an identifier that is already taken
  answers 409, as partners, storage locations and recipes do. Creating or
  renaming a category, a role, a storage type or a rental kit with a taken
  name answered 400, and so did a barcode, SKU or serial number that another
  item or product holds. Deleting a location that still has items in it answers 409, like the other
  reasons a location cannot be deleted, and so does every write refused by a
  closed inventory period and a partner refused for a taken name wherever it
  is created. A client that branched on 400 for these must accept 409; the
  `code` in the body is unchanged, except that a closed period that answered
  `VALIDATION_ERROR` now says `PERIOD_CLOSED`. The document quick-create route
  (`POST /warehouse/product-search/quick-create`) answered every refusal 409;
  one that is not a conflict, such as a catalogue with no piece unit, now
  answers 400.
- The attestation endpoints moved from `/public/attestation/...` to
  `/public/equipment/attestation/...`. Links already sent by e-mail keep
  opening, because the page stays at `/public/attestation/<token>`; a script
  that called the endpoints directly has to use the new address. A link now
  answers "not found" while the organization has Equipment switched off.
- For module authors: `arch lint` now refuses a stock record’s quantity
  assigned directly instead of through `core_api.items` or `core_api.stock`,
  so its movement is always written, and a `router.py` or `module.py` that
  imports the database layer under the read-bypass marker. ESLint refuses an
  import that climbs three or more levels; use the `@/` alias.
- A translation is refused when a plural family carries only some of the
  forms its language counts by. Russian needs `_one`, `_few`, `_many` and
  `_other`; a module catalogue with just `_one`/`_other` now fails instead
  of leaving readers with English for most counts.

### Fixed

#### Sales and the order link

- The product search on *Sales prices* looks like the other searches, with a
  magnifier and its name inside the box instead of a label above it. In
  Polish, the choice to dispatch from the warehouse's default place reads
  “Domyślne miejsce magazynu”.
- The sales order list has the search field and status filter of the other
  lists, and the privacy notice reads in a wide column of its own instead of a
  narrow one beside a picture.
- Past orders on the customer's order page keep their day. A refused,
  withdrawn or cancelled one says which of these happened and when, with its
  amount struck through, and withdrawing an order is confirmed in words.
  “Keep it” in the withdraw question looks like a button. “Same as last time”
  names the items it fills in and the day of the order they come from, and is
  also offered when no order has been confirmed yet, from the newest one.
- The customer's order page reads plainly. Where no tax is charged it shows one
  price, with no net, gross or tax lines, and its mails call the total just
  "Total". The instruction stands above the offer, every quantity box is
  labelled, and a lone category has no heading. A customer marked as a private
  person is not asked for an order number of their own. The wanted day is no
  longer filled in: the customer chooses it before sending. The link's texts
  no longer assume the customer is a company.
- The sales price list says when a price was saved or removed. The place
  orders are dispatched from, on the same screen, is saved as soon as it is
  chosen, and its Save button, which read as saving the prices, is gone.
  A price it cannot read, such as "1 200" or "abc", is named in a message
  instead of being dropped without a word.
- Creating a partner asks for its type instead of starting on Supplier, so a
  new customer is not saved as a supplier and lost from the order's client
  list. The customer picker in Sales and order links says which partners it
  lists when nobody matches, so a missing partner's type is explained.
- A sales line with nothing held is no longer marked "Partly reserved" because
  part of it has shipped.
- Phones show the sales report's note that amounts are net.
- Sales price lists: the row form and the saved rows name the unit and
  currency a price is for; a list's name and percent can be changed without
  deleting it, a percent below −100 is refused, and removing a list names the
  customers who lose it. The dispatch setting on Prices sits above the products.
- Sales orders from a customer's link no longer promise an e-mail when none can
  be sent, for want of an address or of a mail server.
- “Same as last time” on the customer's order page copies the note the customer
  sent with that order along with its items, and the confirmation shows it
  beside the order.
- Customer order links: the times a link was opened and used, and its orders
  and history, show on the reader's clock, as Sales does.
- Sales: the order list's search now narrows the list by order number, customer
  reference or customer name; on a phone an order shows which customer it is
  for above its status; the Prices screen pages through the whole catalogue,
  shows its count and prints every product, a search that matches nothing says
  so instead of calling the catalogue empty, and days to pay that are not a
  whole number from 0 to 365 are refused on the field instead of being saved as
  empty.
- Sales and order link: price lists sit in a fold above the product prices
  instead of under the whole catalogue; the import result's link opens the
  order list filtered to waiting orders; a damaged or mislabelled sheet stays
  refused on the import card with a clear next step and clears the chosen
  file; the partner tab names its month figure as gross confirmed orders while
  the report names net sales; and the customer picker that issues an order
  link says no customer matches.
- Sales: confirming an order without a dispatch location now tells a seller
  who cannot change it to ask someone who can manage sales, and where to
  choose it, instead of repeating only the refusal.
- Sales reservations: changing a confirmed line's price or discount keeps the
  customer's minimum shelf-life rule on its warehouse line, so a dispatch still
  picks goods that last long enough; two lines of one product share the free
  stock instead of both planning all of it and failing confirmation, leaving the
  rest waiting; what an order owes after partial shipments equals the total of
  its invoice records, so no one-cent balance remains; a line sent through the
  API in a unit other than the product's own unit is refused instead of holding
  the wrong quantity.
- Sales: order lines line up on desktop and phone whether or not a product
  already has a price, with price, quantity and discount in one row; the net
  price heading sits over its right-aligned fields; line amounts align with
  the order totals and keep their place in the order list as badge widths
  change; sales sheets use the same body padding as their header and footer;
  the module views scroll in one row on a phone; the Start to-do heading sits
  level with its filter; the import screen offers a translated upload button;
  and a standing order shows the right Polish unit form.
- Order link: settings cards in a row share the same height, the actions
  heading sits over its buttons, and the customer's order page uses the
  seller's profile palette instead of the default teal.
- Sales: money still owed for what shipped stays on Start, on the report and on
  the partner tab after an order is closed or cancelled, including a closed
  order of services only, and an ended order paid in full for what was shipped
  reads as paid. The partner tab converts the month's sales and the debt to the
  organization's currency and counts them over every order, not only the newest
  200.
- Order link: a customer may send any number of orders through their link,
  with no cap on waiting orders or a daily limit; switching the link off stops
  a leaked one.
- Order link: the basket says a quantity is more than free only where the
  seller shows exact quantities, so the words setting cannot be used to read
  stock by sending ever larger quantities; a send key reused with different
  contents is refused instead of answering with the first order; a sent mail's
  body is cleared once it leaves, so the link token does not stay in the mail
  queue; and a waiting order from a link can no longer be moved to another
  customer, keeping its note, reference and withdrawal with the customer who
  sent it.
- Order link page: a withdrawn order now says so in the headline and icon of
  the just-sent card instead of showing a green tick and a received headline;
  after sending and after sending another order the page returns to the top of
  the new view and puts focus on its heading; and the page promises an e-mail
  confirmation only when the customer can actually be e-mailed, in all six
  languages. When a link order's customer has no e-mail, the seller's order
  screen says so and suggests letting them know by phone or text message, with
  the phone number when there is one.
- Sales: confirming an order in an organization with several places no longer
  stops at a toast saying to choose a dispatch location; the refusal opens the
  choice, saves it as the dispatch setting and confirms the order. A refused
  confirmation naming a missing customer tax ID links to the customer where
  the number is filled in. The new-order and price-list product pickers ask
  for a name, SKU or barcode before saying no such product, and the dialog
  that issues an order link has padding around its field and text.
- Sales: a goods issue sent back from approval and confirmed again is read back
  by its order, so its goods show as reserved rather than waiting to be reserved
  a second time. While the issue is back in draft or waits for approval the
  order shows what it holds, reserving waits for it with a notice, goods promised
  from a run or delivery stay promised and are reserved once the issue is
  decided, and a line cannot be lowered or removed past an issue that can still
  ship.
- Sales: a line whose goods issue was sent back from approval offers no source
  for the goods the draft issue already names, and reads as waiting only for the
  rest it does not name; lines held on another issue or already shipped keep
  their reservation badge. The order shows the sent-back notice and the
  document's state until the issue is confirmed or cancelled.
- Sales: ordering a short order line from a supplier buys only what a goods
  issue sent back from approval leaves uncovered instead of buying again the
  goods that draft already names, and a promise added by hand cannot cover more
  than that rest.
- Sales: a standing order and goods at a partner's place price in the
  customer's price list currency, taking the last exchange rate for that
  currency; both ways of settling a partner's sale take that rate themselves
  when none was used yet, the standing-order form names the currency its
  prices and typed net prices are in, and a standing order with no rate yet
  records a problem instead of writing the order in the organization's
  currency. On a phone the order-line net price field has room to show its
  currency beside the whole figure.
- Sales: the confirmation mail and PDF write changed quantities with the
  reader's unit word and decimal separator, and the seller's order screens
  and refusal dialog write quantities in the reader's decimal format.
- Order link settings: a malformed e-mail address is refused on the field it
  belongs to, naming in the message whether it is the address shown on the
  customer's page or the one orders are sent to.
- Sales: the Prices screen names the price list a price came from in the
  source column, in both a list's view and a customer's view, instead of
  showing "price list:" with nothing after it.
- Sales prices in the Prices fields and the new-order product picker read in
  the reader's money format with two decimals, so 11.500000 shows as 11,50 USD
  in Polish instead of six dotted decimals.
- Sales screens show dates the way your language writes them: due and payment
  dates, delivery and offer dates, invoice shipment dates, standing-order dates
  and promised delivery dates no longer appear as the stored ISO date.
- Sales: on a phone the Prices screen shows each product as a card, so VAT,
  cost and margin are readable without scrolling the table sideways.
- Sales: the Prices screen tells an account that can use the module but not
  manage it why base prices, price lists and settings are read-only for it,
  instead of showing them with no controls and no explanation.
- Sales shows unit words in your language on prices, the sales and margin
  report, a customer's order lines and removed lines, and goods left at a
  partner, instead of the raw symbol such as "pcs" on a Polish screen.
- Sales Start: orders imported from a sheet and waiting for confirmation are
  counted under **To confirm** and listed in To do and its To confirm filter,
  like the orders a customer sends through the link.
- Sales: the Start screen no longer invites a read-only account to record a
  payment, check and confirm an order, reserve arrived goods or write its first
  order. The rows stay readable and the actions remain for those who may use
  them.
- A sales order or the sales Start screen opened earlier in the session now
  follows a receipt, a production run or a purchase order that changed,
  instead of showing the quantities from before it until a reload.
- Sales orders say what a step does and what a figure means: removing a line
  from an order or a price from a price list asks first, as removing a whole
  list already did; the "Cancel the order" button is red and the sheet's own
  way out reads "Keep the order", and the sheet names what was already paid
  and that it comes back as a balance to return; a cancelled order no longer
  offers the confirmation PDF, and one fetched through the API is marked
  Cancelled; quantities on order lines, in the held and returned notes and on
  the order-from-supplier buttons carry their unit; each line's unit price
  reads "net" and its amount "Gross"; and on the Start screen the Waiting for
  goods filter lists every order the tile counts, with a note on a partly
  reserved order that part of its goods is still missing.

#### Production

- Production: a product created from a search, on a new recipe, on an
  ingredient line or for a new batch, no longer starts in kilograms. Its unit
  is chosen before it can be added, so a counted product is not left in
  kilograms, which stock then locks. Where the search already asks for a
  counted product it still offers pieces.
- Production: a batch that came out heavier than what went in is reported as a
  weight gain, not as a negative processing loss. The plan's needs list says
  that it counts batches not started yet.
- Undoing a finished production batch takes its output off the shelf it stands
  on now, including after its place was archived and moved it; moving the goods
  is not a use, while used goods still refuse the undo.
- Production: completed batches show the quantity made on cards and in the
  table; shortages in the new-batch dialog and recipe notices read in the
  recipe's own unit; a new output product from a portion recipe starts in
  pieces and is created only when the order is submitted; switching a unit
  leaves an untouched default quantity at 1; a doubled full stop after a unit
  abbreviation is gone; the recipe-to-stock dialog describes the outcome
  instead of the mechanism; a produced product's overview names its
  production cost and batch; and the Polish screens and print labels use one
  expiry wording, "torebka" for a bag and lowercase millimetre units.
- Production and stock values: a batch's total is now the sum of the amounts
  its lines print, so 5,59 + 5,59 reads 11,18 instead of 11,17 and the
  ingredient lines add up to the total above them. A finished run posts its
  output at that same total, so the stock on a date report and the batch record
  state one value, and the difference beside the estimate subtracts the two
  totals the page shows. Unit costs show money at the currency's places
  (0,93 zł, not 0,930983 zł), keeping extra places only below a grosz, while a
  typed sale price and the margin beside it keep the rate they were typed at
  and add up on the page: the new-batch sheet's sentence subtracts the cost it
  prints, and the price calculator is handed the three-place quantity a run
  keeps. A
  finished run keeps its planned quantities and estimate instead of rescaling
  them to the quantity made. Stock on a date narrowed to one place says that
  values are shown for the whole stock only, instead of claiming there is no
  cost history.
- Production: the batch section names the order each ingredient's own stock
  leaves in — oldest stock first for FIFO and earliest best-before first for
  FEFO — instead of always promising the nearest best-before.
- Production: saving a ready part for a past day puts the day field back to
  today with the rest of the form, so leaving or reloading the run no longer
  asks about changes that were never made.
- Production screens: a recipe's ingredient names are written whole on a
  phone; finishing a batch with nothing on the shelf yet says what was
  planned; the batch record calls the estimate what the batch's page calls it;
  the new batch sheet says once what is still missing, and its search hint
  fits a phone; "View item" on a finished batch opens the product's own page.
- Production, amounts and prices: an ingredient's unit is no longer filled in
  from the product's stock unit, on the recipe page, on a new recipe or in a
  new ingredient price, so a "400" meant as grams is not saved as 400 kg. The
  plan offers *New batch* also when the week holds one; the typed price on the
  cost tab says what it is for, and is a shop price where savings are counted;
  and the audit log gives quantities their units and a typed price its
  currency (entries already written keep their bare numbers).
- A new recipe's fields take their message away as soon as the value can be
  saved: a chosen unit clears *Pick a unit.*, and a fixed amount, name,
  expected loss or batch size clears its own. An ingredient added after a
  refused save stays quiet until the next save, even when the same product is
  added again, and a name refused as taken gives way to the missing name once
  the field is cleared.
- A batch refused for missing stock now says "finish", as its button does,
  and why it is refused although "Already made" accepts the same shortage.
- A new recipe in Production says, while you type what you are making, that
  the name still has to be picked from the list or added there. Adding an
  ingredient the recipe already lists says so instead of doing nothing, and
  on a phone each ingredient's quantity, unit and remove button share one row.
- A recipe whose yield nobody stated no longer counts a batch out of only the
  ingredients that can be weighed: when another ingredient's weight is
  unknown, Production asks how much a batch makes instead of planning a run
  from a short weight. A recipe that states its yield or its processing loss,
  or whose output is counted in pieces, still takes a casing or a jar that has
  no weight; changing a group, a freshness flag or a note on a line leaves the
  yield where it was instead of asking for it again.
- The production plan keeps the previous and next period arrows beside the
  date range on a phone, even for a week that spans two months.
- A production run started from its ingredients accepts one product on two
  lines: a shoulder trimmed into meat class I and class II, or a class filled
  with the product another line already takes. Both were refused with "An
  ingredient is listed more than once". Closing the run asks about that
  product once, and an amount used that differs is shared between its lines in
  proportion to what went into each; the closed run keeps both lines at those
  shares instead of showing one row with the total. The unit field of a class
  filled with another product is now named after that product.
- Production: a quantity and its unit stay on one line in the finish dialog,
  and the quantity box names the unit once.
- The production list's creation-date filter takes whole days on the
  organization's clock. A "to" date includes the runs of that day instead of
  stopping at its first midnight, and a "from" date starts where the
  organization's day does.
- Production speaks to any trade: the examples in the recipe forms are no
  longer about curing meat, an ingredient class is no longer worded as a class
  of meat, a planned run heads its column "Planned qty" and a
  run taken back "Taken qty" instead of "Consumed qty", and the new-run sheet
  no longer says the costs stand beside the form, which on a phone they do not.
- Stock movements name a production run by its number, so the movements of two
  runs no longer read alike. `GET /stock-moves` carries that number, and a
  document's, in the new `reference_label` field.

#### Recipes, meal plans and shopping lists

- Sending a recipe to a shopping list again in another language no longer says
  it changed products when nothing it asks for has changed. Those lines count
  as already listed.
- Finishing a picking says what it does. One that took nothing from stock is
  no longer recorded as a cook: the warning says so, the planned meal stays to
  be cooked and no rating is asked for. A finished one first lists what was
  taken and what was not. A picking left halfway is marked on the recipe and
  on its meal in the planner, where it can be resumed, and the week view marks
  today. An integration that completes a picking with nothing taken now gets
  `cancelled` back instead of `completed`.
- Shopping lists: sending a recipe again replaces what it put on the list with
  what is short now. Fewer portions lower its amounts and drop lines the shelf
  covers, more portions add new lines and raise the rest, and the notice names
  how many lines were added, changed and removed instead of counting changed
  lines as added.
- A recipe whose ingredients are asked in grams and kept in pieces reads the
  same everywhere. The recipe's "Missing:" line now names every ingredient
  the shelf cannot cover and how much is still lacking ("Butter (100 g), Vanilla
  sugar (10 g)"), and "Add missing to shopping list" buys exactly those, no
  longer onions you have only because the recipe and the shelf count them in
  different units. A recipe card says which ingredient it could not compare,
  and an ingredient found by its name says so in words beside the link offer.
  The product list's total no longer adds a part-used pack as a fraction of a
  piece, and the movements and the journal read the 30 g a recipe took from a
  200 g pack as grams, as the list does; a put-back after a cancelled take is
  called so.
- Recipes and meal plans: an ingredient's own price reads and reopens per
  kilogram or litre instead of per gram, and its confirm control is a button;
  the cost lines add up to the total; product suggestions fit a phone; a recipe
  with no ingredients is no longer under *I can cook*; the unit help says what
  you can pick; a day with no nutrition data says so; updating a shopping list
  says how many lines stayed although nothing needs buying for them.
- Recipes: the reference price on the cost tab is offered only to an account
  whose save the server accepts. A member who may run production but not
  change a formula no longer types a price and meets a refusal on save.
- Recipes: a price typed on an ingredient keeps the currency it was typed in,
  so after the organization changes currency the ingredient and the recipe's
  cost stay in the old one instead of relabelling the amount; restating a saved
  price per another amount or unit keeps it in its own currency, and a recipe
  priced in two currencies says so rather than that no price is known. Existing
  prices stored without a currency are named in their organization's currency.
- On a phone: a collection run shows whole names, says why an ingredient
  cannot be taken and how many were taken when it ends; the warehouse bar's
  document scan has a short name and its own icon; dialog buttons no longer
  touch; and the roles list keeps its member counts. The module store shows
  whole descriptions in alphabetical order, and only an administrator sees the
  document issuer settings.
- Adding an item to a shopping list keeps "Add" off until a unit is chosen.
- Opening a product from a recipe line whose last stock has been removed no
  longer claims it still sits somewhere: the sheet says nothing of it is on
  hand, and its link opens the list's used-up records instead of a search that
  finds nothing.
- A recipe collection can be renamed or deleted from a phone: the chip row
  above the recipes offers both on the selected collection, with the same
  confirmation as the desktop sidebar.
- A recipe's page names the missing ingredients with their amounts instead of
  only counting them, and the estimated cost at the top says how many
  servings it is for. A run's ingredient table names the unit beside every
  unit cost, so a price per gram no longer sits unmarked beside one per
  kilogram.
- A recipe's header names the amount it shows for what it is: the estimated
  cost of the whole recipe, not of one portion, and when some ingredients
  carry no price it says how much of the recipe the estimate covers. A
  partial total no longer reads as the full cost.
- Adding the stock a recipe is short of asks which location it goes to instead
  of taking the first one for every ingredient, keeps long ingredient names
  whole on a phone, and reads the amount paid back as a price per kilogram or
  litre that matches a receipt rather than a rounded price per gram. A German
  sheet names the place "Lagerort", and the sheet no longer moves as each
  price line appears.
- Recipes: an address typed into the import sheet's URL tab stays in view when
  the AI settings answer late that no connection can read a page, with the
  explanation shown beneath the field instead of in its place.
- "Add to meal plan" offers only plans that have not ended, starts on the one
  running today and writes the chosen plan's name in full; two unnamed plans
  for the same days are numbered apart. The merge action for recipe tags
  waits for a second tag, the empty colour circle is visible, and a colour
  that could not be saved says so.

#### Stock, value and locations

- The places on the inventory overview and the location lists count a change
  at once: a product added, deleted or restored, or stock received. They could
  keep the earlier number, and say "In order" for an emptied place, until a
  reload.
- On a phone, a place opens on its contents. *Add location inside* stays a
  button, and adding a product, the label and moving the place are in the menu
  beside it. Ingredients without a product are a list of cards, each with the
  recipe's name and a **Link to product** button in words.
- Statistics no longer says the stock looks good while a product is running
  low. With no other alert, *Analytics* names how many products are low on
  stock and links to them.
- The inventory overview says "No products" when there are none, where it
  showed a green "All under control", and a place that holds nothing says the
  same instead of "In order". A module that draws `AttentionCard` can ask for
  this line without the green check with `quiet.neutral`.
- Counts of stock are named the same way on every screen that shows them. The
  products list, the places, the search and the notice about hidden rows say
  "position" instead of "record", and the products list explains the two
  numbers it shows: "161 positions · 78 different products". A place names its
  positions beside its products when the two differ, so its header agrees with
  the number in the tree. The product import, its refusals and the exported
  workbook say "position" too, and the workbook's column with the identifier is
  headed "Position ID". In French and Spanish the line under the products
  list no longer calls its positions products.
- The stock list no longer shows one expiry date as if it held for the whole
  row. Where part of a row's quantity has a later date or none, the date reads
  "Earliest expiry …, not for the whole quantity", and records that are used
  up no longer set it. The stock API says the same in `expiry_date_varies`.
- A shelf whose stock is all reserved no longer reads as empty. “Everything in…”
  on Move goods and the product search say that the stock is reserved, instead
  of that nothing stands there or nothing was found. The product search of the
  warehouse API takes `reserved=true` to answer with those records.
- Removing stock from a scanned product now asks how much and why, as the
  product list and product page do. The **−** beside a location and the
  **Remove 1** button under them took one unit at once, with no way to say it
  was damaged or expired.
- A place nested too deep for its cell in the product list leaves out levels
  from the middle of its path, shown as “…”, and keeps the top level and the
  place that holds it. It used to be cut at the end.
- Taking a product off stock now offers Undo beside the confirmation. The
  quantity comes back as a correction, and a record that was used up returns
  to where it stood. A used-up product keeps showing that last location,
  offers Bring back instead of asking the reader to pick it again,
  and a move of a record holding nothing no longer says it moves 0 pieces.
  The archive points to Show out of stock, and its rows and restore question
  name the quantity and location that come back.
- Correcting a product's purchase price now reaches the stock on hand. Its
  open cost layers move with the corrected price, keeping any freight already
  on them, so stock value, its valuation rate, a recipe's "from stock" price
  and the costs of batches made from it follow the correction instead of
  keeping the old figure; another record of the same product keeps its own
  value, stock split between shelves by a partial transfer or by opening one
  package keeps its shares apart, and what already left stock keeps the cost it left at. Layers from
  before the change and receipts posted by modules follow their record too.
  Bulk edits and imports that change the price do the same, the product form
  says so, and clearing the price leaves stock value alone.
- A product's detail page marks an expiry date that has passed as expired and
  one within a week as expiring soon, with the same coloured badge the product
  list shows, instead of plain text.
- The add-location wizard and the new-location sheet present their suggested
  names as a single-choice list with the chosen suggestion marked, so it is
  clear that tapping another suggestion replaces the name in the field instead
  of adding a second place.
- Movements: correcting a quantity in a product's edit form is recorded as a
  correction rather than a receipt from outside, with a plus or a minus for
  which way the number went, and a removal taken by hand says whether the
  goods were used up, thrown away or removed for another reason. The export
  carries the reason too.
- Scanning a catalogued product that no place holds opens it as out of stock
  instead of a “New product” form.
- Moving: the move window says how much of a record moves and the confirmation
  says how much did; on a scanned location the button reads “Move this
  location” and the next window names the place.
- Statistics: a spending forecast is the rate of the three weeks up to the
  latest purchase, and says so. It no longer multiplies the three-month average
  by how much the last weeks exceed the first ones, which a few large recent
  purchases could turn into several times anything ever spent. The forecast
  figures fit a phone.
- Statistics: categories and spending nobody priced read "—" instead of 0.00;
  empty locations draw no bar; category bars follow the value shown beside
  them, and each card says which value it prints; the slow and dead stock lists
  say how many they show and offer the rest.
- Lists: the notice about hidden products counts positions, and states why
  they are hidden instead of asking a non-administrator to change the setting.
  A location card on a phone calls its sub-locations by name.
- Products and batches: correcting a product's best-before date now changes its
  batch's date too, so the goods can be issued and every screen and stock rule
  reads the same date; an opened package or a record with its own date keeps it,
  saving an unchanged date leaves the batch alone, clearing the date clears the
  batch's date, and a refusal caused by stock past its date now says so instead
  of reporting none available.
- A product with a weight or volume per unit can be added with a quantity of 0,
  before the first delivery; this failed with "could not add the product".
  Changing such a product's weight unit while none is in stock works too.
- Counting stock: typing a number and pressing Back at once no longer warns
  of unsaved changes for a count that was being stored. The question comes
  only if the save fails or cannot be sent.
- Locations: the archive dialog says restoring a place brings back the place
  only, not the products moved out of it; an archived place opened from a scan
  can be restored there, and its Back action points left. A used-up product's
  hint stops naming an Add button that appears only after Move, and the move
  dialog asks for a destination instead of naming the system place.
- The add-product note now points to the place's tracked fields for the
  purchase price instead of the stock-value display setting, and the photo
  recognition module card describes only what the module does.
- Adding a product in a warehouse workspace opens the quantity field empty and
  saves it as 0; a home workspace still starts at 1, and an existing product
  still asks for its quantity so clearing it cannot wipe the stock. On a phone,
  the action bar of the issue and move goods screens no longer hides form
  fields or the add-partner button: scrolling a field or a button into view
  clears the bar. The receive and issue screens, the server's refusals, the
  missing-tax-ID warning and the notice after adding a partner name a partner
  by its role (supplier, customer) where the role is known and by one word
  otherwise, in all six languages.
- Move goods and the other destination place pickers now offer *Add new
  location* with a name and an optional parent, and select the new place
  without leaving the screen or losing the lines already entered; sources,
  filters, counts and settings still choose only among places that already
  exist. The add product sheet and the product edit form offer it too, so a
  scanned unknown code or a product being edited can be placed in a new
  location without leaving the form. The Warehouse menu on a phone links to
  Places once, and the locations list names the hidden places it leaves out
  (such as the Equipment module's Equipment Store) instead of only counting
  them.
- Stock takes: a counted quantity is saved when you press Enter or leave the
  box, and a reason or note typed with it travels with the count. Finishing a
  stock take or closing a shelf saves what is still pending instead of
  refusing it, and a save that fails is shown on its row and stops finishing.
- Stock levels count *stock lines* rather than records, whose number on the
  product list is a different one for the same stock.
- Adding a product in a place that offers no purchase price box says how to get
  one.
- Removing stock counted in grams or millilitres asks for the amount instead of
  offering 1, and the product list's remove button no longer reads "Remove 1 g".
- Locations: a tree row's *Archive…* item opens the archive question over the
  same screen instead of the location's Settings tab, where the action sat
  behind another menu, and opening a row's menu no longer moves the selection
  or the tab under it. Deleting stays in the location's Settings.
- A location's label that names an archived place no longer opens it as a
  working place: the scanner says it is archived and offers only opening it,
  without *Use as scan context* or *Move*, and a scan context remembered on
  the device for a place archived since is dropped instead of being shown and
  then ignored by the add form. A label scanned into the move dialog names no
  destination when the place is archived, and filing a location under an
  archived one is refused rather than leaving it off the lists.
- Statistics and the overview: the total on Statistics matches Stock on date to
  the grosz, and a category keeps the spend of a record deleted later, so the
  rows add up to it; waste, costs and savings suggestions are in your language;
  on a phone the reconciliation figures, the health hint, the statistics tabs
  and the stock-take report lines fit the screen; a failed statistics page keeps
  its tabs and failed module settings
  offer to try again; two locations of one name are told apart on the overview,
  which counts only the locations that hold something; and records brought in
  from a file are shown as imported rather than added by hand (`reference_type`
  `import` in the movement ledger).
- Statistics and the overview: a record left at quantity 0 on a shelf no
  longer counts as expired or expiring soon — not in the tiles, the list each
  one opens, or a place's own expiring line — and the smart alerts no longer
  call it forgotten stock or about to go off. The products list still shows
  the row, and its record count still counts it.
- Products: the add and remove buttons name the unit they move (*Add 1 kg*),
  adding one offers *Undo*, which corrects the quantity rather than counting
  it as used, and changing the unit of a typed quantity says what it became.
  Opened packages are marked in the product list, a sheet's *Notes* column is
  read in any of the six languages, a freeze date is offered only where
  something tracks one, a long choice in a drop-down stays on one line, and
  the phone's *More actions* sheet has a title and a close button.
- Products: a failed refresh of a product whose edit sheet is open keeps the
  sheet and what was typed in it, says the copy may be out of date and offers
  to try again, instead of replacing it with *Product not found*.
- Closing a stock take over its tolerance or cap says how many of the listed
  quantities it did not name.
- Counting stock: Enter saves a typed count, a picked reason is saved on a
  counted line at once, and a scan into a count box counts the scanned product
  instead of staying there as a number. A search result says where the product
  stands and when it expires, and the codes offered by one scan are listed from
  the earliest expiry.
- The adjustment a count posts shows each line's place and expiry date and the
  reason picked at the count. The document page writes expiry dates the way the
  rest of the app does.
- Batch screens underline the Stock tab, changing a batch's status asks in a
  whole sentence, and the question about a lot no longer reads as if the lot
  number were required.
- A product's expiry date can be set to tomorrow or three days ahead with one
  tap, and on a phone a new API key fits one line and the expiry choice is not
  cut.
- Places and put-away: reversing a receipt or a move now says what it does
  to the stock; scanning a line counted in millilitres, kilograms or another
  measure starts at what is still expected instead of 1; put-away no longer
  offers the receiving area as a destination and says what failed; the phone
  receiving counter shows its unit; long location names wrap on the overview,
  in the location tree and in the move window; and the archive question names
  the location.
- On the occupancy screen an empty location says so once, goods standing
  directly on a parent location show on its row, an average that counts an
  over-full shelf as 100% says so, and a long location name wraps instead of
  cutting off its code.
- A quantity on the occupancy screen — in a search chip, on a map tile or
  under an opened shelf — names its unit in your language, so the Polish
  screen says *szt.* where it said *pcs*.
- The question after a put-away names the product's usual location, *Don't ask
  again* looks like the button it is, and the confirmation calls the home
  location and the putaway rules by the names the screens use.
- On a phone, the actions under a location's contents no longer spill out of
  their buttons, a location that cannot be deleted says why when its delete
  button is tapped, and long equipment location paths wrap under their cards.
- In Polish, the overview's location tile counts an expired record with the
  right word form.
- Archiving a location from its dialog takes it out of the location tree at
  once, and restoring one from the archive puts it back there, instead of
  leaving the tree on its old state until the page is reloaded.
- On the inventory overview, the attention card now names every record its
  heading counts — a short product kept as several cartons is a row per
  record — offers the rows past the fifth on the card (*Show all 7*), and
  says when the card holds fewer rows than the heading counts, so a number
  no longer stands over rows that are not under it and a short product is
  not left out.
- An archived product that was used up before it was deleted can be restored.
  It comes back to the place it stood in with quantity zero, as the delete
  dialog promises, instead of being refused as if its deletion history held
  no quantity.
- The scan sheet's **Remove 1 (opened pack first)** button takes an opened pack
  that still holds stock before a sealed one that expires sooner. With no
  opened pack it takes the earliest date, and the oldest record settles a tie.
  Its name says which pack leaves first, so it no longer promises the earliest
  date when the opened pack expires later. The picking hint beside an open and
  a sealed pack now says the open pack is the suggested one.
- A scan into a dispatch names the stock record the draw would take first: an
  opened pack before a sealed one. The scan sheet's reserved figure follows
  the same order, sitting on the record a draw would take last.
- A reorder rule set on a warehouse or a zone now counts the stock on the
  shelves below it, so an alert no longer offers to buy goods that already
  stand in that building and the quantity it says is available matches what
  the place holds. A reserve shelf below still fills the place as an internal
  move first.
- The "missing staple" alert no longer fires the day after several records of
  a product were added at once. The usual frequency is counted from distinct
  days, and a product added on a single day has none yet.

#### Documents, warehouse and purchasing

- A shipment picked together with others in one session counts only its own
  lines in the notice about the open picking. It counted the lines of the whole
  session, so a one-line shipment read "0/2". Skipped and short lines of the
  other shipments no longer show up on it either, and discarding the scans now
  says that the other documents lose theirs.
- Undo no longer says a document was already reversed when a return or a
  correction that is not posted yet holds what is left of it. It names that
  document and says what to do with it, and no longer offers “Correct”, which
  had nothing to take off.
- On the period closure screen each month has a button that says what it does,
  “Close period” or “Reopen period”, where it had a padlock alone. The month
  lists every closing and reopening with its time and who did it, not only the
  latest one, and `GET /api/v1/warehouse/periods` returns them as `history`.
- A receipt shows the code to scan for each product. The barcode, or the SKU of
  a product without one, stands under the name on the document's lines and on
  the receiving screens, so a carton can be matched to its line before it is
  scanned.
- A receipt that is still waiting names the shelf its goods will go to. "To
  location" showed the shelf asked for until the receipt was finished, even
  where a putaway rule had already picked another one; it now names the shelf
  from the plan, and every shelf when the lines go to several.
- Counting a delivery on a phone says what happens to goods missing beside
  goods already in quarantine. With 2 of 10 set aside as damaged and 7 counted,
  nothing was said about the other 3 and the line read "Damage" alone. The card
  now says the missing goods are recorded as a shortage and stay expected, and
  the printed receipt names them next to the damage. When nothing arrived at
  all, the card asks why.
- The first count on a phone no longer disappears in silence when receipts
  need approval. The receipt opens with a note naming the product and the
  count that was not saved, and says to count the delivery once it is approved.
  A product scanned while the receipt was being made no longer starts a second
  one.
- On a phone, Receive goods opens with its search field above the bottom bar.
  The field lay partly under the bar, so a tap on it could open History. With
  nothing ordered, the explanation now follows the field and the camera button.
- On a phone, emptying the quantity of a listed line on Issue goods or Move
  goods now says, once the field is left, that a quantity is needed, and stops
  the post. The field used to
  fill up again with the old quantity, as if nothing had been typed.
- Issue goods and Move goods no longer say “0 lines” under a form that shows
  its empty first row. The count appears once a product is on the list and
  takes in the rows added to it, blank ones included, where the footer said “0
  lines” beside them. Pressing the button then marks what each blank row lacks
  instead of saying no lines were added.
- The document register no longer skips numbers. It listed completed documents
  only, so a confirmed or cancelled one was missing with nothing saying why.
  Every numbered document is now listed with its status; amounts, totals and
  the **Documents** card still count completed ones only. **Breaking** for API
  clients of
  `GET /warehouse/register`, `/register/summary` and `/register/rows`: without
  a `status` the list, the CSV and the document counts now include confirmed,
  cancelled and other unfinished documents; send `status=COMPLETED` to keep
  the previous answer. `status=PENDING_APPROVAL` now returns the documents
  waiting for approval instead of being ignored.
- A draft's row shows its partner in the document lists, the search and To do,
  instead of only after the document is confirmed.
- The document register shows both ends of a transfer, as "from → to", where it
  showed only the destination. Where a row names a single place it says "From"
  or "To", so the shelf goods were issued from no longer reads like one they
  were moved to.
- A document dated in a closed month can be duplicated: the copy takes
  today's date. Where the current month is closed too, the refusal asks for the
  period to be reopened instead of naming a date to change. A copy also keeps
  the quantity of an opened package that has been used up since (0.8 of a
  piece) instead of asking for it to be rounded, and the copy, like a return
  still in draft, can be saved with a new date or note without touching it.
- Undo, and a return of everything left on a line, take back the posted
  quantity as it is, so an issue or a move of an opened package (0.8 of a
  piece) is no longer refused with advice to round a quantity nobody can edit.
- Document PDFs use the words of their type. An issue is headed "Issued" and
  signed by the recipient, not the supplier; a write-off is headed "Scrapped",
  names the place the goods left and asks for no supplier or driver; a stock
  count adjustment shows one "Difference" column. A correction names the
  corrected document once, and the scheduled date is printed once, written like
  the other dates. A copied template picks up only part of this; copy the
  current built-in layout again for the rest.
- The placeholder help in the warehouse template editor keeps up with the
  printout, in your language. It describes the new `{{planned_date}}`, the
  scheduled date, which stays empty once the document is completed, and says
  that `{{printed_reference}}` is also empty when it only repeats the number
  of the corrected document.
- Picking asks before it records a line in full without scans, saying how many
  pieces were not scanned, and the summary and the document keep that mark. The
  summary also shows why a line is short and what happens to the rest. A scan
  that picking or receiving refuses, such as a code no product has, now stays
  beside the scan field, until the next scan or count, and says what to do. The
  button that completes the dispatch is called Complete and post stock on the
  picking summary and in the Packing step, as on the receiving summary. Document
  lines in the API gain `unscanned_quantity`.
- Picking and confirming several documents say what really happens. Confirming
  the selected drafts no longer says stock is booked, and drafts sent for
  approval are counted apart from confirmed ones. A dispatch already picked is
  not offered for picking again, the summary of a finished round leaves out
  documents already completed or cancelled, and "Resume" gives you the task
  only once the session is yours.
- A document is found by its number. The document register has a number
  field, which reads every date and opens the groups it finds, and the
  app-wide search lists documents by number, with their type, date and
  partner. Stock movements and History show the document date beside the
  moment the work was done, each labelled, when the two fall on different
  days.
- Receive goods names a supplier's draft purchase order instead of saying no
  order is waiting, and offers to open or confirm it. A draft you cannot
  confirm there opens from the notice, which says it can be received once
  confirmed. An order waiting for approval is named too and opens from there.
- Receiving damaged goods: a receipt with a damaged or held quantity can be
  saved as a draft, which keeps it until the goods are booked: undoing a count,
  skipping the line or discarding the scans does not release it. The draft's
  form shows it and can clear it, and a completed line that arrived short names
  the missing quantity beside the held one. The phone calls
  it by the same name as the desktop and asks for its reason, asks why a count
  is short of the order, and offers no surplus reason for a shortage. A
  purchase order says how much of what it received arrived damaged or on hold.
  In the API, a receiving count that leaves `held_quantity` out now keeps what
  the line already holds, and creating or editing a receipt stores
  `held_quantity` and refuses one that cannot be. A document waiting for
  approval because none of its lines has a price now says so.
- A move's "Everything in" now loads only the free quantity of each record,
  leaving stock other documents reserve for themselves, and carries the
  record's batch and date onto the line. A refused move names every short line
  at once and says how much of the shelf is reserved; the phone's list of
  goods offers a quantity stepper on each line, so a loaded line can be cut
  down instead of deleted.
- Document numbering in Configuration now follows the type labels: a blank
  label field shows the short code its number really uses instead of a
  translated word, and the example and issued numbers use the labels the
  profile names. A change to the format or a label that would change a type's
  prefix warns before saving that the next numbers start a new series at 0001
  while issued numbers keep their old form, and applying a preset says the
  same in its confirmation.
- Write-offs ask which place the goods leave from, the picked line shows
  where that stock stands, and the write-off states how its cost was
  reached: the value of the cost layers the goods were taken from, oldest
  first (FIFO), rather than the price on a receipt into the same location.
  Damage still counts as waste, whether it was written off, discarded or
  deleted as damaged, but no longer earns a smaller-packs or planning
  suggestion; the upgrade marks the damage already on file the same way.
  Scanning a product or a record's label into a write-off names the place
  its stock stands, as picking it from the search does. A record's label
  from outside the document's place is refused with where the record
  stands, as a product's code there already was. The document's place may
  be one with others inside it, such as a zone or a warehouse: a write-off
  from it takes each line from where its goods stand. When the document's
  place is changed to one that does not hold a line's goods, the line says
  so at once, and the document is not saved until the line is picked again,
  instead of showing one shelf's stock while the goods leave from another.
  This holds for dispatches and transfers too. **Breaking** for
  API clients and modules that create write-offs: `source_location_id` is
  now required.
- A document's status timeline keeps every step with its own time and the
  person who made it. Submitting for approval, approving, rejecting,
  confirming and cancelling are recorded separately, so an approval no longer
  moves the submission to its own moment or puts the worker's name at the
  approval's time, a rejected draft still shows when it was submitted and
  when it was rejected, and a cancelled document keeps the confirmation it
  followed.
- A document that already carries a number stays on record when it goes back
  to draft: it can no longer be deleted, so the register keeps no unexplained
  gap. Cancel it instead — the dialog takes an optional reason, recorded in
  the audit log — while an unnumbered draft is discarded as before.
- Warehouse corrections: “New correction” sits in a completed document's action
  bar; the correction form asks for the real quantity and shows the change it
  means; applying a correction asks for confirmation before stock moves; and a
  corrected document shows the quantity it now stands at, the change applied
  and a corrected mark, with each correction row naming its change and
  resulting quantity. The reversal written by Undo is listed with its change
  only, since it leaves the document's lines as filed.
- A delivery cost that reached no product can no longer be dated in a closed
  month: recording one there, or removing one dated there, is refused and
  names the month. Adding or removing it is recorded in the audit log as a
  change to the receipt's cost with the day it belongs to, not as creating or
  deleting the receipt. The refusal speaks of the delivery cost and no longer
  asks to change a document date. A cost added to or removed from a receipt
  that is not posted yet reads the same way in the audit log. Entries written
  before the upgrade stay as they are.
- Phone receiving counts one piece for every scan and saves it as it
  happens, so scanning the same code again adds another and leaving the
  session keeps what was scanned. Each line’s count starts at zero instead
  of the expected amount, the session header names the document and lists
  every expected line, and a scan the screen refuses — including a code no
  product carries — stays beside the scan field instead of vanishing as a
  toast. A receiving scan request always counts what it reads; the
  count-nothing identification flag is gone.
- Phone receiving: opening “Receive one product at a time” and going back no
  longer leaves a confirmed, numbered receipt with nothing counted that the
  order reads as in transit. The receipt is created and confirmed only when
  the first piece is scanned or the first count is confirmed, and the member
  who started an empty receipt can cancel it without asking a manager.
- A completed document now shows what later corrections and write-offs
  left of it: its page and PDF carry the current quantities, value and line
  status, link to the correction or write-off that changed it, and a receipt
  whose quarantined goods were written off — batchless or by batch — no
  longer says they wait in quarantine. Receipts of the same batch share a
  write-off: each written-off unit leaves one of their holds, the oldest
  receipt's first, and a receipt whose hold it did not touch does not name it.
  Returns and Undo leave the filed figures of the original as they were.
- Phone receiving: each item's card now shows the lot and expiry date for one
  batch without opening “Several lots”, with the date the product card
  proposes already filled in so it can be changed before the receipt is
  booked. The lot and date shown are the ones saved to the document and the
  stock, instead of a date calculated at posting that nobody saw: clearing
  the date saves none, and a lot already on record keeps its own date rather
  than the shelf-life suggestion, whether it was scanned or typed. The card
  says so beside a typed lot while it still shows the suggested date.
- Goods received without a date into a lot already on record now join that
  lot's stock on the shelf, under the lot's own date. They were kept as a
  second, undated entry of the same lot beside the dated one. The document
  still shows no date for them, and entries split this way before stay as
  they are.
- A warehouse document summary now says how many lines were handled and names
  the exceptions beside the count, in the receipt summary, the receiving
  summary and the documents list, instead of counting only full, clean lines
  as done. The Polish shortage code reads “Niedobór”, and a short line shows
  the missing quantity beside what arrived.
- A receipt, the receiving summary and the documents list now total a unit that
  several products share, with the number of products beside the figure
  (“32/32 pcs. (2 products)”), instead of leaving the unit out.
- A phone receipt's completion sheet lists each line's received and expected
  quantity with what is missing, counts only full lines as received in full,
  links the backorder draft and says the receipt is completed. While a scan
  session is open, the manual receive form is disabled until the session is
  continued, completed or discarded.
- Warehouse scanning: finishing a paused session from the document asks first
  and names what would be recorded as a shortage; after a refused discard the
  notice is read again.
- Purchase orders: received quantities of lines saved without a unit are summed
  in each product's own unit, not added across kilograms and litres.
- Packing: a scan or a tap the server refuses no longer leaves an empty package
  behind. The API gains `POST …/packages/scan`, which scans into the newest
  package and opens one only when the goods go in, and `POST …/packages` takes
  an optional first `line`.
- A picked dispatch waiting to be packed no longer offers “Scan picking” and
  “Pick items” above the Packing step, and a confirmed document with no stock
  movement yet says the stock has not changed.
- Issue and move: a picked or scanned line shows how much is in stock and says
  when it asks for more, and on a desktop a move starts at all the picked record
  holds, as on a phone.
- Stock-take counting no longer offers the scan field to an account that cannot
  start a count; a recipe with no ingredients says so when picking; the unknown
  code on the warehouse scan screen offers to search the products; the board's
  overdue figure follows the person filter; the configuration says when no
  quarantine location is chosen; and a warehouse with no locations inside it
  offers no renumbering, while a place without a code no longer shows its name
  twice.
- Warehouse issue and move: picking a batch row from the product search now
  puts that batch and its expiry on the line, so the goods leave from the
  batch tapped instead of the removal order's; a scanned stock label names its
  batch the same way, while on an issue a product barcode, or a product code
  typed in the Item box and entered, leaves the batch to the removal order,
  and an expired write-off then takes expired batches first, unless the code's
  first listed row is a sum of undated stock, which the line then draws from;
  a unit's whole serial number or label code typed and entered fills the line
  from that unit. An issue draws by batch, so stock in no batch, such as a
  record with only a best-before date, still leaves in the removal order,
  whichever row or code named it. The issue screen's hint says the picked
  batch leaves first, else the oldest.
- Writing off stock from the issue screen now takes the batch of the record
  chosen, or batchless stock for a batchless record, instead of drawing a
  newer, still-good batch in the removal order, and confirmation holds that
  same stock. A product barcode scanned into a write-off marks its line as
  unpicked: an expired write-off takes expired batches first and only the
  remainder from good stock, while another write-off draws across records
  in the removal order. A row that sums undated records draws across that
  undated stock only, never a dated batch listed beside it. The posted line
  carries the record, batch and date the draw took, so its undo, cost layer
  and waste report name the same stock.
- Issuing goods: a stock row picked for a line keeps its batch and best-before
  date on the line and in “More fields”, and on a phone a fresh issue or move
  form no longer opens with the pinned action bar covering the search field.
- Corrections: typing a larger reduction than a line allows no longer creates
  a correction with a smaller one. The typed number stays, the field says the
  limit, and the correction cannot be created until it fits.
- Purchase orders: a part-received order can be closed when the rest will
  not arrive — the receipts already posted stay, the remainder leaves what is
  on its way and the deliveries to do, and the audit log records who closed it
  and how much did not arrive.
- Warehouse and inventory screens say what they do and agree with each other:
  **Paste rows** on the receive screen opens the paste tab, not the file upload;
  the price and the VAT rate there have a column heading each; a card on the
  occupancy grid counts the same locations as that location's row in the list;
  the location tree lists locations in walk order, then by name, as the contents
  table does; the reconciliation screen says that its cost comparison is about
  quantities, so goods of unknown cost are not a difference; stock on a date,
  before anything has moved, offers a button to today's stock levels; and the
  audit log names a document's packing entries by the document number, with the
  product among the changes.
- Issue goods: the customer picker and the form that adds a missing partner
  name the record by its role — customer here, supplier where the field takes
  a supplier — in every language, so its label, placeholder, search, empty
  message, required-field error and submit toast, create button and
  quick-create form no longer mix in the generic partner word.
- Warehouse documents: a partner without a tax ID no longer blocks the first
  receipt or dispatch in Poland, France or Spain — the document shows the
  missing number as a warning and still confirms. Turning on **Require partner
  tax ID** in the warehouse configuration keeps the refusal strict, and its
  message links to the partner where the number is filled in; the settings
  screen now describes the inherited warning truthfully. Sales orders keep the
  country's requirement strict for the invoice hand-off.
- Warehouse: a receipt or issue you left as a draft is on Start for you, with
  Continue and Discard; it leaves the list once confirmed or discarded, and
  other members do not see it.
- Undoing a receipt, or raising an issue by correction, leaves no empty record
  on the products list or in a stock take: a record it empties goes to
  Consumed, as one used up by hand does.
- The receiving screen offers "the rest did not come" only when something was
  awaited. A stock take's counting box opens with your decimal mark, and a
  line with a difference says which of its two notes is the line's own.
- Receiving: a phone opens *Receive goods* at its title, with the scan field
  still taking a scanner's code, and the receive start button opens the receipt
  instead of the bottom bar's History tab. A stock count's banner for goods
  outside the count shows their whole names.
- Templates: the preview and an imported layout file refuse a block left open
  with a sentence in the reader's language that names the block and the tag
  that closes it, instead of the template library's English sentence.
- Warehouse: an approval limit weighs a document only in the money the limit
  is written in. A receipt priced in another currency used to pass the limit
  on its bare number — 200 EUR under a 500 PLN limit — without an approval,
  so nobody decided that spend; it now waits for approval, as a purchase
  order in another currency already does.
- Warehouse: a delivery picked short names the amount on its line, and the
  document totals, as planned until it is posted, so the figure beside the
  picked quantity no longer reads as that quantity's value.
- Warehouse: the put-away rule editor names each target's limit in the
  reader's language, so a Polish rule reads "3 / 10 szt." instead of
  "3 / 10 pcs".
- Warehouse: a receipt finished on a phone shows its document when its number
  is tapped, also when the receipt was started from that document's own page,
  where the ending sheet used to stay in place.
- Warehouse, documents, receiving and scanning: the scan screen's button says
  that it stops the camera; a partner created while receiving is asked only for
  what is still missing; a stock refusal names the goods and unit and marks the
  line, and refusals name a document's status in words and unfinished lines by
  number and goods; the receiving and picking summaries are shorter and fit a
  phone, and a phone's finished receipt stays finished when the window widens;
  the documents list shows every type tab, partner name and unit, sets its
  filters side by side and names the number, reference and partner in its
  search hint; scanning is the first button of a confirmed delivery or receipt
  at every width; a transfer's task no longer reads as if its number were the
  destination, a board card keeps the number whole, and a replenishment
  address opens the sheet only for someone who may post it; a receipt whose
  products share one unit shows how many positions are finished instead of
  adding their quantities, on its summary, in the documents list and on the
  document's own page, while one product's own lines keep their sum, a
  correction names no done lines (a minus is not progress), and a completed
  receipt's stale summary closes instead of offering to complete it again.
- Warehouse: the correction form shows units and speaks of writing off when it
  corrects a write-off; a failed undo offers a correction only when the
  reversal was refused; Polish history sentences leave product names as they
  are catalogued; and phone packing and receiving no longer cut names or the
  scan prompt.
- Warehouse: a line held by a draft correction or return says deleting the
  draft frees the rest; finishing the draft never does, because the goods it
  takes stay taken.
- Receiving an order names the currency beside each price and writes it with
  the language's decimal mark, and a line set to zero is answered with the way
  out: remove it. A document draft whose approval check failed says so and
  offers no posting until the check answers, and the approval queue calls a
  document type by the name the document itself carries, asks for a rejection
  reason under a visible label and keeps its buttons beside the request.
- The put-away rule editor no longer offers a receiving area or the quarantine
  as a target, drops an old refusal once the form changes, sets its buttons
  side by side on a phone and names its conditions in plain words.
- The issue and move screens drop a refusal once the list or a place changes,
  and a closed period no longer asks them to change a date they do not have.
- Warehouse, purchasing and partners: the work board shows you the document
  you are scanning when filtered to yourself; a short-stock question, a receipt
  that booked nothing and a read-only packing screen no longer offer what
  cannot be done; a purchase order line takes its price from the supplier's
  list and offers only units its product can be counted in; a completed order
  shows when it was received (`completed_at` on its linked receipts), and a
  confirmation that would be refused for want of an approval workflow offers
  the way to create one instead of a button that fails; bulk price changes say
  that stock value keeps the receipt prices.
  On a phone, cost variances, putaway rules and supplier prices are cards, the
  price comparison shows each offer's minimum quantity, and the partner list
  keeps names whole and its actions on screen. The new stock take dialog and
  a few Polish phrases are tidied.
- Receiving goods flags every missing field and the empty list in one press:
  the supplier and the destination are marked together, and the sheet says it
  has no lines, as issuing and moving goods already do.
- Short pick opens with no reason chosen and asks for one, and both short
  dialogs show the unit beside the quantity.
- An empty approval queue's "Go to documents" opens the documents list instead
  of the history of movements, so the way out lands where its label says.
- The over-receipt ceiling in the warehouse configuration now reads 0 the way
  the tolerance does: no surplus at all, permission or not. It used to mean
  the opposite — no ceiling, an unlimited surplus — so a person who typed 0 to
  forbid over-receipt silently allowed any amount. An empty field now means no
  ceiling, and a saved 0 is carried over as that empty value, so an
  organization that never set a limit keeps receiving as before.
- A document that was partly or fully returned links to its returns.
- A new document no longer warns about a missing price, or counts a line,
  before anything is entered on it; a toast no longer lies over a dialog's
  close button, and a place list keeps its names in one column.
- The note about a receipt with held goods names the button the document
  page offers, and receiving on a phone says where a line is booked when no
  shelf is suggested for it.
- A transfer refused because the record stands on an equipment location now
  gives advice that can be followed: an asset's location picker offers the
  shared warehouse shelves a warehouse document can take from, and the
  refusal names the two steps that make the transfer possible.
- The warehouse register no longer adds receipts and issues into one net, tax
  and gross figure. When every type is shown, each money card states what came
  in and what went out — with the write-offs marked in the issues line — and a
  chosen type keeps its single figure. The three money figures share one
  colour, so none stands out.
- A month, partner or place group in the warehouse register states receipts
  and issues apart instead of adding them into one Net, Tax and Gross figure.
  A mixed-currency total names each currency once, a group that moved goods
  both ways shows each side's money rather than a per-currency sum of the two,
  and an empty register's *Go to documents* opens the document list rather
  than History.
- The small Net, Tax and Gross labels on the warehouse register's grouped
  cards are dark enough to read on a phone.
- The reorder screen writes every quantity with its unit, leaves the reserve
  out when the reserve locations hold nothing, and no longer names a supplier
  beside a shortage that is already ordered in full.
- A correction no longer offers to take back more than it can apply: a
  receipt line's ceiling is what its record still holds less what a draft
  correction already claims from it, and when a line offers less than it
  executed the correction window says why, naming the draft correction that
  already holds part of it. A correction refused when applied can now be
  deleted by the member who wrote it, instead of keeping the line out of
  reach until a manager removes the draft.
- A receipt whose short delivery arrived in several lots names the missing
  quantity on the lot's line, so its plan no longer reads as if that lot alone
  were planned for it; a receipt still being worked does not call the rest of
  its plan a shortage. The stock and the backorder are unchanged.
- A purchase order counts what its receipts brought in the order line's own
  unit. Ten kilograms received against a line of 10 000 g now completes it,
  and 5 000 g against a line of 10 kg leaves it half received; the receipt
  panel's pending figure and the quantities planning sees as still coming
  follow the same count. Orders stored with a mixed-unit receipt are
  recounted when the instance upgrades. The partner report also adds each
  product's sales up in its stock unit, whatever unit the dispatch lines
  named.
- A document a module changes after confirmation is weighed for approval
  again. Raising a dispatch past the value threshold now parks it for a new
  sign-off instead of letting it post under the approval given for the
  lighter document; a change that stays under the limit keeps it confirmed.
- A partner's turnover and last activity now count only completed documents:
  a confirmed document or one still waiting for approval adds nothing until
  its goods actually arrive or leave, so an issued delivery no longer reads
  together with an order that was never sent. The document count beside them
  keeps listing every document that has left draft unless it was cancelled.
- Warehouse: the phone's issue and move lines name their unit, an approval
  card names the products of the request and in Polish and German counts its
  lines in the words of the document screens, the move and issue screens no
  longer promise to keep a line they would refuse, and the document
  register's clear button stays beside the count on a phone.
- An account that may set up approvals is no longer told to ask its
  administrator when a document has nobody to approve it: the notice, the
  confirmation and the refusal lead it to the new workflow form.
- A stock-take adjustment or a correction in the history states the
  difference it wrote, product by product for those it names, and a closed
  production run lists its labour and fixed costs under the ingredients, so
  the lines add up to the total.
- A booked receipt names at the top where its goods were put away, also when
  a putaway rule sent them elsewhere, and so does its correction. Its PDF
  states the quantity held in quarantine, and someone who cannot cancel it is
  no longer told about releasing reserved stock.
- A count with no difference is completed without a red warning, and the
  counting screen offers to add a product, not an item. Deactivating a
  partner asks by name.
- The receive form writes quantities and VAT rates as the reader's language
  does, cost amounts show their currency, "+" stays beside a quantity with no
  unit, and on a phone an open camera no longer pushes the buttons of picking
  and receiving off the screen.

#### Prices, numbers and limits

- The unit price box on *Receive goods* is wider, so an amount such as
  4200000.00 is no longer cut off behind the currency and unit written inside
  it.
- Price fields on the new purchase order and the price list form keep both
  decimals (2.80, not 2.8) and name the currency inside the field, and a
  document line shows a large price whole instead of cutting its last digit.
- The purchase price field names the unit its figure is per, such as
  "Purchase price per 1 l" for a product kept in millilitres. The audit log and
  a product's history show a purchase price per that same unit, as the product
  page does, instead of the bare stored figure per millilitre or gram. A price
  edit recorded before this release does not say its unit and shows the figure
  as it was. The unit of an order line in the audit log is written in the
  reader's language.
- A new organization starts in the currency its country or its creator's
  language points to — a Polish one in złoty rather than dollars, whether it
  was founded at registration, from the command line or through onboarding —
  and the Prices screen names that currency beside the net price before one is
  entered. An explicitly chosen currency stays as chosen.
- Dates read the organization's own day, not the server's UTC day: a product
  added after local midnight in Warsaw is dated that day rather than
  yesterday, one added in the evening in New York is not dated tomorrow, and
  the rotation ages, a meal plan's first day, the supplier offer being
  ordered from, the document, correction and opening-stock period guards, and
  whether a batch has expired all agree with the calendar the reader is on.
  A document written without a date is filed on the organization's day it was
  written, so the register, the list and the period guard name the same
  month.
- Too long a text no longer ends in “An error occurred”. Text fields stop at
  what the server accepts and say when a limit is reached, search boxes
  included, and the API refuses a long workflow, shopping list or location
  name on its field, and any other text too long to store in words, instead
  of answering with an error 500. Modules can offer the same currencies as
  the rest of the app (`CURRENCY_CODES` and `currencyLabel` in the SDK).
- Forms say what is wrong instead of doing nothing: a negative alert level,
  label count or purchase approval threshold is marked on the field, an
  emptied “Days to prepare” is not saved as zero, and a sheet with no rows
  cannot be imported. The approval threshold is switched off while every
  order needs approval.
- A new sales order offers its currency from a list that names the
  organization's own, and a unit conversion takes its unit from the unit
  catalogue instead of free text.
- Figures say what they count: units beside quantities and currency beside
  amounts on sales orders, shipments, returns, price forms and the pricing
  calculator; units on seasonal peaks, stock reconciliation, batch records and
  reorder rules; the period of a partner's turnover and the name of a payment
  term.
- Lists and reports no longer leave out what a figure depends on: page totals
  say how many records are hidden, a stock take report shows when it was
  counted, and a warehouse document whose units mix products names the product
  behind the one quantity it prints.
- Settings: left empty, the default VAT rate and currency now say what
  documents get. The warehouse profile API adds `country_tax_rate`.
- Warehouse: duplicating a document written before the organization's
  currency changed keeps its prices in the currency they were written in
  instead of relabelling them with the new one, and saving the lines of such
  a draft does the same; a new document still takes the current currency.
- Products: totals under the product list keep their grams and millilitres
  (5.17 kg, not 5.2 kg); the *Low* badge no longer pushes a quantity out of
  its column; the archived product's page names it; *Recently visited* says
  where each of two same-named records stands; and deleting or restoring a
  product shows in the stock movements as such, no longer as an issue and a
  hand-made addition (movement sources `item_deletion` and `item_restore`;
  movements written earlier keep theirs).
- A stored price is shown with its currency and its decimal places in the
  product sheet, a sum under one kilogram or litre keeps its grams, and a
  long product name or partner name is no longer cut where there is room.
- Editing a product or an equipment asset keeps a price below a grosz: a
  stored six-place price such as 0.007990 opens as 0.00799 and is saved back
  unchanged, instead of being cut to four places and rounded to 0.008 when
  the record is saved, even only to rename it.
- A product priced before the organization changed currency can be edited
  again. An edit that leaves the price alone keeps the price and the currency
  it was written in; the product sheet says which currency that is, and a
  price entered again is saved in the organization's current currency. The
  currency warning in Settings says what happens to priced products.
- Stock priced before the organization changed currency can be moved again: a
  partial transfer, an opened package and a count that finds the goods on
  another shelf carry the amount and the currency the record was written with,
  instead of refusing them against the organization's new one. Such a
  document can be approved and completed, and a product entered anew is still
  priced in the organization's current currency.
- An asset's price kept in a currency other than the organization's is no
  longer labelled with the organization's currency in the edit form. The
  field names neither currency, and a note says which currency the saved
  amount is in and that a price entered again is saved in the organization's
  current currency.
- In Polish and the other languages that write a decimal comma, an
  ingredient's price, a recipe's processing loss, what a batch made and what
  it used now show and take the comma while you type.
- With **Show inventory value** off, editing products in bulk and importing
  them still offer the purchase price where the records' location, or a
  location above it, tracks Price, and an imported price is kept instead of
  dropped. The switch's description now says that it hides aggregated stock
  values, not a product's own purchase price.

#### Rentals and equipment

- Equipment says more where it is asked. Issuing several assets at once takes
  an expected return date, so those loans reach the overdue report too. A
  location's description shows on the Locations list. The status filter offers
  Retired, and the category filter lists only equipment categories, not ones no
  asset can be filed under. When a repair is logged today, the choice to mark
  the asset as in maintenance stands beside Save instead of at the end of the
  scrolling form.
- On a phone, the rentals calendar shows a long model name whole above its
  units: it wraps to the screen's width instead of running off the edge.
- An asset's history now shows what happened to its record: edited fields,
  named as the asset form names them, with their old and new values, moves,
  archiving and restoring. The audit log
  lists an edit of one field, such as the serial number, under Asset instead of
  Product, and writes a planned return or a campaign deadline as the day that
  was entered. Entries written before this keep what they said.
- The equipment list on a phone shows each asset's warranty end with the same
  Expired, Expiring or Active mark as the desktop table, so a warranty about
  to run out can be spotted without opening the record.
- On the rentals booking sheet, the quantity buttons are announced as
  Decrease and Increase instead of Less and More, so their names no longer
  collide with the phone navigation's More button.
- Rentals: unit pickers, lists and calendar rows name a unit by its serial
  number, asset tag or label code, or by a short code where identical units
  have none, so they can be told apart; the
  calendar opens with today's column beside the row names on a phone and rolls
  back to it with Today, the any-unit note appears only when that row is drawn,
  buffer settings moved from service blocks to the module's Settings view and
  no longer start with a preset gap, and an empty bookings list no longer
  tells an organisation with equipment to add it first.
- Equipment: correcting an asset's category keeps its serial number, inventory
  number, manufacturer and model; only the fields the new category does not
  ask for are cleared. The edit form shows the manufacturer the asset's card
  shows, saving or emptying it updates the brand in lists too, and the
  handover protocol prints it.
- Rentals: a booking's units keep one order on every read, so the units shown
  at hand-out and on return stay in the same order and do not swap places
  between two reads.
- The add, edit and batch forms of equipment name Screen Size, Resolution,
  Phone Number, IP Address, MAC Address, Rack Position and Status in your
  language, restoring an archived asset asks a question, and the Assignments
  tab shows a return note whole.
- Equipment notifications: the warranty warning's *Details* opens the asset
  it names instead of the plain overview, as the overdue-return and
  maintenance warnings already do.
- Equipment screens: asset names are no longer cut while there is room; the
  phone bulk bar labels its actions and offers a return only when something
  is checked out; assigning several assets accepts a typed name; the asset
  history says a return came from the holder rather than on their behalf;
  the attestation window says what is still missing and does not ask for
  e-mail settings where no mail is sent; the attestation page shows its
  description to the person answering; and the attestation e-mail writes
  the deadline in the reader's date format.
- Equipment screens: a category that assets are filed under says it cannot be
  deleted and no longer offers Delete; the colour picker shows no two
  identical dots; the template editor and the protocol preview fit a phone; an
  empty template list offers its two actions once; Cancel and Save stay in view
  in the maintenance entry; and the status menu opens inside the screen.
- Equipment notifications write the date the way your country does, say "1
  day" for one day, and leave the serial number out when there is none.
- The valuation by category names assets without a category in your language,
  the audit log shows an asset's price with its currency, and an attestation
  campaign's entry says what happened to it.
- Equipment: a maintenance entry can be edited, so a cost learnt later goes
  into the entry a return opened. The *Assignments* tab shows the note written
  at hand-out, a handed-out asset is no longer offered *Available* only to be
  refused it, the asset page states the useful life once and counts its years
  correctly, the fleet valuation names why assets are left out of the sum, the
  archived places stay under the equipment navigation, the two add buttons of
  the asset form look alike, and the status menu stays on screen on a phone.
- Rentals screens are easier to read and harder to get wrong. Today, Calendar,
  Bookings, Kits and Service blocks sit in the module bar under one heading.
  An organization with nothing in it yet is told how to add the first
  equipment or booking instead of that nothing matches its filters, and the
  calendar has a New booking button. A new booking, block or buffer rule
  starts with nothing chosen, a block starts in the future, and deleting a
  block or a buffer rule asks first. A kit card shows the kit's note, a
  booking page is headed by the borrower and says why a reservation whose time
  has passed cannot be handed out, very short loans can be read on the
  calendar, and the guide is written around what you choose.
- Equipment: a bulk return uses the words of a single return, its condition
  choices stack on a phone, the *Assignments* tab draws its buttons with the
  icons of the asset's header, the fleet valuation says how much purchase
  value is outside book value and depreciation and fits its category table on
  a phone, and *Fleet by category* says how many categories it leaves out.
- Equipment categories are listed in the order of the names shown, and an
  expired warranty stands above one about to end.

#### Imports and exports

- The exported item sheet heads the column of an opened package **Opened**, in
  the reader's language, as the screens name it. It was headed "Custom:
  opened", as if it were a field a person had added.
- The product export is written in the words and units the screens use: column
  headings, units, the built-in category names and the explanatory sheet come
  in English, Polish, German, Spanish, Portuguese or French, and a partly used
  package reads "225 g" with its package size instead of 4.5 pieces. The
  file imports back as it stands, and a built-in category typed by the name on
  screen is recognised instead of being created a second time.
- An import's result lists every row that was added, filed under a product
  already here, updated or left alone, with the product it was matched to and
  what matched it: a barcode, say, or the name. A row filed by its barcode
  under a product of another name says so, rows updated and left alone have
  their own counts beside the total, and the exported Read me and the guide
  say what a barcode on a product does.
- Re-importing an edited export updates the records it names instead of adding
  their quantities a second time. Product import opens in Overwrite, which
  writes the row's columns — the quantity column as a stock correction
  movement — onto the matching record, and matches a row carrying no code by
  its name and brand. The export writes every record's Position ID, so a row
  whose brand or other columns were edited still reaches its own record; a
  lone row that fits several records without such an id is refused rather than
  overwriting an arbitrary one. A sheet that lists a product on several rows
  writes one record per row, and a row beyond the records already here becomes
  a new record of that product. The Add anyway mode warns how many rows will
  add their quantities again whenever any row does, and an import reuses
  categories visible across the installation instead of founding a duplicate.
  **Breaking** for API clients of `POST /items/import`: an omitted
  `on_label_match` now overwrites matching records rather than adding new
  ones; send `add` to keep the previous behaviour.
- Warehouse documents: a number typed in lower case on the scan page finds its
  document. Both CSV exports of documents read in your language, with type and
  status in words and a decimal comma where you write one; the export of
  selected documents also names the currency and prints the time in your zone.
  A script that reads either file gets words where it got codes.
  Lists show what a correction or a write-off was worth. A cancelled document
  no longer calls its lines done, on screen or in print, and a printed receipt
  keeps its signature fields on a page with its last lines. Each printed line
  stays whole on one page with its number and status when a document runs over
  a page.
- Imports: a sheet refused for going past the 10,000-row limit now says the
  import has too many rows and asks for smaller parts instead of calling a
  pasted sheet a file.
- Scanning and imports: pressing *Scan* with no code says so; the import
  preview marks a quantity or price that is not a number; and the product
  export names the unit of its *Weight* column and drops the internal
  `emptied_from` column.
- Products, scanning and imports: a purchase price headed in your language
  (*Cena zakupu*, *Einkaufspreis* and so on) is imported instead of silently
  left out; a receipt held back for quarantine says so; the question about a
  surplus delivery names the unit; a read-only account sees the notice on the
  scan screen and is not offered *Add new product*; and Escape on the
  nutrition scanner no longer also closes the product sheet beneath it. When
  no AI connection is set up, a photo scan says that instead of blaming the
  photo. Smaller fixes reach the archive list on a phone, unit plurals in
  recipes, the recipe spice box, the Polish JSON example and the import dialog.
  The scan screen fills the room below its title instead of running past the
  bottom of a wide window.
- An import names the products its rows matched, and the columns of the
  paste example in every language are read as written there.
- Exporting the movement ledger, the stock on a date, the value statement or
  a batch trace no longer stalls the rest of the application while the
  spreadsheet is written. A 50,000-row movement export took about eight
  seconds, and every other request of that worker waited for the file; the
  workbook is now built beside the request, so the screens keep answering,
  and the file itself is unchanged.
- A pasted sheet whose analysis fails stays in the import box as it was left:
  a row refused for a mistake can be corrected there and analyzed again,
  instead of the reader having to copy the whole sheet from its source once
  more.
- Imports: the warning about a category that cannot be imported from a file
  puts the category's name in quotation marks.

#### Screens, phones and scanning

- A print template whose document type the module does not know no longer
  shows the stored code, such as "DEFAULT", under its name. It reads "Unknown
  document type", the editor offers it under those words, and renaming such an
  equipment template saves instead of being refused.
- The stock reconciliation page says when it was last checked instead of
  "just now", counts plain differences instead of "product-location pairs",
  and says under the table that its total mixes units.
- Long names, amounts and labels stay whole on narrow screens. The value tiles
  on Equipment and in the sales report move to the next row before an amount
  loses its currency, *Safety stock* in the reorder rules and the MCP Server
  address no longer break inside a word, and a production ingredient that is
  short says so across the card. A long shopping list or place name wraps
  inside its card or window, and a place's name stops at 100 characters while
  you type it. The roles list shows every area a role works with.
- A greyed-out button says what it waits for. Adding a product, saving a
  location, finishing a batch and renaming a recipe tag name the field still
  to fill in, or ask for a quantity greater than zero. A product form marks an
  emptied name and a negative quantity at the field while you type. An asset's
  page prints why Retire and Archive are unavailable on a wide screen too, not
  only on a phone.
- *Codes and labels* no longer says there are no locations above a list that
  shows one. A top-level location with nothing inside is named, with why the
  template gives it no number. A shelf with nothing inside, which can take a
  number, gets *Renumber by template* instead of that message.
- On a phone, a row of status filters or tabs that does not fit shows an arrow
  at the edge, and a tap on it brings the rest into view. The last options were
  cut off there and looked missing. The filter button beside the row stays in
  place, and the Statistics tabs keep to one line, level with the settings gear.
- On a phone, the line above the list of labels says "Select all" beside its
  checkbox, where it said only "labels".
- Long names, large quantities and long words, such as German compounds, stay
  inside their cards, tables and forms on phones and tablets, where they ran
  over the edge or under a button. On a narrow phone the product cards of a
  location show the name in a readable column, and the opening stock import
  keeps its close button on the screen. In the product table a long brand no
  longer pushes the product's name out, and the "Low" badge no longer covers
  the location.
- Forms mark their required fields, and a button that waits says what for:
  completing a batch, recording a return, standing orders, templates,
  webhooks, putaway rules, categories, collections and the password change.
  Saving an empty equipment form marks every field that failed, and a member
  who cannot cancel or undo a batch reads whom to ask.
- Dialogs and rows that broke apart hold together: the recipe's ingredient
  rows, order and standing-order lines on a phone, the invitation row under an
  error, long amounts in the warehouse history, template placeholders, and the
  new production recipe, which now uses the page's full width. The customer's
  withdraw question shows its two answers as buttons.
- The label window for products, batches and shelves shows the size range each
  field takes and waits for a size in it: typing 50 no longer asks for a 5 mm
  label on the way. A size left out of range is marked on its field, and
  Download and Send to printer wait until it is corrected.
- On a phone, a long place name written as one word, or a sentence stored
  through the API as the reason for archiving, no longer pushes Restore off
  the screen in the archived-products list: it breaks onto the next line.
- Text on a phone is no longer cut off, squeezed or out of reach. Names of
  categories, places, assets and holders wrap in full, launcher tiles show
  their whole description, figures keep their units, and tables, dialogs and
  card headings fit the screen. Sales and Rentals reach their views from the
  bottom bar instead of a second row of tabs, a tab strip scrolls to the open
  tab, and a document layout preview can be opened at paper size. On a wide
  screen, long location paths, movement dates and names read in full too, and
  a location's product list names the category and shelf under each product, so
  the row's actions are no longer cut off. Where the screen is narrower, on a
  tablet or a small laptop, the list moves the dates, and then the quantity,
  under the product's name, so Edit and Delete stay in view without scrolling
  the table sideways.
- A print layout preview on a narrow screen can be zoomed in to read it.
- A phone no longer says that a barcode scanner can be used on the screen.
  Nothing tells the app whether one is connected, and someone with only a
  camera went looking for hardware they did not have. A connected scanner
  still works there; wider screens keep the hint.
- On a phone, a module's name in the header wraps onto a second line
  instead of ending in an ellipsis, so the whole name stays readable
  while the switch still ends before the search button.
- Empty and dead-end screens say what to do next. Approvals names the missing
  workflow, filtered stock and movement lists offer to clear the filters, an
  order with no receipts leads back to the order, and a view-only account reads
  the organization's currency and time zone and is not offered the sales import.
- Small gaps in feedback are closed: today is marked on the production plan,
  a missing ingredient is named, a sales task names its customer, issuing an
  asset says to whom, controls with nothing to act on are disabled, and stock
  rows sort by the full location path.
- Screens lead on instead of stopping. A record that is not there keeps its
  heading and back arrow and says why; an unknown label code offers the label
  pool, an unfinished batch's record offers the batch, a warehouse without
  locations offers to add them, and a refused disposal of a checked-out asset
  links to the asset, whose product page now says who holds it. Product names
  in movements and document lines, a sales order's number on its issue, and a
  task's sentence for a reader without its button are links.
- Navigation keeps its place. The warehouse's office screens keep their tab
  underlined, the purchasing tabs have no back arrow, partner tabs stay in one
  order, one Back leaves the page asked for before sign-in, and the document
  register returns with its dates, type and open groups.
- The order link dialog issues and copies the link for a customer who has
  none. The value movement statement says which setting hides it, the email
  settings open where no mail server is set up, and the photo recognition card
  points to Settings → AI connections for its key.
- Scanning: a product code nothing recognizes now offers to add the product,
  with the code saved as its barcode and the name the catalogue knows already
  filled in; searching for the code stays beside it. The public demo's banner
  also invites visitors to scan an ordinary product barcode with a phone.
- Confirmations and sheets say what they do: “Remove 1” on a product's page
  now asks for the amount and reason like the product list does; disposing of
  an equipment record asks in the asset's words instead of naming it a
  product; a partly used pack waits for Save after a quick share so the use-by
  date can still be chosen first; the move-location picker names the place
  being moved; a location that still holds records is not offered for deletion
  and the delete confirmation no longer promises records move to a parent.
- Labels and tags: the label count can be emptied while retyping so typing 20
  produces 20, cancelling a label batch clears its count and description for
  the next batch, renaming a tag onto an existing tag is styled as a warning,
  and a rename refused from Enter shows the reason and refreshes the removed
  tag out of the list.
- Screens line up: on Codes and labels the Place picker sits level with the
  search field and the print button; on a phone long button labels in the
  label, booking, production-batch and reorder-rule forms no longer split onto
  two lines or run off the screen; order links, the document register,
  document scanning, the warehouse board and the settings menu line up too.
  “Add equipment” in a booking and “Add your own card” on the board are
  shorter.
- The ingredient conversion list keeps the System or Custom badge on a phone,
  under the conversion's name, so a built-in conversion can be told from a
  custom one without scrolling sideways.
- Warehouse screens: on a phone the Issue and Move action bar no longer covers
  search results or a picked product's Add and Cancel buttons; a price suffix
  such as “zł / kg” no longer overlaps the figure typed into the field and an
  order line that names only its unit still reads its price per kilogram; a
  purchase order form previews the gross a blank VAT field will be saved at;
  a stock take line's own note appears beside its reason in the report and in
  the adjustment document; closing an edited draft says only the unsaved
  changes are lost; Undo is not offered on a receipt whose stock later
  movements used, and undo refusals name “New correction”; and a correction
  line refuses a quantity past what can be removed instead of replacing it
  with the limit in silence.
- Shared controls are consistent across screens: checkboxes use the app's
  green instead of the browser's blue, select values and placeholders match
  the weight of inputs beside them, toasts use the app's typeface, button
  icons keep the standard gap, header icons share one centre line, and the
  line-items table header sits inside its rounded card.
- Jar and product barcode labels with a long product name print at the offered
  sizes, including 50 × 24 mm, 62 × 29 mm and 18 mm high tape: the name and the
  lines under it shrink together until the barcode keeps its readable height
  and, when the ingredient list and allergens are ticked, leave that block its
  legal minimum size, instead of refusing the label.
- Purchase orders: in the desktop list the order number starts at the same
  left edge as the Number column heading instead of 16px further in.
- Production, products and locations: the recipe scale button keeps the fields'
  height and no longer squeezes the servings field on a phone; price fields keep
  their place when a validation message appears, carry visible labels and open
  in the default unit; ingredient labels line up with the unit hint under the
  unit; cost card titles align; long names wrap where there is room; finished
  batch tiles share one grid and source lines take a full-width row on a phone;
  a partly used package's size sits under its quantity and action icons stay
  aligned where the plus is missing; the last statistics tab fits, the unit
  sheet reaches the bottom, location check choices stack in a column and Add
  place sits on the right.
- Webhooks: the event picker names the production events in the reader's
  language instead of showing raw keys such as `maker.batch_cancelled`; the API
  key list writes dates the way the rest of the app does (`17.12.2026`),
  without an abbreviated month.
- Empty lists and dead ends say where to go next: supplier prices in an
  organization with no suppliers names the missing suppliers and links to
  Partners instead of showing an empty picker, a dead invitation link offers
  the same Close way out as a link without a code, and a failed My Assets read
  no longer sends the reader to the full asset register; long fleet valuation
  totals keep their currency whole and wrap inside their tiles instead of
  running past the box.
- Warehouse documents: every section card on a document's page uses the same
  inner gutter, so the lines, value totals, delivery costs, corrections and
  stock-movement titles start along one line on desktop and phone; packing and
  shipment cards match.
- Forms and toolbars keep their controls level and the same height: on a phone
  a recipe's number fields no longer shrink below the selects beside them, and
  on a desktop the action buttons in those edit rows match their fields; the
  two AI purpose pickers share a row; the ingredient unit label lines up with
  its neighbours; the ingredient dictionary toolbar buttons match its search
  field; a production run's cost sits level with the rest of its row even
  under a gap note; and a unit conversion's edit row fits a phone with its
  value, unit select and actions in view.
- Shared layouts line up on every screen: settings pages fit the phone gutter,
  dialog footers end level with form fields, tabs match the buttons beside
  them, list controls no longer start after an empty track, paginated lists
  pad evenly, small sheets fill a phone, and field text, hints, labels and
  button icons keep one inset.
- Form footers keep every button label on one line on a phone: a button whose
  words do not fit beside its neighbour takes a row of its own instead of
  splitting the label, so creating a purchase order in German and the sales
  payment and add-lines sheets read whole.
- The line-items header keeps its actions on the screen with their labels
  whole on a phone: when duplicate lines add the consolidate action, the
  buttons wrap onto another row instead of running past the edge of the sheet.
- Layout details across the app: the location code button stays on one line
  and its example placeholder fits beside it, the ingredient settings tabs stay
  on one row with an edge fade while more wait to the right, add-location
  field toggles align their labels beside their icons, badges and column
  headings keep their labels whole, recipe detail sections keep their spacing
  and the production
  actions draw one frame, the roles table keeps its row action inside the edge,
  phone product cards give the location the row's width, the scanner card's
  corners match its surface, and the header, statistics, products, production
  cards and audit log controls line up with their neighbours.
- Warehouse screens: on the stock take count sheet the steppers of rows with
  a difference line up with the others, and the issue stepper's box is as
  tall as its buttons on a phone. The stock take CSV writes units in the
  reader's word, quantities as plain numbers, names the count's location
  apart from the shelf and carries the note given with a reason; the audit log
  says what a save changed instead of repeating the same quantity. The
  missing-tax-ID warning no longer offers to confirm a completed document, the
  delivery cost table of a draft receipt names its unit, prices keep their
  places and tax rates drop the padding zeros in the line editor, pick lines
  write dates like the rest of the document, the products list footer counts
  pieces and packs next to the weight, and stock lines with no batch show
  their expiry date. Several rows, cards and dialogs (receiving, the warehouse
  start, the purchase order dialog, document cards, the correction and return
  dialogs, the supplier and customer pickers) are aligned to one edge, and an
  empty stock take list no longer shows two filled "new" buttons.
- Layout: rentals, purchase orders, equipment, partners and the supporting screens line their controls up. The pickup Scan button sits level with its field and stacks beneath it on a phone, block time fields stay inside the sheet, a return card's checkbox sits inside its card, rental view tabs stay above the page header on a phone, calendar bars end in an ellipsis, and the bookings search and status filter fill the phone's width. A long supplier name no longer pushes the purchase-order date field down, the phone list card gives the supplier its own line with its icon whole, the order detail cards, line numbers and totals share one gutter, supplier prices and settings lose their doubled card padding, reorder-rule labels sit beside their fields, and header and save buttons keep the standard button height. Partner tabs scroll instead of wrapping, type badges stay on one line, e-mail addresses break between words, field labels share their values' baseline, and the data card fills the page. Equipment form labels line up with their fields, cards keep even gaps, header and filter buttons match their neighbours, and the asset list loses its empty band. The approvals queue link shares its row with the warehouse picker, the API key dialog's Cancel button is outlined, webhook actions form an even phone grid, and single-screen modules no longer leave a blank band above the title.
- Scanning: the place a scan will file into stays in sight while the camera is
  off or has failed, with the control that clears it, so a location set from
  its label is not active yet invisible outside the toast and the add form.
- On a wide screen long names no longer break or are cut beside free room in the
  overview's shopping list, the attention list, a location's records and the
  author column of the warehouse history; *Recently visited* leaves out modules
  that are switched off; a small amount taken by a run reads as its stock
  movement does; a refusal naming a unit no longer ends with two full stops.
- Partners: a tab or search that matches nobody says so, instead of saying
  there is no partner yet.
- A list opened from a field, such as the one for moving a product, is titled
  after the field instead of a bare "Select…".
- Label preparation shows the preview first on a phone, the label size keeps
  its unit in lower case, and the label count lines up with the other fields.
  A size typed by hand stays when a label switches between carrying a
  description and carrying none, instead of being replaced by a remembered
  size.
- On a phone the approval workflow editor shows the whole stage name, the
  demo's module tiles no longer break a word, and buttons in the picking and
  coverage views keep their text on one line.
- Smaller layout faults are gone from the scanner view, the receiving sheet,
  location settings and the batch page, and a module tile without a colour of
  its own no longer looks switched off.
- A read-only account is no longer asked to choose what to do on the
  warehouse start screen, and a number of phone and desktop layout faults on
  the document, return, period, category, product and partner screens are
  fixed. A place at a long-named partner keeps its cell to a few lines in
  the product list, with the whole name in its tooltip.
- On a phone: a finishing dialog keeps the box that enables its button on
  screen; long dialog buttons take a line each instead of breaking their
  words; the warehouse settings show every section at once; a location's own
  page no longer repeats the list's notice about hidden locations; the avatar
  menu lines up; and Back after adding a product no longer opens the blank
  form again. The close and reopen period questions read as sentences.
- The location wizard keeps a readable column on a wide screen for a first
  location, its "You will track" card and the quick-add history note are
  legible, and a fridge with nothing extra to record says so in plain words. It
  warns before adding a place whose name one at the top level already has, and
  the place picker tells the two apart.
- A sheet or dialog that opens on a form starts on its first field instead of
  the close button: a partner, a purchase order, a new stock take, a reorder
  rule and a shelf's settings.
- The preview of a built-in document or purchase order layout fills in its
  example partner, addresses and goods in your language rather than in
  English.
- An empty Document templates screen names all four built-in layouts it
  offers, instead of saying that two exist.
- Smaller repairs: the unit conversion tables line up column under column;
  "Packaging" in Polish and "Peanuts" in the allergen list are no longer
  broken or cut; the ingredient name field shows the same focus ring as the
  others; the quantities on a recipe's cost tab line up; `/maker/recipes`
  opens the recipe list instead of "not found"; saving mail or organization
  settings answers "Saved" instead of "Success"; a module card describes a
  missing companion module the same way before and after you switch it on; and
  an always-on module shows one status badge, "Always on", instead of two.
- A shelf label request for locations that exist but have no code now says
  that and where to give one, instead of claiming no label was found.
  Warehouse → Locations names the selected places without a code before it
  opens a label sheet, while a mixed selection still prints the places that
  have one and counts the rest.
- Delete Selected in the label pool leaves labels in use out of both the
  confirmation and the deletion, keeps deleting after another label is
  refused, and says how many were deleted and which stayed, with the reason.
  Deleting a label assigned to a product now points at Free label, which
  keeps the product, instead of only at deleting the product.
- Form fields standing side by side stay level when one of them has a hint or
  an error message under it. In a new purchase order, for instance, the
  scheduled date sat lower than the supplier next to it until a supplier was
  chosen.
- Phone screens: dialog titles are left-aligned and clear of the close
  button, a long action under a notification no longer squeezes its message,
  and menu rows, checkboxes, attachment controls, the batch asset form (which
  now says why it cannot create yet) and the model dialog keep their shape.
  A model's card shows its model number. Put-away names the location you
  chose, an expired replenishment proposal no longer offers to post, a move
  that fails keeps the "did it physically move?" question open, and a draft
  backorder is named as a draft rather than by its internal identifier.
- Deleting a selection of products now says how many were deleted and names
  the ones that were refused, with the reason. Only the rows that were
  deleted leave the selection, so a retry covers just the rest, and the list
  refreshes once for the whole batch. Changing the page, a filter or the
  search clears a selection of rows that are no longer on screen.
- Error and warning text in red and amber stays readable in the dark theme:
  the 600–800 text steps now follow the theme instead of staying at their
  light values, while filled red buttons and red borders keep their colour.
- Products: the list names each record's batch, so two batches of one product
  can be told apart, and the weight hint on the product form shows a total
  only once a unit is picked.
- A logo file that is not a picture is refused by naming the accepted types.
  When the list of modules cannot be read, the top bar and account menu stay
  on screen and the message no longer speaks of workspaces.

#### Wording and languages

- The line above a list that leaves module records out says they belong to
  modules and that showing them is turned off, without naming a setting the
  reader may never have opened. The Grocy import says where the file is in two
  sentences, without Docker paths; the user guide keeps those.
- A document with no totals no longer speaks of "these totals", the period list
  in Polish no longer assumes who closed a month was a man, the person assigned
  to a task on Start reads whole, and a missing rejection reason no longer
  pushes its buttons out of line.
- Polish e-mails and notifications no longer address everyone as a man; the
  Warehouse tile's description is shorter and shown whole; the stock
  reconciliation is explained in everyday words; receiving on a phone lines
  up the quantity box with its buttons; and a read-only account's History no
  longer tells it to correct an entry or to close a month.
- "Recently visited" spells module names as the rest of the screen does, and a
  few Polish texts read correctly.

#### Access, accounts and the journal

- The settings no longer offer *Export* to a role that may not read products,
  nor a search over a member list the role may not see.
- A role that may add products but not see locations is no longer offered *Add
  product*, whose form it could not save. Opened by its address, or from a
  scanned code, the form names the missing permission. The same goes for adding
  equipment and for receiving, issuing and moving goods. A new recipe asks for
  the rights to write and manage recipes; a role that may not read them returns
  to the screen it came from after saving.
- The audit log says in words what happened to rental kits, service blocks and
  buffer rules. A kit lists its equipment by name where it printed raw data, a
  rule is titled by its model or category where it showed part of an
  identifier, and an edit shows the old value beside the new one. Saving
  without a change no longer adds an entry. Entries already in the log keep
  what was written; a category or a place they hold only the identifier of is
  now shown by its name.
- Inviting an address that already has an unused invitation renews that
  invitation instead of adding a second one beside it. The link stays the same,
  the role is the one chosen last, and the seven days start again.
- A warehouse document no longer offers an account that can only view it the
  partner picker, a correction's notes field, the shelf picker on a receipt
  line, the delivery cost form, "Edit and re-submit" on a rejection, or the
  editing and scanning sheets a link would open. The delivery cost form and its
  remove buttons now also wait for the right to manage the warehouse, which the
  server already asked for.
- The audit log reads in words. A module's row says whether it was switched on
  or off instead of printing the organization's id, places are named by their
  whole path, a move from the place for used-up or lost stock names it as the
  product screens do, an approval threshold carries its currency, and deletion
  and equipment fields use the wording of their screens. A record that a
  receipt creates links back to that receipt, and the actor-type filter says
  what it filters. **Breaking** for a script reading `GET /audit-log`: a move
  states each side as `storage_location_id` and `storage_location_name` where
  it had `location`; entries already written keep `location`.
- Join links without their code open the same "link not found" card as dead
  links, with one name for the invitation link and wording that asks whoever
  sent the invitation rather than "your organization". Someone signed in to
  the wrong account sees which account it is — its address wrapping inside
  the card on a phone — and can go back to the app or sign out to accept the
  invitation; an invitation's registration locks the
  invited address and says why, and signing in from an invitation shows it
  and keeps it on the way back to registration.
- An account that may only view is no longer offered what it cannot do. Screens
  with records say they are view only and drop their actions, action columns
  and "add one" hints; screens that are only a form (a new product, order,
  booking or recipe, receiving, issuing and moving goods) say the account
  cannot do this and link to what it can see. The order link pages refuse once,
  the settings of an order link and of production are offered only to whoever
  manages them, and a switched-off module tells a member to ask an
  administrator.
- Viewer accounts no longer meet instructions for actions they cannot take:
  the work board's heading stops telling them to drag cards onto people, the
  purchase-order approval settings stay on screen read-only instead of leaving
  the page blank under the notice, and the archived-products list shows its
  view-only notice, hides the permanent-deletion setting, and describes the
  archive without telling the account to delete products.
- Audit log: a production batch's record creation carries its number, a
  completed batch's total cost carries its currency, a typed price reads as
  one old-to-new change, and a product created with a price shows it.
- An equipment attestation link's key no longer appears in the server's access
  log: the logged request path reads `redacted` where the key was, so reading
  the log can no longer let someone answer an attestation in a holder's name.
  The frontend proxy does the same in its access and error logs, for the page
  address and the Referer.
- The audit log shows a status change as one "from → to" line, names a stock
  take's statuses in your language and calls a draft by its kind.
- Looking a partner up by e-mail no longer fails when the partner has an
  address, which broke "My equipment" and a rental booking for that person.
- A category's creation in the audit log names the same fields its deletion
  does, its module is named instead of its internal tag, and it draws the same
  automatic symbol in the form's preview as in the lists.
- Signing in from an invitation page takes you on into the organization that
  invited you, instead of into your own until you open the link again. The page
  also no longer doubles the quotation marks in a Polish organization name that
  carries its own.
- On an installation or organization that sends no mail, approving an access
  request says so rather than reporting a failed message. A mail that could not
  be delivered gives the common reasons — no answer, a refused connection, an
  unknown host, a rejected password — in your language, and an invitation's
  dates are written like the dates elsewhere.
- A receipt line that names a purchase-order line of another organization is
  refused when the document is saved, with the same answer as a line that does
  not exist; completing or cancelling a document no longer recalculates
  another organization's order lines.
- Saving a recipe ingredient or an "Always at home" entry that names another
  organization's product or custom unit is refused, with the same "not found"
- Saving a reorder rule, a supplier price, a purchase-order line or a counted
  stock-take row that names another organization's product, location,
  supplier, custom unit, batch or user is refused, with the same "not found"
  answer as an id that does not exist. Built-in units and shared products work
  as before.
- A temporary account lock now starts a fresh allowance when it runs out:
  after the thirty minutes one wrong password no longer locks the account
  again, and a completed password reset clears both the failed attempts and
  the lock. An unknown address, a wrong password and a locked account still
  answer with the same refusal.
- A custom role holding administrator access can no longer invite a built-in
  administrator or promote a member to that level; only a member with the
  built-in administrator role can. The organization's last built-in
  administrator can no longer be removed or demoted, and cannot leave it.
  Moving to another organization through an invitation is refused too, unless
  they are the organization's only member.
- A blocked account's refresh cookie no longer serves the organization's
  uploaded files; the media route refuses it like every other authenticated
  request.
- A session ended by the server now says so on the sign-in screen.
- A read-only account is no longer told to edit a price list, add a reorder
  or putaway rule or fill in the issuer, and the safety stock field promises
  an alert, not stock that never falls below it.

#### Modules, the API and MCP

- The settings page of a module that is not enabled says so and links to the
  Modules page, where it can be enabled. It said the module had no settings.
  An address with an unknown module is titled "Module settings", not with the
  word from the address.
- The question before showing only one module gives its reasons in the reader's
  language and with the names the app shows, such as "The “Order link” module
  does not work without “Sales”." It listed English sentences with technical
  names. The focus preview in the API returns the same as `cascade_reasons`,
  which maps such a module to the one it requires.
- Connecting an assistant over MCP is clearer from the first step. The MCP
  Server page asks for the key in the `X-API-Key` header and no longer offers
  the deprecated Bearer form, and the settings sidebar has an MCP Server entry.
  A new key's permissions are grouped by module with a search over them; the
  roles editor's search now also finds a module by its name.
- An assistant is offered only the tools its key may call, described in the
  language it asks for, so a read-only key no longer sees tools that change
  stock. A quantity with more than three decimals, a decimal comma or an odd
  form such as `1e3` is refused with how to write it, where it could be stored
  as another number without a word, and a refusal no longer ends in an English
  sentence.
- Cutting an assistant or a script off shows what happened. A revoked API key
  stays on the API Keys screen, marked as revoked with the date, instead of
  vanishing from it; keys revoked before this release come back to the list
  saying that the date was not recorded. Switching the MCP Server module off now warns that every
  assistant connected with a key loses access at once, and a key keeps the
  plain name of a permission whose module is off instead of an identifier such
  as `mcp_server:use`.
- An assistant connected over MCP now answers what the screens show. It leaves
  out the places and stock that “Module data in general lists” hides and says
  how much it left out, gives each unit and label in the request’s language,
  writes quantities without trailing zeros and each place with its full path,
  and names the products already past their date instead of only counting
  them. The location list now answers real places unless it is asked for the
  virtual ones.
- A change made with an API key, by an AI assistant over MCP included, names
  the key in the product's history and stock movements instead of showing only
  its owner, and both show the reason the assistant gave for a correction. The
  movement export gains `API key` and `Note` columns. Changes made before the
  upgrade do not name the key there, and their stock movements do not show that
  reason either; the audit log shows which key made them, by its name or its
  prefix.
- A failing webhook says where it stands. While it is on, its card names the
  cause of the last attempt, the time of the next retry and the number of
  failures that switches it off. Events raised while it is off are listed in
  the delivery log as "Not sent" and counted on the card, so the gap stays in
  sight after it is switched back on; they are still not sent. Each log row
  shows the attempt number and the product or document and quantity it is
  about. A retry that is due or running is described as such, not by a time
  already past, and a row about used or discarded stock says how much was
  removed.
- Opening one package out of several now sends `item.updated` for the record
  it came from. Only the new record was announced, so a receiver counted the
  package twice.
- Saving a module's settings through the shared settings API is attributed to
  the signed-in person who saved them instead of "System" when the caller
  passes who saved them; calls with no user still say the system acted.
- Webhooks: a test sent to a webhook that was switched off automatically no
  longer raises its failure count, so the card and the notice give the same
  number.
- Example widgets: a refused create, quantity change or delete says why in the
  reader's language instead of leaving the screen as it was, so a press that
  did not go through no longer looks like one that registered.
- Settings > Modules: the card of a module that started only partly names the
  step that did not start to an administrator, who can act on the server log;
  everyone else keeps the general sentence instead of being sent to a log they
  cannot read.
- Settings, API keys and webhooks: an audit log entry made with an API key
  names the key by the name it was given, also after the key is revoked
  (`meta_data.actor.key_name`; entries written earlier keep the prefix
  alone); the webhook form offers events by their description, in one scroll
  with the rest of the form, and can generate the signing secret; the new-key
  form keeps its title and a close button in view; on a phone the button that
  creates a key says so in words; the key texts speak of what you choose; an
  empty webhooks page has one filled button; and the AI connections page no
  longer speaks of a pool.
- MCP server: an allowed host saved as the address a person copies from the
  address bar, with `https://` or a path, is kept as the bare host name and
  then answers that host's requests instead of refusing them with 421; a line
  that names no host is refused with the line it names. Allowed origins follow
  the same rule for `scheme://host`, and the field help says which form each
  list takes.
- Audit log and webhook screens use one name per thing in each language, and
  the audit filter names a disabled module's records.
- An MCP correction or creation leaves one quantity-change entry, not two
  that disagree: the quantity it shows is the one the record stores, the
  entry names the MCP server in your language and the shelf by its name, and
  an adjustment document's type reads as a word rather than a code. The
  adjustment's journal row no longer prints the call's machine key, the
  document names the MCP server in words, and the audit log's CSV export
  keeps the caller's reason.
- Settings and integrations: the product and opening-stock imports name the
  organization's currency over their price columns; the test e-mail is written
  in your language; saving the mail server says what was saved; the audit log
  names a role's permissions instead of showing their keys; a module settings
  page that failed to load offers a retry; long organization, role and API key
  names are shown whole, and the API key table fits a desktop screen with its
  revoke buttons; the MCP setting once called *Allowed origins* is now
  *Allowed web addresses*.
- AI connections: a failed connection test is reported once, beside the
  button, the custom provider is named in your language, and the screen fits
  a phone. A failed product move or removal is also reported in your language.
- MCP tools: a number written with a decimal comma is told to use a point, and
  `create_item` with an unknown location answers `LOCATION_NOT_FOUND`.
- A module that serves a WebSocket endpoint now runs under its own name,
  exactly as its ordinary endpoints do. It can no longer read another
  module's settings or secrets or speak in that module's event namespace; a
  module the repository ships keeps the access it had.
- A Google AI connection reads photographs again: each picture was closed
  before the request left the server, so every request with a photo to Google
  failed with "Operation on closed image" and neither photo scanning nor the
  vision connection test could use it. The picture now stays open until the
  request has been serialised.
- The delivery log of a webhook shows what the server holds each time it is
  opened, including the delivery a test just made. It kept the first answer
  for five minutes, so the toast of a failed test sent the reader to a log
  that still showed the rows from before it; a test, a reactivation and an
  edit now refresh the log as well.
- A module changing or cancelling the document it created in a closed
  inventory month now receives `DocumentChangeRefusedError` with the reason
  `invalid`, as it does for every other rule, and the document keeps its lines
  and its hold. A period-closed error outside that contract no longer escapes
  the module's handler.
- Editing products in bulk now does what editing them one at a time does: the
  modules' update hooks run, a custom-field value the category does not allow
  is refused, and every changed product is announced as `item.updated`, so a
  bulk move or quantity change reaches webhooks and modules. A quantity its
  unit cannot hold is refused instead of saved, a taken serial number is
  refused by name instead of answering a server error, and a product given a
  module's data is filed under that module.
- Webhooks follow the module switches at once: an event whose module was just
  switched off is marked as needing it in a form opened afterwards, and an
  endpoint that listens only to such events shows as silent, both without a
  reload.

#### Several people at once, and a weak connection

- Refused and failed saves say why, in your language and beside what they are
  about. A purchase order or invitation that could not be changed keeps its
  question open and says it was not; a refused customer order says the customer
  was not told; the sign-in request and password pages mark a bad address or an
  over-long name under the field instead of in the browser's bubble; quick add
  marks the refused field; a webhook address is refused under the address; a
  print layout with a mistake says what is wrong with it, not the parser's
  English; a rental block that ends before it starts no longer says the
  opposite; and a production run that changed meanwhile is read again, with its
  state named in words.
- Failed loads across the app now name what could not be read and keep a way
  out. The equipment overview, product list, stock levels, stock-take
  counting, production plan, recipe screens, reorder rules, meal planner,
  purchase-order lookups, rental pickup, order page, AI settings, audit log,
  email settings, module settings and tag manager each say which part failed,
  and offer a retry or a way back where one helps. A bad stock product filter
  says the filter is wrong and offers to clear it; a failed label preview can
  be retried; the product sheet has a close button in every state and only
  promises editing when editing is possible; and the tag manager stays
  reachable after tags fail to load.
- A screen that could not load something now says so and offers another try,
  instead of showing blank or default values. Unread sales dispatch settings,
  a customer's terms or rental buffer rules can no longer be saved over; the
  customer picker in sales, order links and bookings no longer reads "no such
  customer" when its list failed; and the launcher, the booking form, packing,
  warehouse settings and the camera readers say that the load failed.
- Categories: a new or renamed category can no longer take the name another
  one is shown under, such as the translated name of a built-in category.
- Deleting or changing something already deleted elsewhere refreshes the list,
  so the dead row goes.
- A page showing one record, from a purchase order, a stock count and a
  booking to an asset, a recipe, a partner or a module's settings, stays on
  screen when a refresh of it fails: it keeps what was read and what is typed
  over it, says the copy may be out of date and offers to try again, as a
  warehouse document does. Modules get the same notice from the SDK as
  `StaleRecordNotice`.
- Settings, webhooks and MCP: when the server cannot be reached, general
  settings, API keys and document templates show one retry instead of a stack
  of them, and receiving options that fail to load say so; a failed webhook
  test says what happened, and a switched-off webhook is described in plain
  words; the MCP page has a button that copies the address, which a phone now
  shows whole; the stock levels an AI agent reads carry each product's name
  and unit; price boxes on the product form name the currency; long product
  names wrap in the product and low-stock sheets; the settings side bar runs
  the length of the page; the quarantine place is no longer offered for
  receiving steps.
- General settings: when the organization has already loaded and a later
  refresh fails, the page keeps what it read, says the copy may be out of
  date and offers one retry, instead of a retry block for the members and
  another for the invitations.
- A product swiped off the phone list as used up or thrown away is still
  booked when you leave the list before the Undo window ends; only Undo takes
  it back. The toast says what is pending and stays with you on the next
  screen, and answering the same product again before the window ends replaces
  the earlier answer instead of booking both, even if you left the list in
  between.
- A form in a sheet or dialog no longer throws away what you typed when you
  press Escape, tap beside it or press close: it asks first, and an untouched
  form still closes at once. This covers a role's permissions and the new-role
  name, an API key, a webhook, an AI connection, and in equipment the
  maintenance entry, check-out, check-in, bulk return, model edit, new
  attestation, category and document template forms.
- Notifications stop retrying a sign-in the server has refused. A tab left
  open after its session ended kept opening a notification connection every
  thirty seconds for as long as it stayed open, because the refusal reached
  the browser as a dropped connection; the tab now reads the refusal, stops
  asking, and reconnects by itself once the session is restored.
- A product's Movements tab and a batch's movement list and trace keep the
  rows they had when a re-read fails, with a note that they may be out of
  date, instead of replacing them with a connection error.

#### Running it

- The stock take in the demo data no longer counts fewer than nothing: a shelf
  holding one of a product could be shown as counted at -1.
- In the new location window, pressing a suggestion now replaces a name taken
  from an earlier one, also when choosing where the place stands has changed
  the suggestions and that name is no longer among them. Before, nothing
  happened. A name you typed or edited stays.
- To do and a meal plan open faster on a busy installation. Both asked the
  database again for every document, open order, waiting delivery, reorder
  rule or meal; they now read them together, so what they show is the same and
  the work no longer grows with each one. A module can ask the core the same
  way: several locations, the shelves several zones draw from, the batches of
  several products and the stock free for several draws, each in one call.
- Background event handlers, persistent jobs and live notifications recover
  by themselves when Redis is unavailable at startup, restarts while the
  backend runs, or loses its stream consumer groups: events and jobs written
  while the group is missing are handled once it comes back, and published
  notifications reach open sockets again without restarting the backend.
- Sample data no longer gives a person's check-out a location, so the handover
  protocol names the person and keeps the receiving signature.
- A production deployment stops cleanly when Docker asks it to: the server
  drains in-flight requests and exits instead of holding the container until
  the grace period runs out and it is killed.
- The demo's loan desk lends only equipment that had already arrived, so an
  asset's page dates its check-out and return on or after its arrival.
- The public demo's rental borrowers carry a tag for their instance on their
  e-mail address, so the mail catcher shows which sandbox a reminder came
  from instead of stacking every sandbox's mail as duplicates.
- Sample data: the demo seed numbers every storage location it leaves,
  including a virtual Consumed, Inventory Loss or Production place a seeded
  stock move opens after the walk was numbered, so the Spaces list has a place
  in the walk for every location.

### Removed

- The `low_stock_threshold` query parameter of `GET /items`, which was
  documented and had no effect: low stock is decided by each product's own
  threshold. A client that still sends it is answered as before.

## v0.14.0 - 2026-12-09

The third release under the two-week rhythm. Most of it is a new module,
Rentals, which promises equipment for a window and follows it to the desk and
back, and a pass over production that makes it speak a cook's language and
count what a cook weighs. The rest makes it easier to move in, to install and
to keep up to date: a file from another tool, or from Grocy's own database,
brings the stock across, and one command installs or updates an instance.

**For people using it**, bookings of equipment can be made for a borrower,
a kit or a model, handed out and taken back by scan, and a calendar shows the
fleet by day. A recipe is written on a page of its own, a production run can
start from the ingredients put in and records what each ingredient really
used, and a run sized by the meat on the scale scales every other line with
it. A product says how long it keeps, a location can stand at a partner, a
partner has a page of its own, and Statistics has a *Waste* tab. Two people
editing the same product or document can no longer save over each other
unawares, and a write repeated after a lost answer is applied once. The
product import suggests the columns of Odoo, Sortly, inFlow, Zoho, Katana,
BoxHero and Homebox, and **Import from Grocy** takes Grocy's own database
file. The interface is set in Red Hat, and the many fixes come from passes
over phones, wording and the way each flow ends: refusals name what the
reader knows, a record emptied to zero keeps its story, prices below a grosz
are kept, and a read-only account is no longer offered what the server would
refuse.

**For instance administrators**, one command installs Inventari on a server
with a domain or on a Linux computer at home, and another updates it; every
release publishes its container images for amd64 and arm64, and
`scripts/init-env.sh` writes the production `.env`. A large spreadsheet export
is prepared in the background, an instance can publish its own
`security.txt`, and the database plans each read for the organization that
asks, so a very large organization beside small ones answers in tens of
milliseconds instead of seconds. The list of what to do on the way from 0.13.0
is below.

**For module authors**, the module SDKs export much of what Core's own screens
use (a side sheet, `DateInput`, `SheetColumns`, `useLocalStorage`,
`useMediaQuery`, `useQueuedSearchParams` and more), a module can own the
warehouse documents it creates, and a partner's page takes tabs and header
actions from modules. The frontend moves to i18next 27 and a module's
translation overrides apply to its own namespace only; the list below says
what to change.

### Upgrading from 0.13.0

Update as DEPLOYMENT.md's *Updating* says, or with the new
`install.sh ... update` on an installation that runs the published images.
Sixteen changes break a client, a module or a script, and each says what the
affected party must do:

**Module authors, and instances that run a community module**

- **A community module named `rentals`.** The name now belongs to the Rentals
  module this release ships; rename yours before you update.
- **i18next 27 and react-i18next 18.** A module frontend that calls the
  resource store names the language and the namespace apart
  (`addResourceBundle("en", "my_module", …)`; the dotted `"en.my_module"`
  throws), and `Trans` always decodes HTML entities.
- **Translation overrides.** A module's overrides take effect only in the
  namespace named after the module. A module that renames core wording lists
  each such key in the new `adoptedI18nKeys` field (MODULES_GUIDE.md); the
  development console names an ignored key.
- **The cost of a production batch.** `maker_api.compute_total_cost_async`
  answers the whole batch cost — ingredients, fixed costs and labour. A module
  that wants the ingredients alone reads `ingredients_cost` from
  `maker_api.get_breakdown_async`.
- **Line prices.** A module that writes stock-document or purchase-order lines
  passes a unit price from 0 to 99,999,999.99, or none (see *The REST API*).

**The REST API and its clients**

- **Finishing a run with portions.** `POST /maker/production/orders/{id}/finish`
  without `actual_qty` closes a run with portions at what the portions add up
  to, not at the plan; send `actual_qty` to close at another quantity.
- **The shelf-life routes.** `GET` and `PUT
  /maker/production/shelf-lives/{template_id}` are gone (*Removed* has the
  replacement): read and write `shelf_life_days` on the product.
- **The product import.** `POST /items/import` with a mapping that names no
  quantity column adds products without stock; send `count_as_one=true` to keep
  a record per row. A "/" in a location cell reads as a path unless
  `location_slash=name` is sent.
- **Large exports.** Past 5,000 records `GET /items/export/xlsx` answers `202`
  with a job: read it at `GET /items/export/jobs/{id}` until its `status` is
  `done`, then fetch the workbook from `GET /items/export/jobs/{id}/file`.
- **A run's steps.** `steps[].minutes` on a production run is a decimal string;
  read it as a decimal rather than a number.
- **The document register by location.** In `GET /warehouse/register/summary`
  a group's `key` is the location's id; pass that `key`, not a name, as
  `group_key` to `GET /warehouse/register/rows`.
- **The equipment import.** Creating missing locations and categories is on
  unless sent as `false` and takes the `locations:write` and
  `categories:write` permissions; an account or key without one sends
  `create_missing_locations=false` or `create_missing_categories=false`.
- **Ranges.** A unit weight or volume outside 0 to 99,999,999, a purchase price
  outside 0 to below 100,000,000 and a document or order line's unit price
  outside 0 to 99,999,999.99 are refused with a validation error; send one in
  range, or none.
- **Asset attachments.** A refused attachment answers 415 `FILE_TYPE_NOT_ALLOWED`,
  413 `FILE_TOO_LARGE` or 400 `FILE_SIGNATURE_MISMATCH` instead of 400
  `VALIDATION_ERROR`.
- **Batch traces.** An account or an API key that traces a finished batch needs
  `partners:read`; give it that permission.

Not marked **Breaking**, but worth a look before you update:

- The daily log export reads `AGE_RECIPIENT` and `LOG_RETENTION_DAYS` from
  `.env` by itself: change root's crontab line to
  `cd /opt/inventari && ./scripts/export-logs.sh`. The line documented before
  sourced `.env`, which runs the second word of an unquoted value such as
  `OPERATOR_NAME=Jane Doe` as a command, as root.
- The upgrade restarts the database once, because its command gains
  `plan_cache_mode`; there is nothing to do by hand.
- On the published images, `make deploy` pulls and recreates; an installation
  that builds from source and names its files in `COMPOSE_FILE` is rebuilt as
  before. The images need Docker Compose 2.24.4 or newer, and `module install`
  and `module upgrade` refuse on them: a community module still needs the
  build from source.
- The instance answers `/robots.txt` with a file that disallows every crawler,
  `/.well-known/security.txt` with 404 until you put a file in `security-txt/`,
  and a request for another stack's or a backup's file (`/wp-admin`,
  `/config.php`, anything under `/vendor/`) with a plain 404. A module page
  cannot live at those addresses (MODULES_GUIDE.md).
- A reverse proxy in front of the instance now sees `private` on stored pictures
  and files, and `immutable` on a cover whose name carries a digest.
- The Rentals module is switched off on its own and needs the equipment
  register; switch it on under the organization's modules.
- The shelf life the production module kept on its own is moved onto each
  product's card when the module upgrades (on a shared catalogue product only
  where every organization named the same number), and the module's own field
  on the product sheet is gone.
- Deleting a record with the reason **Consumed** counts as use, and **Expired**
  or **Damaged** as waste, in the statistics and the statement of the stock's
  value, deletions already made included, so past figures can rise.
- An opened pack is taken before a sealed one wherever stock is drawn, and a
  reorder alert nets what open purchase orders and unfinished runs will still
  bring, so *Create draft POs* orders only the rest. Swiping a product card
  away asks **Consumed** or **Thrown away** instead of deleting.
- Spreadsheet imports read a day-first date such as "05.11.2026" as 5 November,
  a decimal comma and a currency symbol as numbers, and refuse a date they
  cannot read; the **Leave alone** and **Overwrite** modes of the product
  import also find a product by its SKU or barcode.
- A price keeps six decimal places: the API answers a product's
  `purchase_price` as `"0.125000"` and a recipe ingredient's `price` with four,
  the same number as before for every price already stored.
- `POST /maker/recipes` takes the recipe's `lines` with it and writes both or
  neither; a recipe that can be weighed and is left without `batch_yield_qty`
  makes what its batch weighs, less any `expected_loss_pct`.
- Permissions hold where only half of them did: a completed shopping list
  refuses writes from a stale tab, a permission withheld from API keys after a
  key was issued stops working for that key, and a print job is listed to a
  module reader only when its labels are assigned to that module's records.

### Known issues

These are found and not fixed in this release; each goes out in 0.15.0.

- **After the organization's currency changes**, a product priced before the
  change refuses every edit, a recipe ingredient's price is saved without a
  currency, a document written in the former currency copies its amounts as the
  new one when duplicated, and a transfer of previously priced stock cannot be
  approved or completed.
- **Statistics totals that do not add up.** *Stock on date* and *Statistics*
  include the value of a run in progress in the total without showing it as a
  row; purchase statistics leave out a second delivery added onto an existing
  stock record; partner turnover counts confirmed documents whose goods never
  moved; and the *Waste* tab can say nothing was thrown away although
  write-off documents were posted.
- **Typed input that is lost.** A pasted sheet is thrown away when its analysis
  fails, a form in a sheet or a dialog (settings, equipment) drops what was
  typed on Escape or a click outside it, and a swipe on the phone's product
  list answered *Consumed* or *Thrown away* is dropped if the list is left
  within five seconds.
- **Stock that is offered or counted wrongly.** A reorder rule on a parent
  location ignores the stock on its sub-places, a correction offers to take
  back more than the shelf holds, and a used-up record that is deleted cannot be
  restored although the dialog promises it.

### Added

#### For people using it

- A Rentals module promises equipment for a window and follows it to the
  desk and back. A booking names a borrower (a partner, a member, or somebody
  outside the system with a name and an e-mail), a pickup and a return, and
  lines of a specific unit or a model with a count; the sheet refuses a line
  that does not fit, names what is in the way, and offers fewer units or the
  nearest window of the same length in which enough are free. The calendar
  groups the fleet by model, draws each unit's reserved, handed-out, late and
  returned time beside its service blocks and buffer hours, and keeps an
  "any unit" row for bookings a scan has not resolved yet. Handing out is a
  scan (or a choice) per unit, and the hand-out is confirmed only when every
  line is covered. A unit handed out before its booking starts is taken from
  that moment, so the hand-out is refused if somebody else has it before then,
  and a booking whose window is over is extended before it is handed out.
  Taking back records each unit's condition, and a unit that needs service
  opens a block in the same step, moving a later booking to a free unit of its
  model when one exists or ending the block before it. A unit taken back
  damaged stays in repair with no return date, so a later booking of it is
  named in the same way and moved, or the return goes through only when the
  operator accepts that booking cannot be handed out until the repair is
  closed. Today opens the module
  with the loans past their window, the day's pickups and returns and what is
  in service, and overdue is read from the window rather than stored, its days
  counted on the organization's calendar. A unit the equipment register holds
  in repair is not offered or promised until it is back, and with no service
  block it reads as in maintenance with no return date. A model booking for
  a whole week is accepted when the units busy on one day and those promised
  on other days can still be lined up, and refused when they cannot. When a
  repair or a late loan leaves a promise short on one day, the days that
  still have a free unit stay bookable, and the booking ahead of the short
  one is still handed out and taken back. A cancel
  and a hand-out of one booking at the same moment cannot both win, so a
  cancelled booking never keeps units out; the same holds for a return and an
  extension. A failed cancel stays in its dialog with the reason, and a block
  refused for something other than a booking says why. The screens follow the
  dark theme. The module needs the equipment register and is switched off on
  its own; it ships in the six maintained languages with demo data and a guide
  page.
- Rentals kits: a named set of units and models is booked as one line, is free
  only when every member is, and one scan of its code takes the whole set at the
  hand-out. A loan can come back in parts, the units still out keeping it handed
  out and late. A borrower given with a name and an e-mail is saved as a partner
  by anyone who may add partners, and a booking can be made for a partner who is
  not in the register yet: the partner field of the new-booking sheet ends with
  *Create a new partner*, also when the register is empty, and the partner it
  creates is chosen for the booking while the dates, the equipment and the note
  already entered stay as they were (an account that may not add partners is
  told so in words). The partner's page and a unit's timeline list their
  upcoming bookings, the next one first, and their past ones, a reservation
  whose window passed unhanded among the past. The borrower is reminded by
  e-mail of the units to bring back a day before the return, again before a new
  return after an extension, and once a day while late, counting the days late
  on the organization's calendar. A booking prints a pick list and a hand-over
  sheet, and "Book again" copies a finished one into a new draft. **Breaking**
  for a community module named `rentals`: the name is now the shipped module's,
  so rename yours before you update.
- A production run can start from the ingredients put in. The form begins at
  one batch of the BOM; you change every line to what went into the pot, in any
  unit that converts to the line's (pieces and kilograms where the product has a
  weight per unit), and the estimated output follows as you type, with how it
  was reached: by weight, or by the ingredient there is least of — your choice,
  remembered on the BOM for the next run. What you entered is what leaves stock,
  with the BOM's standard quantity for the actual output beside each line, and
  coming out above the estimate is never refused. A closed run shows the batch's
  yield beside the BOM's and the loss in percent and in money; the BOM lists the
  yields of its recent runs and can take their average as its own. Runs planned
  by their output behave as before.
- Closing a production run records what each ingredient really used.
  Completing a run, finishing one in progress and saving one as already made
  list every ingredient, filled in with what the run takes; change any line to
  what went in, and that is what leaves stock, what the run costs and what the
  chosen batches add up to, with the BOM's standard for the actual output
  beside it. A run in progress takes the extra at its finish, or puts what it
  did not use back where it came from. However a run closes, its output on the
  shelf, portions included, is worth what the run came to cost, even when that
  is nothing; undoing a run returns what it really took. Each BOM has a rule for such differences: allowed,
  allowed after a warning that lists every changed line and amount (the
  default), or refused. A run's notes can be written while it runs and after
  it closes, each change in the audit log, and the guide shows one batch of
  jam packed into jars of several sizes through a bulk product and a packing
  BOM per size.
- Production counts like a cook. A run sized by what goes in follows the meat
  on the scale: type how much meat you have and every other line follows in
  proportion, rounded up to three figures and never finer than its stock is
  kept in (85 g of salt, 11.4 g of pepper); a line you type stays as typed, with a link to follow the
  proportion again. A BOM line, new or already written, can stand for a
  class of meat ("Meat class I"): at the run any cut fills it, the form shows the split of the classes
  put in beside the recipe's as a hint, and the composition says how much of
  each other line goes on a kilogram of the meat. A recipe states its
  expected processing loss beside what a batch makes, and the yield follows
  from what a batch weighs — a casing by the metre or a jar by the piece left
  out of that weight, and named; "Use the average" moves both. A closed run that
  can be weighed shows its processing loss — what went in, what came out,
  the expected loss — amber only past the expected range. A completed run
  can be marked as an especially good batch and made again like this: a run
  from its ingredients starts again at what it put in, a run sized by its
  output at the quantity it was made for.
- A product that has no stock yet, such as one created from a recipe's
  ingredient line, can be edited: its name, its unit, and what one unit of it
  weighs or holds. Click its name on a recipe's composition, or search for it
  on the Products list and choose *Edit the product*. A product that already
  has stock records is edited on them. For API clients,
  `PATCH /items/product-templates/{id}` edits such a product (400
  `PRODUCT_WITH_RECORDS` otherwise), and the stock answer of a product states
  `has_records`.
- Two people editing the same product or warehouse document cannot save
  over each other's changes unawares. When somebody else saves first, the
  second save is refused and the edit form says the record changed in the
  meantime, with a button that loads its current state; on a product your own
  changes stay in the fields you edited. A save that changes only what is
  kept for the product as a whole, such as its low-stock threshold, SKU or
  shelf life, counts like any other, and where several records share a
  product, such a change made through one of them, alone, in a bulk edit, or
  by adding another record of that product, also refuses an older copy of
  the others. For API clients, a product and a document are answered with an
  `ETag` (also as `version` in the body), and `PUT /api/v1/items/{id}` and `PUT /api/v1/warehouse/documents/{id}` accept
  it back as `If-Match`: an edit naming a copy the record has moved past gets
  409 `EDIT_CONFLICT` with the current version, when it was last changed and by
  whom (for a record whose product was changed through another record, those
  two are the record's own last change). A request without `If-Match` is
  applied as before.
- Statistics has a **Waste** tab: what was thrown away over the last 7, 30,
  90 or 365 days, per product, with the quantity, the weight or volume where it
  is known and the value where the goods have a price. A household that records
  no prices sees the quantities. `GET /stats/consumption` carries the same
  report as `waste`.
- A product says how long it keeps: its **Edit product** form has a
  **Shelf life** section with optional days sealed, after opening and frozen,
  and the dates fill themselves in from them. Adding a product dates it from
  today, a delivery line received without a date takes the day it arrives,
  **Use partially** opens with the use-by filled in (a pack opened while
  cooking gets it too), and setting a freeze date, or moving a record into a
  freezer, proposes a new expiry date. Every such date can be changed, and a
  product without a number gets none. A move from Grocy brings the three
  numbers onto each product; only Grocy's days after thawing stay behind.
  For a module: `core_api.product_templates` answers the three numbers, and
  `keeps_until` in the module SDK (and `keepsUntil` in the frontend's) turns
  a day and a number of days into the date.
- A location can stand at a partner: a café selling your jars, a gallery, a
  client's site. **At a partner** in the location's settings names them, and
  the link reaches every location inside it. The goods there stay in your stock
  and its value, and lists and pickers show the location as "Café Lipowa · at
  Lipowa", but a reservation, a delivery or a production run that names no
  location passes over them, and so does a delivery, an issue or a sheet
  import from a warehouse the location stands in, unless it goes to that
  partner. Picking is not sent there, the stock list and the MCP stock levels
  show them with 0 available, the item search offers them to that partner
  only and names the partner, recipes and the meal-plan shopping list do not
  count them as in the pantry, and a delivery from there goes to that partner
  only. The partner's sheet lists what stands at their
  locations, per product in quantity and value. With the Warehouse module it
  also shows what sold there over a period, and **Settle** takes either what
  sold or what is left per product and books the sold quantity as one delivery
  to the partner, at the price given. For a module: `StorageDTO` carries the
  partner, `core_api.locations` answers which partner a location stands at,
  which locations a partner holds and which locations of a warehouse a draw
  for a given partner may take from, `GET /partners/{id}/stock` and
  `POST /warehouse/partner-settlements` are new, and the partner's sheet has the
  slot `partner_goods_extra`.
- A partner has a page of its own, `/partners/<id>`, opened from the quick
  look in the partners list. Its header names the partner with **Edit** and the
  actions modules add; its first tab, **Details**, holds the partner's fields,
  and each enabled module that keeps the partner's records adds a tab after it:
  **Purchases** lists the purchase orders placed with the partner and
  **Documents** its warehouse documents, each tab with the count the partners
  list shows, the latest ten and the way to the whole filtered list. The quick
  look's links to the documents
  and the purchase orders now lead to those tabs, with the same counts, and a
  tab's address opens it directly. For a module author, two slots fill the page:
  `partner_tab`, whose contribution names its tab with the new `tab` field of
  `SlotContribution` (a key, a label, an icon, a count read from the partner,
  and the read the tab needs), and `partner_header_actions`. `GET
  /partners/{id}` answers with the counts the list carries.
- Moving in from another tool: the product import suggests the columns of the
  exports of Odoo (products and stock), Sortly, inFlow, Zoho, Katana, BoxHero
  and Homebox, and maps the SKU, the description, the stock alert and a
  sublocation. It finds a product by its SKU, reads Odoo's `[REF] Name` where
  the catalogue already carries that reference (a bracket naming no product
  stays the name the sheet gives it, so `[2 pcs] Batteries` arrives as
  written), puts the stock of BoxHero's `Qty(<location>)` columns at each
  location, reads a location written with slashes as nested locations (or as
  one name, by the reader's choice), takes the last step of a category path,
  and knows units such as `Units`, `ea` and `each` and their names in all six
  languages. A row whose file names no location goes to the oldest real
  location, never to one of the virtual places. A name too long for the
  product's column is refused with that column and its limit rather than as an
  internal error. The partner import reads a country by its
  name and files a contact person's row with the company it belongs to,
  including a company already in the database. The export's Read me sheet now
  says SKU, stock alert and description are read back.
- A Grocy household moves in from Grocy's own database file. Grocy writes no
  export, so **Import from Grocy** in the products' import dialog takes
  `grocy.db` from Grocy's data folder. Before anything is written it shows
  what the file holds, which locations, categories and suppliers it would
  create, and what stays in Grocy. The move turns Grocy's locations, product
  groups and stores into locations, categories and suppliers, reusing ones
  with the same name — a Polish "Nabiał" goes to the seeded *Dairy* — and
  every batch of stock into a record with its best-before date, price,
  purchase date, shelf, store and opened mark; half of an opened piece is an
  opened piece used down to the half. A unit Grocy names in any of the six
  languages is recognised; one that is not counts pieces and is named.
  With *Shopping lists* on, Grocy's shopping lists come across as well, each
  entry linked to the product the move made; if that part fails, the rest
  still moves and the summary counts the entries as staying in Grocy, saying
  so. Rows switched off in Grocy — products, locations, product groups and
  stores — are counted among what stays. Running the same file again adds
  only batches that are new.
- A warehouse that receives in one step now asks the home-location question
  too. When a receipt is posted, one sheet lists each product whose line was
  put on a location other than the suggested one and offers to make it the
  product's home, with the same refusals and *Don't ask about … again* as a
  put-away. The *Each product has its own location in …* setting shows for
  every warehouse, so one that keeps no fixed places can turn the question
  off.
- An equipment protocol copy that no longer matches its built-in layout can be
  reset to it from the Templates screen, as a warehouse document template
  already could.
- A purchase order template copy that no longer matches its built-in layout is
  marked as changed or outdated on the Templates screen, and can be reset to
  the built-in or have the current built-in copied alongside it — also when
  the copy was made in another language than the one the screen is read in,
  on the equipment Templates screen too.
- A recipe can be written in the measures a cook uses. The ingredient line's
  unit picker offers the household units the conversion table holds — łyżka,
  łyżeczka, szklanka, szczypta, ząbek, kostka, listek — beside the metric
  ones, and the line shows what the amount comes to in the ingredient's own
  unit ("2 łyżki" beside "≈ 19 g"). The cost, the stock check and the pick
  read the line through the table, so a recipe written this way costs what
  its ingredients cost instead of reporting the amount as unknown. The food
  profile seeds the household measures with the other kitchen units, and an
  installation that already has the kitchen measures receives them on upgrade.
- It is said where to ask for help and where ideas go. Questions about
  installing or using Inventari belong in GitHub Discussions, category Q&A, and
  are answered within a day; a feature or a module you miss goes to the Ideas
  category, where others can upvote it. The three install guides end with that
  invitation, the README has a *Getting help* section (bugs as issues, private
  matters and business modules to contact@inventari.app, security reports by
  SECURITY.md), the public demo links Q&A and Ideas from its notice, and the
  repository's new-issue page links both categories.

#### For instance administrators

- Inventari installs with one command, on a server with a domain or on a
  Linux computer at home:
  `curl -fsSL https://github.com/InventariLabs/Inventari/releases/latest/download/install.sh | sh -s -- vps`
  (or `-- home`). It asks only what the reader alone knows — on a server the
  domain and the e-mail address for the certificate, on both the
  administrator's e-mail address and password — installs Docker when it is
  missing, fetches the release, writes `.env`, downloads the published images,
  creates the administrator before the proxy puts the address on the
  internet, and ends by printing the https address. Run again, it changes
  nothing and says so; after a step that failed, it says what failed and
  continues from there. At home it goes through Tailscale, whose certificate
  every phone already trusts, so the camera scans with nothing installed on
  the phone but the Tailscale app; Caddy's own certificate authority stays as
  the way without a Tailscale account (`-- home --local-ca`). QUICK_DEPLOY.md
  and docs/HOME_INSTALL.md open with that line, the home guide says before
  anything else why the camera and staying signed in need HTTPS, and the
  steps by hand live in DEPLOYMENT.md. Every published release carries the
  installer as a download of its own.
- An installation on the published images updates with one command too:
  `curl -fsSL https://github.com/InventariLabs/Inventari/releases/latest/download/install.sh | sh -s -- update`.
  It moves to the newest release, stops if that release needs a value `.env`
  does not give and lists the settings the example has that `.env` lacks, and
  takes a backup and sets it aside before it changes any service. After a step
  that failed it says what failed and, once the services were recreated, where
  that backup is and how to go back; run again, it continues. An installation
  that builds from source updates by hand as before (DEPLOYMENT.md,
  *Updating*).
- Every release now publishes its container images — the backend, the
  frontend and the backup sidecar — to the GitHub Container Registry, for amd64
  and arm64, so a server or a Raspberry Pi can download the stack instead of
  building it: one line in `.env` (`COMPOSE_FILE`) switches the production
  commands to them (QUICK_DEPLOY.md, DEPLOYMENT.md), and the guides give that
  route its own steps for an update, the way back from a failed one and a move
  to a new server. It needs Docker Compose 2.24.4 or newer. The images carry
  the release as shipped, so community modules, which are installed by a
  rebuild, still need the build from source — `module install` and `module
  upgrade` on the images say so instead of writing into a container that
  forgets it, and DEPLOYMENT.md says how to leave the images for the build.
  `make deploy`, `make backup-verify` and `make backup-status` follow the same
  line: on the images they pull and recreate, and run the downloaded backup
  image, instead of building it on the server.
- `scripts/init-env.sh` writes the production `.env` in one command: it asks
  for the domain and the e-mail address, generates the five secrets and the
  encryption key, and never overwrites an existing file. The guides use it
  instead of six `openssl` commands to paste by hand.
- An instance can publish `/.well-known/security.txt` (RFC 9116). The image
  ships none, because the address belongs to whoever runs the instance: put a
  file in `security-txt/` (DEPLOYMENT.md, *security.txt*) and it is served as
  `text/plain; charset=utf-8` from the next request. An instance that provides
  none answers 404 there instead of the application start page, and `git pull`
  leaves the operator's file alone. The legacy address `/security.txt`
  redirects there rather than answering with the start page. A backup that
  has to bring the installation back takes `security-txt/` along, as
  DEPLOYMENT.md now lists.

#### For module authors

- Modules can ask which products are used up often and held by no record
  (`core_api.queries.list_often_used_async`).
- Module authors: the frontend SDK (`@/module-sdk`) exports
  `useReturnTarget`, which reads where a screen entered from another module
  sends its back arrow (`state={{ backTo }}` on the link), and `listedFields`,
  which tells a category's fields apart from the flags stored beside them.
- Module authors: more of the shared parts are exported. The backend module
  SDK gains `register_move_contributor` with `MoveContributor`, `MoveMatches`,
  `GrocyFile` and `GrocyShoppingListEntry`, `refused_rows_file` with
  `RefusedRowsFile`, `UnitPrice` with `PRICE_MAX`, `format_date_for`,
  `get_error_message` and `get_context_tags_of`. The frontend SDK
  (`@/module-sdk`) gains a side sheet (`Sheet` and its parts), `DateInput`,
  `ScrollRow`, `placeListPanel`, `buttonVariants`, `ImportFoundedList`,
  `RefusedRows`, `RecordNotFound`, `QueryError`, `isNotFoundError`,
  `LoadingSpinner`, `useBackToScreen`, `useOrganizationTimezone`,
  `categoryLabel` and the date, organization-clock and quantity formatters.
- Module authors: the backend module SDK exports `SheetColumns`, which reads
  a cell's number or date by what its whole column says — the decimal mark,
  the thousands grouping, a day-first order, and for a price (`money=True`) a
  currency code — so a module's own import door reads a sheet the way every
  other door does.
- Module authors: a module can own the warehouse documents it creates.
  `warehouse_api.create_and_confirm_document_async(..., module=...)` records
  the module on the document, and only that module can then change the lines
  of the confirmed document (`change_document_lines_async`: lowering a line
  releases what it held, raising it holds more or is refused naming the
  record, lines can be removed and added) or cancel it
  (`cancel_document_async`). A document being picked or packed, a picked
  line, and a document a person or another module created are refused with a
  sentence the module can show and a `reason` it can branch on, and a refusal
  changes nothing. Each change and cancellation is in the document's journal
  with the module and the user. With `register_line_remainder_owner` a module
  keeps the unshipped rest of its lines on its own order when a document
  completes short, instead of a backorder; purchase orders use it for the
  lines that name an order line, with no change in what they do.
- The frontend module SDK hands a module `useLocalStorage`, the state form of
  `readJson` / `writeJson`: a value a screen renders and remembers in the
  browser between visits.
- The frontend module SDK hands a module `useQueuedSearchParams`, which edits
  the address without undoing a write the screen has not rendered yet.
- The frontend module SDK exports `useMediaQuery`, so a module screen can lay
  a list out for a phone and a desktop the way Core's lists do.

### Changed

#### For people using it

- The README and the user guide's Production chapter use the names its screens
  use: recipes and batches, not bills of materials, BOMs or production runs. A
  reader who opened the guide beside the app found labels no screen shows.
- Production speaks plainly. A new recipe is written on a page of its own,
  in the order a cook thinks: what you make, what goes in, how it is done,
  and only at the end, if you know it, how much a batch loses. Nothing is
  asked before the ingredients, the save button is never greyed out (a field
  that is missing says so under itself), a new product gets its unit where it
  is added (kilograms unless you pick another), and Escape closes a product
  list without erasing what you typed. Every screen of the module says
  recipe, batch, finish and hold instead of bill of materials, production
  run or order, FIFO and cost layers; in Polish a batch is a *partia* and
  the date it is good until is *Ważne do* on every screen. A batch for a
  product without a recipe names that product and the two ways out, and
  products with a recipe come first in the search. Before a recipe's first batch, what you lack is one
  quiet line with *Add what you have*; the warning waits until the recipe is
  in use. The plan names the weekdays and shows a started batch on every day
  it still takes. Production's settings are also listed among the module
  settings of the organization, and an organization created from the command
  line is named in the language given to it. A recipe's page says under its
  name what a batch makes, offers *Make a batch*, and keeps what is rarely
  changed under *More settings*; its tabs are *Ingredients*, *Cost*,
  *History* and *Label*, all four on a phone too, and the steps sit under
  *Method*. A batch under way shows its
  steps and ingredients, with ready parts and the records folded below. A
  new batch of something measured by weight starts from what goes in, *Add
  what you have* takes in grams what the recipe writes in grams, and the
  German, French, Spanish and Portuguese screens say batch where they said
  production run or order. A recipe whose loss is left empty makes what goes
  in, rather than one unit; a recipe counted in pieces says how many a batch
  makes, and a batch nothing in which can be weighed is asked how much it
  makes. Finishing a batch asks first what came out, says beside it what
  went in and the loss against the one the recipe expects, asks the expiry
  date next and folds the corrections of what each ingredient used. The
  expiry date has one name on the product, stock, receiving and label
  screens as well (*Ważne do* in Polish, *Expiry date* in English), and an
  import sheet is read under either the old or the new column name. For API
  clients, `POST /maker/recipes` takes the recipe's `lines` with it and
  writes the recipe and its ingredients together or not at all; left without
  `batch_yield_qty`, a recipe that can be weighed makes what its batch
  weighs, less any `expected_loss_pct` sent with it, which is checked as a
  loss stated later is. A run in progress reads with the loss its recipe
  expects and what a unit of each line and of its output weighs.
- Closing a production run asks how much came out. Completing or finishing
  a run waits for the quantity and says the plan beside it instead of taking
  it when the field is left empty; after portions an empty finish is what the
  portions add up to. Both dialogs open on the run's batch and say how a batch
  nobody names is named, and the best-before offers keeping times in days
  counted from the day made. **Breaking** for API callers of `POST
  /maker/production/orders/{id}/finish`: an `actual_qty` left out on a run
  with portions now closes at what the portions add up to, not at the plan;
  send `actual_qty` to close at another quantity. `POST …/complete` accepts
  `output_lot_name`.
- A process step keeps its waiting apart from its work. The step editor asks
  how long the work takes and how long the step then waits — curing,
  drying, proving — each in minutes, hours or days; only the work is costed
  as labour. The recipe reads each time in the unit it fills ("1 h", "waits
  10 days"), and a started run shows how long each step waits. The API
  keeps both in minutes, `wait_minutes` beside `minutes`.
- A cost per unit is "—" while any ingredient has no price, on the recipe
  card and list, the cost tab, the pricing calculator and a closed run; the
  cost tab names the ingredients without a price and opens the composition to
  price them. Totals keep their priced part, marked, as before.
- Small amounts on a production run read in grams or millilitres (72 g, not
  0.072 kg), with the rate beside them naming its unit; the dialogs that close a
  run list a small amount of an ingredient the same way (23.4 g of salt, not
  0.0234 kg), and what is typed still leaves stock as the same quantity.
- A closed run that was not weighed says it came out "Below the plan" or
  "Below the estimate", without a warning, where it said "Scrap" and "Loss".
- The interface is set in Red Hat Text, and page and dialog titles in Red Hat
  Display, in place of Plus Jakarta Sans. Text keeps its size: the new faces are
  scaled to the height of the old one's lowercase letters, so every label reads
  as large as before, and words stand clearly apart. A label can take a little
  more room, about one character in twenty; where one did not fit before, it
  wraps or shortens as it did. The fonts still ship with the instance, under the
  SIL Open Font License.
- Swiping a product card to the left no longer deletes the record. It asks
  **Consumed** or **Thrown away** and, after the same five seconds of **Undo**,
  books the record's whole quantity that way. It needs the permission to change
  products rather than to delete them.
- Deleting a record with the reason **Consumed** now counts as use in the
  statistics, and **Expired** or **Damaged** as waste, in the cost analysis, the
  rotation report and the statement of the stock's value too. Deletions already
  made count by their reason, so past figures can rise; restored records are
  left out.
- The "used often" shopping suggestion counts uses per product, across all its
  records, and no longer counts what was thrown away.
- An opened pack is taken before a sealed one wherever stock is drawn —
  production runs, deliveries, reservations and recipe picking — and only
  then the product's FIFO or FEFO order. Cooking suggested an earlier
  sealed pack over the open one; it now suggests the open pack and still
  lists both when the sealed one expires first.
- A production run's best-before comes from the product's **Keeps for**
  days on its card. The shelf life the maker module kept on its own is moved
  onto each card when the module upgrades (on a shared catalogue product only
  where every organization had named the same number), and the module's own
  field on the product sheet is gone.
- In French, Spanish, Portuguese and Polish, a sentence whose catalog lacks
  the plural form a count calls for — an exact million, in most — reads in
  that language instead of in English.
- The purchase order template editor's placeholder list says *Supplier name*,
  *Supplier tax ID* and *Supplier address*, as the rest of the screens do.
- A reorder alert no longer proposes again what is already on its way. What
  open purchase orders still expect of a bought product, drafts included, and
  what unfinished production runs will still make of a made one now cover the
  shortage after reserve: *Create draft POs* orders only the rest, so pressing
  it twice no longer writes two orders, and the To do production task asks
  only for what nobody planned. The alert says how much is already ordered or
  planned (`on_its_way_quantity` in the API; `remaining_to_buy` nets it), and
  a rule covered by orders is skipped as `already_on_order`.
- Purchase patterns count what each purchase brought in. Opening a unit, using
  some of it or moving part of it to another shelf no longer lowers *Total
  spent* and the average price, and a purchase used up to nothing still
  counts. A record whose journal names no quantity at its birth is read at
  what it holds. The *Seasonal products* card shows the five most seasonal
  products, ranked, instead of the first five the database returned.
- A back-dated stock aging report leaves out the receipts made after its date,
  as it already left out the issues.
- The archived products stop counting at 10,000, as the product list and the
  journals do, and say "of more than" past it.
- The freight, duty and insurance of a receipt, and the unit costs they lead
  to, are shown in the receipt's currency rather than the organization's.
- Changing a purchase order's currency clears a line price that was proposed
  from the product's last cost; a price typed on the line stays.
- *Order what is missing* names the product's stock unit on the order line
  when the supplier's price names no unit of its own: 5 kg of oats is ordered
  and received as kilograms, not as "units".
- A recipe card remembers the shopping list picked last in its *Add to list*
  picker and starts the next recipe on it, in the same browser; it falls back
  to the newest open list once that one is completed or archived.
- A product kept in grams or millilitres has its unit price read and asked
  for per kilogram or litre where a receipt, a purchase order, a supplier
  price list or the product's own page shows one: 0,0789 zł/g reads
  78,90 zł/kg. Typing the higher figure stores the same rate per gram or
  millilitre, and the line amounts and totals are unchanged.

#### For instance administrators

- Stored pictures and files are cached by the browser. A cover whose name
  carries a digest of its bytes answers with `Cache-Control: private,
  max-age=31536000, immutable`, so a list of cards shown again sends no
  request for its pictures; any other stored file answers `private, no-cache`
  with an `ETag`, so an unchanged one costs a `304`. `private` keeps a shared
  cache or a reverse proxy in front of the instance from storing them. Each
  file the server does send costs two database queries instead of eight to
  thirteen.
- The application answers `/robots.txt` with a file that disallows every
  crawler, instead of its own HTML page, so a search engine is told to stay
  away from an instance and the sign-in behind it.

#### For module authors, API clients and contributors

- A function in a module is measured by its branches only. The lint rules
  that capped its length, 300 lines per function in the frontend
  (`max-lines-per-function`) and 50 statements in the backend (ruff
  `PLR0915`), are gone, with their lists of exceptions; `complexity` (25)
  and ruff `C901` (15) stay. A component is split where it holds more than
  one responsibility, not to fit a count.
- **Breaking** for a module's frontend: the interface runs on i18next 27 and
  react-i18next 18. A call to the resource store names the language and the
  namespace apart (`addResourceBundle("en", "my_module", …)`; the dotted
  `"en.my_module"` throws), and `Trans` always decodes HTML entities, in the
  translation as in the values, which still render as text. An empty
  translation still renders as nothing.
- **Breaking** for a module's frontend: a module's translation overrides take
  effect only in the namespace named after the module. A key of another
  namespace (a key with no prefix belongs to `common`) is ignored unless the
  module lists it in the new optional `adoptedI18nKeys` field, so a module
  that renames core wording lists each such key there (MODULES_GUIDE.md). The
  development console names an ignored key and a key two modules both
  override.
- **Breaking** for API clients of `POST /items/import`: a sheet whose mapping
  names no quantity column adds products without stock instead of one record of
  each; send `count_as_one=true` to keep a record per row. A "/" in a location
  cell now reads as a path unless `location_slash=name` is sent.
- A spreadsheet export of more than 5,000 product or equipment records is
  prepared in the background instead of inside one request. The notice says
  how far it has got and the file downloads by itself when it is ready, so a
  phone or a proxy that gives up on a long request no longer loses it, and the
  rest of the application answers at its usual speed meanwhile; while the
  sheet of every record of 100,000 products was written inside a request
  (about two minutes), the product list answered ten times slower. A shorter
  export downloads at once, as before. The prepared file is kept for a day.
  **Breaking** for scripts that call the API: past that size
  `GET /items/export/xlsx` answers `202` with a job instead of the file;
  read the job at `GET /items/export/jobs/{id}` until its `status` is
  `done`, then fetch the workbook from `GET /items/export/jobs/{id}/file`.
  A job that ends `failed` says why in `error`.
- For a module: `app.core.module_sdk` exports `read_only_post`, so a POST that
  only reads — a preview or an availability check — can sit behind
  `require_read_write` and answer to the read permission without being marked
  as a write.
- For a module: `core_api.valuation.add_value_to_layer_async` takes a
  negative amount, a cost found lower than the receipt was booked at. The
  units still on the layer give up their share, never more than they carry,
  where a negative amount placed nothing before.
- For a module: an inflow of your own can be declared a purchase, so the
  cost analysis and the spending forecast count the goods you bought in their
  category and in the period they arrived. Pass `purchase: True` in the
  history written when the inflow opens or tops up a record. A top-up, and a
  new record whose history names a `reason`, count only with that mark; a new
  record that names none counts as before. A quantity you raise with
  `core_api.items.update_quantity_async` counts in the total spent with that
  mark, and without it stays a correction. The forecast's top cost-driver
  categories now count what was bought in its window, as the cost analysis
  does, so opening, using or moving the goods afterwards no longer lowers
  their category.

### Fixed

#### Production

- The sale price calculator is no longer offered for a product that has no
  recipe, where *Calculate price* could only answer that there is none; the
  new-run form says the recipe is missing as soon as the product is chosen.
  The calculator names the product whose default margin it shows, and *Save
  as default* is available once a price has been calculated.
- A batch record of a run that takes one product on two lines — once through
  a sub-recipe and once directly — lists that product's batches beside the
  summed quantity and cost, so no line says nothing was taken while the run
  drew it.
- The shortage list in a production run's dialogs and the plan's ingredient
  table keep the missing amount on a phone: below 640 px each ingredient reads
  as a card with *Needed*, *Available* and *Short* labelled under it, so the
  amount that is short is no longer cut off at the right edge at 390 or 360 px.
- A production draft keeps the amount it was planned at when its recipe's
  yield or expected loss changes, and the confirmation now says so instead of
  saying the draft changes with the recipe. The recipe header, cost tab,
  new-batch sheet and run page quote one yield and one cost per kilogram, with
  money at two decimals and the unit named.
- A planned run whose recipe times a step in part of a minute, such as 163.65
  minutes, starts instead of being refused as invalid data: the run's answer
  typed each step's minutes as a whole number. **Breaking** for API clients:
  `steps[].minutes` on a run is now a decimal string, as the formula's
  `process_steps` and the step's `wait_minutes` already are; read it as a
  decimal rather than a number.
- A production sheet filled in as already made follows the amounts typed
  under *Used ingredients*: the list headed *Will leave stock* and the cost
  beside it now name what the save will take and charge, not what the recipe
  asked for. Typing 0.4 of a bag of rye under a recipe that takes one leaves
  and costs 0.4, and a shortfall is judged against that amount.
- A price per unit below a grosz keeps the places it was stored with in
  production instead of being rounded to the currency's two: a product kept in
  grams whose batch costs 0.007 zł a gram now reads "0.007 zł", not "0.00 zł",
  and the run page states the same rate its lines were costed at. Run pages, the
  recipe catalogue and cost tab, batch records, the runs list and the production
  preview show one figure for one price. The pricing calculator's suggested sale
  price and a finished run's result per unit keep those places too, and the
  production preview's total is the batch's own cost rather than a rounded rate
  times the quantity, so a product kept in grams is never priced or measured by
  whole grosze. A formula's reference sale price keeps four places, so 0.001 zł
  a gram is accepted and reads back at that rate on the cost tab and in the run
  preview, rather than refused as a third decimal place or shown as 0.00. An
  ingredient line on a finished run also adds its rate and quantity the way the
  server does, so 67.5 g at 0.018 zł reads 1.22 zł on the line where the run's
  own total already said 1.22 zł, not 1.21 zł.
- The sale price calculator opened from a production run sized by its
  ingredients prices what went into it, not the recipe scaled to the run's
  output: a run entered as 1.7 kg of pork rests on those kilograms and the
  spices beside them, so its total and suggested price match the form's. It
  also prices the formula the run was opened from when the form names one, and
  says so plainly when the quantities on the form cannot price the batch yet.
- Closing a production run sized by its ingredients asks before booking an
  output the ingredients cannot have given. Finishing it, completing it, or
  recording it as already made now names the extra beyond the estimate and
  beyond what went in, and keeps the button disabled until that very figure is
  confirmed; a run left to close at its portions' sum is judged by that sum.
  Before, only runs planned by their output asked, and a slip such as 18.5 kg
  from 2.36 kg went on the shelf without a word. A closing that states less
  of an ingredient than the run took lowers the bound to what really went in,
  so 1.5 kg out of 1 kg of pork is asked about too. For API clients, a run's
  `from_ingredients` and the estimate both carry `put_in_qty`: what went in,
  in the output's own unit, or null when either side cannot be weighed; each
  ingredient of a run carries its own `put_in_qty` as well.
- A 390 px phone shows what production offers instead of hiding it: the
  recipe composition's yield and loss editors keep their save and cancel
  controls on screen, a fixed cost line's description gets a line of its own
  and a refusal stays under the amount, a run card writes its whole number,
  and a German shortage notice wraps the missing amount instead of cutting it.
- A production run whose ingredients have no recorded cost is not read as free.
  Its estimate at closing, its card in the run list and its batch record say the
  cost is unknown and name the ingredients to price, and the preview of a run
  being saved states the partial total instead of a cost per kilogram built from
  the priced ingredients alone. A closed run whose ingredients came out of stock
  with no recorded cost no longer reads as cheaper than its estimate: the
  estimate is shown without a difference while the total leaves ingredients out.
  Such a run no longer offers to fill their prices in on the recipe, where the
  run's cost would not change, since its lines already hold what the stock cost,
  whether the run is under way or closed; a closed run says that the cost stays
  unknown instead, and the recipe's cost tab offers its way to the prices only
  to an account that may set them.
- A production run takes whole pieces. An ingredient counted in whole pieces
  that a run scales to a part of one is taken whole: 30 l from a recipe with
  one sachet of yeast to 20 l asks for two sachets in the preview, the
  shortage, the list of needs and what leaves stock, and is costed so. A
  product counted in whole pieces is not planned as a fraction: 19.5 pieces
  of soap are refused with the unit named. The recipe's own catalogue cost
  still counts the share used. For API clients, `GET
  /maker/breakdown/{template_id}` answers what a run takes, and creating,
  previewing or resizing a run with part of a piece of output is refused
  with `UOM_QUANTITY_REQUIRES_WHOLE_NUMBER`.
- A production run reads one unit for an ingredient. A shortage on a run is
  stated in the unit its ingredient list uses, so a list reading 2.4 kg no
  longer says "short 2,400 g" beside it, and a small missing amount reads in
  grams on the recipe page too. For API clients, a shortage of a line written
  in another unit than the product is kept in also carries `in_stock_unit`.
- Finishing or completing a run no longer puts output into a quarantined
  batch unannounced. The batch field names the batch's state and reason —
  also a batch the run was only planned with, or one typed by name from an
  earlier run — and the dialog waits until the person ticks that the output
  belongs there or names another batch. A run whose portions already hold
  all its output makes no such claim, and adding a portion to a held batch
  asks the same way.
- Quantities on a recipe's composition are edited as you write numbers: a
  line, its yield loss and the batch yield open without padding zeros
  ("13", not "13.0000") and with your decimal mark, and a comma typed in a
  language that uses one is read as a decimal.
- An ingredient with none of it left is estimated at what it was last bought
  for, labelled as the price of the last purchase, instead of being counted as
  having no price. Purchases are what you paid for: goods your own runs made
  or put back, and arrivals nobody priced, do not count. For API clients, a
  BOM cost entry's `cost_source` can now be `last_purchase`.
- The monthly result card no longer stays empty because one ingredient has no
  cost: it says how many runs are left out of the figure and which
  ingredients lack a cost, and a month with only such runs shows no figure
  rather than zero. `GET /maker/production/monthly-result` answers
  `unpriced_orders` and `unpriced_ingredients` beside each month.
- An ingredient's own price on a recipe, and the price typed for an
  ingredient of a BOM, are entered for an amount in a unit of your choice:
  4 for 1 kg, or 2.50 for a 20 g bag. A recipe keeps the price with its unit
  and costs a line in grams by converting it, so changing the line's unit
  later leaves the price as it was; a price saved without a unit is given the
  line's own.
- Add stock, on a BOM that lacks ingredients, asks how much you have and what
  that amount cost, and works out the price of one unit from them; the
  quantity starts empty with the shortfall named beside it, quantities read
  without padding zeros, one sentence says what the price is for, and the
  fields line up on a phone.
- An ingredient on a BOM reads the price its cost estimate uses and where it
  comes from, such as "From stock: 32.00 PLN / kg" after Add stock with a
  price, or the supplier's, where it offered "Set price" all the same. "Set
  price" is left for an ingredient nothing prices; one that has a BOM of its
  own says it is costed from that. For API clients, each line of
  `GET /api/v1/maker/recipes/{id}` carries `price_source` and
  `used_unit_price`, the latter per `stock_uom_id`.
- A step of a BOM's process is written in a field sized for an instruction,
  growing with its text, with the formatting a cooking recipe offers (bold,
  italics, headings, lists and a preview), and reads formatted on the BOM and
  on the run.
- Clearing the notes or the planned date of a draft production order now
  removes them. A recipe ingredient with an amount of ten million or more is
  refused with a message naming the largest amount instead of an internal
  error. The shopping list note from a meal plan states a fraction in stock as
  it is, where 0.75 was written as 0, and a database error while registering
  the document of a finished picking leaves the picking finished. A price or a
  calorie value too large for a recipe, and a number of servings that scales an
  amount past what a picking holds, are refused the same way, and the same
  shopping note writes its quantities with the reader's decimal separator and
  says 0 when nothing is in stock.
- Before a production run closes, its ingredient batches name an ingredient
  made by a BOM of its own as the run takes it — from its stock first — so a
  packing run lists the bulk jam on the shelf, not the fruit it was made of.
- The production list reads a run on the day it belongs to rather than the day
  it was created: a reversed run on the day it was made, a cancelled run on the
  day it was planned for, or started. Its Date column and the recipe catalog's
  *Last produced* column no longer announce a newest-first or oldest-first order
  that the days they show do not follow.
- Production costs read the same everywhere. **Breaking** for modules:
  `maker_api.compute_total_cost_async` answers the whole batch cost —
  ingredients, fixed costs and labour — where it answered the ingredients alone,
  so that it matches `compute_unit_cost_async` times the quantity; a module that
  wants the ingredients alone reads `ingredients_cost` from
  `maker_api.get_breakdown_async`. A formula's estimated cost includes its fixed
  cost lines as well as the ingredients and the labour. The production preview
  heads the fixed costs and labour under their own heading, so they no longer
  read as two more ingredients. A run that cost more or less than its estimate
  says which way in words, the hourly rate in production settings names its
  currency and "per hour", and the card of a cancelled run no longer explains a
  total it does not have. Run cards and rows show the day a draft is planned for
  and the day a run in progress was started, not the day it was created. *Cook a
  batch for stock*, opened again after an abandoned attempt, no longer draws the
  discarded production recipe while its lookup is still answering. One
  production run shows one total and one unit cost on its page, its batch record
  and its recipe history, rounded once. The record's ingredient lines add up to
  the total above them, and the unit cost is the rate the run closed at rather
  than a second division of an already rounded total. A run's own rates now keep
  six places, so a product kept in grams no longer reads 0.02 where the run says
  0.01, and undoing a run or correcting what it used puts the ingredient back at
  what it really cost, not at a rounded rate. The sale price calculator divides
  the batch's cost before its grosze are rounded, so 79.488 zł for 3 kg at 30%
  suggests 37.85 zł, not 37.86 zł. The preview of part of a batch divides its
  unrounded fixed costs and labour too, so 1.85 kg of a 1.35 kg batch reads the
  same 77.29 zł a kilogram as its recipe. A quantity difference below the
  ledger's precision is no longer shown as money, and the gap between a run's
  actual and estimated cost is read from the lines' unrounded costs, so a run
  1.47 zł below its estimate no longer reads 1.48.
- The production runs list shows a run under way. Its *In progress* tab asked
  for a status the endpoint did not accept and answered "Failed to load
  production orders"; the filter accepts every status a run holds, so the tab
  lists the runs being filled.
- The production recipe list prints the product a recipe makes under its name
  only when the two differ, so a recipe named after its product is not named
  twice on its card and row.

#### Recipes, meal plans and shopping lists

- The *Ingredients without a product* screen no longer says *No match* beside
  every ingredient before matching has run. The product column says *Not
  checked yet* until the first run finishes, and only a finished run reports
  that no product matched.
- Importing a recipe opens on the JSON tab when no AI connection can read a
  web page, instead of on a URL field whose *Import* button never becomes
  available. The URL tab says in plain words that reading a recipe from a page
  needs an AI connection and links to where one is set up, rather than naming
  an internal AI purpose.
- A search on the Shopping Lists screen that matches no list now says so and
  offers to clear it, instead of leaving an empty page under a bare "0 results"
  count: the reader could not tell a search that found nothing from their
  lists having disappeared.
- Searching *Codes and labels* for a shelf that stands elsewhere no longer
  says nothing matches: the answer names the location the search was limited
  to, lists the locations elsewhere that match, and opens the one the reader
  picks, so a shelf searched for by its name or code is not mistaken for one
  that does not exist.
- A scanned product's stock sheet names the unit on every figure it prints,
  not only in its total: the quantity beside a record's − and + buttons, its
  reserved and available line, and the *Remove* button now read "5 kg" and
  *Remove 1 kg*, so nobody has to guess whether a kilogram or a piece will
  leave the shelf.
- Entering the stock a recipe lacks refuses a negative amount paid instead of
  accepting it: the price field says the amount cannot be negative, and
  *Add* stays unavailable until it is corrected, so the stock is not written.
  The supplier price form already refuses the same input.
- A meal planner address that names no plan answers with *Plan not found* and a
  way back, and nothing else: the copy button with its "add a meal first" hint
  and the plan settings no longer sit above a plan that is not there, and the
  screen no longer introduces itself as the meal planner.
- A cooking ingredient whose name is typed over keeps its link to the product
  it was matched with, and now says which product that is: the recipe editor
  names it on the linked badge, and the recipe page and the take-from-stock
  checklist name it under the typed name. Cost and stock keep coming from that
  product, so nothing is taken from the wrong one without a word.
- The conversion table of recipes prints its amounts with the decimal mark of
  the reader's language — 0,5 g and 9,5 g in Polish, 0.5 g in English — and a
  new row asks only for the ingredient's name: the name is the key, so nobody
  has to invent an English one to use their own table. Polish calls the
  250 ml cup *szklanka*, the word its recipes use, and keeps *filiżanka* only
  for a coffee cup somebody states on its own row.
- A recipe opened for editing no longer asks *Discard changes?* on the first
  Escape when nothing has been typed. The calorie and allergen defaults the
  form fills in as it opens no longer count as unsaved work.
- Recipes and meal plans read better at a glance and on a phone: a duplicated
  recipe takes the word for a copy in the reader's language, a card says how
  many tags it cannot show, long recipe, plan and collection names wrap instead
  of being cut, and the bulk selection bar stays one row above the phone
  navigation. A reader without write access no longer gets the create form from
  a link, and the read-only shopping panel says where items are added instead of
  telling the reader to add them there.
- A recipe's unit picker names *Kilogram* and *Opakowanie* in full and explains
  its narrowed list only while it is open, instead of repeating the sentence
  under every ingredient; form labels sit flush with their fields. Renaming a
  tag submits with Enter, as renaming a collection already does, and a meal
  plan's copy action stands beside its settings in the header.
- Taking the last ingredient of a recipe from stock finishes the pick
  visibly: the sheet says the ingredients were collected, and the session
  carries into cooking step by step, which no longer offers to take the same
  ingredients a second time. A pick started from a meal plan marks that meal
  and asks for a rating, as finishing it by hand already did.
- A recipe that takes 400 g of flour from a 1 kg bag draws 0,4 of the bag, not
  a whole one. A line written in grams or millilitres is read through what the
  product says one pack weighs or holds, so the preview, the cost, the week's
  plan, the finish dialog and the stock all take the share the recipe asks
  for. A line written in pieces, such as a sachet of yeast, still takes whole
  pieces. Before, every ingredient kept in pieces or packs was rounded up, so
  a bake drew and cost a whole bag and a shelf holding enough read as short.
- A cook started from a recipe's page marks the plan's earliest meal of that
  day, breakfast before lunch before dinner, and never one added after the
  cook began. A meal added to the plan since a cook keeps its **Cook Now**
  button instead of taking the check mark from the meal that was cooked.
- An ingredient the shelf could not fully cover no longer reads as collected:
  the picking row says how much came off the shelf against the whole
  requirement and how much is still needed. Tapping it takes the rest from
  another record, and a resumed session keeps that reading; finishing with
  part of an ingredient left names the line and the amount still needed
  before the cooking is saved.
- A recipe line of a product that states what one stock unit weighs or holds
  can be written in that kind of unit: water kept in litres, a litre weighing
  a kilogram, is entered as 500 g. The composition, availability, what is
  missing and what to buy, planning, costs and the run's draw read the line
  through that statement. For module authors,
  `core_api.uoms.convert_for_product` makes the same conversion.
- A product created from a recipe's ingredient line is kept in the unit
  picked on that line. It used to take the unit of the line added before, so
  pieces became grams and litres became kilograms. A unit a line cannot be
  read in is refused naming both units in your language, and offers recording
  what one unit weighs or holds only where that could help.
- A product a recipe takes both directly and inside a sub-recipe, written in
  different units (rye flour in kilograms in the bread, in grams in its
  starter), is converted before it is added. The run sheet, the number of
  batches on the recipe, the shortage alert, the run list and the plan state one
  quantity in the product's unit, where they added the bare numbers and said
  there was enough. A sub-recipe line written in another unit than the
  sub-recipe yields in (2 kg of a starter made by the 1000 g) makes the right
  amount of it.
- The multi-level view of a recipe states a sub-recipe's ingredients as one
  batch of the recipe takes them, not per batch of the sub-recipe.
- A price or calorie value of 0 typed for an ingredient in the recipe editor
  is saved as 0 instead of an empty field, and a stored calorie value reads
  with your language's decimal mark ("304,5 kcal/100g" in Polish).
- A value that does not fit is refused with a message instead of an internal
  error. A unit conversion with a text too long for it, or a blank one, and a
  nutrition entry with a language code over five characters are refused with a
  message saying what is wrong, and a nutrition value or a unit conversion
  amount too large to store is refused with a message naming the largest one.
  Editing a conversion holds the same rules as adding one, so an amount of zero
  or less is refused there too, and the nutrition dictionary refuses a negative
  value, typed or imported. A database error while sending the notices of a
  completed purchase order, or while withdrawing the approval request of a
  cancelled one, leaves the completion or the cancellation in place.
- Taking back a recipe pick, or cancelling a cooking session, no longer loses
  what was used from the same record at the same moment, and picking an
  ingredient no longer fails when that record, or a document of the same
  product, is being changed at once.
- Picking an ingredient from stock that someone has just used up no longer ticks
  it off with nothing taken. A scanned product barcode takes another record of
  the product when there is one; otherwise the sheet says nothing was taken and
  reads the checklist again. The picking scan answers `not_in_stock` for this,
  and for a product that has no stock at all.
- The meal plan's daily nutrition table adds up one serving of each planned
  meal, as its note says, so a dish planned for eight no longer reads as one
  person's day, and `daily_nutrition_summary` carries the same totals. Grams
  show one decimal and calories none, as on a recipe's own card, so the
  Calories column stays on a phone screen.
- Deleting a recipe collection that holds sub-collections says how many go
  with it; the confirmation only said the recipes were kept. Two moves of
  recipe collections made at the same moment can no longer leave them
  parented on each other in a ring, which dropped them off the sidebar and
  left a delete of any of them waiting for good.
- Recipes that ask for the same goods in two units of one measure — 200 g and
  0.3 kg of flour — put one line on the shopping list and subtract the shelf
  once from what they need together: over 250 g of flour, Bread and Cake ask
  for 250 g, not 0.05 kg. A recipe whose goods the list already carries in
  another unit of that measure raises that line instead of adding a second
  one, and the warning about goods another open list still asks for names
  1 kg of flour against 300 g of it there.
- A product's page shows its nutrition when the figures are stored under the
  names Open Food Facts uses (`energy_kcal`, `proteins`), as a recipe using
  the product already counted them.
- A recipe ingredient refuses a negative calorie figure or price: adding or
  editing one through the API answers 422 naming the field, and a recipe that
  already holds such a figure leaves the ingredient out of its nutrition and
  cost totals instead of subtracting from them.

#### Stock, value and locations

- A product form calls the stock amount *Quantity* whatever the product is
  counted in. A product kept in kilograms or litres no longer shows its stock
  under *Weight* — the word the same form uses for what one piece weighs — so
  editing it is not mistaken for a change to the piece weight; the unit picker
  beside the field still names the kilogram.
- A scanned product's stock sheet names the unit on every figure it prints,
  not only in its total: the quantity beside a record's − and + buttons, its
  reserved and available line, and the *Remove* button now read "5 kg" and
  *Remove 1 kg*, so nobody has to guess whether a kilogram or a piece will
  leave the shelf.
- A product's own page says where its stock is. A record that is the whole
  product names its place once, instead of a second row saying the product is
  in every location; a product counted in kilograms or litres no longer
  repeats its quantity as a separate weight, while a product counted in pieces
  still shows the total weight of the line.
- The *Avg. price* on Statistics > Analytics is what one unit cost, not what
  one purchase came to: a product bought in deliveries of ten at 4.00 and six
  at 5.00 shows 4.38 a unit instead of 35.00 a purchase. On *Stock on a date*,
  the printed sheet and the spreadsheet state what a production run still holds
  as a line above the total, so their rows add up to the figure below them, and
  the spreadsheet ends with that total row.
- Statistics > Waste, and the *Waste reduction potential* card that reads the
  same total, no longer count a write-off that an Undo reversed. A product
  reading 2 pcs after a 2-pc write-off and a 1-pc write-off whose correction
  put the piece back now shows 2 × its unit cost instead of the value of all
  three pieces.
- An opened package is handled in the quantity it holds. A package opened by
  cooking or by *Use partially* can be counted, issued, moved and removed in
  that quantity: a count of the shelf records the 0.8 pcs left in the bag with
  no difference, an internal issue or a transfer carries that remainder instead
  of refusing it as a fraction of a piece, taking all a record holds is no
  longer refused for the same reason, and a warehouse document's quantity field
  shows no *Must be at least 1* under the Add, Issue and Move lines or their
  phone field for 0.8 pcs of a product counted in whole pieces. A purchase
  order, a shopping list, a receiving or a picking line still refuses the
  fraction of a sealed piece, and a whole piece and a fraction together, such as
  1.5, or a fraction typed into a new record, is still refused, saying the unit
  counts in whole pieces.
- A product emptied to zero keeps its story: the *Movements* tab lists the
  receipt and the removal that emptied it instead of saying the product never
  moved, and the record's place names what happened — *Inventory loss* for
  goods thrown away, damaged, expired or lost, *Consumed* for goods used — in
  the record, its note and the used-up list. A price stored in another
  currency stays in that currency: after the organization switched from USD to
  PLN, a 4300 USD record no longer reads 4300,00 zł, on its product page or on
  the equipment asset's information card. On a phone, a stock card
  whose available quantity differs from the quantity on hand names both
  figures, so a held batch of 24 reads 24 on hand and 0 available.
- The inventory overview lists each record that needs attention once, with all
  its reasons (a product both expiring and short no longer repeats and pushes
  another record off the card), keeps each place's bar neutral until its
  expiry data has answered rather than calling it in order, and explains a
  missing replenish button with the reason that applies: the proposals are
  already on the shopping list, or the account may not write one. For API
  clients, the suggestions preview carries `already_listed_count`.
- Purchase patterns count a second delivery added onto a stock record that
  already stood on the shelf: the spend and the number of purchases include
  both receipts, and each delivery is valued at the price it was received
  for, not at the price the first one left on the record. The average
  quantity and the time between purchases follow both receipts too.
- Stock on a date states what a production run under way holds as a line of
  its own, so the rows plus that line equal the total it prints. The
  statistics overview says how much of its stock value is that work, and the
  products list footer counts it too, so the three screens agree.
- A write-off document posted through the warehouse paperwork appears in the
  waste statistics with its quantity and what it cost, and an Undo takes it
  back out. The value follows the same net: a cancelled write-off takes its
  cost back out, so the waste total and the savings card agree with the
  register. Write-offs from the stock screens and from documents now count
  the same way.
- A stock take that closes while a batch record has appeared on one of its
  shelves names every record standing outside its list, with its batch and
  quantity, and refuses to post until they are added to the count. Counting
  the whole batch into the row that was already on the list no longer books
  that number on top of the new record, so the batch ends holding what the
  counter counted. A record added from the *outside the count* bar joins the
  list with its unit, batch and expected quantity and an empty count box,
  instead of a prefilled 1 with nothing to identify it. For API clients,
  `POST /stock-takes/{id}/items` accepts a record without
  `counted_quantity`; the row then waits for its number.
- A blind stock take shows the unit beside each count box, so a number typed
  without the expected quantities beside it still says whether it is
  kilograms, litres or pieces. The expected quantity stays hidden.
- A cooking issue is worth what the recipe took off the shelf. 200 g of a
  one-kilogram bag at 6.49 is 1.30, not 1,298.00, and a recipe costing 7.85 no
  longer writes an internal issue of 1,603.82. The issue also charges no VAT:
  internal consumption is not a sale.
- Stock age and rotation on Statistics count only records that still hold
  stock, so a record used up to nothing no longer adds a phantom category
  row, a slow mover, or an entry to the average and median age. The ageing
  report and the products list now agree on how many records an organization
  has.
- The expiry forecast on Statistics counts only records that still hold
  stock, so a product eaten or thrown away no longer reads as expiring today,
  tomorrow or this week. It agrees with the products list and the overview,
  which already said nothing was expiring.
- Stock value reads keep the currency their cost history was written in.
  After the organization's currency changes in Settings, *Stock on a date*
  names that former currency and states no złoty total instead of showing
  "0,00" and saying the products have no cost history; the value movement
  names it in a quiet period too, when only the stock on hand, and no
  movement, is what cannot be stated, and no longer prints former-currency issues under
  the new currency or balances them with a false "other changes" line. The
  products list footer names the money its left-out positions are priced in,
  and says a position has no cost on hand instead of claiming it has no cost
  history. The amounts themselves are not converted — the Settings warning
  still stands.
- The waste-reduction card on Statistics → Analytics says what its figure
  stands for: a year's savings if every month's waste were halved, measured
  on the last 30 days. It showed 555,00 zł beside 92,50 zł of recorded waste
  without naming the year or the halving, so a forecast read as savings six
  times larger than everything ever thrown away.
- With "Show inventory value" off, a location that tracks Price offers the
  purchase price on the product form, and a set price shows on the product's
  page.
- A stock draw refused for lack of stock names the product and the amounts in
  its unit, with the reader's decimal separator, where it printed an internal id
  and the word "template".
- *Most expensive categories* in the cost analysis count what was bought.
  Using, opening or moving some of a purchase no longer lowers its category,
  and a purchase used up to nothing still counts. A receipt, an upward receipt
  correction or a rescan that adds to an existing record counts in the period
  it happened; a quantity edited by hand does not count, in a category or in
  the total spent, and typing it back down leaves both where the purchase put
  them. A receipt corrected downwards lowers neither the category nor the
  total spent. A customer's return is no longer read as a purchase, there or
  in purchase patterns, and neither a line added to a return by hand nor a
  correction of a return raises the total spent. A quantity raised by hand or
  by a count stays out of the monthly trend and the spending forecast too, and
  *Value movement* lists its value on the line now named *Production, returns
  and corrections* rather than under *Receipts*. Returns and hand-raised or
  counted-up quantities posted before this change cannot be told apart, and
  upward receipt corrections posted before it are not counted.
- A record converted into its product card's unit keeps what was paid for it
  in the cost analysis categories, the spending forecast and purchase
  patterns. This happens when you confirm the unit on a document that moves a
  record without a card: what had been bought is read in the new unit, like
  the price, where 500 g bought for 5.00 and then kept in kilograms would
  read as 5,000.00. A conversion made before this change recorded no factor
  and is not corrected.
- A count a schedule generates for a place with places below it lists their
  records too, each with where it stands, as a count opened by hand does.
- A stock take of a place holding more than 5 000 records counts every one
  of them, and a count a schedule generates holds every record of its place
  instead of the first hundred. Finalizing a count reads the shelf again
  once it has locked it, so a delivery or a pick made in the moment before
  the posting sends its rows back to be counted again instead of being
  written over.
- A stock correction or an adjustment written in a smaller unit than the
  product keeps values its cost layer in the product's own unit: half a
  kilogram entered in grams carries half a kilogram's value, not a
  thousandth of it, so the shelf and its value stop drifting apart. A dispatch
  corrected downwards brings the goods back at what they cost when they left,
  and where the books never recorded that cost the layer falls back to the
  organization's rate, or to unknown when it has none, instead of taking the
  price the goods sold for. A receipt,
  a cost put on a batch after it was posted, or a production run whose figure
  outgrows what a cost layer or a stock record can store is refused with the
  product, the amount and the limit named, instead of ending in a server error.
- Using up the last of something leaves the names of the **Consumed** and
  **Inventory Loss** places as they are. They no longer switch to the language
  of whoever took it, and back with the next person.
- A delivery or a write-off that takes the last unit of a record no longer
  leaves it standing on its shelf at zero: the emptied record is filed under
  the Consumed place, as one used up by hand is, and a correction of that
  document brings it back to the shelf it left.
- A correction cannot be created in a closed month, and a correction whose
  month has closed since it was written is refused with a sentence that says
  to reopen the month, not to change a date its screen does not offer.
- Cloning a product onto a code another card already holds answers the same
  refusal as creating it does, and a new product whose SKU is taken is
  refused rather than answered with a server error.
- Editing a global storage type joins the organization's fork that every
  other reader resolves the type code to, whichever row the heap returns
  first; a module seed location whose name a hand-made place already holds is
  answered with the sibling-name refusal, not a server error.
- A seeded or virtual place keeps its name when another place beside it
  already holds its name in the reader's language. The dispatch, write-off or
  module switch-on that would have renamed it goes through. When the creation
  of starting places finds two places bearing a declared name, it takes the
  same one every time, and an archived place no longer counts as somewhere to
  put goods. An archived main storage stays archived — **Restore** brings it
  back — and no second one is made beside it.
- A product filled in from the Open Food Facts database, by a scan or by its
  barcode, starts without a picture. The picture it took was an address on
  Open Food Facts' own server, so the browser of everyone who opened the
  product asked that server for it, which the privacy page does not allow
  for. Add your own photo in the form; a product saved before keeps its
  address until a photo replaces it.

#### Documents, warehouse and purchasing

- Empty lists offer one filled first move. On the empty documents list, *Create
  your first document* repeats the header's *New document* as an outline instead
  of a second filled button, and step 1 names the receipt with the same code the
  menu and the register use — *PZ* in Polish — rather than the raw *IN* that
  only the numbering settings show; languages that spell the type out in full
  keep the step without a code in brackets. Empty partner, purchase order and
  reorder rule lists show their create button as an outline, under the one in
  the page header, and an empty location list keeps the link to the archived
  locations.
- The supplier-price form names the unit its price is for: with a product
  chosen, the field reads *Price per 1 kg* — or per pack, piece or whatever
  the product is counted in — the same unit the saved row shows after the
  slash. A price copied off an invoice for a pack can no longer be saved as a
  price per kilogram.
- A new purchase order or warehouse document no longer opens its first line
  with the amber *Typed in* badge before anything is written: the badge
  appears beside the product field once a name is typed, instead of sitting
  over the column header.
- A purchase-order draft made from reorder alerts carries the supplier's price
  exactly as the price list states it: a price of 0.0789 per gram stays 0.0789
  instead of being rounded to whole groszy, and the draft's net and gross
  totals agree with the hand calculation.
- A receipt's scanning banner no longer offers a way out that cannot work,
  or that closes the delivery unasked. While a skipped line still waits for
  an answer, the banner offers to answer the skipped lines and leads to the
  receiving summary where *Backorder* or *Not coming* is chosen, instead of
  a *Complete and post stock* button the server refuses. A receipt with
  nothing counted, in a session left open over it, asks before it is
  completed: the question says that nothing will be booked, every line will
  read as a shortage, and the goods will move to a backorder or stay
  expected on their order.
- The document register's date fields and its type and grouping chips stand at
  one height with one label style; on a phone each group's net, tax and gross
  carry their names, and when every type is shown a line says that every type,
  issues and returns included, adds to the total. Invitations explain why
  "Send again" is unavailable and show the whole address and expiry date on a
  phone.
- The document register leaves out a write-off that an Undo reversed, and the
  reversal it wrote, so its type and period totals are the documents still in
  force. A reversal in a later period does not leave the write-off counted in
  the one it was booked in, and the same sum feeds the register's totals.
- An order's lines add up to the footer it prints: net, VAT and gross are the
  sums of the rounded line amounts, and the order form, the saved order, the
  list, the order page and the PDF show the same figures. The tax is charged
  on the line's rounded net — the rule a receipt made from the order already
  uses — and every amount is computed from the full unit price, so 6000 ml at
  0.01998 zł books 119,88 zł rather than the 120,00 zł a two-place rate gives.
- A goods receipt made from a purchase order prints what the order asked for
  in its ordered column, not what this one delivery brought. A five-kilogram
  order received as three and then two now says five on both papers, so a
  short delivery no longer reads as the whole order; a line nobody ordered on
  a mixed receipt prints a dash instead of the delivery's own count, and a
  receipt that names no order keeps printing its expected quantities. The
  totals row follows what the rows show.
- Answering a skipped line on a phone's receiving summary no longer completes
  the document and books the stock in the same tap: the person stays on the
  summary, which opens again if the receipt is left without its button, and
  the stock is booked by the button that says it completes the document. On a
  receipt from a purchase order, the summary now explains that
  neither answer creates a backorder draft and the order still expects the
  quantity, which is what completion does.
- A partner's turnover is the net of the business with them, not the sum of
  every document ever written: a cancelled document no longer counts in the
  document count or the turnover, and a return to a supplier or from a
  customer lowers the figure instead of raising it. A correction follows the
  direction of the document it corrects — an undo included — so correcting
  part of a receipt takes it away and correcting a return puts it back, and a
  return of a return adds its goods back to the turnover.
- Receiving goods no longer dead-ends on a product the catalogue does not
  hold: a search that finds nothing offers the typed name as a new product,
  asks for its unit and puts it on the line, so a first delivery of new goods
  can be finished. The field also stopped telling the reader to press Enter
  for a first result when the search had found none.
- Places are named by their path where two could read alike: the stock-take
  list, the rows of the documents list and of the document register, the
  question whether a location should become a product's home, a warehouse
  document's page, the tasks on the warehouse's start screen and work board, the
  quarantine holds below them and the put-away and replenishment sheets, so two
  shelves called alike in different rooms read apart. The rows of `GET
  /warehouse/register/rows` carry `source_location_id` and `target_location_id`
  beside the names, and a module's own task gets the path when it sends the
  location's id as `place_id` on `WorkItemDTO` beside the name.
- The document register grouped by location gives every location a group of
  its own, headed by its path; two shelves called alike were summed into one.
  **Breaking** for API clients that group by location: a group's `key` in
  `GET /warehouse/register/summary` is the location's id and its `label` the
  name, so pass that `key`, not a name, as `group_key` to
  `GET /warehouse/register/rows`.
- A line price a new document or purchase order refuses is marked on that
  line's price field, and the message names the field.
- A receiving session's line and completion summary read a typed count that
  was raised as "2/1 pcs." and "2 of 1 received"; they now print what arrived,
  as the closed receipt does. The all-locations total on a product page
  follows a stock press without a reload, a product used up to zero no longer
  offers *Remove 1 unit*, and the full Add Item page says where a catalogue
  unit it fills in comes from. A scan's remembered location that has since
  been deleted is dropped from the add form instead of leaving an empty-looking
  field, and the counting search reads every page of a counted location.
  Attention rows and a production order's ingredients name a shelf by its
  path.
- The form that records a delivery cost as a variance on a posted receipt marks
  the amount and the reason as required, as it already did the day, and no
  longer accepts a day after today. A recipe card that can be dragged stays a
  link for a screen reader instead of announcing itself as a button that holds
  other buttons.
- A write-off waiting for approval reaches the approver with the amount its
  cost layers say it is worth, in the approval card and in the notice, the
  same figure the approval threshold weighed.
- A warehouse document stays on screen when a refresh of it fails, with
  anything typed in a form over it, and says the copy may be out of date. A
  dropped connection while a correction was being saved replaced the whole
  page with an error and lost the correction's quantities and reason.
- A delivery line added by scanning a product's code books the batch the
  picker took: the line names that batch and the stock leaves it, so a recall
  finds the customer and the batch left on the shelf holds the right count.
  Lines built from a stock record rather than a product, as the scanner and
  the move screen build them, dropped the batch a picker took when the
  picking closed and left completion to choose one by the product's strategy.

#### Prices, numbers and limits

- A price, a VAT rate, a count or a cost typed with a decimal comma in a
  language that writes one is read as typed wherever a line takes one. The
  receive screen takes a price, a VAT rate and a count, and the amount of a
  delivery cost or of a cost correction on a receipt, where each used to be
  refused; a unit price typed on a purchase order or issue line takes the
  reader's decimal mark too, where a number field dropped the comma, so 125,5 a
  kilogram became 1255 and the converted gram rate was wrong. The six places of
  the stored rate survive the round trip, and the line reads back the price that
  was saved, in the organization's currency. A value of a line the server still
  refuses is said under its own field, which takes the focus, not only beside
  the buttons, and the refusal of too many decimal places agrees with its number
  ("2 miejsca", "1 decimal place") in the maintained languages.
- A price below a grosz or cent is kept. A product's purchase price, its cost
  history, the price typed for an ingredient of a BOM and a price moved in
  from Grocy keep six decimal places, so a price per kilogram survives on a
  product kept in grams: 7.99 a kilogram is 0.00799 a gram and reads back as
  7.99 a kilogram, not 8.00, and 1000 g bought for 7.99 is valued at 7.99,
  whether it is added as stock, received on a document in kilograms or
  typed per kilogram. A 20 g bag of allspice for 2.50 is 0.125 a gram rather
  than 0.13, and curing salt at 4 a kilogram is 0.004 a gram rather than
  nothing; the product's page, its edit form and a recipe's cost read them as
  kept. An ingredient's own price on a recipe keeps four places, in the unit
  it was typed in. The API answers a product's `purchase_price` and a BOM
  line's `typed_unit_price` and `used_unit_price` with six places
  (`"0.125000"`) and a recipe ingredient's `price` with four (`"0.1250"`),
  the same number as before for every price already stored. A Grocy price
  below a millionth per unit is still left behind and counted. For module
  authors, the module SDK exports `PRICE_MAX_DIGITS` and `PRICE_SCALE`, the
  shape of a per-unit price column, and `PRICE_MAX` is 99999999.999999.
- A receipt written in another unit than the product is kept in records the
  price per the product's unit: 500 g at 0.02 opens a record at 20.00 a
  kilogram, not 0.02. A price, or a share of the delivery's costs, that comes
  to more than a record can keep once restated is refused with the figure and
  the limit named, not with a server error.
- A document or order line keeps a price to six decimal places, the same
  width a product's purchase price and its cost layers keep: 200 g of
  allspice at 0.125 a gram is a line worth 25.00, and a 500 ml bottle at
  0.01998 a millilitre is no longer rounded by hand to 0.02. A price with
  more than six places is still refused.
- Ordering what a recipe or a production plan is missing works with a price of
  more than two decimals: the order line takes it rounded to two, and a price
  that rounds to nothing leaves the line unpriced for the buyer to fill in.
- A product's unit weight or volume that is negative, or above 99,999,999, is
  refused with a validation error wherever a request writes it: creating a
  product, creating or editing a stock record, and the quick add after a scan.
  An oversized value no longer ends in a server error. The product forms say
  which field a refused value belongs to, and the weight field states the
  range it accepts and refuses a value outside it before anything is sent.
  **Breaking** for API clients that send such a value: send one from 0 to
  99,999,999, or none.
- A purchase price that is negative, or 100,000,000 and up, is refused with a
  validation error when a product is created, edited, scanned in or added as
  equipment, and when it grows past that ceiling on being restated into the
  product's unit. An oversized value no longer ends in a server error, and the
  equipment import names the cell. **Breaking** for API clients that send such
  a price: send one from 0 to below 100,000,000, or none. While a product holds stock, its edit form
  keeps the unit fixed and says why, and the refusal of a unit change writes
  the quantity with the reader's decimal mark and unit names.
- A line of a stock document or a purchase order takes a unit price from 0 to
  99,999,999.99, typed or imported. **Breaking** for modules and API clients
  that write such lines: pass a price in that range, or none. A price outside
  it is refused when the line is written: an oversized one no longer ends in a
  server error when the receipt is completed, and a negative one no longer
  opens a stock record priced below zero. A quantity that grows past what a
  record keeps on being restated into the product's unit is refused with that
  limit named, not with a server error.

#### Rentals and equipment

- The new-booking sheet says why it cannot save when the organization has no
  bookable equipment yet: the *What* section names the empty fleet and links
  to adding equipment, and the footer explains the disabled *Book* button
  instead of asking for the next field.
- Editing a place under *Equipment → Locations* opens with its current parent
  already shown, so renaming a nested place no longer looks like it is about
  to move to the top level. Choosing another parent in that form now moves the
  place there, as the picker promises.
- On an asset's page, its edit form and the add-asset form, the module bar
  underlines *Assets* rather than *Overview*: those screens belong to the
  asset list even though their address sits beside it.
- A rental booking is written on a sheet wide enough for its form, and its
  pickup and return dates read as a compact numeric day in the organization's
  locale — 09.12.2026 in Polish, 12/09/2026 in English — instead of a month
  name whose year was cut off. The quantity control keeps the model picker's
  height and, on a desktop, its line; on a phone it follows the picker rather
  than narrowing it until the model name is clipped. The chosen kit's whole
  name wraps in its picker instead of being cut on a phone. The Model, Unit
  and Kit tabs keep one block shape and the Add equipment line stays put, and
  the hint above the form's buttons reads as a status line rather than a link.
- Searching for an asset's serial number lists the asset once and opens its
  asset page rather than the product page, where its status and holder were
  missing and *Return* added a unit instead of taking one back. A record that
  carries a serial number is one unit: the product page and the list no longer
  offer to add another, no asset control reads *Return* unless it returns the
  asset, and the API refuses a quantity above one with
  `ITEM_QUANTITY_ABOVE_SERIALIZED_ONE`.
- A batch add no longer hides what failed and why: a refused serial number
  stays on the form with the server's reason, the assets that were created
  leave the list so resubmitting cannot duplicate them, and *Generate and
  assign QR labels* delivers the labels for the assets that exist, or names
  the ones created without one.
- A batch add no longer puts one inventory number on every unit: the shared
  field is not offered, a shared value sent through the API is ignored, and
  only each unit's own number is stored.
- An asset's and a partner's rental history keeps a handed-out loan under
  *In progress* rather than *Upcoming*: only a booking that has not been
  handed out stands under *Upcoming*, while a loan already out has its own
  group and shows its late badge there when it is overdue.
- An account that may read the rentals module but not change it meets no live
  write controls. On Today and the bookings list *New booking*, *Hand out*,
  *Take back* and *Extend* are gone, under the same read-only notice the booking
  page shows; the booking's page offers no *Hand out*, and opening the hand-out
  screen by its address shows the read-only notice instead of a scan field and
  unit choices whose confirmation the server would refuse. The new-booking sheet
  names the missing permission instead of reporting the refusal as a failed
  availability check, and the check itself now answers to the read permission
  because it changes nothing.
- The rentals calendar gives a row the height its label needs, so a long
  model name with its unit number and serial no longer runs into the row
  below at a narrow width or on a phone. On the hand-out screen the scan
  field comes before the unit list, keeping it and the first unit above the
  sticky confirm bar, and its header names the date as the return time.
- A rental booking's history tells every return and extension it went
  through, not only the first hand-out and a full return: each partial return
  names the units and the condition they came back in, and each extension
  shows the end it moved from and to, with the time and the person. The audit
  log reads the same acts in words — the booking is named by its borrower and
  equipment, statuses and the returned units are spelled out, an extension
  says *Extension* rather than *Update*, and moving a hand-out's expected
  return no longer adds a bare *Moved at* line to its entry.
- A rental that is minutes late says so: *Late*, the booking and the
  reminder e-mail read "9 minutes" or "1 day 2 hours" instead of counting any
  part of a day as a whole one. The Polish mail says "spóźnione" rather than
  "przeterminowane" and names the organization and how to answer it. A loan
  due today that is already late is listed once, under *Late*, and no longer
  also under *To take back today*, so the counters count it once.
- A rental return says what each condition does before it is confirmed:
  *Working* puts the unit back in circulation, *Damaged* takes it out for a
  repair with no return date, and *Needs service* keeps it out until the date
  given; the hand-over sheet prints the same plain *Damaged*. A booking that
  finds such a unit refused now names the repair and links to its entry, and
  Today's *In service* lists every unit in repair, including one with no date,
  as the calendar and the equipment register already did.
- A partial rental return's audit-log line is titled in the reader's language,
  as *Returned equipment*, instead of printing the raw `units` field name.
- After a hand-out is confirmed, Back returns to the booking instead of
  reopening the hand-out form with an empty counter. A booking that is handed
  out, returned, cancelled or past its window opens its page, not a form the
  server would refuse.
- Equipment screens answer the small defects of the December review. The asset
  list's header follows the product list — Import, Export, Add, and one menu on
  a phone; the audit journal names the workspace's core entry instead of a home
  kitchen and stops listing every action type in its subtitle, and its German
  export button keeps its label on one line. Equipment import numbers rows from
  the first data row without arithmetic, reports every unreadable cell of a row
  in one pass, and no longer nests two scroll areas on a phone. A fresh
  Equipment & Warehouse organization opens with a neutral warehouse and
  equipment store rather than a server room and an IT store; the public
  attestation marks the asset it requires, says why a report cannot be sent
  yet, and keeps serial numbers whole. On the asset page, category fields read
  in the interface language, money no longer sits beside a dollar sign, the
  notes card has a heading and the purchase price is printed once. A held asset
  offers neither retirement nor archiving before its return and says why, the
  retire question names the asset, a maintenance entry keeps each label with
  its value and its status chip does not wrap, a refused delete keeps its
  question open with the reason, and a load failure names what failed and keeps
  a way back.
- A handover or return protocol prints the checkout time, the return time and
  the document's date on the organization's clock. A Warsaw organization reads
  19:54 for a handover stored at 18:54 UTC, and a return just after midnight
  is dated on the local day it happened, instead of both showing the UTC wall
  clock and sometimes the day before.
- Editing an asset and choosing another place now moves it: the save keeps
  the place the form shows, and the asset's history records the change with
  both places named. Before, the save said the asset was updated while it
  stayed where it was.
- A kit with a long name wraps onto the next line in the kits list instead
  of being cut off with an ellipsis, so two kits whose names begin the same
  way can be told apart without opening either.
- A late rental hold is dated from the day the unit was handed out in the
  booking form too: the form and the refusal to place a service block no
  longer give one loan two start dates.
- An asset that is checked out cannot leave stock while the assignment stays
  open. Swiping its card away, removing an amount from it or opening one unit of
  a record that holds several is refused with "The asset is still checked out to
  someone. Return it first.", as deleting it already was; before, the record
  left stock while the assignment stayed open. A warehouse document cannot issue
  or write off such an asset either: confirming a dispatch, internal issue or
  scrap document that names the record is refused, and so is posting one that
  would take it; the stock stays where it is and the assignment stays open until
  the asset is returned. The check follows the document's removal order, so an
  older checked-out twin blocks a line that names a free unit and the refusal
  names the unit the draw would take. For API clients, `PATCH
  /api/v1/items/{id}/consume`, `/discard`, `POST
  /api/v1/items/{id}/use-partially` and the document's confirm and complete
  endpoints answer 422 `EQUIPMENT_ASSIGNED`.
- An asset held through a partner is listed in **My assets** of the user whose
  e-mail address the partner carries, however either address is capitalised,
  and the asset page words its return as the holder's.
- Locations and equipment screens. A location's detail offers *Moves* only
  where a module that reads the movement ledger is on, and a system, module or
  archived location no longer asks you to open it where the only button leads
  back to the list. Deleting a location says that assets checked out to it
  must be returned first. Archived locations opened from Equipment return
  there with Back and *Active*. The equipment archive shows the note written
  when a record was deleted, and both archives say where permanent deletion is
  switched on, with the link for an administrator only. Whoever holds an asset
  through their partner record is treated as its holder on the asset's page,
  as under *My Assets*, and the hints beside the button use the holder's verb.
  The equipment category list, its delete dialog and the field editor's header
  count the fields the editor lists, without the hidden column flag, and
  *Move to…* opens a branch among thousands of locations without redrawing the
  rest.
- A module that refuses the creation or change of an asset during a bulk add or
  a bulk edit now has that asset listed with its sentence and code, and the
  other assets go through; the whole request failed before.
- A record the equipment register lists under no category — one carrying the
  equipment namespace in its metadata — opens on the asset's own page, and the
  product's page offers it Return and Dispose instead of Remove 1 unit and
  Delete. Both screens and the register read one predicate, in the register's
  order: the category first, then whether the namespace is present, a JSON
  null counted as present.

#### Imports and exports

- An equipment import template downloaded in Polish, German, French, Spanish
  or Portuguese arrives with every column mapped: the import recognises the
  template's own translated headers — "Miejsce", "Lagerort", "Numéro
  d'inventaire", "Garantie jusqu'au", "Statut", "Número de inventario",
  "Estado" and "Observações" — instead of leaving those columns to be matched
  by hand.
- The equipment import reads a status written in Russian: "Доступно",
  "Выдано", "На обслуживании" and "Выведено из эксплуатации" arrive as
  Available, Checked Out, Maintenance and Retired. Status words and column
  headers are matched in any alphabet; letters outside the Latin one were
  dropped before matching, so such a word matched nothing.
- A row refused by the product, partner, equipment or Grocy import carries the
  refusal's `code` beside its sentence wherever the message catalogue has one,
  as the document and purchase order imports do, so a client tells one reason
  from another without reading the text.
- A product or partner import row that a module refuses is reported with the
  module's own sentence and `code`, as the form answers it, instead of "The row
  could not be imported".
- The spreadsheet export of products is written when a record carries more
  than plain values with it, as everything moved in from Grocy and every opened
  package does: the whole export used to be refused, or its background job
  failed. Such a value arrives in its column as JSON text.
- A control character in a name, a description or any other text — the kind
  that comes along with text pasted from a PDF — no longer makes a
  spreadsheet export fail. The XLSX files leave out the characters a
  spreadsheet cannot hold and keep the rest of the text; the record itself
  is not changed.
- A second attempt at an import: every import of a sheet (products, partners,
  equipment, document lines, opening stock, and purchase order lines through
  the API) hands the refused rows back as a file in the uploaded format, the
  original columns plus the reason, to correct and upload on its own; the
  result says how many rows were refused when it lists only some. The product
  import's **Leave alone** and **Overwrite** modes also find a product already
  in stock by its SKU or barcode, not only by its Label Code, so a corrected
  sheet can be uploaded whole without doubling stock, and **Add anyway** warns
  before importing a file whose every row finds stock already here
  (`POST /items/import/check`). Where a product found by its SKU or barcode has
  no record at the location a row names, **Leave alone** adds the row there and
  **Overwrite** refuses it, naming the location, instead of moving the record;
  a Label Code names one record in both modes, wherever it stands. In a file
  with a quantity column per location, **Leave alone** adds the quantities for
  the locations where the product has no record, and **Overwrite** writes no
  stock.
- A document or opening-stock row refused while its product was being founded
  leaves no line on the draft and is not counted as imported.
- A SKU read off the opening-stock sheet is stored trimmed and in upper case,
  and a code with a character a SKU cannot hold refuses its row, so a product
  founded from a sheet can be saved in its form.
- An equipment sheet exported from Snipe-IT or Shelf imports with the suggested
  mapping. Shelf's `Asset ID` is read as the asset tag and `Description` as the
  notes. A place or a category the sheet names and the organization has not got
  is created, under a switch of its own for each, as in the product import, and
  the result lists what was created; with the switch off the row is refused by
  that name — a category is no longer dropped in silence. The status words of
  both tools are read, a warranty given in months ends that long after the
  purchase date, and the "Cost", "Purchase Cost", "Value", "Purchased",
  "Warranty Expires" and "Warranty ends" columns are recognised. The places the
  import founds belong to the equipment module, so its location pickers offer
  them, and its title no longer runs under the close button on a phone.
  **Breaking** for API clients of the equipment import: both switches are on
  unless sent as `false`, and creating takes the `locations:write` and
  `categories:write` permissions. An account or an API key without one of them,
  whose mapping names that column, sends `create_missing_locations=false` or
  `create_missing_categories=false` for it, or the import is refused.
- The Export buttons (Settings → Data, the product list, the equipment list)
  start one export at a time: a click while the file is still being prepared
  does nothing, instead of starting a second export on the server.
- A large export is quicker, because each record is loaded in full only once:
  at 100,000 products and 300,000 records it went from 113 to 78 seconds on the
  test machine, with the same sheet.
- Background imports are deleted a week after they end, with their result and
  list of refused rows; the table that holds them no longer grows for good.
- A refused export of the products, from the list, the equipment screen or
  *Settings*, says why: the message shows the server's sentence instead of the
  generic "export failed" one.
- Spreadsheet imports read numbers and dates the way the sheet's country
  writes them — products, opening stock, document lines, order lines and
  equipment alike. A decimal comma ("12,5"), thousands separated by a space
  or a dot and a currency symbol ("$1,289.00", "€ 4,50") are numbers. A price
  may also name its currency, by code or till word and in either case
  ("1 289,00 zł", "pln 12,5"); in a quantity or any other number such a word
  is a unit, so "3 ft" or "2 cup" is refused with its cell named rather than
  read as a bare number. A day-first date such as "05.11.2026" is 5 November,
  not 11 May, and a time after it ("10:30", "10 AM", "10h30") belongs to that
  day; a numeric date with the year last that is written any other way is
  refused rather than guessed. A column of dates
  is read from the whole file (a day above 12 settles the order), and a
  column that is ambiguous throughout follows the language of the person
  importing: month-first for English, day-first for the others. The mapping
  preview shows a date column as the day it will be stored where it feeds a
  date field, and the text as written where it feeds a text field such as a
  batch or serial number; the document lines' preview shows the expiry it
  will store. The ingredient dictionary reads its nutrient numbers the same
  way every other sheet does. Document lines and opening stock now refuse a
  date they cannot read, as the product import does, instead of importing
  the row without it, and order lines refuse an unreadable price or tax
  rate instead of dropping it.
- Opening stock from a sheet keeps what the sheet says. A row in cartons or
  litres founds its product in that unit instead of in pieces, so the draft
  receipt opens; a row naming a unit an existing product cannot take is
  refused with its row number instead of leaving a draft nobody can read; a
  product founded from a row keeps the row's SKU and barcode; and the result
  counts products found apart from products founded. A document whose line
  unit stops converting to its product's stock unit still opens, with that
  line marked for correction.

#### Screens, phones and scanning

- The *Module settings* group of the settings sidebar keeps the same order on
  every page load: its entries are listed by module instead of by the order the
  module code happens to arrive in, so a link no longer moves under the pointer.
- A category card on the Categories screen keeps a space between its count and
  the word after it: “6 products” no longer reads as “6products”.
- The command palette lists a record once: when the search already answers
  with a product or an asset, its page no longer appears a second time under
  *Recently visited*. A disposal refused because the asset is still checked
  out now says to return it on the asset's page, where the control is, rather
  than pointing at the product page that no longer offers it.
- A phone keeps the screens it names in one piece: the module switcher's name
  stays on one line inside the room the header's actions leave, cut short with
  an ellipsis rather than wrapping or running under the search button, an
  invitation link breaks at its separators instead of inside the code and no
  longer mentions Ctrl+C where there is no keyboard, a command-palette result
  keeps its name readable with the subtitle below it, the focus-mode preview
  says in the ticked row why it failed, a module store card states a missing
  requirement beside the button, the daily nutrition table keeps its calories
  column, and shopping lists show one *New list* button, no empty search box,
  a visible card edge and a clearer *Open*. The copy-plan dialog names the
  source plan and warns when the range overlaps it, and its Polish toast
  starts a sentence; the home-shelf answers match the close button's height.
- The organization-modules screen says its choices apply to the whole
  organization, and the Polish sentence that switches an approval workflow on
  agrees with the scope it names instead of pairing a plural verb with a
  singular document.
- On a phone, the scan screen no longer paints over the navigation bar's
  **More** sheet, the label pool, archived locations and batch list lay their
  rows out as cards with every action on screen and batch numbers unbroken, a
  built-in template's A4 preview is scaled to its frame instead of running the
  barcode over the issuer and past the edge, and a batch's page names the
  product it belongs to with a link to its stock.
- On a phone, the language and sign-out controls of the first-day setup screen
  keep to the top of the page instead of floating over the wizard: they no
  longer cover the mode cards or the module list at any scroll position, and a
  tap on a module row ticks or unticks it rather than signing the reader out
  and taking the chosen mode and modules with it. A row tapped near the top of
  that screen also stays under the thumb: the browser no longer scrolls the
  page to bring the ticked box past a header the setup screen does not have.
- Long names, addresses and place paths no longer disappear beside the
  buttons that act on a record. On a phone, product cards, shopping lists,
  access requests, recipe rows, equipment, custom-field rows, the shelf
  settings header, the count button and the place picker keep the identifying
  text readable and their controls on screen; a chart legend grows with its
  labels, the confirmation dialog keeps a long name inside it, a webhook
  delivery row keeps its time and expand control on the card, and the
  recent-moves card keeps its times beside an unbroken product name.
- On a 390 px phone the import review gives each ingredient's name a line of
  its own, so the whole name can be read before the recipe is saved; the match
  chip and the row's actions wrap under it, and the amount and unit stay
  editable beside it.
- On a phone the public demo's notice takes one row less in Portuguese: its
  sentence and the name of the inbox link are shorter, so the link, the label
  sheet and "Start over" fit side by side at 390 px.
- The label code shown on a labelled record in the products list is readable
  in both themes: its green text was too light on its tint.
- The products table shows a record's label code whatever prefix the label
  carries. A record whose label did not start with `STM-` showed its barcode,
  or no code at all, where the label code belongs.
- Buttons that mark a choice by colour (category chips, a document's type and
  grouping, label sizes, name suggestions, who borrows and in what condition a
  unit came back) say to a screen reader which one is chosen, the buttons that
  open a camera or a reason field say whether it is open, and the small text
  actions on cards are readable in the light theme.
- A missing-staple alert has the information colour. The Export buttons are
  disabled, with a spinner, while their file is being prepared.
- The AI model select calls its empty option *Server default model* whenever
  choosing it lands there, and asks for a connection to be picked only where
  one can be. For module authors and API clients, an AI purpose carries
  `server_default`.
- A partner's detail sheet shows notes with their line breaks, so the contact
  people a partner import writes there are a line each. A note, e-mail address
  or website longer than the sheet wraps inside it on a phone instead of
  widening the sheet and being cut at its edge. The icon beside an e-mail
  address, phone number, website or address stays next to the start of its text
  when that text wraps, on the sheet and on the partner's page.
- A code scanned while the one before it is still being looked up is no longer
  dropped without a word: on the put-away sheet, phone receiving and every
  other screen that looks codes up this way, codes are answered one at a time
  in the order they were read. A symbol the camera keeps reading is still one
  lookup, and the put-away button waits until the scan is answered, with the
  sheet saying that the label is being checked. Where a scan adds a piece (the
  document and order line editors and the panel that executes a document), a
  second piece read while the first is still being looked up counts as well.
- A scan no longer writes over what the scan before it put on screen. While the
  quick-add panel of a document line editor is open, reading its product again
  adds one piece to the quantity in it and keeps what was typed; another
  product leaves the panel as it is, with a message that it was not added. The
  phone's one-by-one entry does the same for another product read while one is
  still on its card.
- A printed label's QR code is read by the phone camera in every browser. The
  bundled scanner's zxing port fails to locate some valid matrices however
  clean the picture — about one label in a hundred — so a second reader now
  reads the frames it reports it cannot, a few times a second. Labels printed
  before this change scan too.
- When saving a product's edit form is refused — for example a unit changed
  while the product holds stock — the form scrolls to the sentence that says
  why and screen readers announce it. It stood above the fields, out of sight
  of a reader who had scrolled down, so pressing **Save** seemed to do nothing.
- Organization settings keep what you have typed and not saved: saving one of
  the two cards, or changing the logo, no longer empties the fields of the
  other, and text typed just after a save is no longer replaced when the
  screen refreshes.
- The product list's filter chips stay where they are while the page loads, so
  a tap on *Running low* is not lost when the date filters arrive. *Only
  expiring soon* and *Expired* now stand at the end of the row instead of in
  front of *Running low*. When the list opens already narrowed by one of the
  two — from a statistics card, or with Back — both lead the row, so the
  active filter is on a phone's screen.
- Phone, focus and Back. Back arrows (the page header's and the label
  scanner's) work on a screen entered through a redirect or the sign-in
  return, instead of doing nothing. After a reload on an action screen Back
  shows the module start once, and the posted result's *Back to start* no
  longer leaves the finished form behind it. A product opened from the list
  adds a history entry, so Back closes its dialog and leaves the list as it
  was; the scan sheet's total follows the decimal comma. In the product picker
  the focus stays on the field after a pick, Tab reaches the button that adds
  the typed name as a new product, and a list that opens upward no longer
  covers its own input. The row menu of a warehouse document keeps and returns
  the focus around the sheet it opens, as does any sheet whose field takes the
  focus as it opens. Community homepage links and *Free label* meet the phone
  touch-target size, and the tab keeps naming the not-found sentence after a
  language switch.
- Back returns a list to where it stood when you tapped away from it, also
  when the tap came right after a scroll on a busy phone; it could return to
  an earlier position, several hundred pixels off.
- On a phone, the *Type a code* sheet over the running scanner answers to
  touch: its field, *Scan*, *Close* and the backdrop take a press, where only
  a keyboard reached them before. The *⋯* menu of a warehouse document and of
  a purchase order names its record ("More actions for PO/2026/001") instead
  of reading the same on every row, and closing an untouched edit of an
  existing draft no longer asks whether to discard the document.
- On a phone, a module's settings page is named in the section picker instead
  of reading "General".
- A sheet that opens on a field to type in puts the cursor in that field, not
  on its Close button: Type a code over the running scanner, and the forms
  whose first field takes the typing at once — attaching a label to a
  product, a stock threshold, a new category. On a phone the keyboard comes
  up without a second tap.
- A page title with a long word and no space in it — a recipe or product
  name of up to 200 characters — wraps instead of running off the screen
  over the page's buttons, and so does the line under it.

#### Wording and languages

- The unit conversion table of the Recipes module answers in your language. A
  Polish reader sees the Polish system conversions instead of the English ones,
  and German, French, Spanish and Portuguese readers see their own too, where
  only English and Polish conversions were seeded and they met English
  conversions beside translated units; a language without its own set still gets
  the English one. Tablespoons, teaspoons, cloves, pinches, cubes and sheets are
  named in your language. Your organization's own conversions are listed in
  every language and stand for the system row of the same ingredient and unit;
  one added while the screen showed another language appears too. The AI recipe
  import reads the same table. A refused save names the field, and the refusal
  of a duplicate names the conversion that already holds the ingredient and
  unit. Editing a conversion through the API stores its key, units and category
  the way creating one does, so `CUP` can no longer sit beside `cup` as a second
  row.
- The emoji picker names each group of emoji in your language, and the
  attestation progress bar and a product's photo description speak it too,
  instead of showing English to everyone else. So do the failure messages of
  a workspace-mode, single-module or category change, and the labels that
  expand a bill of materials or stand in for a user's name.
- When the translations of the reader's language fail to load and the screen is
  shown in English, the page declares English, so a screen reader pronounces it
  as such and the browser can offer to translate it.
- When no translation arrives — a connection cut while the app was loading —
  the start screen says the application did not load and offers to reload the
  page, in the reader's language, instead of showing raw keys such as
  `demo.button`.
- The refusals for a partner without a tax ID and for a damaged receipt with no
  quarantine location, and the offer to renumber locations after a change of
  workspace mode, name the screens and controls as the app shows them, in all
  six languages.
- The note under the print templates, the explanation on an approval workflow
  for documents and the description of the permission for administrative
  document operations send the reader to Warehouse → Configuration, as the menu
  calls it, in all six languages.
- The Production module's description in onboarding and on the Modules page says
  what the module does: bills of materials, weekly planning, runs over several
  days, batch labels, the recall trace and costs.
- A refused module setting names it by its title, and the reorder rule and
  supplier price refusals speak in words instead of field names.
- The audit log and the item history read in words. A label's entries name
  the label's code and the product beside its id; a document type
  configuration's default locations are written with their names, and
  deleting a configuration journals only its settings; a module row names
  what it is about (a reorder rule, a supplier price, an approval workflow)
  and an organization row names a maintenance type, an attestation answer or
  an AI purpose in the interface language. A purchase order's lines are
  labelled "lines" rather than a count, a system field of a category is
  named as the field builder names it, and a reordered field list reads as
  such instead of as JSON. A module setting stored as `3.0` and posted as `3`
  is no longer a change, and a minimum written as `0.0000001` no longer reads
  `1E-7`. The Asset filter lists the creation and edits of an asset, not only
  its status changes, and the entry for an opened pack says why the quantity
  moved. An item edit that changes nothing writes no history row, a negative
  item weight or one too large to store is refused with a validation error
  instead of being saved or answered with a server error, an opened amount
  sent without its unit reads in the record's own unit, and the recipe price
  placeholder follows the reader's decimal mark.
- Polish wording and the shape of numbers read right. A refusal that counts
  things names them in the right form for one, two to four and five or more
  (a location type used by 1 location, a template used by 3 products, a stock
  take with 2 uncounted lines); the sign-in and invitation texts no longer
  assume a masculine reader; and a quotation in three refusals closes with a
  curly quote. A unit that carries its own full stop no longer gets a second
  one in the recipe availability sentence, the unit-choice dialogs or the
  item history. The occupancy map names a unit in the reader's language, the
  correction dialog writes the typed change with the reader's decimal mark,
  and the quantity field of the scan-receiving screen drops a leading zero.
  On a phone a long launcher label ("Zatwierdzenia") stays in one piece, a
  To-do row's sentence wraps instead of being cut at the card edge, and the
  webhook form's event rows wrap inside their list. The date in an expiry
  alert follows the reader's language.
- Refusals speak the reader's language and name what the reader knows. An
  upload over the server's size limit is answered in the interface language,
  with the limit, in the same envelope as every other refusal (code
  `REQUEST_BODY_TOO_LARGE`), instead of a bare English "Request body too
  large". An asset's attachment refused for its type, size or content says so
  in the reader's language and names the kinds of file an asset takes or its
  own 20 MB limit, never a MIME type, and answers with the status and code a
  product's attachment does (415 `FILE_TYPE_NOT_ALLOWED`, 413
  `FILE_TOO_LARGE`, 400 `FILE_SIGNATURE_MISMATCH`) instead of 400
  `VALIDATION_ERROR`. **Breaking** for API clients that read the refusal of an
  asset attachment: handle those three statuses and codes. A stock adjustment
  that would go below zero names the product, not its record id; building a
  production recipe from a culinary one names the ingredient whose unit its
  stock cannot be read in; a stock value statement whose chosen first day is
  on or before the ledger's first day names the day a statement can start on.
  An ingredient or exclusion name written only in characters with no Latin
  spelling is asked for one instead of being called invisible. Tagging
  selected recipes says that one Apply adds up to 20 tags and refuses more
  before sending, in the reader's language. German approval refusals say
  *Genehmigung*, as the screens do; template refusals call the warehouse
  module by its launcher name in every language; and the import's refusal for
  missing permissions agrees with how many it names to the end of the
  sentence.
- Printouts and print templates say what they mean. An organization's own
  template prints nothing, not the word "None", where a value is empty (a
  supplier without a tax id, an order without a supplier), and the purchase
  order totals it prints are the order's rounded amounts. On the order's own
  layout an unpriced order's totals box now grows to hold "No price yet" on
  one line. The adjustment document a stock count posts prints under its own
  title in the reader's language, without the count's internal key as a
  reference and without the receipt's supplier box and driver signature. A
  print whose stored layout does not render now words the issuer's address in
  the language of the layout that prints instead.
- Brazilian Portuguese reads as Brazilian and is Portuguese all the way
  through. Jar labels, the print queue, approval, equipment, purchase-order
  and webhook notices, the purchase-order e-mail, the meal-plan shopping list,
  the seeded receiving area and storage types, and printed dates no longer
  fall back to English, and the catalogs say "recebimento", "configurações"
  and "registros" instead of the European forms. The putaway rule editor's
  pickers sit in one column, so their French and Portuguese placeholders are
  no longer clipped.
- The meal planner, the shopping list preview and the daily nutrition card
  write weekday and month names in Portuguese on the Portuguese interface,
  where they were in English.
- A recipe falls back to the generic nutrition values in German, French,
  Spanish and Portuguese, as it did in English and Polish: the values were
  shipped, but only those two languages were loaded. An installation loads
  the rest at its next start.

#### Access, accounts and the journal

- The forgot-password screen no longer promises a reset e-mail that cannot
  arrive when only some organizations on the installation have a mail server.
  It says when the message is on its way for the reader's organization, and
  when it is not, names the administrator who can set the password instead.
  The request-access confirmation gives the same answer for the approving
  administrator's organization.
- The sign-in and registration screens say what happened instead of blaming the
  reader. On a phone the heading and the line under it share one alignment, a
  server failure while creating an account reads as a problem on our side
  rather than "check your data", and a signed-in visitor opening the request
  form is shown the notice alone. The password hint says what to type — at
  most 72 characters, fewer with accented letters — without the byte
  mechanism, and no rule is ticked before anything is typed; the profile's
  password card shows the same rules. A successful password reset takes an
  earlier "passwords do not match" message off the screen. The first-run screen
  keeps the currency and country fields in one column beside the organization
  name and ends its action on the form's own edge, and the one-module choice
  carries an icon of its own rather than the custom mode's.
- A read-only account no longer sees Add, Edit or Delete on a recipe's fixed
  costs. Those controls change the formula's price, which the server lets only
  an account that may manage the maker module write, so a viewer was offered
  the whole edit and refused at the end; the lines, their amounts and the total
  stay readable.
- A session that ends under unsaved work says so even when the news arrives
  with a late background read. A name typed on the registration form is not
  replaced by the one from the approved request, a partner's name is saved
  without surrounding spaces, and the sign-in page waits to know whether it is
  a demo before showing the account form.
- Permissions now hold across the screens and doors that only half reached
  them. A completed shopping list refuses ticks, line edits and deletions from
  a stale tab, and a finished batch trace and its spreadsheet ask for the
  partner read that the supplier and customer names on them need
  (**Breaking** for an account or an API key that traces a batch without
  `partners:read`: give it that permission); the sheet's
  Source column says "Production" rather than the ledger's `maker_production`.
  A print job is listed and resent to a module reader only when its labels are
  assigned to that module's records, an equipment address opened on an
  ordinary product answers "Asset not found", and the work board's assignee
  picker offers, row by row, only the people who hold the grant that task's
  action needs. A permission withheld from API keys after a key was issued
  stops working for that key, and the rate-limit refusal to a key sent as
  `Authorization: Bearer` carries the `Deprecation` header like every other
  answer. The approval door admits the person named on the open stage with the
  approvals read alone, the self-approval setting admits a custom
  administration role as it does the built-in administrator, and the
  audit log's member filter answers for that administrator too. A truncated
  picture upload is refused whatever the process imported first, and read-only
  screens say what they are: a formula opens rather than offering "Edit BOM"
  to an account that cannot manage it, and a viewer of module settings reads
  the read-only sentence rather than "you can use this".

#### Modules, the API and MCP

- A product added over MCP can name the unit its quantity is in. `create_item`
  takes `unit`, a symbol from the same catalogue the product screen offers
  (such as `g` or `kg`), and stores the quantity in it instead of always
  counting pieces; a symbol the catalogue does not hold is refused with
  `UNIT_NOT_FOUND`, and with no unit the record keeps the matched product's
  unit, or pieces when it has none.
- A webhook form refused for its address now brings that field and the reason
  into view and puts the cursor there, so Save visibly reacts on a phone too.
  The `item.used` and `item.disposed` events now say that part or all of the
  stock was taken and that the record's quantity in the payload is what is
  left, instead of describing every partial use as "used up"; the error
  screen's **Home** action loads the application rather than the public
  page's own 404.
- The instructions `module new-community` writes for AI coding agents list
  `Sheet` and `DateInput` among the components a package may use, which the
  module SDK exports.
- The MCP endpoint answers arguments that break a tool's input schema with
  `ARGUMENT_REQUIRED` or `ARGUMENT_INVALID`, naming the argument, its type and
  its description, instead of the server library's validation text; every
  refusal now starts with its code rather than with "Error executing tool
  <name>:"; and a permission the key lacks is named the way the API key form
  names it. The MCP Server page offers the module settings only to an
  administrator, who alone can open them, and tells anyone else to ask one to
  add the host.
- A failed webhook delivery explains itself in the reader's language — an
  unreadable signing secret, a timeout, a refused or broken connection, an
  address the server will not call (it names the host, the address it resolved
  to and the setting that allows local addresses) — and an answer with an empty
  body says that it gave no reason. The two links in the circuit-breaker banner
  share one colour.
- The warning that a failed Test counts toward the circuit breaker is a line on
  the Webhooks page, not a tooltip, so a phone and a keyboard see it.

#### Several people at once, and a weak connection

- A write repeated after its answer was lost on a weak connection is applied
  once. Adding a product (in the product form, from a scanned barcode or onto
  a blank label), changing, adding to, using, discarding or moving a
  quantity, opening one unit of several, a receiving, picking or packing
  scan, and a scan or tap that takes a recipe's ingredient from stock take
  an `Idempotency-Key` header: the same request sent again under the
  key within a day gets the first answer instead of writing a second time, and
  the key with a different request is refused with 422
  `IDEMPOTENCY_KEY_REUSED`. The web app sends a new key with every action and
  reuses it only for the same request repeated after the connection dropped,
  so two identical scans still count twice. API clients that send no key
  behave as before.
- A cancel or a second press arriving at the same moment is respected outside
  documents too. Launching, completing, cancelling, deleting and reminding an
  attestation campaign, a holder confirming or reporting through their link,
  sending a failed print job again, confirming a purchase order or releasing it
  from an approval, and completing a pick or receive session each wait for a
  change in flight and act on what it left, instead of writing over it; so do
  the other steps of a session, which refuse one completed in the meantime. An
  export or import that finishes just as its progress is read is shown as
  finished, not as interrupted.
- Two hands on one document at once no longer leave it in a state neither of
  them chose. Editing or deleting a draft, pasting or importing lines into
  it, and naming the shelf of a receipt line wait for a confirmation or a
  posting in flight and are refused when the document has moved on, instead
  of changing a confirmed document or deleting it. Starting a pick or a
  receipt waits for a cancel in flight and opens no session on a cancelled
  document, nor lifts a hold over one. Confirming, undoing or skipping a
  line of a session, taking a skipped line back and cancelling the session
  leave a document completed or cancelled in the meantime as it was. An approval
  given or withdrawn on a document cancelled in the meantime leaves it
  cancelled, and a refusal does not send it back to draft.
- Two records created at the same moment with one serial number, or with one
  barcode of their own, end with one record and a refusal that names the
  code ("Serial number already exists", "Barcode already in use") instead of
  an internal error.
- "Add 1 unit" pressed for one record on two devices at once adds two. The
  item list, the record's actions and the scan page send the unit to
  `PATCH /api/v1/items/{id}/add`, which adds it to the number the server
  holds, as "Remove 1 unit" does with its own.
- Two receipts that post the same new batch of a product at the same time
  both answer with the batch that stands, instead of one of them failing with
  a server error.
- Using up or throwing away a product, or finishing an opened package, at the
  same moment as a document of that product is completed no longer deadlocks
  with it, which cost a wait and a retry or failed the action. An organization
  founded by signing up or through the API has its **Consumed**, **Inventory
  Loss** and **Production** places from the moment it is created, before any
  onboarding, so two first uses at once no longer collide on a place's name.
- Concurrent changes of an organization's default tax rate take their locks
  in one order, so two saves no longer deadlock and wait for the retry
  middleware.

#### Running it

- The application's scripts and styles reach the browser compressed again
  behind the bundled Caddy. Caddy marks every request it forwards with `Via`,
  and nginx in the frontend image compressed no such request, so every chunk
  went out at full size — the English catalog at 438 kB instead of 166 kB —
  and the first open of the app took that much longer on a slow connection.
  The fix is in the frontend image, so it arrives with the update itself:
  `make deploy` pulls the new image on an installation that runs the published
  images and rebuilds it on one that builds from source.
- `make deploy` rebuilds an installation that builds from source and names its
  files in `COMPOSE_FILE`, as the Tailscale route does; it pulls only when the
  list includes `docker-compose.images.yml`. Such an installation was
  recreated on its old images.
- The daily log export reads `AGE_RECIPIENT` and `LOG_RETENTION_DAYS` from
  `.env` by itself. **Administrators:** change root's crontab line to
  `cd /opt/inventari && ./scripts/export-logs.sh`. The line documented before
  sourced `.env`, which runs the second word of an unquoted value such as
  `OPERATOR_NAME=Jane Doe` as a command, as root.
- A request that names another stack or a backup of a file — `/wp-admin`,
  `/config.php`, `/config.php~`, `/backup.old`, anything under `/vendor/` —
  is answered by the Web server with a plain 404 instead of the application
  start page with a 200, so a scanner no longer reports the instance as
  running WordPress or PHP. A label or document code that reads like one of
  those (`RACK-7.OLD`, `PALLET~`) still opens the scan screen at the address
  its QR prints. A module's page cannot live at those addresses either;
  MODULES_GUIDE.md lists the shapes the Web server keeps for itself.
- *Rebuilding on a new server* (DEPLOYMENT.md) brings the backup back from the
  off-host copy. It pulls `<BACKUP_RCLONE_REMOTE>/backups/last`, where the copy
  puts the backups since that variable names the parent, and then gives the
  pulled pair the `-latest` names *Putting a backup back* reads — the copy
  sends files, not the links in `last/`. Followed as written, the step found
  nothing at `<BACKUP_RCLONE_REMOTE>/last`, and the restore after it stopped
  on a file that was not there.
- An enabled module whose code fails to load after an update no longer answers
  every one of its addresses with "Page not found": the application says that
  part of it did not load and offers a reload.
- An instance hosting organizations of very different sizes — a demo beside a
  warehouse of a hundred thousand products, or several companies on one
  server — no longer reads the lists of its largest organization in 9 to 40
  seconds. Behind PgBouncer, which shares one prepared statement among every
  organization asking the same list, PostgreSQL planned that statement once
  for any organization, sized for the average one. The database now plans
  each read for the organization that asks (`plan_cache_mode` in the
  database's command in `docker-compose.prod.yml`), and the same lists answer
  in tens to hundreds of milliseconds. The upgrade restarts the database once,
  as any change to its command does; there is nothing to do by hand.
- The address the AI settings fill in for a local model (Ollama, LM Studio,
  vLLM) resolves on a production install on Linux, as it did on the
  development stack. Allowing private network targets
  (`LLM_ALLOW_PRIVATE_NETWORKS`) is still the operator's step.
- `make create-admin` without `name=` names the account "Administrator", as
  the command does, instead of leaving the name empty.
- The public privacy page no longer tells visitors to set `OPERATOR_NAME` and
  `OPERATOR_CONTACT` in the server's configuration — an administrator's step,
  not a reader's. When the operator has published no contact, the section on
  copies and deletion asks the reader to approach whoever gave them access,
  instead of pointing at an operator the page never names.

### Removed

- **Breaking** for API clients: `GET` and `PUT
  /maker/production/shelf-lives/{template_id}` are removed. Read and write
  `shelf_life_days` on the product instead — on the item payload of
  `POST /items` and `PUT /items/{id}`, or on `POST /items/product-templates`.
  The Grocy import's report names `days_after_thawing` where it named
  `default_best_before_days`.
- The products' import dialog no longer offers a Grocy CSV preset: Grocy has
  no CSV export, so the preset mapped columns of a file nobody could produce.

## v0.13.0 - 2026-11-23

The second release under the two-week rhythm. Most of it is the production
module, which now follows a small producer's batch from the plan to the
label and the recall; the rest makes Inventari something an AI agent can
work with — a module package a coding agent can be handed, and an MCP server
an agent can read and correct the stock through.

**For people using it**, a production run can take several days — started,
filled in portions and finished, for wine, cheese, beer or anything else that
matures — and every run files its output under a dated batch with a
best-before, labels to print, a one-page batch record and a trace for a
recall. A BOM writes the product's ingredient list, allergens and nutrition
for its label, and a formula costs out on the day it is written, labour from
its steps' minutes included. A new **Plan** screen lays the planned runs out
by day, lists what they need and orders what is missing. *Value movement*
states what the stock was worth over a period, a delivery cost that reached
no product has a place of its own, and closing a month says what it would
leave behind. Brazilian Portuguese is a sixth maintained language, and every
page names its browser tab. Many of the fixes come from a pass that walked
each flow and checked that what a screen reported actually happened: a day
on *Stock on a date* is the organization's day, a moved location keeps its
history, corrections and returns keep to what the shelf holds, and screens
stop offering an account the buttons its server would refuse.

**For instance administrators**, the server's logs go to the host's journal
and outlive a deploy, with a nightly encrypted copy that leaves the host
beside the backups; finished rows — published events, old mail, read
notifications — are deleted on a schedule the installation sets; and a site
of your own can be served by the same Caddy beside the application. The
offsite copy's `BACKUP_RCLONE_REMOTE` now names the parent directory: the list
of what to do on the way from 0.12.0 is below.

**For module authors**, `module new-community` writes an `AGENTS.md` that
hands an AI coding agent the module rules, and MODULE_QUICKSTART.md says how
to build a module with one and check what it built. A module can close what
it opened at shutdown, `make new-module` writes the one file other modules
may import from, and the module SDK and `core_api` gain what this release's
modules needed: reading an uploaded sheet, a package's effective expiry, an
expiry window, the value of work in progress and a cost added to a receipt
after it arrived.

### Upgrading from 0.12.0

Update as DEPLOYMENT.md's *Updating* says. Six changes break an
installation, a client, a module or a script, and each says what the
affected party must do:

**Instance administrators**

- **The offsite copy's destination.** `BACKUP_RCLONE_REMOTE` names the parent
  of the offsite copy, not the directory the backups land in: the service
  appends `backups/`, and the server logs go to `logs/` beside it. An
  installation that has the copy on and sets
  `<remote>:<bucket>/<path>/backups` sets `<remote>:<bucket>/<path>`, which
  writes to the same place; one whose backups sit directly at
  `<remote>:<bucket>/<path>` sets `<remote>:<bucket>`. Until it does, the next
  sync writes to a new `backups/` below the old value and leaves the files
  already there unsynced — nothing is deleted. DEPLOYMENT.md, *Upgrading with
  the copy already on*, has the steps.

**The REST API and its clients**

- **Cook a batch for stock.** `POST /maker/recipes/from-recipe` without
  `batch_yield_qty`, for an output kept in a weight or volume unit, answers
  `400 BRIDGE_YIELD_REQUIRED` instead of storing the recipe's servings as the
  yield (12 servings became a 12 kg yield). A client sends the amount one
  batch makes; a product counted in pieces still takes the servings. An
  ingredient line whose unit the ingredient's stock cannot be read in is
  refused with `400 BOM_LINE_UNIT_NOT_CONVERTIBLE`.
- **Process steps.** A production formula's `process_steps` are objects,
  `{text, minutes}`, not bare sentences. A reader of `GET /maker/recipes/{id}`
  or of the catalogue reads `step.text`; a writer may still send plain
  strings, which are stored as steps with no duration. Steps stored by 0.12.0
  are rewritten by the module's upgrade, so nothing is entered again.
- **The cost breakdown.** `GET /api/v1/maker/breakdown/{template_id}` answers
  the whole batch cost — ingredients, fixed costs and labour — in
  `total_cost`, and `maker_api.compute_unit_cost_async` the whole cost per
  unit; both answered the ingredients alone. A client or a module that wanted
  the ingredients' part reads the new `ingredients_cost`, and each entry's
  `percentage_of_total` is now a share of the whole.
- **The ingredient defaults seed.** `POST /api/v1/recipes/ingredient-defaults/seed`
  is gone: it seeded the defaults of every organization on the installation,
  and any member of one organization could call it. A script that called it
  stops calling it; the recipes module does the same work once at start-up.
- **Six routes no screen called**, each superseded by one that stays. A script
  that used one switches to its replacement (*Removed* lists them).

Not marked **Breaking**, but worth a look before you update:

- The production stack's containers write to the host's journal instead of
  Docker's per-container log, which a recreate deleted. Make the journal
  persistent and give it a retention and a size cap as DEPLOYMENT.md,
  *Keeping the server's logs*, says — a journal kept only in memory is gone
  on a reboot — set `LOG_RETENTION_DAYS` in `.env` to the same period, which
  the privacy page states, and put `scripts/export-logs.sh` in root's cron for
  the daily encrypted copy.
- Once a day the backend deletes finished rows: outbox events published more
  than 7 days ago, sent and failed mail queued more than 120 days ago, read
  notifications older than 90 days and unread ones older than a year. An
  installation that keeps them longer sets `EVENT_OUTBOX_RETENTION_DAYS`,
  `EMAIL_JOB_RETENTION_DAYS`, `NOTIFICATION_READ_RETENTION_DAYS` or
  `NOTIFICATION_UNREAD_RETENTION_DAYS` in `.env` before it updates. The first
  run on an older instance works through the backlog in batches.
- The upgrade rewrites `ai_usage_logs` as exact numbers and blocks that table
  while it does, so the migration step takes longer on an installation with a
  long AI history. A stored cost that was not a usable number becomes
  unknown.
- An ingredient that has a BOM of its own is taken from its own stock first,
  on BOM lines saved before the upgrade too. Mark a line **Always make fresh**
  to keep making it every time.
- A BOM line whose unit cannot be read in the ingredient's stock unit — 300 g
  of a product kept in pieces — is refused when it is saved, and a production
  run refuses one stored earlier. The Composition tab marks such a line as a
  unit mismatch until a unit is set.
- A completed or archived shopping list is no longer written to: adding to it
  from a recipe or a meal plan is refused until it is reactivated.
- A picture of more than 60 million pixels is refused as unreadable, as an
  item's or a recipe's cover and by Vision AI.
- A print layout whose template code does not parse or render is refused when
  it is saved; one stored earlier prints with the built-in layout until it is
  corrected or reset.
- A location that equipment is or ever was checked out to can no longer be
  deleted; archive it instead.

### Added

#### For people using it

- A production run can be started, filled in portions and finished on
  different days, for wine, cheese, beer, ferments and anything else that
  matures. **Start run** takes the ingredients off the records on the day you
  name and leaves the run *In progress* (in the list, on its page and in To
  do); **Add portion** puts part of the output on the shelf with its own day and
  batch; the BOM's process steps are ticked with the day each was done; **Finish
  run** closes it on a later day at the quantity the whole run made, and its
  unit cost divides what the start took by what came out. Cancelling a run in
  progress gives the ingredients back to the batches they came from. A run
  filled in portions can end up with several batches: its page and its batch
  record name them all, each has its own labels to print, and a hold or a
  release acts on every one. As when a run is completed in one step, **Start
  run** lets you choose which batch of each ingredient the run takes, and a
  portion and the finish take the best-before you give them (the day made plus
  the product's shelf life when you leave it empty). What a started run took is counted as work in progress in
  the stock value and in the as-of valuation (`work_in_progress_value`), so the
  warehouse does not look poorer between start and finish. New endpoints: `POST
  /maker/production/orders/{id}/start`, `/portions` and `/finish`, and `PUT
  .../steps/{index}`; modules that report a stock value can register a reader
  with `register_work_in_progress_provider`. For module authors, the valuation
  API also gains `add_value_to_layer_async` (a cost that arrives after the
  receipt, once per layer and dated from the day it is added, so an as-of
  report about an earlier instant reads what it did then), a `record_receipt_async`
  that answers the layer it opened, and `unpriced_stays_unknown` for a caller
  that will state the cost itself later instead of borrowing the older stock's
  rate.
- A production run files its output under a dated batch. A run nobody named a
  batch for names its own from its day and a counter, unique among the
  product's batches. The batch carries the day the run was made and a
  best-before of that day plus the product's shelf life — set in days on the
  card of a product that has a BOM — which the person closing the run may
  change; the stock it puts away carries the same date, so the expiry lists,
  To do and the earliest-date-first order treat made goods like received ones.
  Before a run closes, its screen shows which batch each ingredient will be
  taken from and lets the person pick another from a list or by scanning its
  label; the run then takes exactly those batches. A finished run prints
  labels for its batch — the product, the batch code in bars, the production
  date and the best-before, one per unit made — opens a one-page batch record
  that prints on A4 and reads on a phone, puts the batch on hold and releases
  it, and keeps photos and files filed under it. At home the run speaks of
  jars and a best-before date and never asks for a batch code. The printing
  module draws batch labels (`lot_ids`, `POST /printing/lot-labels/png`, up to
  two hundred copies), and the module SDK exports the upload policy a module
  checks its own attachments with.
- A made product's ingredient list, allergens and nutrition come from its BOM
  and go on its label. A product's card carries, with Production on, the name
  it goes under in an ingredient list (a legal food name, or an INCI name for a
  cosmetic), the 14 EU allergens and a may-contain list; what the product's
  name suggests is offered for a person to confirm, and nothing counts as an
  allergen until someone has. A BOM's new **Label** tab writes the ingredient
  list heaviest first as used (a line's loss included; equal weights by name),
  a made ingredient with its own ingredients in brackets and the allergens in
  bold; it collects every allergen of every level with the ingredients that
  bring it (one declared on the product itself is kept), lists what the product
  may contain and does not already, names what nobody has checked for allergens
  and what nothing says the weight of, and gives the nutrition declaration per
  100 g of what the batch yields — energy, fat, saturates, carbohydrate, sugars,
  protein, salt — leaving a figure unknown and naming the ingredient that lacks
  it rather than counting it as zero. A made product's card names its default
  BOM and shows that BOM's allergens, each with what brings it. The product
  label and the batch label can print the list and the allergens
  (`composition` on `POST /printing/product-labels/png`, `/lot-labels/png` and
  print jobs) no smaller than the 0.9 mm letter the regulation allows on a
  small package, and refuse a label too small for them; a batch's label reads
  the BOM its run used, not the product's default. Every screen says the result is computed
  and the producer's to check. A product's nutrition figures gain saturates.
  New endpoints: `GET/PUT /maker/labelling/products/{template_id}` and
  `GET /maker/labelling/recipes/{recipe_id}`; the module SDK exports
  `pick_by_lang`.
- A batch's trace for a recall: from a batch, the receipts that brought it in
  and the deliveries that sent it out, each with its partner, address, date and
  quantity — one step back and one step forward, as food law asks. A production
  run can name the batch its output goes into, and the trace follows it on to
  that batch and its own customers. The trace exports as a spreadsheet to hand
  to an inspector.
- Planning several production runs at once. A planned run no longer reads the
  shelf as if it were the only one on it: the draft runs are counted one after
  another, by planned day and then by creation, so two runs that each fit on
  the shelf are not both shown as covered — the run list and a run's page say
  **covered**, **partly covered** or **short**. A new **Plan** screen in
  Production shows the planned runs of a week or a month by day (a list by day
  on a phone), moves a run to another day, and lists everything those runs need
  in one place: in stock, on order in open purchase orders with their expected
  dates (the column is absent while purchasing is off), and still missing.
  **Order what is missing** raises one draft purchase order per supplier and
  currency from each ingredient's best price in the supplier's own unit (offers
  in your own currency first, never compared with another currency by their
  numbers, and a volume price the shortage does not reach is not bought unless
  the whole order costs less), sends ingredients
  with no supplier to the shopping list, and proposes an ingredient that has a
  recipe of its own as a planned run instead of a purchase. A run that uses
  such an ingredient counts on what the shelf holds of it and on runs of it
  planned for its day or earlier — never on a run planned after it — and the
  run list and the needs list say the same about it. What is on order or
  planned is spent once: a delivery ordered for one week, or a run planned for
  it, is not counted again by a later one. A product you make that falls below
  its reorder minimum is now proposed as a production run, in To do and in the
  reorder alerts, and no longer as a purchase.
- A production formula costs out on the day it is written. An ingredient with
  no stock and no supplier quote can be given a price per unit on its card;
  the price belongs to the product and every estimate asks it after the cost
  layers and the supplier quotes. Each process step carries how long it takes,
  production settings carry an hourly rate for the organization's own work,
  and the formula's labour is its steps' time at that rate — shown as a
  computed line beside the fixed costs, and included in the estimate, the
  preview and a run's actual cost. A completed run keeps the formula's answer
  beside what it cost, and each ingredient says whether the difference came
  from a price or from a quantity. A formula whose ingredients the records do
  not hold says so at the top of its page, and from there the stock can be
  entered (quantity and price) or ordered as a draft purchase order when
  purchasing is on.
- A statement of what the stock was worth over a period. **Value movement**,
  reached from *Stock on a date*, takes a first and a last day and gives the
  value when the period opened, what came in (bought, and produced or returned
  to stock), what was used, what was thrown away, what was dispatched against a
  document, every other way stock left, and the value when it closed. The opening and the closing are the figures
  *Stock on a date* gives for the evening before the first day and for the last
  one, and the lines add up to the cent; where the two ends differ by something
  the cost history does not account for (a cost added to a receipt after it
  arrived, a rounding cent) the statement says so on a line of its own. It
  downloads as a spreadsheet, an organization that keeps no cost history gets
  an explanation rather than a page of zeros, and where the profile hides the
  value of the stock the screen and the file hide it too. It is a statement over the
  cost history, not a ledger: no chart of accounts, no double entry, no closing
  of periods.
- A place for a delivery cost that reached no product. Freight that arrives
  after a receipt is posted can no longer be added to the goods, and the
  refusal now offers a way forward: on a posted receipt the **Costs that
  reached no product** section records the amount with a reason, the cost kind
  and the day it belongs to. The amounts are listed and added up per currency
  on a screen of their own, reached from the office panel in History, and each
  one can be removed again. They are never part of a stock value: *Stock on a
  date* and *Value movement* do not move when one is recorded, and there is no
  counter-account or double entry behind them. A currency other than the
  document's is refused, as it is for a cost added before posting.
- Closing a month says what it would leave behind. The **Close this period**
  dialog counts the documents dated in the month that are still drafts, waiting
  for approval, or confirmed and not completed, and links to the first of them,
  because once the month is locked none of them can be confirmed, completed or
  changed. The date picker of a document marks the days of a closed month as
  unavailable and says why.
- The person who sent a document for approval is told when it is approved, with
  the approver's note, as they already were when it was rejected. The people
  picker of a workflow stage marks the members who cannot see approvals, since
  naming only such people is refused when the stage is saved.
- Putting a print layout back as the built-in it came from. A copy of a
  built-in print layout on the Document templates screen that no longer
  matches it now carries a **Changed from the built-in** badge and a **Reset
  to built-in** action. After a confirmation that says everything changed in
  the template is lost, the copy's body is replaced in place — it keeps its
  name and whether it prints by default. A template written from scratch is
  neither marked nor offered the action.
- The tablespoon and the teaspoon. Recipes can now use the spoons the module
  already converted for ingredients, and the recipe import accepts `tbsp` and
  `tsp`. A new Food & Home organization gets them with its kitchen measures;
  an installation that already has the US cup gets them on the next upgrade.
- Brazilian Portuguese as a sixth maintained language. **Português (Brasil)**
  is complete in the interface, the modules' own catalogs, the server's
  messages and the recipe ingredient defaults. The language menu offers it
  plainly — no mark and no percentage. From now on a change that adds a string
  brings its Portuguese along, with the same gates that hold German, French and
  Spanish: the core coverage gate, the module parity tests, the backend error
  catalog and the module validator. A module written outside this repository
  still needs English only.
- Every page names its browser tab, bookmark and history entry, in the
  language on screen: `Products · Inventari` instead of `Inventari` for all of
  them, and the title follows the page on every navigation. A screen reader
  announces it when the page changes. The sign-in, registration, password
  reset, privacy, invitation, set-up and attestation screens have titles of
  their own.
- A link into the demo can name a screen. Opening an in-app address such as
  `/warehouse/todo` on the demo without a session shows the sign-in page, and
  **Try the demo** now opens that screen in the visitor's new copy instead of
  the launcher; an address that leaves the app is ignored, as at a sign-in. On
  the demo, the form for signing in with an account is folded under *or sign in
  with an account*, so **Try the demo** is the page's one main action.

#### Working with an AI agent

- The MCP Server module serves the Model Context Protocol over Streamable HTTP
  at `/api/v1/mcp-server/mcp`, authenticated with an API key that holds
  `mcp_server:use` and acts only in the key's organization. Seven read tools
  and two resources answer from the same CoreAPI calls the screens use, so the
  stock number and the tenant scope stay in one place. Two guarded write tools
  complete the loop: `create_item` opens a record through the create service,
  and `correct_stock` sets a counted quantity through the stock posting rules —
  a locked group, one write that posts the movement and the cost layer, the
  register's copy when Warehouse is on, and a required reason in the record's
  history and the organization journal. Both need `items:write`, and the
  module's README carries a Claude Code quickstart. The key travels in
  `X-API-Key`, which the endpoint and the rest of the API both accept; an
  organization lists the hosts and origins its deployment answers on in the
  module's settings card, and every other `Host`/`Origin` is refused.
- On the public demo a visitor can connect an AI agent to their own sandbox.
  Every sandbox the demo hands out has API Keys and MCP Server switched on and
  the demo's address allowed, so a visitor issues a key there — read-only, or
  with **Add products and change stock levels** — and the agent searches a
  product, reads its stock and posts a correction in that sandbox alone. The
  demo publishes no key; the nightly rebuild deletes every key with its
  sandbox. `docs/DEMO.md`, *Connect an AI agent*, walks it in about ten
  minutes and says what an agent may do there, the limits it meets and that
  what it reads goes to the model provider the visitor chose.
- A new community module package can be handed to an AI coding agent.
  `module new-community` now writes an `AGENTS.md` into the package — what a
  module may import, the six maintained languages, migrations the package
  owns, the purpose card, tests and the command that checks the package before
  install, with links to the full guides at the platform's version — and a
  `CLAUDE.md` that points at it. MODULE_QUICKSTART.md has a section on
  building a module with an agent: what to give it, which checks refuse its
  mistakes and how to check the result before installing it.

#### For instance administrators

- Server logs that outlive a deploy, and a copy that leaves the host. The
  production stack writes its containers' output to the host journal instead of
  Docker's per-container file, so recreating the containers no longer deletes
  what came before; the deployment guide sets how long the journal is kept and
  how much disk it may take (30 days and 2 GB by default). A nightly root job,
  `scripts/export-logs.sh`, gzips and encrypts each day's journal into `logs/`,
  pruned after the same period, and the offsite copy sends it to the same
  destination as the backups — under a `backups/` and a `logs/` subdirectory,
  each with its own sync, or to a bucket of its own when
  `LOGS_RCLONE_REMOTE` names one, because the logs' lock is shorter. The
  privacy page now states the retention period,
  which an installation sets with `LOG_RETENTION_DAYS`; the demo keeps its
  seven days. The deployment guide also carries the recipe for an OVHcloud S3
  bucket with versioning, Object Lock in Compliance mode for three weeks, and a
  lifecycle rule that removes the version once the local copy is gone — so a
  file the server deletes stays at the destination through the weeks a break-in
  is found in, and does not outlive the stated period.
- A place for a site of your own beside the application on the production
  server. Every `*.caddy` file in `caddy-extra/` (or the directory
  `CADDY_EXTRA_DIR` names) is read as part of the Caddyfile, so a website on
  the main domain can be served by the same Caddy while the application runs on
  a subdomain, and survives updates, which an addition in a second compose file
  would not. The directory ships empty and a stack that does not use it is
  configured as before.
- The audit journal (`GET /audit-log`) counts at most ten thousand entries on
  its first page, as the product, stock and movement lists do: past that,
  `total` is where the count stopped and `total_capped` is true, and the
  settings screen's pager says "more than 10000". The cursor carries both to
  the later pages.

#### For module authors

- A module can close what it opened: `BaseModule.on_shutdown_async` runs at
  application shutdown in the reverse of the startup order, so a task group,
  connection or exit stack started by the module is closed with the app, and
  `define_module(on_shutdown_async_hook=)` wires it. `app.core.module_sdk`
  exports `get_current_user`, `audit_actor_scope` and `current_actor` for a
  module that authenticates its own ASGI transport or names its actor in the
  journal, and `effective_expiry`, the day a package really stops being fit to
  use — the batch's date or the use-by an opening wrote, whichever is earlier —
  so a module reading an expiry window can judge a package by the date the
  screens and the forecast report, which is also the date the items list's
  `expiring_days` filter selects on.
  `core_api.items.list_by_expiry_async` takes `expiry_after` and
  `expiry_before`, so a caller reading one expiry window filters the query
  instead of reading a capped list and discarding rows after it. The app-level
  default rate limit now keys a plain Starlette route as it does a FastAPI
  endpoint, so a transport served that way is counted per API key.
- `core_api.audit_log.list_for_org_async` takes `count_up_to`, which stops the
  count one entry past it, the way `core_api.stock_moves.list_rows_for_org_async`
  already does.
- `make new-module` writes an empty `moduleApi.ts` into the new frontend
  module: the one file `check:boundaries` lets another module import from it,
  so the first module that depends on it adds a name there instead of
  importing the module's internals. The dead-code check reads every module's
  `moduleApi.ts` as published surface, and no longer reports a name in it that
  nothing in this repository imports.
- `core_api.items.update_async` takes an optional `bulk`
  flag that marks the edit's journal entry as one of a batch, and
  `core_api.ai_connections.set_binding_async` an optional `user` it names in
  the entry it writes. Callers that pass neither are unchanged.
- The module SDK exports `read_sheet` and `cell_text` —
  the shared reader that turns an uploaded CSV or workbook into a frame of
  text cells (tolerant of a BOM, of the locale's codepage and of semicolon or
  tab separators) and the accessor that reads one cell as the text it is.
- `core_api.categories.list_with_filters_async` takes `count_records`, which
  with `with_counts` counts every live record filed under a category instead
  of distinct products.
- A module can name the places goods only wait or are held in.
  `register_held_back_locations`, exported by the module SDK, takes a provider
  that answers, for an organization, the locations goods are not kept in —
  the places inside them included — each with a short reason (`receiving`,
  `quarantine`); `core_api.locations.held_back_async` gathers what every
  provider answers and is empty while none is registered. A flow that puts
  goods where they are to stay asks it instead of reading another module's
  settings, and `GET /api/v1/locations` takes `exclude_held_back`
  (`excludeHeldBack` in the frontend `LocationScope`) to leave those places
  out of a picker. The warehouse registers its receiving areas and its
  quarantine location.
- `core_api.items.update_quantity_async` and
  `core_api.stock.take_from_the_records_async` take `file_when_emptied`, and
  `RecordPostDTO` carries it, for a module whose draw uses stock up: a record
  taken to nothing is filed under Consumed and leaves the products list, as
  one used up by hand. `core_api.items.find_stock_row_async` takes
  `emptied_from` to find such a record by the shelf it left, so stock given
  back to it returns it there. Callers that pass neither are unchanged.
- `core_api.locations.subtree_epochs_async` says what stood in and below a
  location between its physical moves, as `(start, end, ids)` stretches, or
  None when no move changed it, so a module can read a dated record against
  the tree it was made in.

### Changed

- **Breaking:** `BACKUP_RCLONE_REMOTE` names the parent of the offsite copy,
  not the directory the backups land in: the service appends `backups/` (and
  the logs go to `logs/` beside it). An installation that has the offsite copy
  on and sets `BACKUP_RCLONE_REMOTE=<remote>:<bucket>/<path>/backups` must now
  set `<remote>:<bucket>/<path>`, which writes to the same place; one whose
  backups sit directly at `<remote>:<bucket>/<path>` sets
  `<remote>:<bucket>`. Until it does, the next sync writes to a new `backups/`
  below the old value and leaves the files already there unsynced — nothing is
  deleted. *Upgrading with the copy already on* in `DEPLOYMENT.md` has the
  steps.
- **Breaking:** "Cook a batch for stock" no longer takes a recipe's number of
  servings for the batch yield of a product kept in a weight or volume unit.
  `POST /maker/recipes/from-recipe` without `batch_yield_qty` for such an
  output answers `400 BRIDGE_YIELD_REQUIRED` (it used to store, say, 12 servings
  as a 12 kg yield); send the amount one batch makes. A product counted in
  pieces still takes the servings. The refusal of a different yield for a pair
  that is already bridged names the stored amount with its unit ("12 kg"), the
  bridge refuses an ingredient line whose unit its stock cannot be read in
  (`400 BOM_LINE_UNIT_NOT_CONVERTIBLE`, as a BOM line saved by hand is) and its
  answer carries the real `unit_mismatch` of each line. The sheet asks for the
  yield of such a product, and starts a pair that is already bridged from the
  yield its BOM stores, with the unit; the recipe catalogue items carry
  `source_recipe_id`.
- **Breaking:** a production formula's `process_steps` are objects
  (`{text, minutes}`) rather than bare sentences, so a step can carry its
  duration. Writers may still send plain strings, which are stored as steps
  with no duration; a reader of `GET /maker/recipes/{id}` or of the catalogue
  must read `step.text` instead of the string itself. Steps stored by an
  earlier version are rewritten by the module's upgrade: a sentence becomes a
  step with no duration, so nothing has to be re-entered.
- **Breaking:** the cost breakdown of a production formula counts the whole
  batch. `GET /api/v1/maker/breakdown/{template_id}` answers in `total_cost`
  the ingredients, the fixed costs and the labour of the batch, where it
  answered the ingredients alone, and adds `ingredients_cost`, `fixed_cost`,
  `labour_cost` and `unit_cost`; each entry's `percentage_of_total` is a share
  of that whole. `maker_api.compute_unit_cost_async` likewise answers the
  whole cost per unit instead of the ingredients' part. A client or a module
  that wanted the ingredients alone reads `ingredients_cost`.
- An ingredient that has a BOM of its own is now taken from its own stock first,
  and only the part that stock does not cover is made through its BOM — the
  dough made yesterday is used before flour is taken again. The availability
  check, the preview and cost estimate, the shortage list, the shopping and
  purchase suggestions, the multi-level view and the run itself agree on that
  split. Existing lines take stock first after the upgrade. A BOM line marked
  **Always make fresh** keeps the earlier behaviour: its ingredient is made
  through its own BOM every time and never taken from stock.
- Rows that have finished their work no longer stay for ever. Once a day an
  instance deletes outbox events published more than 7 days ago, sent and failed
  mail queued more than 120 days ago, read notifications older than 90 days and
  unread ones older than a year, so the list of mail that never arrived now goes
  back 120 days. An administrator changes the windows with
  `EVENT_OUTBOX_RETENTION_DAYS`, `EMAIL_JOB_RETENTION_DAYS`,
  `NOTIFICATION_READ_RETENTION_DAYS` and `NOTIFICATION_UNREAD_RETENTION_DAYS`.
  Sent mail drops its attachment as soon as it has left. The first run on an
  older instance can take a while and works through the backlog in batches.
- AI costs are stored as exact numbers, so the totals on the administration
  screens add up to the cent. The upgrade rewrites `ai_usage_logs` and blocks
  that table while it does; a stored cost that was not a usable number (not a
  number, infinite, or a million dollars or more for one call) becomes unknown.
- The line picker of a delivery, a scrap, a transfer or any other warehouse
  document now finds stock the way the catalogue picker does: by the product's
  name, brand, the code on the record or its product card, the label code and
  the serial number, not by name alone. A one- or two-character fragment
  matches only the start of a field, so typing `oi` no longer lists
  `Olive oil` while `Ol` still finds it; a search term of three characters or
  more still matches anywhere in a field.
- Settings → **My modules** is now **Organization modules** (**Moduły organizacji**
  and so on in the other languages): every choice on it switches modules on or off
  for the whole organization, which the old name did not say. The confirmation for
  a workspace mode now lists the settings it resets and no longer promises that
  switching back restores them.
- Mail an organization sends goes out under the organization's name when no sender
  name is set in **Settings → Email**, as its invitations and documents already
  name it. A sender name chosen there is kept.
- The permanent-deletion switch in **Settings** now says it covers archived
  equipment assets as well as products, and the archived tab of the equipment
  list tells you, while the switch is off, that an administrator can turn it on
  in **Settings** and links straight to it.
- Recipes sorted by **Recently changed** (it always followed the last edit; the
  label now says so), **Replenish all** on the inventory overview is **Review
  what to reorder** and its confirmation names the shopping list that took the
  products, and the hint beside the recipe cost setting no longer says to turn
  it off for home setups, where it is on by default.
- The audit log words the removal of a role, a webhook channel or an AI connection
  as **Removed**, and its subtitle lists every verb the log shows.
- The issuer block of a printout reads as an address block: the tax ID carries
  its label (NIP: 1234563218 on a Polish printout) and an address in Polish,
  German, French, Spanish or Portuguese puts the postal code before the town
  (ul. Magazynowa 5, 90-001 Łódź). The subtitle of the period closure screen
  describes the screen instead of inviting an action that a read-only account
  cannot take.
- The frontend's exception registers no longer fail `make check-frontend` and
  CI on a calendar day. In `frontend/scripts/integration-only.json` (API
  routes with no screen), `frontend/scripts/suppressions.json` (silenced
  frontend findings) and `frontend/scripts/invalidation-keys-baseline.json`
  (query keys outside `hooks/queries/keys.ts`), an exception that is right by
  design carries no date, and a date that has passed on one that waits for a
  fix prints a warning and refuses nothing. An entry names its `verdict`: a
  module author recording an API-only route writes
  `"verdict": "integration-only"` with a reason and an owner, and no
  `expires`, and a query-key entry is `by-design` or `to-fold`, the latter
  with an `expiry`.
- The Equipment & Warehouse profile is teal instead of blue: the application's
  own colour, so the demo, the README and a new installation look alike. An
  organization on that profile sees its buttons, links and tabs in teal after
  the upgrade; Food & Home stays emerald and Custom amber.

### Fixed

#### Production

- A production run recorded for a past day now says what that day does. The
  Complete, Start, Add portion and Finish dialogs name a day, while *Stock on
  a date* and *Value movement* count the run's movements on the day it is
  recorded; a note under the day field says so once a past day is chosen. The Portuguese "Planned for" label reads
  "Planejado para", as the rest of the Portuguese text does.
- A production run closed far above its plan asks first. **Finish run** and
  **Complete run** name the extra quantity once the figure is more than a
  quarter above the plan, say that the ingredients stay as planned, and keep
  the button disabled until the box for that very quantity is ticked; typing
  another number asks again, and a dialog opened afresh starts with an empty
  quantity. The recipe catalogue marks a unit cost that comes from a run which
  made more than it planned, as the cost is spread over output the ingredients
  did not grow with (in the list view the note wraps inside its column), and
  the month's margin says how many of its runs closed above plan. The API
  gains `last_run_overproduced` on the recipe catalogue item and
  `overproduced_orders` on the monthly result.
- A BOM line's unit is read against the ingredient's stock unit, and a line
  that cannot be converted is refused instead of silently drawing the wrong
  number. A formula line reading "Wheat flour 300 g" on a product kept in
  pieces used to take 600 pieces for two batches and record "600 pcs"; the
  line is now refused when it is saved, naming both units, and a run refuses
  one already stored that way. The Composition tab marks such a line as a
  unit mismatch until a unit is set, and a line that does convert — 500 g
  against stock kept in kilograms — draws the converted amount and records
  it in the shelf's unit.
- A production run's output can no longer be put where goods only wait. The
  place pickers of a new run, made or planned, of **Cook a batch for stock**
  and of a formula's **Add stock** sheet leave out the warehouse's receiving
  areas and quarantine location, and the places inside them, where picking
  never looks. A run naming one is refused when it is created and again when
  its output is put on the shelf — completing it, a portion or the finish —
  so a draft saved before the place was set apart cannot fill it either
  (`400 PRODUCTION_OUTPUT_RECEIVING` or `PRODUCTION_OUTPUT_QUARANTINE`).
- Undoing a production run no longer changes what the stock is worth. The
  output leaves the books at the value its own run put in, instead of at the
  product's oldest cost layer, which can belong to an earlier run made at a
  different cost; each batch of a run filled in portions leaves at its own
  value too. Undoing a run used to leave every quantity back as it was while
  the total fell or rose by the difference between the two runs' costs.
- The sale price calculator and the per-product cost estimate now count the
  formula's fixed costs and the labour its timed steps take, not only the
  ingredients. A batch that cost 25.28 a kilogram was priced from 11.28, so
  the suggested price sat below what the run cost; the calculator now lists
  the three parts under the total, and the production preview's total matches
  the per-unit figure beside it. The preview lists the fixed costs and labour
  under its ingredients and each line's percentage is a share of that whole
  total; the cost-share chart, there and on a recipe's *Cost & result* tab,
  gives fixed costs and labour slices of their own.
- A production run or batch record whose ingredients carried no purchase
  price no longer shows a cost of zero per unit beside a total that reads
  "—": the per-unit figure is "—" too until some rate is known, so an
  unknown cost is not mistaken for a product that costs nothing to make.
  `manage.py db doctor` also names the migrations still to be applied when it
  lists a column whose type differs from the models, so the notice on an
  upgrade start reads as expected, and *Updating* in `DEPLOYMENT.md` says how
  a development stack takes the backup and lists the variables a release
  added.
- A production recipe's reference price can no longer be negative. Creating
  or changing a recipe with one is refused with a message naming the field,
  instead of being stored and understating the result per unit of every run
  made after it; zero is still allowed.
- A fixed cost line of a production BOM can no longer be saved with a negative
  amount, which lowered the BOM's unit cost, the run preview and the cost of
  every run after it. The refusal appears beside the Amount field with what was
  typed kept; a line saved negative earlier still opens and can be corrected.
- Saving a BOM's *Process steps* keeps a step that was typed in the add row but
  never added with *Add step*: it is stored as the last step, with its
  minutes, instead of vanishing under a success message. Closing the editor
  with the X while the add row still holds text asks first, and offers to keep
  editing.
- A production run no longer offers an account what its server would refuse.
  An account that may only read sees a run's status and the same notice as the
  rest of the module, without Edit, Start run, Complete run or Duplicate. An
  account that may write production but not stock is still offered Edit and
  Duplicate on a draft, but no Start run, Complete run, Finish run, portion
  form, Undo run or Cancel of a run in progress, and *New production* opens
  planning only, without the *Save as made* choice: each of those posts stock.
- Cooking a recipe, a production run drawing its ingredients and **Undo run**
  taking a run's output back now file a record they empty as used up, the
  way using its last unit by hand does. The emptied record leaves the
  products list instead of staying on it at 0, and its date no longer counts
  it as needing attention on the overview; a product that has fallen below
  its stock alert keeps one row there, the record it was last used up from,
  so the shortage has a record to open. Undoing the pick or the run, or
  cancelling a run in progress, returns the stock to that same record on the
  shelf it left.
- **Cook a batch for stock** no longer claims a production recipe exists for a
  product after a run was abandoned. When the order was refused (for example
  for a shortage) and the sheet was closed, the production recipe made for the
  attempt is discarded, but the next sheet on the same product and recipe kept
  saying one existed, with the discarded yield, for several minutes; it now
  starts as a pair with no production recipe. The sentence under the yield
  field also no longer ends in a doubled full stop after an abbreviated unit
  such as "pcs." or "szt.".
- The cost analysis no longer counts a production run's product, or the
  ingredients put back when a run is undone, as money spent. They were added
  to the purchases they came from, so the same grapes were counted when
  bought and again as wine, and the waste percentage was measured against the
  inflated total. Total spent, the monthly trend and the weekly spending
  behind the forecast now add up only what came in from outside. Receipts
  posted before this release cannot be told apart and keep counting.
- Purchase patterns count only what was bought. A production run's product,
  an opened package, the part of a record a transfer leaves behind, a stock
  take's surplus and an internal receipt each counted as one more purchase:
  two runs of a wine listed the wine as bought twice, at the run's cost, and
  opening one bottle of a pack added a purchase of it. The report now counts
  a receipt and a record entered by hand, imported, scanned or added by an AI
  agent, and leaves out every other way a record comes onto the shelf; the
  `price_volatility` the API answers is measured over the same purchases
  instead of every price the product's name ever had. Opening a package now
  says so in the record's history (*Package opened*). A product made by a run
  and a package opened before this release carry no such mark and keep
  counting.
- A production run's checks no longer count a batch the run may not take.
  An ingredient whose only stock stood in a batch on hold, in quarantine,
  recalled or past its date passed the availability check, the shortage
  list, the run list's shortage marks and the warning or refusal on a new
  run, while the run itself refused that batch: completing it ended in a
  bare stock error instead of the shortage list the dialog shows. The checks
  now leave out the batches the run leaves out, and
  `core_api.stock.list_quants_async` takes `drawable_only` for a module that
  needs the same answer.

#### Recipes, meal plans and shopping lists

- A recipe imported from JSON or from a web page now carries the allergens its
  ingredient names suggest, as one typed through **New recipe** does. An
  imported cheese omelette of eggs, butter and cheddar read "No allergens
  marked" on its page and in its export; the review screen now shows Eggs and
  Milk ticked for the cook to correct, and a line that names its own allergens
  keeps them. Recipes imported earlier get theirs when the instance is
  upgraded.
- The allergens an ingredient's name suggests miss fewer peanuts, tree nuts,
  milk and fish. "Orzechy ziemne", "Groundnuts" and "Ground-nut oil" suggest
  peanuts, not tree nuts or nothing; "Nuts", "Mixed nuts" and "Nut butter"
  suggest tree nuts, while coconut, donut and nutmeg still do not;
  "Czekolada mleczna" and "Napój mleczny" suggest milk, as "Milk chocolate"
  did; and "Pstrąg" suggests fish, as "Trout" did. A butter of walnut,
  pistachio, macadamia, sesame, coconut, sunflower (seed) or apple, one
  written with a hyphen ("Peanut-butter") and the Polish sesame, coconut and
  nut butters no longer suggest milk, while "Peanut butter cookies" still
  does. This is the suggestion a recipe's ingredient line, an imported recipe
  and a made product's card offer for a person to confirm.
- A requirement scaled by a ratio that does not divide evenly no longer asks
  for one unit more than it needs: five servings of a three-serving recipe
  that asks for three eggs now ask for five eggs, and planning five of a
  production recipe that yields three lists five pieces, not six. With
  exactly those five pieces on the shelf, the run is no longer short by what
  the division left over: the preview offers nothing to buy, the run's card
  and page mark no shortage, creating it no longer asks to confirm a
  shortage and completing it is not refused. The production preview's to-buy
  figure and the line the shortfall writes agree on the quantity, and the
  add-item dialog of a shopping list writes its quantity ceiling in the
  reader's decimal mark.
- Recipe picking no longer offers a sealed pack lighter than the card's full
  pack as the open one to cook from: a pack is open when opening it marked it
  so, which is what the picking order and the candidate list already went by.
- The ingredient dictionary reads the CSV a spreadsheet actually saves. A
  file separated by semicolons — the separator in Polish, German, French and
  Spanish locales — imports its rows instead of being refused as unreadable,
  as does a comma-separated file that starts with a byte order mark (Excel's
  *CSV UTF-8*); a file saved in the local codepage (cp1250) keeps its Polish
  letters instead of storing a replacement character for each one, and a
  decimal comma such as `368,5` reads as the decimal it names. A name made
  only of invisible characters (a zero-width space, a byte order mark) is
  refused instead of being filed under the empty key every blank row shares,
  and counts as an error on import; the add form answers a name of only
  spaces with its own "Name and kcal are required" message instead of a
  request to the server.
- The recipe list's Next page button shows the next page. With more than
  fifty recipes the page asked the server for the page start under a name it
  does not read, so page 2 showed page 1 again; it now sends `offset`.
- Deleting a recipe collection now leaves a row in the audit journal, as
  deleting a recipe or a meal plan does. The row names the collection, who
  deleted it and any sub-collections that went with it, and appears in the
  journal's filter as "Recipe collection". Renaming or filing recipes under a
  collection still writes nothing.
- A completed or archived shopping list is a closed record and is no longer
  written to. It is no longer offered or preselected as the place for new
  items — the recipe card, the scan add, the product quick action, the
  inventory dashboard card and Replenish All all pick the newest active list
  — and adding to it from a recipe, or refreshing a meal plan's list so that a
  line of it asks for more, is refused with "Reactivate it first" instead of
  changing it. `GET /api/v1/shopping-lists` takes a `status` filter
  (`active`, `completed` or `archived`). The page of a completed or archived
  list now says so and offers **Reactivate** in place of Add, From recipes and
  the other changes, and the refusal names no status word, so it reads the
  same in every language.
- Clearing the purchased lines of a shopping list keeps what was bought in the
  list's purchase history, as archiving the list already did.
- A shopping exclusion made only of spaces, zero-width spaces or a byte order
  mark is refused instead of being saved as an empty name that excludes
  nothing, and the next such name no longer answers that the exclusion
  already exists.

#### Stock, value and locations

- *Stock on a date* cuts a day on the organization's calendar, as *Value
  movement* does, not at midnight UTC or at the midnight of the reader's
  browser. A receipt booked at half past midnight local time sat in the
  opening value of its own day, and for a reader abroad a movement near
  midnight counted on the screen, its spreadsheet and its PDF but not in the
  other figure for the same day, so two closings of one day disagreed. The
  note about where the ledger starts names the right day, and *Value
  movement* opens on the first day it can report when no first day is
  picked.
- After a location is moved physically, **Movements** and a product's
  *Movements* tab show what happened before the move at the path the location
  had then, as the move dialog promises. Goods put on a shelf while it stood
  in one hall no longer read as having gone into the room it was carried to
  later; filtering **Movements** by a place lists what was made in it as it
  stood then, and a production run's movements name the path a shelf had when
  the run touched it. The rows the move itself writes name the moved location's whole path
  before and after, its own name last, instead of only the places it left and
  reached, and they are listed under both places: filtered by the hall a shelf
  left, **Movements** shows its goods going away. Filtering the warehouse
  documents by a location reads a completed document against the tree on the
  day it was done, and one still open against today's. A move that only
  corrects the layout still rewrites nothing: the stock was always where the
  corrected tree puts it.
- Archiving a location no longer moves the stock of the locations inside it.
  Those locations stay active, but their products were relocated to the chosen
  target and the shelf was left empty while the goods had not moved. Only what
  stands on the archived location itself is relocated, the archive dialog
  asks for a target only when that location holds products, and a location
  that holds nothing of its own archives without one. A location inside the
  archived one can be that target: the dialog offers it and
  `POST /api/v1/locations/{location_id}/archive` no longer refuses it. The
  dialog's warning about putaway rules counts only the rules naming the
  archived location, since a rule naming a place inside keeps working, and
  the *Equipment Locations* screen offers **Archive** on a place that holds
  nothing itself, whatever the places inside it hold.
- Attaching a blank label to an existing product now tells stock rows apart.
  Each row in the **Attach to an existing product** sheet says where it
  stands, when it expires, how much it holds and its serial number, and rows
  that would still read the same, such as two receipts of one product into one
  place, carry the tail of their id. The mark is separated from the quantity
  for a screen reader, which no longer reads them as one word.
- Counting a location that has sub-locations now offers, in the bar of
  products outside the stock take, a product received onto a sub-location
  after the count started, as counting that sub-location itself does.
- Counting a location that has sub-locations now tells two records of one
  product apart. The count cards and the scan chooser show the expiry of
  items standing on any depth below the counted location, so a scan no longer
  adds one to whichever of two identical rows is tapped. The completed report
  and its CSV export carry the same expiry and record number the counting
  screen shows.
- The organization journal adds up to what is on the shelf, and reads in the
  reader's words. Opening a sealed pack to cook from it records the drop of
  the sealed record (3 → 2) beside the opened record it creates, and the name
  a founder sets on the setup screen is journaled as a rename. A location's
  usage, an asset's manufacturer and equipment fields, the module and document
  type of a copied print layout and the kind of an asset are printed as the
  words the screens use, from the entry that creates the asset to its status
  changes, and an asset's edit and status entries share one **Target** word.
- The locations list and the location tree answer within their screens'
  budget in a large warehouse. A page holding a warehouse or the containers
  above its shelves, and the first levels of the tree, count every record
  below them, and the filter that leaves out a module's records made the
  database visit those records one by one: at a hundred thousand products
  such a page took 0.6 to 0.8 s at the 95th percentile, and now takes about
  0.2 s, with the same numbers on every screen that prints them.
- Two deletions of shelves, batches, partners or users that had stock
  movements over the same products can no longer deadlock on the ledger's
  per-shelf totals: the database now takes those rows in one order whether a
  movement is added or taken away.
- The stock aging of a product with more than a thousand receipts
  (`core_api.stock_moves.aggregate_aging_buckets_async` and
  `list_receipts_for_aging_async`) counts the stock still on the shelf. The
  receipts were cut at a thousand, oldest first, before what left was netted
  off them, so the newest stock, the part still on the shelf, dropped out of
  the buckets.
- The product, label and location screens no longer drop what they were
  asked. Answering *Enter … in another unit?* on the product form now carries
  on the save that raised it, instead of closing with nothing saved, and
  *Change history* records the choice ("Entered 1,000 g, kept as 1 kg")
  rather than a second bare "Created". **Remove 1 unit** on a record holding
  less than one unit — on a scanned label's sheet, a product's page or a
  scanned product code — opens the amount dialog at what is there instead of
  being refused with "Not enough stock to perform this action", and a
  Damaged, Expired or Disposed answer is filed as a disposal, as on the
  products list. The phone scanner offers **Type a code** while the camera
  runs, for a label that will not scan. A label size the server refuses names
  its field ("Width (mm): …"), **Generate Labels** keeps a typed 501 and says
  that 500 fit in one batch instead of quietly changing it, deleting from the
  label pool names the label and warns that a sticker already printed stops
  being recognized, and a label whose product was archived reads Archived on
  the pool, the scan page and the scan sheet alike. A products list, product
  page or batch page whose request failed no longer calls itself empty or
  loses its heading and way back, and a category made by hand in an
  equipment and warehouse workspace no longer asks a cable for a freeze date.

#### Documents, warehouse and approvals

- The last purchase price a receipt suggests is what was last paid for the
  product. It was the price of whichever document came last, so a product
  bought at 8.00 and then delivered to a customer at 10.00 was offered at
  10.00 on the next receipt, and that price went on into the stock value.
  Only receipts and internal receipts count now; a delivery, a customer's
  return, a correction, a scrap or a transfer does not. A delivery form is
  offered the rate of tax alone: neither what was paid nor a supplier's
  offer is the price a customer is charged. `GET /api/v1/warehouse/price-hint`
  takes the document's type as `document_type` to tell the two apart.
- The price a document suggests for a supplier's product is the price that
  line can get: valid today, from a quantity tier the line's quantity
  reaches, and in the organization's own currency before any other. It used
  to be the lowest number on the whole price list, so a 1000-piece price or
  an expired promotion was suggested for a line of five. A quote in another
  currency no longer fills the line's price, which the document would have
  kept under its own currency. The supplier price comparison lists the
  organization's currency first instead of sorting different currencies by
  their digits.
- A receipt posted against a purchase order names the order. The receipt's
  page shows it under **Purchase order**, linked to the order, and both
  built-in print layouts print its number, so whoever holds the receipt later
  can reach the order it was received against. A receipt made from the
  order's own page, which keeps the order number as its reference, does not
  show or print it twice. Print templates can use `source_order_number` and
  `printed_reference`.
- Refusing to issue more than the shelf holds states the figures the right
  way round: with 8 on the shelf and 99 asked it reads "8 of 99 available,
  91 missing" instead of "8 of 99 could not be reserved", which named what
  was there as what was not.
- On a phone, **The rest did not come — finish** pressed before anything was
  counted no longer posts an empty receipt reading "Received 0 lines. The
  goods are in stock". Nothing is posted, the receipt stays open for the
  goods still expected, and the screen says that nothing was received.
- Starting phone receiving for the rest of an order no longer warns that the
  order already has an open receipt when the receipt it names is the one the
  start is making, or holds nothing the order still owes (a correction, or a
  draft for a product the order no longer expects).
- The phone receiving card no longer says "Expected 1 pcs." for a product
  nobody expected — one added beside an order or scanned on a receipt with
  none — nor "fewer than expected" when its count is lowered.
- On a phone, tapping an order's delivery on **To do** no longer makes it the
  reader's before anything has begun; it becomes theirs when its receiving
  starts.
- On a phone, the camera of the document and purchase-order line editors opens
  in view. With the Scan switch near the bottom of the form, the camera used to
  open below the edge of the screen, where nothing seemed to happen, and a
  phone's browser may not start a video it cannot see, so no code was read
  until the worker scrolled; the form now brings the switch to the top, with
  the camera right under it.
- A correction of a receipt that held part of a line back in quarantine
  offers and accepts only what the shelf can give: the quantity the line's own
  stock record holds, not the whole quantity received. A correction that cannot
  be applied is refused before it takes a number, so it stays a draft that can
  be deleted instead of becoming a numbered correction its author cannot
  remove, and the refusal names the product in the screen's quantities rather
  than a record id. A surplus correction is still weighed against everything
  the line received, the held part included.
- A receipt that held part of a line back in quarantine no longer offers
  **Undo**, which could only be refused: the held part lies on the
  quarantine shelf under a record of its own that the reversal cannot reach,
  and the refusal said "later movements used the stock" though nothing had
  moved. The receipt's page and the screen that follows receiving say in
  the button's place that part of the receipt is in quarantine and to use
  **Correct** for what is in stock, the message on completing it offers no
  undo, and the API answers `DOCUMENT_UNDO_HELD_GOODS` instead of
  `DOCUMENT_UNDO_STOCK_USED`.
- A correction with two lines on the same stock record is weighed as a whole
  when it is confirmed. Each line used to be checked against the record alone,
  so two lines that each fit could pass confirmation and be refused only at
  completion, after the correction had taken a number; it is now refused while
  it is still a draft.
- The return sheet keeps to what is still left of a line. Its maximum is what
  earlier returns and corrections have not already taken back, not the full
  quantity done, so a quantity above it is named under the field and the sheet
  cannot be submitted. A line already returned in full is left out of the
  sheet, and a document with nothing left to return says so instead of
  listing lines. A leading zero no longer sticks in the quantity field of
  the return and correction sheets, packing, phone receiving, document
  lines, quick add and shopping-list add: a digit typed after a 0 replaces
  it.
- A document that only records goods another step already took — a recipe's
  internal issue, whose goods the picking session removed — can no longer be
  returned, as it already could not be undone or corrected: a return would have
  put back goods the document never took. Its page now says where the goods
  went instead of "its lines have not been executed against stock", and its
  execution panel says the stock does not change.
- A dispatch completed from the picking summary keeps its shipment when the
  completion fails. The carrier and tracking number typed or scanned there are
  no longer lost: the document opens on the Packing step with them in its
  Shipping fields, so *Complete dispatch* there does not ship without
  tracking.
- The work board no longer counts what was undone. A dispatch that has been
  undone is not counted in *Orders shipped on the order day* (undoing the
  only dispatch of the week now reads "No orders shipped yet this week"
  rather than "1 of 1 this week"), and an undone receipt is left out of
  *From dock to stock*.
- Rejecting a document in the approval queue is written in the document's own
  journal, with who sent it back and why, as approving it already was; the
  history of a rejected document no longer ends at "Waiting for approval" while
  it is a draft again. Changing a draft's date into a closed month is refused at
  the edit, as creating a document there is.
- A member who may write documents but not manage them is told what they
  cannot do: their own draft correction says only a manager can delete it,
  and a confirmed document says why **Cancel document** is disabled, in a line
  a phone shows rather than only in a tooltip.
- The cancel dialog of a document asks its question once, the write-off of a
  scrap draft names the write-off instead of "Post this document?", and the
  phone's correction dialog names the document it corrects and wraps a long
  product name.
- Picking several documents from the list no longer ends in a dead end when
  one of them is already in a picking session. If the session is your own —
  opened on a phone and left — the dialog says so and offers **Continue that
  session** or **Discard scans**; if a colleague holds it, it offers to take
  it over, which opens that session at once, or discard their scans, as the
  document's own page already did.
  **Retry** now appears only after a server failure, never after a refusal
  that would only repeat itself.
- Importing rows into a document that is not saved yet, when the session has
  ended, no longer says "this was not saved" over an empty form: the import
  only reads the rows, so the message is the plain "your session has ended".
  A form that already holds something the reader typed, and an import that
  also creates products, keep the longer warning, because signing in again
  loses that work.
- When the session ends on a request that only reads (picking an import file,
  looking up a product) while a document form holds unsaved work, the reader
  is now told that what was entered was not kept, instead of landing on the
  sign-in page with nothing said. The document form also asks before the page
  is reloaded or left once something in it has been changed, and says nothing
  while an opened draft is untouched.
- The dead-end notice on an approval request no longer blames the requester for
  the stage's dead end. A stage listing them beside people who cannot see
  approvals names only those people, and the access step names only them; an
  administrator is offered the self-approval setting as another way out. The
  notification sent for the same case no longer calls a stage naming several
  people "the person".
- The Settings audit log shows the reason a workflow release left on the
  requests it closed in the reader's language ("Workflow deactivated",
  "Workflow deleted") instead of the raw English text.
- The audit log records the backorder a short receipt drafts, naming the
  receipt it continues; a task assignment names the document or the task and
  the person instead of a raw kind and an id; and a new partner's type reads
  in words ("Supplier") instead of `SUPPLIER`.
- An adjustment posted by a stock take and an issue registered by a recipe's
  cooking name their source in words ("Stock take", "Recipe production") on
  their page and in the register instead of an internal reference and id; on
  the page each links to the stock take's report or the recipe while that
  module is on. A recipe's issue now refers to the recipe, and its note no
  longer carries the picking session's id.
- Saving a print layout whose template code does not parse or render — a
  purchase order, warehouse document or equipment layout — is refused, with
  the line and the complaint, instead of being stored and then breaking every
  printout made with it. A layout already stored in that state — a purchase
  order, a warehouse document, the file over several documents, a packing
  slip, a pick list or an equipment protocol — prints with the built-in
  layout rather than failing with "An error occurred".
- Warehouse settings follow a change of the organization's country without a
  reload. After the country was changed in **Settings**, the offer to **Add
  the country's rates** and the rule for whether a partner needs a tax ID kept
  the old country's answer until the page was reloaded; they now follow the
  new country at once. While the country's rates are still loading, or could
  not be loaded, the tax-ID section no longer says that no country is set.
- `GET /api/v1/items?source_document_id=`, and `GET /api/v1/items/aggregates`
  with the same filter, answer the products a warehouse document touched.
  They compared the document with a field nothing ever wrote, so the answer
  was always empty and a client asking what a receipt brought in could not
  tell "nothing" from "not recorded". The filter now reads the products'
  history: a record that a document received, added to, issued, moved or
  corrected matches.
- The correction and return dialogs write their "at most" limits with the
  reader's decimal mark: a Polish reader saw "2.5" two lines below
  "Executed: 2,5".

#### Equipment

- A place that equipment is or ever was checked out to can no longer be
  deleted. The delete guard counted only the records whose home the location
  is, so a place an asset stood in answered 204 and left the open checkout
  naming a location that no longer existed, and deleting the place of a past
  checkout blanked the holder line of that checkout in the asset's history.
  The Equipment Locations row and the server now count every record that
  names the location — the home it belongs to, or the place it is or was
  checked out to — and both doors into a delete (the single delete and the
  reorganization) refuse it, with a message that points to archiving the
  place instead, as a place with stock movements already was.
- A closed attestation keeps what each item was recorded as. When an asset came
  back after the campaign closed, its line in the attestation detail stopped
  reading Confirmed or Disputed and read "already returned" instead, so the
  record of who confirmed what changed with a later move of the asset. An item
  now counts as returned only when it is unanswered and came back before the
  campaign closed (or while it still runs); an answered item keeps its answer,
  and a return after the close changes nothing. The response badge and the
  Returned count follow the same rule, so an asset returned before the close
  still reads as returned on the closed record, and one returned afterwards
  leaves its response awaiting reply and pending.
- The equipment screens say what they mean. A bulk status change to the status
  an asset already has succeeds instead of reporting a failure, and the
  refusals name statuses as the screens do, in the language of the request,
  not as the stored value. The Columns menu reads *Held by*, the "only this
  page is selected" offer appears only once the whole page is ticked, and a
  viewer on an empty Templates page is no longer offered buttons that would
  be refused. Add Asset in batch mode no longer offers a serial number that
  would be dropped, bulk Assign says its checkouts have no return date, the
  attestation progress says it counts people, the overview names the retired
  assets beside the total, and the public attestation page prints its
  deadline in the organization's date style.
- Equipment → **Categories** counts every asset. Its **Assets** column and
  the delete confirmation counted distinct catalogue products, so three
  laptops of one model read as one. `GET /api/v1/categories` takes
  `count_records`, which with `with_counts` counts every live record instead
  of distinct products; Inventory's categories still count products.
- The asset list no longer offers **Export** to an account the export would
  refuse. A role without the permission to view products, such as one that
  holds only the stock-take permissions, used to meet "You do not have
  permission to perform this action" after clicking it; the button is now
  disabled and says why, as it is on the Products list.
- The public attestation page declares the language it is written in
  (`<html lang>`), as the rest of the application does, so a screen reader
  pronounces a Polish page in Polish. Choosing a language before signing in no
  longer tries to save it to an account that does not exist, and no longer logs
  an error in the console; the choice is still kept for the next sign-in.

#### Access, accounts and the journal

- A member whose role cannot read a module is now told so. A module screen
  opened without that module's read permission says the account cannot open
  it and whom to ask, instead of "Your account can read this module", and the
  product, purchase order, stock take and category lists show the refusal
  without a *Try again* button that could only be refused again. The role
  editor also warns, before a role is saved, about a granted module whose own
  read or whose required modules' reads (stock takes need products and
  locations) the role does not hold; the role can still be saved as it is.
  The Inventory and Equipment overviews, Warehouse Configuration, the document
  register, the command palette and the small pickers and cards that read a
  list on their own say the same instead of "could not be loaded", and offer
  no retry.
- A read-only account no longer meets write controls that do nothing on a
  product's sheet: the photo tile, the link into the location's settings and
  the nutrition buttons are gone, and a location's page offers no **Set up
  location** to an account that cannot change it.
- A copy button the browser refuses now shows what it was meant to copy. An
  installation reached over plain `http://` on a local address has no
  clipboard for the page to use, and the copy buttons (an invitation link, a
  record id, an API key's capabilities) used to answer with a message about a
  value the screen did not show. They now open a **Copy by hand** sheet that
  holds the whole text, selected, ready for Ctrl+C, with **Done** to close it.
  Closing a sheet that was opened from a row's **⋯** menu returns the focus to
  that menu's button instead of the top of the page.
- The registration form from an invitation keeps the address typed into it.
  The invited address used to fill the field whenever the invitation check
  answered, so an address typed before a slow answer was replaced without a
  word; the field now takes the invited address only while it is empty.
- The first-contact and settings screens read the same everywhere: a sign-up link
  that a newer one replaced says so on arrival instead of asking for a password
  first; the validation bubbles a browser shows for a required or too-short field
  are worded in the app's language; the SMTP host error clears once a host is
  typed; the invitation email names the person who invited and calls the role by
  the same name as the join page; a network failure reads "Cannot reach the
  server" on every screen; the audit log hides its row count and pager when it
  could not load; entering one-module mode records each module it switches off;
  the unsaved-changes question agrees with every form name; **Settings → About**
  says which version its source and guide links belong to; the Partners
  permissions sit under Partners in a role's permission list; and **Privacy**
  offers the way back to the app to someone signed in.
- The audit journal now records acts it used to miss. Saving the SKU naming
  schema, binding an AI purpose to a connection, and adding, editing or
  removing an AI connection each leave an entry (the key itself is never
  written down); a module that writes its own settings through
  `core_api.settings.set_bulk_async` leaves the same entry as the settings
  screen does. A holder who confirms or reports an asset from the attestation
  link leaves an entry naming the holder. An organization founded by a
  self-registration starts its journal with the entry that created it. A bulk
  retire that closes an asset's open checkout records the handover back, and a
  bulk location move is marked as one of a batch like the other batch edits.
- An uploaded picture is measured before it is decoded. The ten-megabyte
  limit bounded the file, not what it decodes to: a PNG of a few hundred
  kilobytes can describe a 12000 × 12000 canvas, which took close to 570 MB
  of server memory as an item's or a recipe's cover, or as a photograph for
  Vision AI to read. A picture of more than 60 million pixels — more than a
  50-megapixel phone photograph — is now refused as unreadable on all three
  before any of it is decoded. The browser already shrinks what it uploads,
  so the limit is met by API clients and by recipe covers fetched from other
  sites. A photograph Vision AI cannot read at all is refused with "This file
  could not be read as an image" instead of an internal error.
- A refused e-mail address is explained in the reader's language. The
  validator's English sentence came through on every screen and in every
  language; the refusal now says which of four things is wrong — a reserved
  domain such as `name@shop.invalid` that cannot receive mail, a missing `@`
  or nothing on one side of it, no dot after the `@`, or a character that is
  not allowed — or, for any other reason, that it is not a valid address.
  This holds wherever an address is entered: an invitation, a user, a
  password reset, the mail settings and an asset's checkout.
- The scanner's stock sheet no longer offers **Add to shopping list** on an
  organization that has the Shopping lists module off. An administrator,
  whose role passes every module's permission, saw it there, and pressing it
  ended in a refusal naming the module's internal key.

#### Running it

- A webhook delivery that the circuit breaker, a switch-off of the endpoint or
  a switch-off of the module gives up on keeps what the target answered to its
  last attempt: the delivery log shows the HTTP status, the response body and
  the error text next to the reason for the stop, with the time of that
  answer instead of the time of the stop, so deliveries abandoned together no
  longer all read as answered at the same second. The delivery API returns
  `status_code` on such rows next to `abandon_reason`.
- The first `make dev-up` on a machine that has no images yet no longer
  fails with a duplicate-type error from a module's migration. The backend's
  first start and the bootstrap's own `db upgrade` migrated the same empty
  database at the same time, the container restarted and the bootstrap
  stopped with `Error 137`; `manage.py db upgrade` now waits for the lock the
  backend takes while it migrates, so the two run one after the other. Both
  wait by trying the lock once a second, not inside the database: a waiter
  blocked there is a transaction that a migration building an index
  concurrently waits for, so `db upgrade` run beside a starting backend, as
  DEPLOYMENT.md's *Updating* does, or a second backend replica starting beside
  the first, would hang the update with nothing in the logs.
- A server worker no longer stalls for two or three hundred milliseconds now
  and then while Python's garbage collector walks everything the application
  built at startup. Those objects live as long as the worker and are now left
  out of collection once startup is done, which took the slow tail off the
  reads that allocate most, the location tree among them.
- The core API reference (`docs/subsystems/CORE_API.md`) labels each method
  READ or WRITE by what it does, as the method declares it, instead of by
  words in its name; about two dozen methods were labelled the wrong way
  round. Summaries no longer stop mid-sentence, and types and enum defaults
  print as a caller writes them.
- A write that sends a value of the wrong JSON type is refused instead of
  answering 500. A barcode or SKU sent as a number, a boolean in a quantity
  or a quantity too wide to round reached a shared validator that crashed on
  it; an API client now gets the field's named 422 or 400 refusal, as for
  any other invalid value.

#### Smaller corrections

- Dialogs that asked for something and were refused no longer close and lose
  what was typed. Renaming a tag, tagging several recipes at once and
  approving a document keep the dialog open with the server's refusal and the
  input inside it. Renaming a tag to a name another tag already has says so
  and that the two will be merged. A failed read no longer passes for an empty
  one: a document whose approval could not be read shows the failure with
  **Try again** instead of offering **Request approval**, and the meal-plan
  recipe picker says its suggestions failed to load. Adding a recipe to a meal
  plan and downloading or copying a recipe name what failed instead of "Failed
  to save recipe". Deleting a recipe names the plans, days and meals it will
  empty. The shopping list's **Needed by** date, the daily nutrition figures
  and the reconciliation's record count follow the reader's language and say
  what they cover, and the recipe tag colours, rating stars and popovers have
  names a screen reader can speak.
- Small controls are easier to press on a phone. Checkboxes in the document
  register, the approval queue, Codes and labels and the list of ingredients
  without a product are pressed through a 44 px square, and text links and
  small icon buttons that stood 15 to 20 px tall — document links on Start,
  History, a document's page and a lot's page, the audit log's "Show the
  whole change" and record ids, "In every location", "Create role", "Open
  settings", the equipment form's "Manage" and "Create model" links, a tag's
  colour, a recipe's select and a collection's rename and delete — are at
  least 24 px.
- On a slow connection the Inventory and Equipment overviews no longer state
  something that is not true while they load. *My locations* shows placeholders
  instead of "No locations yet" and its create button, and the Equipment
  attention card shows no count ("8 assets need attention", later 9) until every
  list it adds up has arrived; the fleet by category and the recent check-outs
  wait for their answer the same way.
- On a phone, the header's Back arrow on a screen opened by a direct link —
  a document opened from a link or a refreshed page, for one — no longer ends
  on a "Page Not Found" at `/warehouse/documents`. With nothing earlier in the
  history it climbs to the nearest screen above that exists, and to the home
  screen when there is none: from a document or History opened by a link that
  is the launcher, never the warehouse root that only sends you back, and from
  a location zone it is the locations list, never "Location not found".
- Smaller wording and clarity fixes found walking the app on a phone. A
  recipe's "Output in stock" figure now carries its unit. The warehouse
  start says "No document has been posted yet today" instead of claiming
  nothing moved when stock moved without a document. The Equipment launcher
  tile and overview count "warranties ending soon", as the window they
  count, and a purchase order's value on the list and on its page says it is
  gross, as the approval card says net. The product sheet opened from an
  attention row names the product in its header. Tapping a to-do task on a
  phone says the task is now yours and offers to give it back. The launcher
  tile is called "Browse Modules", like the page it opens, and the toast after
  Replenish names the shopping list it filled and opens it.
- Wording and layout on the paths a home, a maker or an equipment fleet takes.
  The recipes bar on a phone has short labels that no longer run together; the
  asset form's price placeholder follows the language's decimal mark; a saved
  recipe amount such as 100.000 opens as 100; the weight field names the
  package for pack-like units; **Already made** asks how much came out rather
  than for a planned quantity. The equipment overview tells a fleet that was
  never used from one whose assets are all retired, a product's margin says
  when the sale price is missing, import results say their rows are counted
  without the header, the borrower's card shows one date form, the access
  request list says that **Approve** gives the person an organization of their
  own, an invitation uses one sentence in every language that does not repeat
  the default organization name, and the home cooking dialog no longer says
  "warehouse". Polish removal reasons agree in gender.
- Scan document offers the torch only on a camera that has one, and the
  location wizard keeps a zone name typed on its first step when a zone chip
  is pressed afterwards.
- On a phone, the sentence on a BOM's Composition tab that says which units
  are offered stands under the unit picker it explains, above **Add line**,
  instead of under the button.
- The rankings of the cost analysis and the purchase patterns order equal
  figures by name, as the consumption report's top-ten lists already do: a
  tie at the last place of *Most expensive categories*, *Savings
  suggestions*, *Top recurring products* or *Bulk opportunities* no longer
  changes from one reading of the same data to the next.

### Removed

- **Breaking:** `POST /api/v1/recipes/ingredient-defaults/seed`. It
  deduplicated and seeded the ingredient defaults of every organization on the
  installation, and any member of one organization could call it. A script
  that called it needs to do nothing: the recipes module does the same work
  once at start-up.
- **Breaking:** six API routes no screen or client of the app called, each
  superseded by one that stays. A script that used one switches to its
  replacement:
  - `GET /api/v1/items/expiring` — use `GET /api/v1/items?expiring_days=N`.
  - `GET /api/v1/maker/bom/parents` — use `GET /api/v1/maker/bom/summary` or
    `GET /api/v1/maker/bom/template-ids`.
  - `GET /api/v1/purchase-orders/{po_id}/approval` — list the order's request
    with `GET /api/v1/approvals/requests?target_type=purchase_order` and take
    the one whose `target_id` is the order.
  - `GET /api/v1/purchase-orders/{po_id}/html` — use
    `GET /api/v1/purchase-orders/{po_id}/pdf`.
  - `GET /api/v1/equipment/protocol/placeholders` — use
    `GET /api/v1/equipment/templates/placeholders`, which answers the same list.
  - `POST /api/v1/roles/users/{user_id}/{role_id}` — use
    `PATCH /api/v1/organizations/my/members/{user_id}/role` with a `role_id`.
    That route also refuses a member changing their own role, which the removed
    one did not.

## v0.12.0 - 2026-11-09

The first release after the public 0.11.0, and the first under a fixed rhythm:
a minor release every two weeks, on a Monday. It makes what 0.11.0 shipped
safer to run and easier to build on, rather than adding a new area.

**For people using it**, the shopping lists and the production module are
the ones that changed most. A shopping list now tops a line up when a recipe,
a meal plan or a production run needs more of it, instead of treating the line
as covered whatever its quantity, and it warns when another open list asks for
the same goods. Stock takes, returns, receiving and issuing, approvals and the
equipment register lost the rough edges a pass over every screen found, on a
phone included: nothing records a count of zero for an empty box any more, a
return can be duplicated, a saved-twice receipt leaves one draft, and a
picture replaced on a product shows at once. Recently visited fills again,
and every refusal, date and number reads in the reader's language and decimal
mark.

**For instance administrators**, an account can be created and erased from
the command line (`manage.py user create-admin --lang`, `manage.py user
erase`), the API key prefix and the default scopes of a new key give away and
grant less, the notification socket no longer writes its token into access
logs, an invitation answers every refusal with one sentence, and a few
operations steps (the update and restore commands, the off-host backup copy,
the PgBouncer connection count) are corrected. The list of what to do on the
way from 0.11.0 is below.

**For module authors**, the module rules are stricter where a mistake used to
pass in silence — a table declared on Core's base, a manifest version that
cannot be compared, a name taken by another module's pick-order strategy — and
the module SDK gains the helpers the guides asked authors to write
themselves: paging by cursor, attachment types, a quantity step, recently
visited records, a status badge permission and more.

### Upgrading from 0.11.0

Update as DEPLOYMENT.md's *Updating* says; its migration step also renames
locations that share a name under one parent (see *Fixed*). Fourteen changes break a client, a script or a module, and each says
what the affected party must do:

**The REST API and its clients**

- **Authentication errors.** A request with no credential at all to an
  authenticated route answers with the coded error object, `{"detail":
  {"code": "NOT_AUTHENTICATED", "message": …, "lang": …}}`, in the reader's
  language, not the bare English `{"detail": "Not authenticated"}`. A client
  that reads an error body in the documented order (the object, then the list,
  then the string) needs no change; one that compared the string reads `code`
  instead. The status and the `WWW-Authenticate: Bearer` header are unchanged.
- **Invitation refusals.** The refusal code `ORGANIZATION_INVITE_WRONG_EMAIL`
  is no longer sent: an invitation that is used with another address, or is
  expired, used, withdrawn or unknown, answers `ORGANIZATION_INVITE_INVALID`
  with one sentence that says what to try. A client that branched on the old
  code treats the two alike.
- **Invitation codes need an address.** `POST /organizations/my/invitation-code`
  requires `email`, the address the invitation is for, and answers 422 without
  it. A script that issued bearer codes names the invitee instead. Codes
  already issued without an address keep working until they expire.
- **Product search hits.** The document product search returns `added_date`
  (the day the record was added, a date and not a timestamp) instead of
  `created_at` on a stock hit; a client that read `created_at` reads
  `added_date`. A hit that totals several interchangeable records says
  `merged: true`.
- **Approval notes.** The approve, reject and request-approval routes of
  documents and purchase orders read the note from the JSON body as
  `{"notes": "..."}` and no longer read a `notes` query parameter. A client
  that still sends one moves it to the body, or the note is not recorded.
- **Notification socket.** `/api/v1/ws/notifications` takes the access token
  as a subprotocol, not as a `token` query parameter: the client offers
  `bearer` and then the token (`Sec-WebSocket-Protocol: bearer, <token>`) and
  the socket answers with `bearer`. A client that still sends the token in
  the address is refused with close code 4001.
- **Recipe cost lines.** A production recipe's fixed cost line takes one of
  `LABOR`, `PACKAGING`, `OVERHEAD` or `OTHER`; `POST
  /maker/recipes/{id}/cost-lines` and its `PATCH` answer 422 for any other
  `kind`. A client that sent another kind sends `OTHER` and puts what it is in
  the label.
- **Recipe picking quantities.** The recipe picking answers send
  `quantity_consumed`, `item_remaining_quantity`,
  `ingredient_remaining_quantity` (a scan) and `restored_quantity` (an undo)
  as strings, as every other stock quantity in the API does. A client that
  read them as numbers parses them as decimals. The
  `recipe.picking_completed` event keeps numbers, as every event payload does.
- **Shopping suggestions route removed.** `GET /api/v1/stats/shopping-suggestions`
  answered with placeholder figures and no screen used it. A client reads
  `GET /api/v1/shopping-lists/suggestions`, which computes them from the stock
  and its history.

**Module authors**

- **`CoreModelBase`.** A community module can no longer declare its tables on
  `CoreModelBase` from the module SDK: `module install`, `module validate`
  and module discovery refuse it, however the base is reached. A table
  declared on it lands in Core's metadata, where Core's autogenerate proposes
  it as a core migration. Declare the tables on `ModuleModelBase` and create
  them in the module's own migrations (MODULES_GUIDE.md, "Database
  Migrations").
- **Validation rules.** The core forms a module can contribute validation
  rules to are `item_create` and `item_edit`. `storage_create` and
  `storage_edit` were accepted by the type but no location form ever ran a
  rule; a module that declares one removes it.
- **Launcher badge.** A module's `useStatusBadge` hands over `labelKey`, an
  i18n key in full form, instead of `label`; the tile translates it with
  `{ count }`, so a plural follows the number. A module that returned
  `{ count, label: t("...") }` returns `{ count, labelKey: "<module>:..." }`.
- **Manifest version.** A module manifest's `version` is three numbers and
  nothing after them (`MAJOR.MINOR.PATCH`). `0.3.0-beta` and `1.0.0.5`
  validated before and could not be compared by the upgrade check; such a
  manifest is refused and its module numbers itself as three parts.
- **Pick-order strategy names.** A pick-order strategy name belongs to the
  module that registered it first. `warehouse_api.register_pick_order_strategy`
  raises `ContractViolationError` for a name another module holds, where it
  used to replace that module's strategy, the default walk included, in
  silence. A module that reused a name registers its own.

Not marked **Breaking**, but worth a look before you update:

- A new API key no longer starts with the permission to read the
  organization's details and member list. A script that creates a key through
  `POST /api-keys` without naming a permission gets a key that answers 403 on
  `/organizations/my/members`; name `org:read` to keep the old behaviour.
- An API key's shown prefix is `inv_live_` and six characters, where it was
  eleven, on the API keys page and in the audit log. Existing keys are
  shortened on upgrade and keep working. Audit entries already written keep
  the longer prefix, which still begins with the short one, so a script
  comparing prefixes compares the start.
- The backend's memory limit defaults to `2g` instead of `1536m`, so the four
  workers it starts by default fit the size DEPLOYMENT.md gives one. An
  installation that sets `BACKEND_MEM_LIMIT` in `.env` keeps its value.
- An installation that enabled the Open Food Facts database or the off-host
  backup copy with `--profile` on its commands adds the profiles to
  `COMPOSE_PROFILES` in `.env` before its next update (see *Fixed*).
- `GET /items/archived` answers `next_cursor` and takes `cursor`; `offset`
  still answers and is deprecated.
- An item edit or a new record that sends a unit weight for a product from the
  shared catalogue is refused with `UNIT_WEIGHT_OF_SHARED_PRODUCT`; sending the
  weight the product already records is not a change.
- Equipment attachments and product files take one list of file types: the
  old binary Word format (`.doc`) is refused by both, and Equipment takes
  `.zip`.
- Webhook endpoints subscribed to `item.transferred`, `item.deactivated` or
  `item.status_changed` show them as withdrawn; nothing ever sent them.

### Added

#### For people using it

- **Shopping lists** top up a line that is already on them. A recipe added to a
  list that carries its ingredient raises the line by what that recipe needs;
  a recipe the line was made for raises it by what it now needs beyond that
  (more servings, or less of the goods left on the shelf); "Update list" on a
  meal plan raises a line when the plan needs more; and a production run's
  shortage raises the listed line when the run needs more. A line already
  ticked off keeps its quantity and the rest becomes a new line; a line is
  never lowered. A line of the same product in another unit counts as its
  amount in the unit asked for, so 500 g of plums already listed leaves 3.5 kg
  of a 4 kg shortage to buy (it used to count as 500 kg), and a line in a unit
  that does not convert covers nothing. Recipes added together subtract the
  stock on the shelf from what they need between them, not each against the
  whole shelf, and a "From recipes" sheet that adds nothing because the list
  already asks for all of it says so.
- When a recipe's "Add missing", a meal plan's "Generate Shopping List" or a
  list's "From recipes" writes goods that another open shopping list still
  asks for, the answer names them and the list that holds them
  (`on_other_lists`), and the screen says so in a toast and, on the meal plan,
  in the panel that stays. The lists are still written as asked.
- A production run's shortfall put on the shopping list rounds up to the
  ingredient's own unit step, as the recipes module rounds a requirement, so
  an ingredient counted in pieces that is 1.5 short asks for 2 pieces, and the button that puts it there states the same quantity.
- Asking for an approval warns about a later stage nobody could decide, not
  only the first. The dialogs behind Confirm and Send for approval on a
  document and on a purchase order name the first stage with no possible
  decider and what ends the wait (grant the named people access to approvals,
  give someone the permission, or withdraw the request). A purchase order
  whose request was withdrawn and that asks again gets the same warning from
  its approval card, and the notice for a request stuck at such a stage no
  longer promises that withdrawing it returns the order to Confirmed. A stage
  that names the person who raised the request beside people who cannot
  decide it is a dead end, and is reported as one in the queue, the dialog and the notice.
- The approval queues show a document's net amount and say that it is net, the
  side the approval threshold is set on, and the notice to an approver names
  the document, who asked and the net amount, in the app and by e-mail. A
  write-off is weighed against the threshold at what the goods cost.
- The name field of a form that creates a product offers the products already
  in the catalogue whose name contains what is typed; picking one writes its
  exact name, which is the match the save attaches the record to. Typing
  "Wax" no longer leaves a second product beside "Soy wax".
- Under an empty product code field, the product form says what **Generate
  code** gives: an in-house code starting with 20, from the range GS1 keeps
  for a company's own goods, valid only inside the organization. An empty
  Products list says that products which exist only as a definition, such as
  ones made inside a recipe or a BOM, appear there once they have stock.
- The stock-on-a-date report can be narrowed to a product and to the place you
  had narrowed to; the spreadsheet, the printout and the `search` parameter of
  `GET /stock-as-of` follow the same text, and a printout of one place names
  the place beside its dates ("Main Warehouse › Fridge › Fridge A").
- Smart alerts state how far off an expiry date is ("Expires on 12.11.2026, in
  3 days"), colour a date within the week amber, and name the place and the
  batch (`location_name`, `lot_name` in `GET /stats/smart-alerts`).
- The expiry date picker starts with a week, two weeks and a month. Receive
  goods and Issue goods can add a supplier or customer that does not exist yet
  without leaving the form.
- Settings has a "People" entry in its sidebar and phone menu that leads to
  the members and invitations; the webhook dialog lists every event in the
  interface language and sets apart the events of modules the organization has
  not enabled.
- A confirmed document keeps your own company's name, tax number and address
  and the names of the locations it refers to, as it already kept the
  partner, so a reprint after the company moved or a shelf was renamed shows
  what the original showed; the record a closed stock take leaves keeps them
  too. A document confirmed before this prints the current details.
- Creating an account (the first one, by invitation or from an approved
  request) signs it in and continues to the app; if the sign-in is refused,
  the form opens with the address filled in. A password-reset link that is
  spent or expired is refused when the page opens (`POST
  /auth/password-reset/check`), with a link to request a new one.
- A purchase order line picked from the catalogue starts from the price the
  product last cost, and a custom purchase order template prints the values
  its editor lists (`{{po_number}}`, `{{vendor_name}}`, `{{barcode_img}}` and
  the rest).
- A recipe's page and printout show a dash for a nutrient no ingredient
  measured, where the sum would have been 0 (a rice dish where only the chicken
  had values read "Carbs 0.0g"), and "Calories unknown" instead of "0 kcal".
  The meal plan dialog that has no plan yet says the recipe is added to the
  first meal of the new plan at once.
- A low-stock alert for a product with no preferred supplier proposes the
  supplier of its cheapest current price-list entry, and a draft purchase
  order made from it goes to that supplier.
- A module's settings schema may mark an option `requires_modules`: the option
  shows only while those modules are enabled. The recipes option "Register
  production as internal issue documents" uses it.
- `POST /warehouse/documents`, which writes a draft, takes an `Idempotency-Key`
  header as `POST /warehouse/documents/post` does: the same key sent again is
  answered with the draft the first request wrote. A request without the
  header writes a draft each time, as before.

#### For instance administrators

- `manage.py user create-admin` takes `--lang` (`en`, `pl`, `de`, `fr`, `es`
  or `pt`) to set the language the account opens in (an unknown code is refused, and
  without it a new account takes the instance default and an existing one keeps
  its own); DEPLOYMENT.md
  and QUICK_DEPLOY.md say how to use the command to get back into an installation
  without outgoing mail.
- `manage.py user erase <user id>` erases one person's account on a GDPR
  erasure request: it shows whose account it is and asks first (`--yes` skips
  the question), replaces the address, name and password, closes the account
  and revokes its sessions in one transaction, and reports "Nothing was
  erased" with exit code 1 when a step fails, Redis included. It also clears
  the reason an operator wrote when blocking the account and finds the
  person's registration request however the address was capitalised. It
  replaces the Python script GDPR_MANUAL_PROCEDURE.md asked operators to
  paste; the procedure says now that the user id the journal keeps is
  pseudonymised personal data, and that records an organization keeps about
  people (equipment handed to them, their answers to an equipment check, a
  contact or employee card) are not rewritten by the deletion.
- `PGBOUNCER_MAX_CLIENT_CONN` in `.env` sets how many connections PgBouncer
  accepts from the backend (300 when unset, as before). Six workers open up to
  300, so DEPLOYMENT.md's 16 GB sizing row sets it to 400.
- The 409 refusals of focus mode, of a profile switch and of onboarding with a
  module chosen carry `lang` and the data their message is built from
  (`module`, `unknown_modules`, `not_allowed_modules`, `modules` or
  `missing_dependency`) next to `code` and `message`, so a client can name the
  refused modules without reading them out of the sentence.
- When a handler of an event that belongs to no organization is given up on,
  the instance's superusers are told, in their own language and once a day per
  handler, as an organization's admins are for its own events.
- A multi-node deployment no longer collects a dead member in the event and
  task stream groups for every restart: a reaper removes consumers that have
  held nothing for an hour, a clean shutdown removes the event bus's own at
  once, and a message a crashed node had read but not finished is redelivered
  when the replacement starts (`docs/SCALING.md`).

#### For module authors

- The module SDK gains `hit_constraint` (did this integrity error trip one of
  the named constraints), `rows_to_csv` (rows to CSV text with every data
  cell defused against spreadsheet formulas) and `utc_now` (the timezone-aware current moment); `cover_leaf` and
  `cover_leaf_of` name and read a cover file; the frontend `@/module-sdk`
  gains `useIsSignedInAs` (is the signed-in user the person a record names by e-mail address), `useKeysetPaging` (a list the server pages by
  cursor), `useRecordVisit` (a record page in **Recently visited**),
  `ATTACHMENT_FILE_ACCEPT`, `QUANTITY_STEP`, and the `Item`, `StorageType` and
  `ScannedTemplate` types, `useAppMutation`, `useModules`,
  `PageHeaderContext` and the overview's `AttentionCard` that its own
  contract and the guides ask a module to use.
- A module names the read its launcher badge asks for with
  `statusBadgePermission` on its `FrontendModule`; the launcher calls
  `useStatusBadge` only for a role holding that key, and the tile shows no
  status for any other role instead of "Status could not be read". A module
  that leaves it out is asked of every role, as before; an action-items hook
  keeps asking for itself and should do so only when `useHasPermission` grants
  the read (FRONTEND_MODULE_GUIDE.md shows how).
- A module that prints its own documents through the core print identity can
  freeze the issuer block with `issuer_snapshot` and
  `IssuerContext.from_snapshot`. A module's own request that saves nothing
  passes `{ readOnly: true }` as the request config to the `api` client from
  `@/module-sdk`, and gets the plain "session has ended" sentence (see
  *Fixed*).
- A module's `on_enable` (and `define_module(seed=...)`) runs whenever the
  module is enabled for an organization, onboarding and the demo seed
  included; a module that seeds there no longer leaves every onboarded
  organization without it. A module no longer has to call `super()` from
  `on_startup` or `on_install`: the framework registers its services and
  contributions, wires its interceptors and runs its migrations itself
  before the hook. An item interceptor overrides only the hooks it needs.
- `module validate` reads a package the way `module new-community` writes it
  and checks its backend laid out the way `module install` lands it, and
  `--allow-core` skips the safety scan only for the modules this repository
  ships. `module install`, `module upgrade` and `module validate` refuse what
  discovery refuses at the next start (a manifest `name` other than the
  directory, a `module_type` above `community` from outside the repository, a
  platform floor above the running version) instead of printing success, and
  accept a `requires` entry naming an always-on feature.
- A module's document filter can count only the lines that carry a batch
  (`DocumentFilterDTO(lots_only=True)`); the lot certificates example uses it.
- In development, the browser console names a module's `navOverrides` entry
  whose `targetPath` is no navigation item, an `i18nOverrides` key that no
  catalog has, and a navigation item with a relative path; registering a
  contribution to `scan_providers` or `dashboard_widgets`, which no backend
  code ever read, logs the warning of an unknown point. The safety scan reads a banned import as the module and the modules inside
  it, so `socketserver` is no longer refused as `socket`, and accepts `from
  app.core import module_sdk`.

### Changed

- A refused invitation answers with one sentence that says what to try — use
  the address the invitation was sent to, or ask for a new one — and the same
  sentence for a wrong address, an expired, a used, a withdrawn and an unknown
  code, so it tells nobody which of them it was. The public link check
  (`GET /public/invitation/{code}`) keeps answering a dead code with a 404 and
  asks for a new link.
- `GET /items/archived` pages by the last record seen, as the stock movement
  ledger and the audit log do: `next_cursor`, `cursor`, a count on the first
  page, and an order by id for records archived at the same instant, so a page
  deep in a long archive costs what the first one does and turning a page
  shows no record twice. The archive screens of the product list and of
  Equipment page this way.
- Equipment attachments and the files attached to a product accept one list
  of file types, and the pickers no longer offer `.doc`, which the server
  refused only after the upload. The size limits stay: 20 MB for an equipment
  attachment, 10 MB for a product's.
- The reason "Consumed" reads the same everywhere it is shown, in every
  language; the Polish approvals and document settings call the module by its
  name, "Zatwierdzenia". The module store in Settings is headed "Modules",
  the Statistics settings link carries the module's own name, and removing a
  member asks "Remove <name>?" and says that person loses access at once.
- A refusal about a closed period names the month as the period screen does
  ("September 2026"). Amounts in a unit that is a word take its plural ("6
  bottles"). The short-pick dialog says "Cancel" and the picking sheet's main
  button "Complete picking", as their receiving counterparts do, and the
  equipment note beside the item actions calls the action "Return".
- Saving a module's settings, signing in and every refusal use the reader's
  language: the confirmation after saving a module's settings and after
  signing in, a "not found" answer on every endpoint (a module's
  `NotFoundException` raised without a language speaks the request's
  language), a request refused for the general rate limit (`lang` beside
  `message`), a bulk edit of an asset's status, a warehouse document import
  row (which carries its code), and a validation error that names a decimal
  bound, written in the reader's decimal mark.
- The audit log writes the quantities and amounts of a production order, its
  completion, a recipe and its lines, and of an item's creation, use,
  disposal, deletion and restoration, and the low-stock threshold, as the
  exact digits the record holds; a production order of 1,234.567 read 1,234.57
  in the log. The product history does the same for a use, a disposal, a scan
  that adds to a record, a deletion and an opened package. Entries written
  before keep their numbers, and the history screen reads both.
- The journal names the custom role an invitation offers and a print layout by
  the name the settings screen gives it, and marks the settings a workspace
  mode writes as "Workspace mode default". A day's activity and History state
  the stock change of a correction with its sign ("by +1" for taking one piece
  off an issue).
- A webhook endpoint switched back on in its edit form starts its failure
  count again, as Reactivate does; a retried delivery sends the bytes of the
  first attempt, so its signature is the same. `GET /stats/consumption` fills
  `consumption_by_category`, which was always empty.
- The statistics screens count stock rows as records, name products without a
  category in the reader's language, list the fullest places first and leave
  out the system's consumed, loss and production places.

### Fixed

#### Access and security

- A custom role holding only a module's read opens that module's screens
  whole. Equipment's asset list, filters, archive and card read the locations,
  categories and archived records they show, its label download answers the
  register's read, and Warehouse's codes page reads the locations and
  categories it lists; each of those calls answered 403 before and the screen
  showed an empty list. The read still buys no core write, and no reach past
  the module's own records.
- The equipment register's routes that name one asset (valuation,
  attachments, approval state, assignment and maintenance history, timeline,
  check-out, service entry, status change, retirement, archiving) answer only
  for the records the register lists. A role holding only `equipment:read` used
  to read the name, serial number and purchase price of any product whose id
  it knew, and a retirement sent through the register changed an ordinary
  product; such a record now answers 404. A print job of pool labels sent with
  the register's read takes only labels assigned to its records.
- The home screen no longer asks for the status of a module the signed-in role
  cannot read, so such a tile shows no status and such a To do row does not
  appear, instead of "Status could not be read".
- The error details a broken screen offers to copy into a bug report no longer
  carry the token of the link that opened the page (password reset,
  invitation, registration, equipment attestation): it reads `redacted`.
- A module's stored file path with a `..` segment is refused (`StorageError`)
  instead of resolving outside its folder on the local disk, and a missing file
  is a `StoredFileNotFoundError`. An equipment attachment on a bucket (S3)
  backend opens through the app's own `/uploads/…` address, which checks who
  is asking, instead of the bucket's bare address.
- A search or any text a request sends that holds a null character is refused
  with a 400 (`TEXT_HAS_A_NULL_CHARACTER`); a request whose `X-Request-ID` or
  `Accept-Language` carries a byte outside UTF-8 is no longer answered with a
  500, and a client's `X-Request-ID` is kept only as 8 to 64 letters, digits
  and hyphens. A 500 answer carries `X-Request-ID` like every other.
- Closing or reopening an inventory period refuses a month outside 1–12 or a
  year outside 2000–2100; pasted import text past 50 MB is refused with a 422.
- Uploading a picture that only starts like one is refused as unreadable; a
  logo uploaded as WebP prints through `{{ issuer.logo }}`; an organization
  template keeps an `alt`, `title` or `class` beginning with "Data:".
- A Google (Gemini) connection keeps the same time limits as every other
  provider (`LLM_REQUEST_TIMEOUT_SECONDS` for a call, 30 seconds for the model
  list on the connection test) and a Gemini outage answers 503 with the sentence that names it. A
  label photograph sent to `POST /vision/extract` is fitted into 1200 × 1200
  px before a model sees it.
- A module rejected at startup no longer leaves its permissions in the roles
  editor, the API key dialog and the built-in role defaults. A signing key
  listed without an id is skipped with a warning that says so, and a failed
  signature names a different key under the same id as one of the two
  possibilities.

#### Time and numbers

- Which day it is comes from the organization's clock in the places that still
  read the server's: the shopping-list suggestions, the reserve stock
  replenishment offers, the date a production run with no production date is
  filed under (and the closed-period check on it), and the year in the number
  of a document with no date of its own. An organization a day ahead of or
  behind the server saw each of these a day off, and a document was numbered
  into the old year just after local midnight on 1 January.
- Spreadsheet exports store a figure as the screen shows it (95.35, not
  95.34999999999999). A recipe picking leaves what is written to the record
  on the shelf, not a float subtraction (0.1 kg from 0.3 kg left
  0.19999999999999998). "Max batches from stock" shows ten as 10, not 1E+1.
- The shopping list's refusals of a quantity and the "at least" message write
  their numbers in the reader's decimal mark ("0,001" in Polish), and the two
  ways of adding an item state the same rounded value for the same request.
- The consumption report's two top-ten lists order equal products by name, so
  a tie at the tenth place no longer changes from one reading to the next. An
  organization with more than 500 records gets its forgotten-product alerts
  from its stalest records.

#### Stock, products and locations

- On a stock take, Save on an empty or unreadable count box no longer records
  a count of zero; a note typed on, changed on or cleared from a counted line
  makes the line read as unsaved and enables Save; and Complete stock take
  waits until the saved count is back, so it no longer refuses with "one
  product is still uncounted".
- Two locations can no longer be saved with one name at the same level by two
  people, or a retried request, at the same moment, and the database holds the
  rule too. On upgrade, places that already shared a name under one parent
  keep both: the newer one is renamed with a number, such as "Cellar (2)".
  Saving two partners with the same name or code at once is refused with the
  usual "already exists", and refusing a partner that exists names its type
  in the reader's words ("Supplier", "Dostawca").
- Archiving a location whose records have to go somewhere offers every other
  location as the target, sublocations included. Locations: an address that is
  not a location identifier shows the same "not found" page as an unknown one,
  an empty location no longer offers a button to an empty Products tab, the
  archived locations are reachable from a phone, and the location wizard no
  longer replaces a name already typed when a chip is pressed or suggests a
  name taken by a module's location or an archived one.
- Replacing the photo of a product, an asset or a recipe shows the new picture
  at once (every cover was kept under one address); a photo picked in the
  product edit sheet is saved with Save changes and dropped by Close; a
  product's thumbnail returns to its picture when the server refuses a new
  one. Stored photos load on an instance that serves the app straight from the
  frontend container without Caddy, which answered every `.jpg` and `.png`
  under `/uploads/…` with its own 404.
- The product list keeps its order when you come back (the sort is part of the
  address), ticking two filter chips quickly keeps both, "expiring soon" and
  "expired" no longer stay on together over an empty list, and a product's
  place is blank, not "Unknown", while its name is on its way.
- A product used up to zero reads "Consumed" and no longer offers "Add 1
  unit", which was refused after the click. A product name longer than 100
  characters can be searched, a failed search is reported as failed with a
  retry, and the product search no longer empties itself on a scroll event.
  A product form whose category list could not be loaded says so and offers a
  retry; Add Category opens empty on the product and equipment screens alike.
- Product distribution by location no longer lists archived locations or a
  container with no records of its own as an empty shelf. Warehouse
  occupancy no longer suggests a cheese in its search box on every profile, and
  the statistics page no longer calls a warehouse's stock supplies. A stock take
  report shows a surplus in blue, like its Overstock tile.
- A row of the inventory overview about a date opens the product with its
  expiry date in view. On an organization seeded before the option words
  existed, the "Lactose free" field of the Dairy and Cheese categories offers
  its options in the interface language.
- The product label dialog no longer shows "Lot and expiry date" ticked while
  disabled, and printing a list of labels gives a sheet of rows, three across,
  in the preview and the download. The scanner's Back button leads to the
  launcher when the scanner was the first screen of the tab.

#### Documents, warehouse and approvals

- A return can be duplicated: Duplicate used to be refused with "Invalid
  input" and now writes another draft return of the same document, counted
  against what is left to return on it and refused in the same words as a new
  return when too little is left. A return saved from its edit form keeps
  counting against its original, editing a draft return offers the kind of
  partner the goods go back to (suppliers for a receipt, customers for a
  delivery), duplicating a correction through the API answers
  `DOCUMENT_CORRECTION_NOT_DUPLICABLE`, and a copy of a receipt whose line
  named only a stock record keeps that record.
- Saving a receipt as a draft again after the answer was lost on the way back
  (a phone changing networks) no longer leaves a second draft behind.
- A completed dispatch keeps its **Packing** card, read-only, with each package's
  slip and label and the file of all slips; a picking session over one
  delivery, however it was opened, ends with **Pack**, the shipping fields and
  **Complete and book** (opened from the documents list, **Close** used to
  complete nothing and offered neither); the carrier
  typed on the picking summary is still there when packing opens.
- A document that waited for an approval when the approvals module was
  switched off is worked as a confirmed one, and starting that work takes it
  out of the queue for good (its read carries `hold_stood_down`). A purchase
  order's approval panel follows the approvals settings without a reload, and
  a note written when approving or rejecting a purchase order is recorded; it
  used to be lost between the screen and the server. Completing a purchase
  order sends one notice per person.
- The Receive goods, Issue goods and Move goods forms mark a missing value
  where it is and say why once, and an error under one field no longer pushes
  its neighbours out of line. A posted receipt says which of its lines have no
  price, and a document form says so under a line the price books and past
  purchases have no price for. An issue dated today can be planned from its
  page.
- On a phone, the picking and receiving lists show the whole product name and
  the whole batch and location code, a purchase order's main action sits on
  its bar, the new partner sheet keeps Save in view, the statistics tabs fit
  the screen and the product suggestions open above the keyboard.
- A fault while reading the documents awaiting your approval, or a supplier's
  pricelist for a price suggestion, is answered as a server error and logged;
  the list used to come back empty. Exporting the document register to CSV no
  longer loads every line into memory (20 000 documents of ten lines takes half
  a second instead of seventeen and 40 MB instead of 1.2 GB), and a period that
  ends before it starts answers 400.
- Smaller things on the warehouse floor: a camera without a torch no longer
  offers the light switch; the lot on the receiving expiry sheet and a
  product's own code can be read with the camera; the document scan
  confirmation and the unit question name the unit in the interface language;
  a correction draft says in words which lines are added to or removed from
  stock; "Recently visited" on the launcher and the command palette fill again
  (nothing recorded a visit).
- A purchase order mailed to the supplier, and the mail of the approvals and
  equipment modules, leave through the mail server the organization set in
  Settings → Email, as invitations and password resets already did.
- Saving a supplier price or a reorder rule without a product marks the field,
  a maximum below the minimum is refused on the Maximum field, and on a phone
  the reorder rules are cards. The purchase-order approval warning names the
  threshold when it is the requirement left, and the message for a missing
  approval workflow tells a storekeeper to ask the administrator.

#### Production, recipes and meal plans

- Importing ingredient data no longer loses the whole file when one row is
  refused: the row is counted as an error and the rest are saved (a name too
  long for its column used to answer 500 and roll back the good rows too), and a
  blank name is refused by the form and counted as an error by the import
  rather than saved as a nameless entry. A file with no usable
  row (an empty sheet, a photo, a bank statement) or that holds no list of
  rows answers with what the import expects in every maintained language,
  instead of a green "0 added" or the parser's own words.
- The maker's "Block" shortage strategy holds against an API request that
  sends `confirm_shortage`, duplicating a run the stock cannot cover is refused
  under it (422 `shortage_blocked`), and `GET /maker/settings` documents
  `WARN` as the default. The composition tree on a variant's page shows that
  variant's ingredients; `GET /maker/bom/{template_id}` and `GET
  /maker/bom/tree/{template_id}` answer one recipe (`recipe_id=`, else the
  default one).
- A product whose nutrition came from Open Food Facts counts its calories in
  recipe estimates and the meal plan's daily totals. A recipe ingredient typed
  by hand whose name has accented letters ("Ryż") finds the product on the shelf
  ("Ryż 1 kg"). The stock changes a production run and its reversal write carry
  a reason in the interface language followed by the run's number, the cost
  line names the unit the run is counted in, and a recipe's page prints its
  name once.
- The cooking screen states the amount a pick took in the reader's number
  format, closing "Take from stock" no longer marks the recipe as cooked, the
  new production dialog writes the unit as the rest of the app does, and the
  onboarding card for working with a single module names Production.
- The empty state of the ingredient dictionary no longer promises a fallback to
  English: it says suggestions come from matching entries in any language, the
  current one first, which readers in French, German, Spanish and Portuguese,
  whose dictionaries start empty, see on every installation. The sentence about which units are offered takes the full width
  of the ingredient form.

#### Equipment

- Handing an asset back, from "My assets" or its own page, opens a dialog worded
  for the person returning it, and the holder's history prints days and
  conditions in the interface language. The Check Out Asset dialog names an
  address nobody in the organization uses before it saves it, also when the
  address is pasted and submitted at once.
- The overview counts a new asset as soon as it is saved, and three numbers
  agree with the lists behind them: a category row leaves out retired assets
  nobody holds and the list it opens does too (a "Retired hidden" chip brings
  them back; `GET /equipment/assets` takes `hide_retired`), and the attention
  card reads every late return, not the first twenty.
- Smaller things a regression pass found: adding an asset opens it and
  retiring one keeps you on it; the public attestation page says which
  organization asks and by what day and shows its ticks in the success colour;
  an import that lost rows says so and names the duplicates it skipped;
  deleting a category says what goes with it; a dispute note names the asset by
  its serial number; the sheet that issues an asset keeps its buttons in view
  on a phone; the German screen is "Meine Geräte" and the Polish module speaks
  of issuing (*wydanie*) throughout; the date picker prints a day the way the
  rest of the application does.
- Dialogs say what failed: creating a location, saving a stock alert, a bulk
  edit, changing a batch's status and freeing a label name the write that could
  not be done instead of "Unknown error", bulk edit's Apply waits until a field
  is ticked, and an empty service entry marks every missing answer in the app's
  language.
- Module settings with a bounded number (such as the equipment warning window)
  answer a value out of range in the app's own language rather than in the
  browser's.

#### Smaller corrections

- When the session has ended, a request that was only asking (a label preview,
  a pasted-lines or sheet read, a price calculation, a match or coverage check,
  a connection, webhook or e-mail test, a generated barcode) gets the plain
  sentence that the session has ended, not "this was not saved, sign in again
  and start over", which was false for work that had saved nothing. On the
  equipment form, a refused photo removal after the asset was saved is
  reported as that, not as a failed upload.
- The answers of `PATCH /documents/{id}/confirm`, `.../complete` and `POST
  /documents/{id}/post` carry `confirmed_by_name` and `completed_by_name`,
  which were `null` until the document was read again. Start and Board name a
  draft task the way the document's own page does ("Delivery – draft 6CCF"),
  not by its internal identifier, and the Polish refusal to finish a document
  with an open picking or receiving session agrees with the number of
  sessions.
- The symbol list in the document and equipment template editors reads as
  something a template author can use: record-valued symbols (`totals_by_unit`,
  `packages`, `pick_lines`) show their fields instead of Python dictionaries,
  the examples are in the editor's language, and `GET
  /warehouse/templates/placeholders` answers in the request language. The
  built-in layouts in the template preview carry their translated names
  ("Standard layout", "Pick list").
- A module that is switched on says on its store card when a module it works
  better with is switched off, and the roles screen names a module with no
  translation of its own by the name in its manifest. Deactivate on a module's
  card reads as a button, and choices drawn by colour alone (the Production
  settings groups, the tracked fields of a location) report which option is
  selected to assistive technology.
- The "Show inventory value" setting says that it also governs the product
  screens, exports and printouts, and a profile that hides stock value no
  longer shows it for a moment. Add product shows pieces on its unit button
  when no unit was chosen, which is what the save has always filed such a
  product as. The action sheet opened from a location's products or a scan
  explains why an asset's actions are worded differently, as the product page
  does, and is silent about it for an account that may not act on the record.
- The expiry forecast tiles sit two across on a phone and three across below
  1280 px, so no label breaks inside a word in any of the six languages. In
  Polish the Batches status tabs read as plurals; the Desktop Computer,
  Network Device and Peripheral equipment presets have icons; the AI
  connections page no longer shows its title twice.
- A row of a warehouse document import that fails in the database shows the
  generic sentence instead of the statement that failed.

#### Running it

- DEPLOYMENT.md's update and restore steps reach the Open Food Facts database
  and the off-host copy: the guide enables their profiles with
  `COMPOSE_PROFILES` in `.env`, which every compose command reads, where a
  `--profile` typed on one command left the services out of the next update's
  recreate and out of `down`.
- The off-host backup copy sends each backup once; it followed the `-latest`
  links in `backups/last/` and uploaded the newest dump and archive twice under
  those names, and its next pass removes those copies from the remote.
- `DEFAULT_LANGUAGE` reaches the backend container on the development and the
  production stack and is in `.env.production.example`; an account created
  without a language started in English whatever `.env` said.
- `manage.py db stamp-module` works on a database a newer version has already
  migrated, the way `db doctor` tells you to use it. The index on `audit_log
  (organization_id)` is dropped by a migration; the two composite indexes on
  the journal serve every read it did.
- A scheduled task registered as persistent on an installation without Redis
  logs that it runs in the process and that a missed run is not made up. The
  production Content-Security-Policy admits the web worker that shrinks a
  photo before it is sent. The first open of the application shows the
  product name and a loading sign instead of a white page, and tapping a
  screen for the first time shows a loading sign at once.
- `make new-module` stops at a step that fails instead of carrying on to
  "SUCCESS" and a second run picks up at that step; `module new-community
  --language` lists every language it accepts; a generated community module
  asks for its own read and write permissions on every route. On the
  development stack, installing or upgrading a module while the app is open no
  longer leaves the page on the error screen until it is reloaded.
- A settings schema that declares the reserved `__schema_version` key in a
  nested object is refused whether or not the saved settings reach it. A module
  navigation item with a relative path is named in the development console and
  the scaffolds write the full path.
- Demo data charges the tax of the organization's country, and none where no
  country is set, instead of Polish VAT on every order and document.

### Removed

- `GET /api/v1/stats/shopping-suggestions` (see *Upgrading from 0.11.0*).
- The webhook event list no longer offers `item.transferred`,
  `item.deactivated` and `item.status_changed`: nothing sends them, so an
  endpoint subscribed to one never received a delivery. A new subscription to
  one is refused; an endpoint that already names one shows it as withdrawn,
  and the edit form lets you remove it.

## v0.11.0 - 2026-11-02

The first public release, and the one that makes the warehouse documents a
light warehouse management system that an ordinary phone can run. Deliveries
are received and orders picked with the phone's camera; several dispatches are
picked in one walk along numbered locations; picked goods are packed into
numbered packages, each with a slip and a label; and a dispatch leaves with
its carrier and tracking number recorded, linked to the carrier's tracking
page and announced by a webhook. The user guide walks the whole path in "From
pick to parcel". Left out on purpose: no carrier is contacted (no carrier
labels, rates or status updates), dispatches are not grouped into waves, and a
return is a document rather than a process.

This is an **alpha** release. The REST API as a whole is experimental in
0.11: its routes and bodies still follow the screens they serve. Three parts
of it are stable from 0.11.0, with a guard each. **Every collection is a
page**: `{"items", "total", "limit", "offset", "has_more"}`, with `limit` and
`offset` query parameters. Each list states its own default and ceiling in
the API reference: most take 50 rows by default and 200 at most, the product
list 100 and 1000. The
feeds that page by cursor (item history, webhook deliveries, the stock
movement ledger, the audit journal) answer with `next_cursor`, and the 27
routes that are not a collection of rows — a fixed vocabulary, the six expiry
buckets, the newest-N activity feed — stay plain arrays and say why beside the
route in the code. A list that grows with the organization — the products, the
stock, the movement journal — counts at most ten thousand rows and says so in
`total_capped`; the documents and purchase-order lists carry each document's
lines counted and summed, and the document's own address carries the lines.
**A business refusal** answers with its own machine-readable code, the
upper-cased key of its sentence in the message catalogue, and the translated
sentence in `message`; the codes are listed in
[`docs/api/ERRORS.md`](docs/api/ERRORS.md#refusal-codes). **API keys** have
their own header and permissions. The contract DTOs, the stable `core_api`
namespaces, the module manifest, the webhook envelope and the print protocol
are the other surfaces to build on;
[`docs/subsystems/CONTRACTS_STABILITY.md`](docs/subsystems/CONTRACTS_STABILITY.md)
lists every public surface and the promise its class makes.

### Added

#### Stock, at home, in the office or in a warehouse

- **A tree of locations of any depth**, shown as a path (`Home › Garage ›
  Shelf A`), with products allowed on any level. Moving a location that holds
  stock asks whether it was carried somewhere else or the layout is only being
  corrected, and a physical move is recorded for everything inside it.
- **Products and their records**: quantities in the product's own unit,
  batches with a state (active, quarantined, recalled…), expiry and freeze
  dates, reservations, a minimum quantity with a running-low rule, and custom
  fields — set on a location, a rack or a whole warehouse and asked of every
  product placed below it. Products import from and export to a spreadsheet; a
  sheet of more than 200 rows is imported as a job the import screen follows
  (`POST /items/import` answers `202`, the job is read at
  `GET /items/import/jobs/{id}`). The export of a large catalogue is written
  row by row, so it does not grow the server, and continues on a second sheet
  past a million rows. An opened package can have its own use-by date; its
  expiry is the earlier of that date and the batch's expiry.
- **Which stock leaves first** is set per product — FIFO, or FEFO by earliest
  expiry — and a category gives the products created under it their starting
  setting.
- **A journal of every movement**, and the stock as it stood on any past date.
- **Stock takes**: count a location from a phone or a desk, blind if the
  counter should not see what is expected, shelf by shelf with the phone's
  camera; **Close location** counts what nobody found as zero. A count that
  changed the stock writes one numbered adjustment, and a setting puts every
  location in To do once it has gone a chosen number of days uncounted.
- **Labels**: QR codes for products and locations from a label pool, an
  internal EAN-13 for a product without a manufacturer's code, product labels
  with the code as a barcode and the lot and expiry date, and shelf labels in
  Code 128, which a phone's camera reads as well as a 1D scanner. Labels
  download as images or print through the print agent (a Brother P710BT, a
  CUPS queue or any command).
- **Scanning**: the camera of an ordinary phone, on every scanning screen — no
  scanner to buy. A USB or Bluetooth scanner that types like a keyboard is
  supported on the same screens, but has not yet been tried with real
  hardware. A product scan says where each record stands; a location label
  says what is on that shelf and how much.

#### Warehouse

- **A start screen made of the day's actions** — Receive goods, Issue goods,
  Move and Count — each one screen on a desk and on a phone. The numbered
  document the office needs is written in the background, and every posting
  answers with that document, prints it and offers Undo.
- **Numbered documents in your own vocabulary**: eight neutral codes (`IN`,
  `OUT`, `INT`, `INTERNAL_IN`, `INTERNAL_OUT`, `CORRECTION`, `ADJUSTMENT`,
  `SCRAP`) named by the profile — PZ, WZ, MM, PW, RW for "PL Magazyn"; GRN,
  DN, ST for "UK Warehouse", WE, WA, UML for "DE Lager", BR, BL, BT for
  "FR Entrepôt", AE, AS, TR for "ES Almacén". A draft posts in one action; a posted receipt,
  issue, move or write-off is undone in one press where nothing has used the
  goods since. A write-off records why (damaged, expired, quality, other —
  required wherever it is posted from) and what it cost, from the cost layers
  it drew, and its printout says both (the cost is left off where the layers
  could not value the goods). A document register, closed
  periods, bulk confirm and one PDF for a selection; the register says when
  its totals include scrap and how many documents were posted without a
  price. A printout follows the organization's country — the Polish PZ form
  for Poland, the standard layout elsewhere — and the language it is asked in.
- **Receiving**: one sheet that asks where the goods come from — a
  supplier, a customer's return or an internal receipt — loads what the
  supplier's waiting purchase order still expects, takes rows pasted from a
  spreadsheet and posts with one press; on a phone, one card per item with
  large buttons. Each line names
  the shelf the putaway rules chose and why. A location can receive in two
  steps — into a receiving area, then put away as tasks in To do. More than
  an order expects is refused past its tolerance, except for someone allowed
  to receive over it, who is first asked about every surplus the delivery
  brings; a warehouse setting caps the surplus nobody may pass. A line says
  how much of what arrived is damaged or waiting for a quality decision and
  why, on the sheet and on the phone's card: that part goes to quarantine, and
  the order counts the whole delivery as received.
- **Putaway and occupancy**: putaway rules with the fill of each of their
  shelves, product limits per shelf, and one screen showing how full every
  location is, as a tree or a heat map. Putting goods away somewhere other
  than the suggestion asks whether that place is now the product's home — an
  ordinary putaway rule written from the floor — except in a warehouse marked
  as storing wherever there is room.
- **Replenishment from reserve**: a location marked as reserve fills the pick
  locations of its warehouse before anything is bought; only what reserve
  cannot cover becomes a draft purchase order.
- **Picking**: with the phone's camera, several dispatches in one session
  along each location's **Walk order** number, with progress per dispatch. A
  dispatch may name a zone and take from the shelves under it, splitting each
  line by the product's removal order. **Confirm the location by scan** makes
  picking, receiving and put-away ask for the shelf's label first. A session
  can be handed to a colleague with its scans, and the audit log says who
  took it over, which scans a closed-and-discarded session dropped, and how
  much of a receipt was held back in quarantine and under which reason.
  Before a walk starts, the dispatches that stock cannot cover are listed
  with what was ordered and what is available, and the person starts without
  them or anyway; a pick finishes short, and a skipped pick or receipt line
  is settled, only after someone chose the reason, which decides whether the
  rest is owed on a backorder. Without a scanner a
  dispatch or a session prints a **Pick list** on paper: the lines in the
  same walk order, the location code first, and a barcode of the document.
- **Packing and shipping**: picked goods go into numbered packages
  (`OUT/2026/0042-P1`) with a weight, a packing-slip PDF and a package label,
  downloaded or sent to the label printer; completing a dispatch records its
  carrier and tracking number, typed or read from the parcel label with the
  phone's camera, linked to the tracking page of InPost, DHL, DPD, GLS, Poczta
  Polska, UPS, FedEx or a link template of the organization's own.
- **Start, Board and History**: the Start screen's **To do** lists what needs
  doing — receipts and dispatches, deliveries ordered but not received,
  planned production, counts
  that fell due, put-away tasks, documents waiting for a decision and your own
  tasks — each as one sentence with the button that does it, given to a person
  or taken. A leftover from a short dispatch says whether the stock for it has
  arrived, and the ones that can be issued come first. The Board shows the same
  work in three columns with this week's dock-to-stock time; History tells every completed movement in plain words.
- **Location codes that read like the shelf** (`A-02-01`) for a business, from
  a code template per warehouse, renumbered without losing the sticker already
  on the shelf. **Codes and labels** in the Warehouse menu lists the shelves
  with their codes and prints their labels, and the shelf a scan opens offers
  to print its own.
- **Value tracking**: where the profile asks for it, prices and tax on receipts
  and issues appear in the register and on printouts; what leaves stock is
  costed FIFO from the receipts' cost layers whatever the profile. The
  organization keeps its tax rates in Settings, started from its country's
  standard and reduced rates;
  a product or a category names its rate, so a receipt or a purchase order
  of food and other goods carries both rates without one being typed, and
  states the tax per rate on screen and in print.

#### Around the warehouse

- **Purchase orders** to suppliers, received in part or in full on the receive
  screen, with price lists and reorder rules that turn running-low alerts into
  draft orders.
- **Approvals**: multi-stage workflows that hold purchase orders, warehouse
  documents and equipment check-outs, for everyone or for chosen people and
  roles; granting a document's approval posts it. An equipment check-out
  request names who the asset goes to and until when, and its approval covers
  that hand-out only. A workflow is switched on
  only against the scope it was shown, from the screen and from the API alike.
- **Partners**: suppliers, customers and service providers.

#### Production

- **Bills of materials** for a product: components per batch with a yield
  loss, BOMs used inside other BOMs, process steps, and fixed costs per batch
  (labour, packaging, overhead). Each BOM works out what a unit costs at
  today's rates against a reference price, and the list shows the last
  completed run's unit cost against it — a shop price as a saving, or your
  selling price as a margin.
- **Production runs**: the cost previewed before anything moves, at today's
  average or supplier prices, then completed — the components leave the shelves, the product enters stock at
  what those exact components cost when they came in (FIFO) plus the fixed
  costs, and the quantity actually made and the scrap are recorded. A run can
  be recorded as already made in one step, with what the records lacked left
  as a count to do, or planned for a day, with what is missing offered to the
  shopping list. A completed run is undone from its page while nothing it made
  has been used: the components return to the shelves and batches they came
  from and the product leaves stock.
- **The result by month** on the list of bills of materials — a margin or a
  saving, as the settings name it: the difference between the reference price
  and the cost recorded for everything made (an ingredient nobody priced counts
  as nothing, and its line is marked as uncosted).

#### Kitchen

- **Recipes** with ingredients, steps, a cover photo, servings and tags,
  written by hand, imported from a web page (with an AI connection) or from
  JSON, and kept in collections. Every ingredient says whether it is on the
  shelf — available, similar, not enough, missing, or unknown when its name
  matches nothing or its unit cannot be compared with the shelf's — on which
  shelf and how close to its date; **I can cook** lists the recipes that are
  ready or nearly there.
- **Cooking from stock**: **Take from stock** walks the ingredients, scanned or
  tapped. A tap takes the batch that expires first; scanning a later batch is
  flagged and the earlier one offered, which the cook may decline. Each pick
  can be undone. **Cook step by step** shows one instruction at a time with
  timers. A recipe's availability panel puts what is missing or short on the
  shopping list, in the quantity you are short of (the whole amount where the
  units cannot be compared). With the Production module on, a recipe also
  offers **Cook a batch for stock**, which starts a production order.
- **Estimates read off the ingredients**: nutrition per serving, the cost
  from what the stock cost (else supplier prices, else a price typed on the
  line), and the EU allergens, suggested from an ingredient's name when its
  name field is left, for an ingredient that has none yet, and correctable by
  hand; generic nutrition values and unit conversions per ingredient can be
  overridden by the organization. Allergens, nutrition and the printed recipe
  say in one line that they are suggestions and estimates to check against
  each product's label.
- **A meal planner**: plans of breakfasts, lunches, dinners and snacks with
  each day's carbohydrates, protein, fat and calories, meals dragged between
  days and cooked from stock with **Cook Now**, suggestions ranked by how much
  of the recipe is in stock, what expires within three days, what has not been
  cooked lately and how quick it is, a copy of a plan to another stretch (a plan
  covers at most 14 days, first and last included), and one shopping list for the
  whole plan that adds what the shelves do not cover (an ingredient with no
  product to check against is added in full) and leaves out what is always at
  home.
- **Shopping lists** filled by hand, from recipes and meal plans, or from what
  is running low, and turned into a draft purchase order.
- **Nutrition** from Open Food Facts, with its Nutri-Score shown.

#### Equipment

- **An asset register** for laptops, phones, network gear or any other
  physical thing: serial number, asset tag, category fields, equipment models
  that pre-fill new assets, import from CSV or XLSX, assets added in a batch
  from a list of serials, with a QR label each when the box is ticked, and
  attachments such as invoices and manuals.
- **Check-out and check-in** to a person with an expected return date and a
  handover protocol from an editable template, or to a place the asset
  stands in until it is checked back in; a return marked damaged or needing
  repair puts the asset into maintenance and files a repair entry for it.
  **My Assets** shows each signed-in person the assets checked out to their
  login email, and every asset has a timeline.
- **Maintenance**: repairs, upgrades, inspections, cleaning and other work,
  each with its cost, the technician and the next due date.
- **Attestation campaigns**: people holding assets in a scope get an email with
  a link and, on a public page without signing in, confirm that they still
  have them or report a problem, with reminders and a count of the answers;
  where no email goes, a pending person's link can be copied from the campaign
  page and handed over (a holder with no email address gets no link, and the
  launch names them).
- **What needs attention** on the overview: overdue returns, warranties
  ending soon, warranties already ended and assets in maintenance that nobody
  holds; further down, beside the latest check-outs, the fleet's value for
  administrators and managers, from a straight-line book value per asset
  worked out from its price, purchase date and useful life (an asset missing
  the last two counts at its purchase price only).

#### Analytics

- **Statistics**, always on: a daily health check (expiring, running low,
  the stock's value), an expiry forecast, stock by location and category, cost
  by category and month, and a reconciliation that checks the shelves against the movement journal and
  the quantities the cost history holds against the shelves.
  On a 4-CPU, 8 GB server (the 7 EUR a month class) running the whole stack,
  with 100 000 products, 300 000 records and nearly a million stock
  movements, the statistics answer in under two seconds and the heaviest
  reports, the stock reconciliation and stock and valuation as of a date, in
  two to three seconds ([the scale report](docs/SCALE_REPORT.md) has the
  figures). The scheduled
  reconciliation does not repeat on every restart.
  The **Analytics** tab, which a small household can switch off, adds alerts
  for forgotten products, missing staples and price spikes, stock age by
  category, slow movers and dead stock, recurring and seasonal products, and a
  spending forecast.

#### Integrations

- **API keys** in their own header, each with the permissions chosen when it
  is issued, starting read-only — for Home Assistant, n8n, Make, Zapier or a
  script.
- **Webhooks**: signed outbound notifications for inventory and warehouse
  events, `document.shipped` among them. An event is recorded in the same
  transaction as the change it describes and delivered afterwards, so a
  change that is rolled back announces nothing and a server that stops
  between the save and the delivery still sends it on restart. That holds
  for storage, category, label, membership and module changes as well as for
  items and documents. The membership events (`user.joined_organization`,
  `user.left_organization`) carry the member as a plain object with `id`,
  `email`, `full_name` and `role`; the password hash is never part of it.
- **Photo recognition**: a product's name, expiry, weight and nutrition read
  from a photograph of its label, through a provider each organization chooses
  — Gemini, OpenAI, Anthropic, any OpenRouter model (Qwen among them), a
  local model through Ollama, LM Studio or vLLM, or any other
  OpenAI-compatible endpoint.
- **A REST API** with OpenAPI documentation (`docs/api/openapi.json`) and one
  documented error envelope (`docs/api/ERRORS.md`).

#### For module authors

- **One door into Core on each side**: `app.core.module_sdk` for the backend
  and `@/module-sdk` for the frontend. CoreAPI — over 30 namespaces of typed
  methods — is what a module calls, and a module installed from outside the
  repository may import nothing else but the public API of a shipped module
  its manifest requires; the install-time safety scan refuses the rest.
- **Product fields come from categories and locations**: there is no separate
  item-type concept, so neither the REST API, CoreAPI nor the module manifest
  has item types, and a manifest declares its categories directly.
- **Events are recorded with the write**: a module that subscribes to a Core
  event receives it only once the change has committed, and one emitted with
  `emit_transactional` survives a crash between the commit and the delivery.
  A subscriber to `user.joined_organization` or `user.left_organization`
  reads the member from `user` as a dictionary (`user["email"]`, not
  `user.email`) and finds only `id`, `email`, `full_name` and `role` there;
  it never receives the account row.
- **Checked contracts**: snapshots of CoreAPI, the module SDK and the frontend
  module interface fail the build on any change that is not purely additive,
  and a deprecated method carries the release that removes it.
- **A module can extend the warehouse**, from this repository or installed
  from outside: its own fields on documents and their lines with slots on the
  forms, a check that stops a document from posting, tasks in To do, a picking
  order of its own, and a column, a filter and an action on the documents.
  [`examples/lot_certificates`](examples/lot_certificates/) demonstrates the
  fields, pre-post check, pick order and document list contributions, and is
  installed and run by the test suite. A module can also keep a delivery
  off locations that are wrong for it — a chilled product off a warm shelf —
  when the putaway rules place it.
- **A module keeps its own tables and migrations**, declares the platform it
  needs (`inventari_min_version`, `manifest_version`) and versions its
  settings, migrating every organization's copy on upgrade.
- **A scaffold** — `make new-module` in this repository,
  `make new-community-module` for a package of its own — and a documented test
  loop for a module developed outside this repository. The worked example is
  `example_widgets`; the guides start at [`MODULES_GUIDE.md`](MODULES_GUIDE.md).
- **English is the only language a module from outside must ship**: any other
  language it covers is optional, and a reader in one it does not cover sees
  the module in English, key by key.

#### Running it

- **Docker Compose** for development, production and the demo; a quick deploy
  guide for a server with a domain, HTTPS through Caddy and backups that run
  from the first night. Tested on Ubuntu 26.04 LTS.
- **Several organizations on one installation**, custom roles and
  permissions, an audit log the application cannot rewrite, and a module
  switch per organization; onboarding asks how the organization works and
  where it sits (the country sets its standard tax rate), switches on what
  fits, and focus mode shows a single module on its own.
- **Memory limits set per host**: `BACKEND_MEM_LIMIT`, `DB_MEM_LIMIT`,
  `DB_SHARED_BUFFERS` and `DB_EFFECTIVE_CACHE_SIZE` (the deployment guide gives
  values for 4, 8 and 16 GB hosts), and a backend worker that has grown
  replaces itself.
- **Stored secrets can move to a new encryption key** with
  `manage.py secrets reencrypt`.
- **Five maintained languages** (English, Polish, German, French, Spanish),
  a phone-first interface and dark mode. **Brazilian Portuguese** ships as the
  first community translation: a language below full coverage, read in
  English for any text it has not got yet, marked as a community translation
  with its share in the language menu, and updated in batches by whoever
  speaks it. Brazilian business use needs NF-e, which is not included; it is
  a module the community could write. English follows the organization's
  country: outside the US dates read day before month and spell the month
  (3 Apr 2026, where a US organization reads Apr 3, 2026) with British
  month and weekday names, on screen and in printed documents.
- **A public demo**: one click gives a visitor an organization of their own,
  already stocked and wiped every night, with a sheet of labels to print and
  scan. Its server logs, which carry visitors' addresses, are held for seven
  days and the privacy page says so.
