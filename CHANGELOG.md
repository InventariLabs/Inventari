# Changelog

What each release of Inventari brought: the new modules, the larger changes, the
errors that damaged data or stopped work, and what to do when you update.
Smaller fixes are named by area; the git history has every change. Releases are
published as tags and [GitHub Releases](https://github.com/InventariLabs/Inventari/releases)
of the public repository, and the project follows
[Semantic Versioning](https://semver.org/).

The history starts at 0.11.0, the first public release. The sections of 0.11.0
to 0.15.0 are shorter here than when they were published; the full notes stay
under each release's tag:
[0.15.0](https://github.com/InventariLabs/Inventari/blob/v0.15.0/CHANGELOG.md),
[0.14.0](https://github.com/InventariLabs/Inventari/blob/v0.14.0/CHANGELOG.md),
[0.13.0](https://github.com/InventariLabs/Inventari/blob/v0.13.0/CHANGELOG.md),
[0.12.0](https://github.com/InventariLabs/Inventari/blob/v0.12.0/CHANGELOG.md) and
[0.11.0](https://github.com/InventariLabs/Inventari/blob/v0.11.0/CHANGELOG.md).

## Unreleased

### Highlights

- **A recipe from a web page in any language, in yours**: give Recipes the
  address, and it comes back in the language of your interface, in metric units
  and matched to the products you keep, for you to check before saving. It needs
  an AI connection you set up and nothing else; a Jina Reader key is optional
  ([the guide](docs/USER_GUIDE.md#81-recipes)).

### Added

- **Dates and long lists without a mouse**: type a date in your own format, or
  walk the calendar and the searchable lists with the arrow keys. Screen readers
  announce the day or row you are on. On a phone, a date is still picked from the
  calendar.
- **Requests from a public page**, for modules: visitors without an account say
  how much of something they will bring or want, withdraw it from the same
  browser, and their names are deleted after the day the module sets
  (`PublicRequests`, [the guide](MODULES_GUIDE.md#endpoints-without-an-account)).
- **Products and notes in the meal plan**: a meal takes a recipe, a product with
  a quantity, or a few words. A planned product counts in the shopping list and
  the nutrition figures, and **Eaten** takes its amount out of stock; a note
  counts in neither. The calories of each day sit under the week, and the other
  nutrients are folded below. In the API, a meal-plan entry has a `kind`, and
  its `recipe_id` is empty for a product or a note.
- **Substitutes** in Recipes: name a product that can stand in for an
  ingredient, and every recipe that lacks it proposes it. **Use** counts the
  line as at home, and taking from stock then takes the substitute; **Buy** puts
  it on the shopping list instead. Nothing is guessed: only what you named is
  proposed, you can remove it again, and the recipe itself does not change.
- **Ingredient groups** in Recipes: split the ingredients under headings such as
  Dough and Filling. They show on the recipe page, in cooking mode and in print,
  survive export, import and copying, and an import from a web address brings
  them along. A Schema.org export from Inventari can now be imported back.
- **Rentals can charge**: a price list by hour, day, week and month, a deposit
  and a late fee per model or category, a price changed by hand with its
  reason, paid and deposit marks, a numbered quote and rental agreement with
  your own terms, and a link on which the client confirms the agreement.
  Nothing is charged by Inventari, and without prices lending works as before.
  A booking now names a client or a member, and a new client is added inside
  the form.
- **A customer page in Rentals**, off until you create its link: customers see
  the things you choose with pictures, prices and free days, and send a request
  without an account. On the **Requests** tab you accept it into a booking or
  decline it, and the customer's details are deleted after a set time
  ([the guide](docs/USER_GUIDE.md#96-rentals)). On a phone **Requests** takes the
  place of **Kits** on the bottom bar.
- **A new booking page in Rentals**: the booking's stages, each thing over its
  days with the price and any late days, and a checklist of what the current
  stage needs with one main button.
- **A recipe page laid out like a cookbook**: a heading in the instructions that
  carries a group's name puts its steps beside that group's ingredients (under
  them on a phone). The photo, facts and main buttons stand in their own column
  on a computer, and cooking a batch for stock moved into the **⋯** menu.
- **Rentals on its own**: **Show only Rentals**, for the whole organization or
  as your own view, opens on Today and keeps the equipment, clients, labels and
  scanning under Rentals.
- **Booking equipment in Rentals** starts with the period: a strip of days, one
  day, a weekend or a week, then a tile for every model and kit saying how many
  are available, what it costs and, when none is, from when one is again. The
  bill with the total and the deposit stands beside, or as a second step on a
  phone.
- **A new Today screen in Rentals**: what goes out beside what comes back, each
  booking with its pictures, what is still to pay and the deposit. Late returns
  stand on top with the amount and a number to ring, and **Scan** opens the
  scanner.
- **Your own view**: under **My profile** any member can show just one module,
  such as Equipment, without changing what colleagues see. Nothing is switched
  off, and **Show all** in the header leads back.
- **Requests for goods** in Warehouse: with the new **Ask for goods**
  permission, which the Manager and Member roles have, a person asks for
  products on **My requests**, sees how each request stands and is told when it
  is approved, rejected or issued, without being able to issue anything. A
  request is a draft internal issue
  ([the guide](docs/USER_GUIDE.md#1012-asking-for-goods)).
- **Community modules on the one-command install**:
  `sh scripts/module.sh install <address> --rev <version>` adds one to an
  installation that runs the published images, which used to have to move to
  the build from source. The screens are built on the server, which needs about
  1 GB of free memory; an update builds them again and names a module it leaves
  out.
- **Copy of all data**: an administrator takes everything the organization has,
  records and uploaded files, as one ZIP from **Settings → General**, without
  asking whoever runs the server. Passwords, keys and stored secrets are left
  out.
- **Backups on a screen**: **Settings → Backups** shows the administrator of the
  installation every backup the server keeps and what it holds, and **Back up
  now** makes one. A notification comes when backups stop or fail. Putting one
  back stays a procedure on the server. If you keep a Compose file of your own,
  add the `backup_status` volume to `db-backup` and `backend` and set
  `BACKUP_STATUS_DIR` ([how](DEPLOYMENT.md#the-backups-screen)); the files that
  come with a release have both.
- Removing stock offers the other units of the same kind beside the amount, so
  300 g comes off a record kept in kilograms by typing 300. In the API,
  `consume` and `discard` take an optional `uom_id`.
- **Inspections** in Equipment: plans that repeat every few months for one asset
  or a whole category, a list of what is overdue and coming up, and a record of
  each inspection. An asset that fails cannot be handed out until it passes.
- **Assistants**: an account of its own for an AI agent or an automation, with a
  fixed list of what it may do. The history names what it did, and one press
  switches it off.
- An assistant connected over MCP prepares a goods receipt from a supplier's
  delivery note or invoice, and a person approves, corrects or rejects it.
- **Signing in with Google, Microsoft Entra ID, Keycloak, authentik** or another
  OpenID Connect provider, set up in **Settings → Sign-in**. Passwords keep
  working beside it until they are turned off, and
  [the guide](docs/SIGN_IN_PROVIDER.md) says how to get back in if the provider
  fails. Such a sign-in lasts 7 days, so somebody blocked at the provider loses
  access within that time; while passwords are off, a password sign-in does too.
  fails. A refusal says what is missing, and if you enter when the client secret
  expires, the installation's administrators are warned 14 days before.
- For a module: **a public link to one of its records**, for people without an
  account. `PublicLinks` keeps the link, `PublicLinkCard` shows its address and
  QR code and replaces it or switches it off, and `PublicPageFrame` draws the
  page it opens, with the organization's logo and address. A page lists stored
  pictures at short-lived signed addresses, and a module may serve several pages
  ([the guide](docs/FRONTEND_MODULE_GUIDE.md#a-page-without-an-account)). No
  module may be named `pictures` from now on.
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
- For a module: `useOnHandOfProducts` in `@/module-sdk` says what is on hand of
  a few products, summed per product.
- For a module: `warehouse_api.correct_receipt_async` corrects a completed
  receipt the module created. A `PhoneListRow` takes a line as wide as the whole
  row (`below`), and `@/module-public-sdk` exports the phone list, the sheet,
  `DateInput` and `copyTextOrExplain` for a page without an account. An asset
  from `equipment_api` names its product (`template_id`).
- Equipment has **Inspections**: plans that repeat every few months, for one
  asset or a whole category, a list of what is overdue and coming up, and a
  record of each inspection with its result, cost, performer, note and file.
  Several assets can be recorded from one visit. A failed inspection takes the
  asset **Out of Use**: it cannot be checked out or booked until a passing one
  is recorded. Recording several as passed names, before you save, the assets
  that come back into use. Administrators are reminded ahead of a date and when
  it is overdue.
- A product can have several barcodes: add the codes of another supplier or a
  new package under **Other barcodes** on the product's **Edit**, and each of
  them scans as the same product. A move from Grocy brings them too. On the
  phone, a document line typed with one of the codes is found by a scan of any
  other.
- For a module: `ProductTemplateDTO` carries `extra_barcodes`, the further
  barcodes of the product.
  them scans as the same product. A move from Grocy brings them too.
- The same product entered twice can be merged into one: **Merge with another
  product** on the product's page moves the stock, its value, the batches and the
  history to the product you keep, and both barcodes scan as it.
- **Certified modules**: a module from outside this repository that was checked
  against [a published list](docs/MODULE_CERTIFICATION.md) and signed by
  Inventari installs without any setting, and the installer, `module list` and
  its card say "Certified by Inventari". An entry in
  `MODULE_SIGNING_PUBLIC_KEYS` that repeats an Inventari key is refused with a
  warning; other entries work as before.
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

### Changed

- **Sign-in and customer pages open with less to download**: a page without an
  account now fetches only the words it can show, about 27 KiB less before the
  first screen, and the chart library is fetched when a cost chart is drawn
  rather than with the recipe and production screens.
- **Production is redrawn**, from the recipe to the finished goods:
  - A new recipe is written like a card: ingredients are typed line by line
    (`allspice 3 g`, Enter), a name nobody has yet becomes a new product on
    saving, and the steps are written the same way. Under **More** the card
    also takes the sale price, how long the product keeps and its own
    allergens. In the API, `PATCH /api/v1/items/product-templates/{id}` now
    takes `shelf_life_days` for a product without records.
  - Making something is one page, in place of the new-batch window. It asks how
    much you have of the main ingredient, or how many you are making, and lists
    what to weigh out, each line with a box to tick. A shortage warns and no
    longer stops the start: what is in stock is taken and the rest is recorded
    as missing. One date starts the batch, plans it or records an earlier
    start, and **Already made** records it in one go, for a planned batch too
    and short of stock or not. In the API, `POST
    /api/v1/maker/production/orders/started` creates and starts a batch at
    once, starting takes `used`, completing takes `allow_shortfall`, and a
    planned batch can be sized again with `from_ingredients`.
  - A batch under way shows its steps in a line, each with the day it was done
    or falls on. Today's step stands open with **Done** and a place for the
    weight, and the last one asks what came out.
  - The page of a finished batch starts with the result: what came out, the
    weight lost and what one unit cost, each beside the recipe's figure, then
    how it was made step by step. Each ingredient is listed once. **Print
    labels** and **Make again** stand in the header; the production record
    (formerly the batch record), hold, stock moves and **Undo finish** are in
    the ⋯ menu.
  - The list starts with what is being made, with the next step and its day,
    then what is planned, then what is finished. The button that starts one
    says **Start making**, and the number on the goods is the **Label number**.
    In the other languages Production no longer calls making something by the
    word for a batch of stock: Polish says *wyrób*, German *Ansatz*, French
    *préparation*, Spanish *tanda* and Portuguese *preparo*.
- **The menu of a module's screens** on a computer and a tablet is drawn like the
  tabs of a page, in one header with the bar above it: the open screen stands on
  white in a grey track, in place of the green line under its name.
- **Smaller letters and bigger figures on a computer**, the same in every screen
  and module. A phone keeps its sizes. A module takes the new look by itself;
  for a headline figure of its own it can use `StatStrip` or the new
  `StatFigure` from the module SDK.
- **Approvals** has a new look. The requests waiting for you stand in a list
  with the chosen one beside it: its lines, the path it takes and the note,
  **Reject** and **Approve**. A workflow is drawn as that path, with who decides
  each step and how many requests wait there. The module's settings are the last
  entry of its navigation. For a module:
  `approvals_api.register_target_lines_provider` puts a target's lines beside
  the decision.
- **One line per ingredient on the recipe page**: a mark for whether you have it,
  the amount the way the recipe writes it (**¾ tsp**, **1½ cups**) and the name.
  A tap opens the rest: what is in stock and where, the amount counted against
  it, and the actions, among them adding that one ingredient to the shopping
  list. Recipes imported earlier read the same way. In the API,
  `POST /recipes/{id}/add-to-shopping-list` takes an `ingredient_id`.
- **A recipe is written on its own page**, laid out like the recipe itself:
  every text you can change has a dashed line, and each group's steps stand
  beside its ingredients. Adding, editing and checking an imported recipe all
  use it, in place of the former windows.
- The screens are laid out anew for a phone: lists show rows instead of tall
  cards, the step that is due stands in a bar at the bottom, and the other
  actions are behind the three dots.
- On a computer, a page inside a module names the level above over its title
  (**‹ Partners**), and the link goes to that level, in place of the arrow
  beside the title. In a module of your own the name comes from the menu.
- On a phone a notification stands at the bottom, above the buttons of the
  screen, the focused field and the keyboard, instead of over the title. While a
  dialog is open it stands at the top; over the full-screen camera, below the
  camera's close button. A long message with no room for all of it scrolls.
- On a phone, buttons, fields, text, icons and gaps are one step smaller on
  every screen, so a list and a form show more at once; a finger may still press
  a little above and below what is drawn. Form labels are in sentence case, and a
  product's date is a coloured badge only once it is past.
- The start screen draws each module's icon on a light tint of its colour, on a
  phone in smaller tiles that show a count as one number, and the labels of the
  phone's bottom bar are larger, with shorter words where one was cut. A module
  may name itself shorter for the phone tile with `launcher.mobileDisplayName`.
- A product opens as a card with its quantity, place, batch, date and actions,
  from the product list, from a place and after a scan. The rows of the product
  list carry no action buttons any more.
- **The Start page on a phone begins with the products, at home and in a
  company**: the ten added last stand under the search field, the arrows under
  them turn to older ones, and a tap opens the same card as on the product list,
  with **Use** on it. Small tiles above them switch the list to your locations,
  the last moves or the shopping list without leaving the page, and what needs
  attention takes two lines. On a computer the page is as it was.
- At home, the product list has one row per product, and its card lists the packs
  with their dates and marks the one to eat first. The product and order forms
  ask only what a person knows and fold the rest away.
- In Sales, goods made to order are recorded as made and handed over in one step.
- A product import says which quantities it will overwrite before it writes them,
  and the history names the file they came from.
- On a tablet and on a phone held sideways, buttons, fields, tabs, filters, the
  module's navigation and the boxes to tick are at least 44 px to press, as on
  a phone held upright. They used to shrink to the size made for a mouse as
  soon as the screen was wide enough. The layout stays that of the wider
  screen, the bar of a module's screens is 8 px taller, and with a mouse nothing
  changes; a table row with a box to tick is a few pixels taller under a
  finger where it was shorter than 44 px. On a narrow tablet the scan field
  of the receiving screen moves to a line of its own instead of being
  squeezed under the buttons beside it. For a module: `h-11 md:h-10` gives this without anything else, and
  the `touch:` variant sets what such a control needs around it under a finger.
- On a phone the audit log opens on its entries, one short row each, instead of
  on a form. **Filters** opens every filter, the button beside it chooses the
  dates, and a tap on an entry shows the whole change, the kind of record, the
  reason and its id.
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
  window is too narrow for both, the day's activity moves below the list. The
  rows and the four actions above them are lower, so ten tasks fit on a Full HD
  screen.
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
  screen: **Confirm** or **Hand over** on a sales order, the current step on a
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
- On a phone, the warehouse and purchasing have that list too: warehouse
  history, document templates, put-away rules, purchase orders and their
  templates, and supplier prices. An order takes three lines: its number and
  status, the supplier and the amount, the delivery date and the number of
  lines, or how much has arrived; a late date is red. Templates, put-away
  rules and prices can now be searched on a phone.
- On a phone, the page of a purchase order shows its steps side by side with
  their dates, then one row per detail, in about half the height.
- Recipes, meal plans, ingredient settings and unlinked ingredients, rental
  bookings, kits and service blocks, sales orders, roles, modules and the audit
  log have that list on a phone too. An audit log entry and a module open in place: the
  entry shows all that changed, the module its details and its switch.
- On a phone, stock movements, batches, categories, labels, archived products,
  stock takes and their reports, and stock on a date have that list too.
  Freeing or deleting a label is behind the three dots of its preview, deleting
  a category in its form, and deleting a stock take behind the three dots of the
  opened count.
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
- **Download confirmation (PDF)** stands among the buttons at the top of an
  order's page, and on a phone behind the three dots. It was in the invoice
  card at the bottom. The same orders offer it as before.
- An asset's page puts its cards in two columns on a wide screen, so purchase,
  value and attachments no longer wait far below the fold. A phone and a tablet
  keep one column.
- **Stock levels** says when it lists what the product and location lists leave
  out because it belongs to a module, such as equipment, and links to the
  setting that decides it.
- Completing a stock take with nothing on its list asks whether there is really
  nothing in the location. A count with lines asks what it asked before.
- The public pages, opened by a link without an account, now link to
  inventari.app.

### Fixed

- **A recipe no longer turns to raw materials when its made ingredient is on
  hold.** With the only smoked bacon held, the run was counted from raw pork
  without a word, and starting it booked that pork. The recipe now says how much
  of the ingredient is on hold, and the run comes up short of it. The
  ingredient tree and the plan's combined list name it too. To make it again
  instead, tick **Always make fresh** on that ingredient in the recipe. Runs
  booked that way before are not corrected.
- **After a save that failed, a second press no longer does something else than
  the screen shows.** Confirming a customer's order could reserve the old
  quantity while the box showed the new one, and adding lines to an order again
  could enter the same line twice. What you typed now stays, the screen says
  what was not saved, and the next press sends only that.
- **A second receipt of an order no longer blocks booking the first.** On a
  phone a refused save left a draft holding the ordered quantities. The save now
  leaves nothing behind, **Receive through** the open receipt is the main
  button, and the refusal links the receipts that hold the quantity. Drafts left
  before stay: open them from that refusal and delete them.
- **A stock take no longer turns an asset found on another shelf into new
  stock.** An asset with no serial number was recorded as plain stock of its
  product, and the asset itself came out as missing. Completing the count now
  moves the asset to the shelf it was found on.
- **A stock take can record a product found here but kept elsewhere.** Picking
  it in the search only said that it is kept outside the counted location. It
  now joins the count as a surplus of this place, and the stock where it is
  kept does not change. A unit with a serial number, an asset and goods with no
  product card still have to be moved here first. A count that is cancelled, or
  ends with nothing on the empty product it opened for such a find, moves that
  product to the archive.
- **Typing into a filled price under Sales → Prices no longer adds digits to
  the old one.** On a computer 8.90 followed by a 9 was saved as 8.909 and went
  to later orders. What you type now replaces the price, and the message names
  the old and the new one with **Undo**. Prices saved that way before are not
  corrected: look through the list for figures with too many digits.
- **Recipes left allergens out of common foods.** Feta, Brie, Halloumi or
  Oscypek suggested no milk, and many other names (croissant, mintaj, pesto,
  Polish forms such as *mleka* and *jajek*) nothing either. The update fills the
  recipe lines saved with no allergen; a line that already names one is not
  changed. The list is still a suggestion from names: check the labels.
- **Leftovers could not be put away, with no reason given.** The form showed the
  recipe's name as if it were a chosen product. The name is now taken as the
  product, added if you have none called that, and the form names any field it
  still waits for.
- **Deleting several recipes no longer takes ones you cannot see.** Recipes
  ticked before a search stayed selected when the search hid them, and
  **Delete** removed them too. A search, filter, tab, sort order or page change
  now clears the selection, and a recipe that leaves the list leaves it as well.
- **A supplier's price per kilogram or litre is saved as typed** for a product
  kept in grams or millilitres. 12.99 was stored as 13.00, and a price below
  0.05 was refused. Prices already saved stay as they are: open the price list
  and type such a price again where it differs from the supplier's.
- **Goods are no longer booked as missing on one tap.** Receiving on a phone
  starts an ordered line at 0, and confirming it untouched recorded that
  nothing came, or completed the receipt as if the goods were in stock. It now
  asks first, and a receipt with nothing on it says that nothing was received.
- **Scans are no longer discarded on one tap.** Where a delivery is already
  being picked or received, discarding that session's scans now asks first and
  lists what each of its deliveries loses.
- **Sales no longer ships goods held in quarantine.** A quarantine location
  could be chosen under **Prices → Goods ship from**, and its goods were then
  promised to customers. It is no longer offered, and is refused through the API
  (`SALES_DISPATCH_FROM_QUARANTINE`). With nothing chosen, the field now names
  the default location. If yours is set to a quarantine location, choose another
  one: orders reserve nothing from it.
- **An equipment return protocol signs the receiving side with whoever took
  the asset back.** It printed the name of the person who had handed it out. A
  return layout saved in your templates keeps the old line: use **Reset to
  built-in**, or write `{{received_by_name}}` on its receiving line.
- **A picked dispatch can be completed when its packing does not load.** The
  button that books the stock stays on the document's page, on a computer and
  on a phone.
- **A job somebody is picking or receiving no longer reads as unassigned.** To
  do and the work board name that person, and the **Unassigned** filter leaves
  the job out, as does `assignee=none` in the API.
- **A date the app could not accept no longer lets the form save an older
  one.** Typed on a computer, such a date stayed on the screen with its reason
  while the save, copying a meal plan among others, went ahead with the
  previous date. Saving now stops at that field.
- **The keyboard now reaches what only a mouse could.** A partner can be
  opened from the list, a file or photo can be chosen, a line of a multi-level
  recipe can be moved, and focus stays in an open window and follows you to the
  next page, which a screen reader now names.
- **Counting a long stock take stays quick.** With a thousand rows or more,
  every digit typed took a noticeable moment to appear. Only the rows near the
  screen are drawn now, so the browser's own find on the page does not reach the
  others; the search and the scanner do.
- **Undoing a production run recorded as already made**, when it was short of
  an ingredient, put the goods back at a price that counted the missing part
  too, so the stock value could end up wrong. They now go back at what was
  taken. Runs already undone are not recalculated.
- **A new product whose name is part of another one** can be added from the
  product search, when receiving goods and on a receipt's lines. With *Curing
  salt* in the catalogue, typing *Salt* listed it and offered nothing else; the
  list now ends with the typed name as a new product.
- **An imported recipe is saved even when its picture cannot be stored.** A full
  disk, missing permissions on the uploads folder or an unreachable S3 storage
  used to lose the whole recipe. It is now saved without the picture, and the
  server log names the cause.
- **A recipe imported from a web address** keeps an ingredient marked optional
  and the size of a cut. The amount beside each name is now worded in your
  language and follows the servings, in recipes imported earlier too; a measure
  the app has no name for is no longer shown there.
- **A book's ISBN typed with hyphens** is now the same code as its scanned
  barcode, so the book is not entered twice. The update removes the hyphens from
  the ISBN-13 codes already saved, except where that would give two products one
  code.
- **A recipe with an ingredient that has no weight** (garlic counted in pieces,
  a casing by the metre) can now be made from its ingredients by weight. That
  ingredient is named and left out of the weight, as on the recipe page. A
  recipe that makes something with no weight, such as jars, still asks for it.
- **A list left open showed old figures.** Products, stock levels, batches,
  movements and documents are now read again when you come back to the tab or
  window. In the same way, without a reload, the equipment screens show a rental
  handed out or returned, and Maker's needs show goods just received.
- **Saving one setting no longer undoes another.** Two switches clicked
  together, or a save from a tab opened before a colleague's change, could put
  the earlier values back without a message.
- **API keys stay refused after a password reset or change.** They began to work
  again after `REFRESH_TOKEN_EXPIRE_DAYS`, 30 days unless set otherwise.
- A save that fails after you have left the screen, or after you have moved on
  to the next row, could show no message and look saved. The standard error
  message now appears; actions with a message of their own behave as before.
- A mail server named in **Settings → Email** has to have a public address, so
  an organization's administrator cannot use it to probe your network.
- A webhook receiver that answers with a huge or very slow reply no longer holds
  up the server: only the first 1 KB is read, and the endpoint's timeout now
  covers the whole attempt.
- A used refresh token sent again with a character added is now recognised as
  the same token.
- With the interface in English, a number typed **with a thousands separator**
  was saved as another one: a price of `1,250` became 1.25. It is now refused
  where it is typed, and a comma stands for the decimal point only in the
  languages that write it so. In German, Spanish and Portuguese `1.250` was
  saved as 1.25 and is now read as 1250, unless the organization's country
  writes a decimal point, as Switzerland and Mexico do; `1.25` stays 1.25. In
  Polish, French and Russian `1 250,50` is read as well. Prices, quantities and
  counts saved before the update are not corrected, so check any that look a
  thousand times too small.
- A **sales price finer than a cent** was rounded before it was multiplied:
  2000 g at 0.025 came to 60.00 instead of 50.00, and at 0.004 to nothing. A
  percentage discount did the same: 6 × 9.99 less 10% came to 53.94 instead of
  53.95. Only a line's amounts are rounded now, on the order, its goods issue
  and its invoice record. Lines written before keep their price and amounts.
- **Delivery costs split by weight** ignored the unit of the weight, so a
  product weighing 1 kg took hardly any of the cost beside one of 500 g. Cartons
  and goods received by weight now count in full too. The cost of goods already
  received is not recalculated.
- Goods **returned before invoicing** stayed on the shipment's invoice record,
  which asked for more than the order said was owed. A return now takes them off
  a record not yet sent or invoiced. A record of a return made before the
  update is corrected when its order's deliveries next change, so check such
  records before you invoice them.
- **Sales Start** and the warehouse **To do** stopped showing new orders once
  about 500 shipped orders had not been closed.
- Correcting a completed internal transfer could lose stock or invent it. The
  difference now moves as a transfer of its own, back to the source or on to
  the destination, with a change on both shelves. It is refused when the shelf
  it would take from no longer holds the goods, and lines that go up and down
  are corrected separately.
- Correcting a receipt or an issue whose goods had since been moved wrote the
  movement on another shelf than the quantity.
- A production run whose recipe used a smaller unit than the stock is kept in,
  such as grams of a product kept in kilograms, could leave the stock and its
  movement history 0.001 apart, or end in a server error. A quantity too small
  to record is now refused with a message that says so.
- Sending **Record a run already made** or a portion twice with the same
  `Idempotency-Key` recorded it twice.
- A stock take no longer writes off goods that were moved to another place while
  it was open: it used to set them to the number counted on the shelf they had
  left. Such a line is now sent back to be counted again, and the goods keep
  their quantity where they stand.
- A deleted product that is restored gets back the value it had. It used to
  come back at the average of what was left, often zero.
- **The same button pressed twice at once** (a double click, a retry, two people)
  did the work twice: several draft purchase orders from low stock or from one
  shopping list, a week's ingredients or suggested products listed again, two
  location types of one name. Other actions saved one record and answered
  "internal error" to the rest; they now answer as a second press does.
- **Stock on a date** showed quantity by the day a document was typed in and
  value by the date on it, so one report contradicted itself. Both now follow
  the date on the document, on the screen and in print: a delivery entered later
  with an earlier date changes that past day. Documents already in your books
  count the same way after the update, and a write-off entered late now counts
  in the waste statistics of the month on its document.
- A warehouse document completed before its planned date is now dated the day
  the goods moved, and numbered for that day. Goods handed over or received
  early kept the planned date, so the register filed them in a month, or a year,
  still to come while the sales report counted them today. An order's goods
  issue completed after the promised day is dated that way too, also when the
  month of the promised day is closed by then. Documents already completed keep
  their date and number, and an issue created before the update keeps the
  promised day if it is handed over late.
- When a delivery is received on a phone, the lot and expiry date typed on a
  product's card cover its whole count. Pieces scanned before the lot was typed
  were booked without one, and pieces added with **+** after a lot and date were
  read from a code lost the date. Goods already counted under another lot keep
  theirs.
- The back button of a phone or a browser closes the open sheet or window and
  stays on the screen, and asks first where typed text would be lost. It used
  to leave the screen without a word. A page with unsaved changes asks too.
- On a computer, a barcode reader on **Receive goods**, **Issue goods** and
  **Move goods** adds a product or counts one more wherever the cursor is.
  Before, a code read into a quantity became part of the number. A quantity
  too large to store is now refused with the line named, not a server error.
- On a computer, **Issue goods** and **Move goods** now work with a barcode
  reader: each read adds its product or counts one more, and a location label
  sets the place, wherever the cursor is on the page.
- A line of a shopping list ticked by mistake and unticked again returns to its
  place instead of moving to another one, also after a reload. The API reads
  the lines in the same order, most urgent first and then oldest first, and a
  purchase order made from the list takes them in it.
- To a screen reader, the tick on a shopping list line has one name, such as
  *Bought: Milk*, and says separately whether it is pressed. To an account that
  may only read the list, the mark says whether the line is bought or still to
  buy.
- On a document's page, **Edit and re-submit** after a rejection opens the form
  again when it was closed before. A window that a link or a scanned printout
  opened leaves the address once closed, so neither a reload nor Back brings it
  back.
- With the keyboard or a screen reader, a recipe's card, the buttons of an empty
  product list and the report of a stock take are each one stop instead of a
  button inside a link.
- On a phone, copying an identifier, **Show whole change** and the links to
  documents in the audit log are easier to hit: they take a touch 37 to 44 px
  high instead of 24, and the entries are no taller.
- A stock take no longer writes off goods that are rightly away from the shelf.
  What a picking took for a delivery that is not completed is added to the
  count by itself. Where a confirmed delivery only reserves goods, a count below
  the books asks whether they were counted, and the stock take cannot be
  completed, on screen or over the API (`held_counted`), until somebody
  answers. Equipment that is out, issued or lent through Rentals, is shown with
  who has it and is no longer set to 0 by closing its location or completing
  the count, nor waited for in its progress. Closing a location where a
  delivery reserves goods nobody counted asks where they are before it writes
  anything; over the API the close takes `held_counted` too.
- The user guide says what the screens do where it named buttons, fields or
  rules the app does not have, and it covers installing Inventari as an app,
  the phone's scanning bar, adding a customer from a field, tape label sizes
  and reading a supplier's GS1 code while receiving.

- An equipment protocol for an asset an assistant issued names the assistant and
  prints no address. It showed the placeholder address an assistant account has
  in place of an e-mail.
- **Escape** in the product edit form leaves the product card it was opened from
  open. It closed the card under the form; now the form answers the key, and
  asks before it discards a change.
- A phone turned on its side, or back, keeps what was typed into a form that is
  part of the page: a new ingredient of a recipe, its yield, loss, costs and
  prices, a run's notes and portions, a cooking session's notes and a price
  list. A module's own form is kept the same way while its root carries
  `data-holds-input`.
- The production plan lists what customers' standing orders will ask for as it
  stands when you open it. After a customer was deactivated or a standing order
  changed, it could show the earlier list for up to five minutes.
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
- The **Label** tab of a recipe no longer says under **Contains** that no
  ingredient's card names an allergen while an ingredient is still not checked
  for allergens. With none named, **Contains** shows once every ingredient has
  been checked.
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
- A switch that is off stands out from the page. Its track was almost as light
  as the card behind it, and in the Production settings it was not drawn at all.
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
- So is another organization's client or place in a request to approve a
  checkout, its recipe as the source of a new one, its place or category on a
  cycle-count schedule, its unit in the putaway preview and its role for an
  assistant. A checkout approval asked for that way, naming nobody it could find,
  covered a checkout to anyone.
- The search on an order or document line and the window with what to reorder
  say when they could not load, and offer **Try again**. The search offered to
  add the product you were looking for as a new one, and the window said there
  was nothing to reorder.
- A standing order writes no order for a customer who was deactivated; it wrote
  and confirmed one and reserved its goods. The day stays due, and **Standing
  orders that need you** on the Sales start screen says that the customer is
  inactive and how to go on. After you activate the customer, only the latest
  missed day is written. Production planning leaves an inactive customer's
  standing orders out.
- Sales reserves goods that stand on the shelves of the chosen warehouse or zone.
  Before, choosing a place with shelves under it reserved nothing.
- The installer and its update run without a terminal, from a script or over
  `ssh`. At home without Tailscale the installer offers Avahi, without which other
  devices could not open the address it gives.
- A file downloaded in Safari on an iPhone can be saved. It was withdrawn before
  the browser had asked whether to keep it.
- A request that names another organization's place, unit, product, category,
  template or AI connection is refused instead of being saved.
- **Find a source** on an order line no longer ends in a **Promise** button that
  cannot be pressed when nothing is on its way and no run can be planned. The
  sheet says what to do next and, where you may buy, orders the missing goods
  from a supplier.
- An organization that shows just one module can leave that view in **Settings →
  Workspace mode** also when the module is no longer offered there, such as
  Stock Takes. The screen named other modules to switch on and had no way out.
- **Cook step by step** takes the whole amount of each ingredient when you say
  yes to taking them off the stock. It took only what the first pack held and
  counted the ingredient as done. One message at the end names what was not
  taken in full, and how much is missing.
- A production recipe made from a kitchen recipe no longer drops an ingredient
  that names no product. It is listed before a batch is planned and stays on the
  recipe as missing until you link it to a product or remove it; until then the
  label counts it as unchecked for allergens and prints no ingredient list. In
  the API, `missing_ingredients` on a maker recipe holds them, and an entry of a
  recipe label's `unchecked` has no `template_id` for one. A production recipe
  made before this update does not list what it left out: compare it with its
  kitchen recipe.
- A recipe imported from a web address no longer links an ingredient to a
  different food of the same family, such as shirataki to rice noodles or dashi
  to chicken stock, and no longer shows it as at home. Recipes imported earlier
  keep their links: change them on the recipe.
- A recipe imported from a web address is asked for in Brazilian Portuguese when
  the interface is in Portuguese, not in English.
- An administrator of the installation can no longer block or deactivate their
  own account. The only one who did so was locked out with nobody left to let
  them back in.
- A CSV file that writes decimals with a comma, imported with the interface in
  English, now reads `1.200` as 1200, not 1.2, also in a column that has no
  comma of its own. Check the quantities and prices of files imported that way.
- Stock can be received, issued and moved on a page opened over plain http, as
  by the server's address on a home network. Saving such a change failed there.
- On the locations screen, choosing another location or following a link no
  longer drops what you typed under **Settings** without asking.

- **The backend no longer runs out of memory with its default settings.** Four
  workers each loaded the whole application and filled the 2 GiB the backend is
  given, so the server killed one, along with the requests it was answering.
  They now share one copy and start at about 1 GiB. Spreadsheet exports of
  more than 5,000 records, which take about 370 MB more each, are now written
  one at a time: one asked for meanwhile stays at 0% until its turn.
- **A weak connection no longer stalls the app.** A request with no answer is
  given up after 30 seconds, ten minutes for a file or an AI answer, and the
  scans and counts waiting behind it are sent. A part of the app that fails to
  load no longer reloads the page over a filled form, or while offline: a notice
  offers the reload. A screen that crashes keeps the header and the navigation.
  Module authors: a request long by nature passes `LONG_REQUEST_TIMEOUT_MS` as
  its `timeout`.

### Removed

- Shopping Lists is no longer offered under **Show just one module** in
  **Settings → Workspace mode**, nor under **Which module?** at the first run:
  it is an add-on to other work. The module itself is unchanged, and Recipes
  shown alone still opens the shopping list in the background. An organization
  that shows only Shopping Lists keeps working, now without the products,
  locations and categories tabs beside its lists; an administrator leaves that
  view in Workspace mode, and the other modules come back.

### Upgrading from 0.15.0

**Every installation**

- The update changes no stored quantity, so a difference that a correction or a
  run has already caused stays.
  **Inventory → Statistics → Reconciliation** shows whether you have one. Look
  at the products on your corrections of transfers, receipts and issues, and
  at ingredients that recipes state in a smaller unit. Check their shelves and
  set each quantity to what is there, in a stock take or on the item, and add
  again goods that have no record left. The movement history and the cost
  history keep the earlier difference, so the report goes on showing it.
- If you use Order link: the printed order confirmation now carries the
  customer's link as a QR code. Whoever holds the paper can order in the
  customer's name, so give it to nobody else.
- If you use Order link: the customer's page says **Paid** once an order is paid
  in full, and no longer shows the amount owed or the day it is due. There is
  nothing to do.
- If `.env` sets `BACKEND_MEM_LIMIT=1g`, as DEPLOYMENT.md said for a 4 GB
  server: set it to `1536m`, which two workers need.
- If the mail server in **Settings → Email** is on your own network or the
  machine itself: set `SMTP_ALLOW_PRIVATE_NETWORKS=true` in `.env` and recreate
  the backend, or its mail is no longer sent
  ([outgoing mail](DEPLOYMENT.md#outgoing-mail)).
- If a password was reset or changed before this update: revoke that person's
  older API keys that should no longer work. The update cannot tell when the
  password changed, so those keys can still come back.
- If you use Rentals and give people roles in **Settings → Access & Roles**: the
  settings of the new customer page need the permission **Manage the customer
  page**. Tick it for the roles that should change them; administrators already
  can.
- If you saved print templates of your own outside Rentals: they stay as they
  are. The built-in printouts no longer have dark or grey areas, which used up
  ink; lines and bold text took their place. To print the same way, copy the
  built-in layout again, or take the `background` colours out of your copy and
  make its white text dark.
- If you create administrators with `manage.py user create-admin` and want
  English: add `--lang en`. Without `--lang`, while `DEFAULT_LANGUAGE` is `en`,
  the browser that first signs in now decides the language, and
  `preferred_language` is `null` in the API until then.

**If you use the REST API or scripts of your own**

- An API key sent as `Authorization: Bearer` stays supported, and its answers
  no longer carry `Deprecation`. There is nothing to do.
- **Breaking.** `PUT /organizations` now merges `settings` and `address` into
  the stored ones field by field, inside blocks such as `smtp` too: what you
  leave out stays, lists are replaced whole. A client that removed something by
  leaving it out sends `null` for it.
- `PUT /modules/{name}/settings` merges a group of settings field by field, and
  accepts a write that leaves out a required field already stored.
- Sales and Order link give a unit price finer than a cent with up to six
  decimals (`"0.025"`), where it was rounded to two. An invoice record not yet
  sent or invoiced changes when goods are returned, and is deleted when nothing
  is left on it.
- A script that reads a CSV export meant for a spreadsheet sends
  `Accept-Language: en` to keep the former layout. Such files now use semicolons
  and a decimal comma where the language writes one, such as German or Polish.
  The invoice record's CSV is the same in every language.
- A client of `POST /sales/orders` that wants the customer's address leaves
  `delivery_address` out: `"delivery_address": null` now saves the order without
  an address.
- A client that reads stock movements finds `reference_type` `import` on one
  written by an import, with `reason` `correction` where it overwrote a quantity.
- A script that reads a customer's order page finds the error code
  `PUBLIC_LINK_UNKNOWN` where it was `ORDER_LINK_UNKNOWN`. Links already sent
  keep working.
- A client of `POST /recipes/import` that sends another program's Schema.org
  document gets `RECIPE_IMPORT_SCHEMA_ORG_UNREADABLE`, where it used to get a
  recipe without ingredients.

**Module authors, and instances that run a community module**

- A module lists in `staleAfter` the queries a write made elsewhere leaves out
  of date, and calls `invalidateAfterWrite` after its own write that reaches
  other screens ([guide](docs/FRONTEND_MODULE_GUIDE.md#what-a-write-leaves-out-of-date)).

- A module with a control that appears on hover hides it with
  `hoverable:md:opacity-0` instead of `md:opacity-0`, or a tablet never shows it.
- **Breaking.** The production server now imports a module once and starts its
  workers as copies of that process. A module that opens a connection, starts a
  thread or picks a per-process identifier when it is imported does that in
  `on_startup` instead.
- **Breaking.** The data of the slot `dashboard_activity_aside` is now
  `{ layout?: "tile" }`, where it was always empty. A component that declares it
  as `Record<string, never>` takes `SlotDataMap["dashboard_activity_aside"]`
  instead. Such a contribution stands under the lists of the start page on a
  phone, and one with a `tab` gets a tile there
  ([guide](docs/FRONTEND_MODULE_GUIDE.md#a-tile-on-the-phones-start-page)).

## v0.15.0 - 2026-12-24

Selling: customer orders from the offer to the payment.

### Added

- A Sales module: orders and offers for your customers. Confirming an order
  reserves the goods, so the same stock cannot be sold twice, and you see what
  has shipped and what the customer still owes.
- An Order link module: a regular customer orders from a private page of their
  own, at their own prices and without an account.
- Receiving reads the GS1 code on a supplier's label and fills in the batch and
  the expiry date. One line can take several batches.
- Cooking from stock records the amounts you really used and puts the leftovers
  into stock.
- Inventari installs as an app on a phone or a computer, straight from the
  browser.
- Russian, translated by the community.
- A community module can serve a page that opens without an account, add its own
  panels to Production and describe its events to the webhook catalog.

### Changed

- On a phone the camera fills the screen while you scan and stays open from one
  product to the next.

### Fixed

- Importing an edited export again updates the records it names instead of adding
  their quantities a second time.
- Issues and write-offs take the batch that was picked, not another one.
- A delivery scan with another batch or expiry date keeps both. The second was
  added to the first and its date lost.
- Products priced before the organization changed its currency can be edited and
  moved again.
- Correcting an asset's category no longer clears its serial number,
  manufacturer and model.
- Photo recognition through a Google connection works again.
- Forms ask before they throw away what you typed.
- Purchase orders, reorder rules, stock takes and recipes refuse another
  organization's products, places and suppliers.

Smaller fixes went mostly into production, stock values, documents, statistics,
phone screens, translations and the audit log.

### Upgrading from 0.14.0

Update as DEPLOYMENT.md's *Updating* says, or with `install.sh ... update` on an
installation that runs the published images. A note marked **Breaking** changes
something that a client, a module or a script relies on.

**Every installation**

- The update applies **20 database migrations**. The backend runs them when it
  starts, and `db upgrade` shows the result.
- If you are going to switch on Order link: read DEPLOYMENT.md's *The order link*
  first, because it opens the page at `/public/order` and the calls under
  `/public/order-link/` to the internet. Sales and Order link are switched off
  until an organization switches them on.
- If you saved 0 as the over-receipt ceiling of the warehouse configuration to
  mean no limit: there is nothing to do, the update turns it into an empty field,
  which means the same. From now on 0 means no surplus at all.

**If you changed the Docker configuration**

- If you set the Valkey image yourself: use a 9.1 version, not 9.2, which writes
  data that 9.1 cannot read. The release moves its own Valkey from 9.1.3 to
  9.1.5, and it loads the existing data in place.
- If your own Compose file replaces the backend's `command`: start gunicorn
  through `/bin/sh -c "exec …"`, as `docker-compose.prod.yml` now does. Without
  `exec`, Docker's stop signal does not reach gunicorn.

**If you use the REST API or scripts of your own**

- **Breaking.** A client or a module that creates a write-off sends
  `source_location_id`; it is now required.
- **Breaking.** A client of `GET /warehouse/register`, `/register/summary` or
  `/register/rows` that wants the previous answer sends `status=COMPLETED`.
  Without a `status` they now include confirmed, cancelled and other unfinished
  documents, and `status=PENDING_APPROVAL` returns the documents waiting for
  approval instead of being ignored.
- **Breaking.** A script that reads moves from `GET /audit-log` reads both
  shapes: each side of a move is now `storage_location_id` and
  `storage_location_name` where it was `location`, and entries already written
  keep `location`.
- **Breaking.** A client of `POST /items/import` that means to add new records
  sends `on_label_match` `add`: without `on_label_match` the import now
  overwrites the records it matches.
- **Breaking.** A receiver of item webhooks reads quantities as decimal strings
  with three decimal places, and takes the organization from the
  `organization_id` of the envelope: `data.item` and `data.changes` no longer
  carry `organization_id`, `deleted_by` or `uom_id`.
- **Breaking.** A client that branches on 400 for a name, barcode, SKU or serial
  number already taken, for deleting a location that still has items or for a
  write refused by a closed inventory period accepts 409; the `code` of the last
  is now always `PERIOD_CLOSED`. `POST /warehouse/product-search/quick-create`
  answers 400 rather than 409 to a refusal that is not a conflict.
- A script that reads a CSV export of documents now gets the type and status in
  words, in your language, where it got codes. The movement export gains the
  `API key` and `Note` columns.
- An integration that reads the result of a picking gets `cancelled` instead of
  `completed` for one completed with nothing taken from stock.
- A client that posts a receipt whose batch is known under another expiry date is
  refused with `LOT_EXPIRY_CONFLICT`. It sends the call again with the chosen
  `expiry_date` and the other as `rejected_expiry_date`.
- A script that calls the equipment attestation endpoints uses their new address,
  `/public/equipment/attestation/...`. Links already sent keep opening.

**Module authors, and instances that run a community module**

- An instance with a community module named `sales` or `order_link` renames it
  before the update: the release ships modules of those names.
- **Breaking.** A module that catches `NotFoundException`, `ConflictException`,
  `ValidationException` or `HTTPException` around a `core_api` call catches
  `EntityNotFoundError` or `ServiceRejectionError` instead, and
  `LimitReachedError` for a spent AI budget. A plain `ValueError('…')` no longer
  shows its text to the user: raise `ServiceRejectionError`,
  `ConflictRejectionError` or a `ValueError` subclass of the module's own. All of
  these come from `app.core.module_sdk`.
- A module is built and checked more strictly: `ScanCameraPanel` no longer takes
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

## v0.14.0 - 2026-12-09

Renting out equipment, and an easier way in: one command installs Inventari, and
imports take the files of other tools.

### Added

- A Rentals module: bookings of equipment and kits with a calendar, handed out
  and taken back by scanning a code.
- One command installs Inventari on a server or on a Linux computer at home, and
  another updates it. Every release publishes its container images.
- **Import from Grocy** takes Grocy's own database file, and the spreadsheet
  import recognises the columns of Odoo, Sortly, inFlow, Zoho, Katana, BoxHero
  and Homebox.
- A production run can start from the ingredients you put in: the other amounts
  follow from the weight of the main one, and closing the run records what was
  really used.
- A product says how long it keeps, and its dates fill themselves in.
- Statistics show what was thrown away.
- A location can stand at a partner, such as a shop that sells your goods, and
  every partner has a page.

### Changed

- Recipes in Production are written on a page of their own, in a cook's words.
- A large spreadsheet export is prepared in the background.

### Fixed

- Two people who edit the same product or document no longer overwrite each
  other's changes unawares, and an action repeated on a weak connection is
  applied once.
- Imports read a date such as 05.11.2026 as 5 November, not 11 May, and a decimal
  comma as a decimal comma.
- A price below a grosz or a cent is kept instead of being rounded.
- A recipe that takes 400 g from a 1 kg bag draws 0.4 of the bag, not a whole one.
- An asset that is checked out can no longer leave stock.
- The phone's camera reads every printed label; about one in a hundred could not
  be read.

Smaller fixes went mostly into production, recipes, documents, rentals and
equipment, permissions, phone screens and translations.

### Upgrading from 0.13.0

Update as DEPLOYMENT.md's *Updating* says, or with the new `install.sh ...
update` on an installation that runs the published images. A note marked
**Breaking** changes something that a client, a module or a script relies on.

**Every installation**

- If root's crontab runs the daily log export: change its line to
  `cd /opt/inventari && ./scripts/export-logs.sh`. The script now reads
  `AGE_RECIPIENT` and `LOG_RETENTION_DAYS` from `.env` by itself, and the line
  documented before sourced `.env`, which runs the second word of an unquoted
  value such as `OPERATOR_NAME=Jane Doe` as a command, as root.
- If you run the published images: you need Docker Compose 2.24.4 or newer
  (`docker compose version` shows yours). `make deploy` then pulls and recreates.
  An installation that builds from source and names its files in `COMPOSE_FILE`
  is rebuilt as before.
- The upgrade restarts the database once, because its command gains
  `plan_cache_mode`. There is nothing to do by hand.
- If you want a `/.well-known/security.txt`: put the file in `security-txt/`,
  otherwise the address answers 404. `/robots.txt` now disallows every crawler,
  and a request for another stack's or a backup's file (`/wp-admin`,
  `/config.php`, anything under `/vendor/`) gets a plain 404.
- If you run a reverse proxy of your own: it now sees `private` on stored
  pictures and files, and `immutable` on a cover whose name carries a digest.
- If you want to rent out equipment: switch the Rentals module on under the
  organization's modules. It is off until you do, and needs the equipment
  register.
- If you kept shelf lives in Production: they move onto each product's card when
  the module upgrades (on a shared catalogue product only where every
  organization named the same number), and the module's own field on the product
  sheet is gone.
- If you read the statistics or the statement of the stock's value: deleting a
  record with the reason **Consumed** counts as use, and **Expired** or
  **Damaged** as waste, deletions already made included, so past figures can
  rise.
- Everybody who takes or reorders stock: an opened pack is taken before a sealed
  one, a reorder alert nets what open purchase orders and unfinished runs will
  still bring, so *Create draft POs* orders only the rest, and swiping a product
  card away asks **Consumed** or **Thrown away** instead of deleting.
- If you import spreadsheets: a day-first date such as "05.11.2026" is read as 5
  November, a decimal comma and a currency symbol as numbers, and a date that
  cannot be read is refused. The **Leave alone** and **Overwrite** modes of the
  product import also find a product by its SKU or barcode.
- Everybody who works with shopping lists or print jobs: a completed shopping
  list refuses writes from a stale tab, and a print job is listed to a module
  reader only when its labels are assigned to that module's records.

**If you use the REST API or scripts of your own**

- **Breaking.** A client of `POST /maker/production/orders/{id}/finish` that
  wants a run with portions closed at another quantity than the portions add up
  to sends `actual_qty`; without it the run no longer closes at the plan.
- **Breaking.** A client of `GET` or `PUT
  /maker/production/shelf-lives/{template_id}`, which are gone, reads and writes
  `shelf_life_days` on the product, in the item payload of `POST /items` and
  `PUT /items/{id}`, or on `POST /items/product-templates`. The Grocy import's
  report names `days_after_thawing` where it named `default_best_before_days`.
- **Breaking.** A client of `POST /items/import` whose mapping names no quantity
  column sends `count_as_one=true` to keep a record per row; without it products
  are added without stock. A "/" in a location cell reads as a path unless
  `location_slash=name` is sent.
- **Breaking.** A script that exports more than 5,000 records from
  `GET /items/export/xlsx` handles the `202` answer with a job: read it at
  `GET /items/export/jobs/{id}` until its `status` is `done`, then fetch the
  workbook from `GET /items/export/jobs/{id}/file`.
- **Breaking.** A client that reads `steps[].minutes` on a production run reads a
  decimal string rather than a number.
- **Breaking.** A client that groups the document register by location passes a
  group's `key` from `GET /warehouse/register/summary`, now the location's id and
  not its name, as `group_key` to `GET /warehouse/register/rows`.
- **Breaking.** A client of the equipment import whose account or key lacks
  `locations:write` or `categories:write` sends `create_missing_locations=false`
  or `create_missing_categories=false`: creating them is now on unless sent as
  `false`.
- **Breaking.** A client that sends a unit weight or volume, a purchase price or
  a line's unit price sends one in range, or none: from 0 to 99,999,999, from 0
  to below 100,000,000 and from 0 to 99,999,999.99. Others are refused with a
  validation error.
- **Breaking.** A client that reads the refusal of an asset attachment handles
  415 `FILE_TYPE_NOT_ALLOWED`, 413 `FILE_TOO_LARGE` and 400
  `FILE_SIGNATURE_MISMATCH` instead of 400 `VALIDATION_ERROR`.
- **Breaking.** An account or an API key that traces a finished batch needs
  `partners:read`: give it that permission.
- A client that reads prices now gets six decimal places: a product's
  `purchase_price` as `"0.125000"` and a recipe ingredient's `price` with four,
  the same number as before for every price already stored.
- A client of `POST /maker/recipes` sends the recipe's `lines` with it, and both
  are written or neither. A recipe that can be weighed and is left without
  `batch_yield_qty` makes what its batch weighs, less any `expected_loss_pct`.
- A permission withheld from API keys after a key was issued now stops working
  for that key: check what your scripts still need.

**Module authors, and instances that run a community module**

- **Breaking.** An instance with a community module named `rentals` renames it
  before the update: the name now belongs to the Rentals module of this release.
- An instance that runs a community module builds from source: `module install`
  and `module upgrade` refuse on the published images.
- A module with a page at `/robots.txt`, `/.well-known/security.txt` or one of
  the addresses that now answer 404 moves it (MODULES_GUIDE.md).
- **Breaking.** A module frontend that calls the i18next resource store names the
  language and the namespace apart (`addResourceBundle("en", "my_module", …)`;
  the dotted `"en.my_module"` throws): the interface runs on i18next 27 and
  react-i18next 18, where `Trans` also always decodes HTML entities.
- **Breaking.** A module that renames core wording lists each such key in the new
  `adoptedI18nKeys` field (MODULES_GUIDE.md): its translation overrides now take
  effect only in the namespace named after the module. The development console
  names an ignored key.
- **Breaking.** A module that wants the ingredients' cost alone reads
  `ingredients_cost` from `maker_api.get_breakdown_async`:
  `maker_api.compute_total_cost_async` now answers the whole batch cost —
  ingredients, fixed costs and labour.
- **Breaking.** A module that writes stock-document or purchase-order lines
  passes a unit price from 0 to 99,999,999.99, or none.

## v0.13.0 - 2026-11-23

Production from the plan to the label and the recall.

### Added

- A production run can take several days and be filled in portions, for wine,
  cheese or beer. Each batch gets a best-before date, labels and a trace in case
  of a recall.
- A product's label gets its ingredient list, allergens and nutrition from the
  recipe.
- The **Plan** screen lays out the coming production by day and orders what is
  missing.
- **Value movement** says what the stock was worth over a period, and what came
  in and went out.
- An AI agent can read and correct the stock through the MCP server, and a new
  module package carries the rules an AI coding agent needs to build it.
- Brazilian Portuguese joins the maintained languages.
- Server logs outlive an update, with an encrypted copy off the server, and a
  website of your own can run beside the application.

### Changed

- An ingredient that has a recipe of its own is taken from its stock first, and
  only the rest is made.

### Fixed

- Archiving a location no longer moves the stock of the locations inside it.
- Undoing a production run no longer changes what the stock is worth.
- Clearing the purchased lines of a shopping list keeps the purchase history.
- A cooking document can no longer be returned, which put back goods it had never
  taken.
- The recipe list opens its second page; past fifty recipes it showed the first
  one again.

Smaller fixes went mostly into production costs, stock reports, receiving and
corrections, equipment, read-only accounts and the audit log.

### Upgrading from 0.12.0

Update as DEPLOYMENT.md's *Updating* says. A note marked **Breaking** changes
something that an installation, a client, a module or a script relies on.

**Every installation**

- **Breaking.** If the offsite backup copy is on: `BACKUP_RCLONE_REMOTE` now
  names the parent of the copy, not the directory the backups land in; the
  service appends `backups/`, and the server logs go to `logs/` beside it.
  Change `<remote>:<bucket>/<path>/backups` to `<remote>:<bucket>/<path>`, which
  writes to the same place; if your backups sit directly at
  `<remote>:<bucket>/<path>`, set `<remote>:<bucket>`. Until you do, the next
  sync writes to a new `backups/` below the old value and leaves the files
  already there unsynced — nothing is deleted. DEPLOYMENT.md, *Upgrading with
  the copy already on*, has the steps.
- Every production installation: the containers now write to the host's journal
  instead of Docker's per-container log, which a recreate deleted. Make the
  journal persistent and give it a retention and a size cap as DEPLOYMENT.md,
  *Keeping the server's logs*, says (a journal kept only in memory is gone on a
  reboot), set `LOG_RETENTION_DAYS` in `.env` to the same period, which the
  privacy page states, and put `scripts/export-logs.sh` in root's cron for the
  daily encrypted copy.
- If you keep old mail or notifications longer: set
  `EVENT_OUTBOX_RETENTION_DAYS`, `EMAIL_JOB_RETENTION_DAYS`,
  `NOTIFICATION_READ_RETENTION_DAYS` or `NOTIFICATION_UNREAD_RETENTION_DAYS` in
  `.env` before you update. Once a day the backend now deletes outbox events
  published more than 7 days ago, sent and failed mail queued more than 120 days
  ago, read notifications older than 90 days and unread ones older than a year;
  the first run works through the backlog in batches.
- If you have a long AI history: the migration step takes longer, because it
  rewrites `ai_usage_logs` as exact numbers and blocks that table while it does.
  A stored cost that was not a usable number becomes unknown.
- If you use Production: an ingredient that has a BOM of its own is taken from
  its own stock first, on BOM lines saved before the upgrade too. Mark a line
  **Always make fresh** to keep making it every time.
- If you use Production: a BOM line whose unit cannot be read in the ingredient's
  stock unit, such as 300 g of a product kept in pieces, is refused when it is
  saved, and a run refuses one stored earlier. Set a unit on the lines the
  Composition tab marks as a mismatch.
- If you use shopping lists: reactivate a completed or archived one before adding
  to it from a recipe or a meal plan.
- If you upload pictures of more than 60 million pixels: they are now refused as
  unreadable, as a cover and by Vision AI.
- If you made print layouts of your own: one whose template code does not parse
  or render is refused when saved, and one stored earlier prints with the
  built-in layout until you correct or reset it.
- If you want to delete a location that equipment is or ever was checked out to:
  archive it instead.

**If you use the REST API or scripts of your own**

- **Breaking.** A client of `POST /maker/recipes/from-recipe` whose output is
  kept in a weight or volume unit sends `batch_yield_qty`, the amount one batch
  makes; without it the answer is `400 BRIDGE_YIELD_REQUIRED`, where the
  recipe's servings were stored as the yield (12 servings became a 12 kg yield).
  A product counted in pieces still takes the servings. An ingredient line whose
  unit the ingredient's stock cannot be read in is refused with
  `400 BOM_LINE_UNIT_NOT_CONVERTIBLE`.
- **Breaking.** A reader of `GET /maker/recipes/{id}` or of the catalogue reads
  `step.text`: a production formula's `process_steps` are now objects,
  `{text, minutes}`. A writer may still send plain strings, stored as steps with
  no duration, and steps stored by 0.12.0 are rewritten by the module's upgrade.
- **Breaking.** A client or a module that wants the ingredients' part of a cost
  reads the new `ingredients_cost`: `GET /api/v1/maker/breakdown/{template_id}`
  in `total_cost`, and `maker_api.compute_unit_cost_async` per unit, now answer
  the whole cost — ingredients, fixed costs and labour. Each entry's
  `percentage_of_total` is a share of the whole.
- **Breaking.** A script that calls
  `POST /api/v1/recipes/ingredient-defaults/seed` stops calling it: the route is
  gone, and the recipes module does the same work once at start-up. It seeded the
  defaults of every organization, and any member of one could call it.
- **Breaking.** A script that uses one of six removed routes, which no screen
  called, switches to its replacement:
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

The first release of the two-week rhythm, spent on what 0.11.0 had shipped.

### Added

- An administrator can create an account and erase one from the command line.

### Changed

- When a recipe, a meal plan or a production run needs more of something, the
  shopping list raises the amount it already has. It also warns you when another
  open list asks for the same goods.

### Fixed

- Saving an empty box in a stock take no longer records a count of zero.
- A receipt saved again after a lost connection leaves one draft, not two.
- One refused row no longer throws away a whole import of ingredient data.
- Purchase orders are mailed through the mail server the organization has set.
- A role that may only read equipment can no longer read the prices of other
  products, or retire them, through the equipment register.

Smaller fixes went mostly into stock takes, receiving and issuing, approvals,
equipment, phone screens and wording.

### Upgrading from 0.11.0

Update as DEPLOYMENT.md's *Updating* says. A note marked **Breaking** changes
something that a client, a script or a module relies on.

**Every installation**

- If you enabled the Open Food Facts database or the off-host backup copy with
  `--profile` on your commands: add the profiles to `COMPOSE_PROFILES` in `.env`
  before you update.
- If two locations under one parent share a name: there is nothing to do, the
  migration step gives the newer one a number, such as "Cellar (2)".
- If you do not set `BACKEND_MEM_LIMIT` in `.env`: the backend's memory limit
  becomes `2g`, up from `1536m`, so that its four workers fit the size
  DEPLOYMENT.md gives a server. A value you set is kept.
- If you attach old binary Word files (`.doc`): save them in another format,
  because equipment attachments and product files now refuse them. Equipment
  also takes `.zip`.

**If you use the REST API, webhooks or scripts of your own**

- **Breaking.** A client that compares the text of an unauthenticated request's
  error reads `code` instead: the answer is now the coded error object,
  `{"detail": {"code": "NOT_AUTHENTICATED", "message": …, "lang": …}}`, in the
  reader's language, not `{"detail": "Not authenticated"}`. The status and the
  `WWW-Authenticate: Bearer` header are unchanged.
- **Breaking.** A client that branches on `ORGANIZATION_INVITE_WRONG_EMAIL`
  treats it like `ORGANIZATION_INVITE_INVALID`, which now also answers an
  invitation used with another address.
- **Breaking.** A script that issues invitation codes with
  `POST /organizations/my/invitation-code` sends `email`, the address the
  invitation is for, or gets 422. Codes already issued without an address keep
  working until they expire.
- **Breaking.** A client of the document product search reads `added_date` (a
  date, not a timestamp) instead of `created_at` on a stock hit. A hit that
  totals several interchangeable records says `merged: true`.
- **Breaking.** A client that approves, rejects or requests approval of a
  document or purchase order sends the note in the JSON body as
  `{"notes": "..."}`: the `notes` query parameter is no longer read, and the note
  is not recorded.
- **Breaking.** A client of `/api/v1/ws/notifications` offers the access token as
  a subprotocol (`Sec-WebSocket-Protocol: bearer, <token>`), and the socket
  answers with `bearer`; a `token` query parameter is refused with close code
  4001.
- **Breaking.** A client of `POST /maker/recipes/{id}/cost-lines` or its `PATCH`
  sends `LABOR`, `PACKAGING`, `OVERHEAD` or `OTHER` as `kind`, or gets 422; one
  that sent another kind sends `OTHER` and puts what it is in the label.
- **Breaking.** A client of recipe picking parses `quantity_consumed`,
  `item_remaining_quantity`, `ingredient_remaining_quantity` (a scan) and
  `restored_quantity` (an undo) as decimal strings. The
  `recipe.picking_completed` event keeps numbers.
- **Breaking.** A client of `GET /api/v1/stats/shopping-suggestions`, which
  answered with placeholder figures and is gone, reads
  `GET /api/v1/shopping-lists/suggestions`.
- A script that creates a key through `POST /api-keys` and reads
  `/organizations/my/members` names `org:read`: a new key no longer starts with
  that permission and would get 403.
- A script that compares API key prefixes compares the start: a prefix is now
  `inv_live_` and six characters, where it was eleven. Existing keys are
  shortened on upgrade and keep working; audit entries already written keep the
  longer prefix.
- A client of `GET /items/archived` pages with `next_cursor` and `cursor`;
  `offset` still answers and is deprecated.
- A client that edits or creates a record with a unit weight for a product from
  the shared catalogue is refused with `UNIT_WEIGHT_OF_SHARED_PRODUCT`; sending
  the weight the product already records is not a change.
- A webhook endpoint subscribed to `item.transferred`, `item.deactivated` or
  `item.status_changed` shows them as withdrawn; nothing ever sent them.

**Module authors**

- **Breaking.** A community module declares its tables on `ModuleModelBase` and
  creates them in its own migrations (MODULES_GUIDE.md, "Database Migrations"):
  `module install`, `module validate` and discovery refuse one on
  `CoreModelBase`.
- **Breaking.** A module that declares `storage_create` or `storage_edit`
  validation rules removes them; only `item_create` and `item_edit` exist.
- **Breaking.** A module whose `useStatusBadge` returned
  `{ count, label: t("...") }` returns `{ count, labelKey: "<module>:..." }`, a
  full i18n key that the tile translates with `{ count }`.
- **Breaking.** A module manifest's `version` is three numbers and nothing after
  them (`MAJOR.MINOR.PATCH`); `0.3.0-beta` and `1.0.0.5` are refused.
- **Breaking.** A module that reused a pick-order strategy name registers its
  own: `warehouse_api.register_pick_order_strategy` raises
  `ContractViolationError` for a name another module holds.

## v0.11.0 - 2026-11-02

The first public release.

### Added

- **Stock**: products, batches, expiry dates and a tree of locations, with QR code
  labels, scanning by phone, stock takes and a journal of every movement.
- **Warehouse**: from receiving goods and putting them away to picking, packing
  and shipping. No carrier is contacted: you type or scan the tracking number.
- **Numbered documents** in your country's vocabulary: PZ, WZ, MM for
  "PL Magazyn", GRN, DN, ST for "UK Warehouse", WE, WA, UML for "DE Lager",
  BR, BL, BT for "FR Entrepôt" and AE, AS, TR for "ES Almacén".
- **Purchase orders**, approvals and partners.
- **Production**: recipes with their ingredients, production runs and their cost.
- **Kitchen**: recipes, meal plans, shopping lists, nutrition and cooking from
  stock.
- **Equipment**: who has what, when it is due back and when it needs service.
- **Statistics**: what expires, what runs low, what the stock is worth and what it
  costs you.
- **Photo recognition** of labels, through an AI provider you choose or a model on
  your own computer.
- **For developers**: a REST API, webhooks and modules of your own. What is stable
  from 0.11.0 is listed in the
  [compatibility policy](docs/subsystems/CONTRACTS_STABILITY.md).
- **To run it**: Docker Compose, backups from the first night, several
  organizations on one installation, five languages and a public demo.
