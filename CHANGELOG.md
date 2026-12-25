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

### Added

- **Inspections** in Equipment: plans that repeat every few months for one asset
  or a whole category, a list of what is overdue and coming up, and a record of
  each inspection. An asset that fails cannot be handed out until it passes.
- **Assistants**: an account of its own for an AI agent or an automation, with a
  fixed list of what it may do. The history names what it did, and one press
  switches it off.
- An assistant connected over MCP prepares a goods receipt from a supplier's
  delivery note or invoice, and a person approves, corrects or rejects it.

### Changed

- The screens are laid out anew for a phone: lists show rows instead of tall
  cards, the step that is due stands in a bar at the bottom, and the other
  actions are behind the three dots.
- A product opens as a card with its quantity, place, batch, date and actions,
  from the product list, from a place and after a scan. The rows of the product
  list carry no action buttons any more.
- At home, the product list has one row per product, and its card lists the packs
  with their dates and marks the one to eat first. The product and order forms
  ask only what a person knows and fold the rest away.
- In Sales, goods made to order are recorded as made and handed over in one step.
- A product import says which quantities it will overwrite before it writes them,
  and the history names the file they came from.

### Fixed

- Sales reserves goods that stand on the shelves of the chosen warehouse or zone.
  Before, choosing a place with shelves under it reserved nothing.
- The installer and its update run without a terminal, from a script or over
  `ssh`. At home without Tailscale the installer offers Avahi, without which other
  devices could not open the address it gives.
- A file downloaded in Safari on an iPhone can be saved. It was withdrawn before
  the browser had asked whether to keep it.
- A request that names another organization's place, unit, product, category,
  template or AI connection is refused instead of being saved.

### Upgrading from 0.15.0

- The CSV files meant for a spreadsheet use semicolons and a decimal comma where
  the language writes one, such as German or Polish. A script that reads one
  sends `Accept-Language: en` to keep the former layout. The invoice record's CSV
  is the same in every language.
- The printed order confirmation carries the customer's Order link as a QR code.
  Whoever holds the paper can order in the customer's name.
- The customer's page behind an Order link says **Paid** once an order is paid in
  full, and no longer shows the amount owed or the day it is due.
- `POST /sales/orders` with `"delivery_address": null` saves the order without an
  address. Leave the key out to take the customer's address.
- A stock movement written by an import carries `reference_type` `import`, with
  `reason` `correction` where it overwrote a quantity.
- `manage.py user create-admin` without `--lang` leaves the language to the
  browser that first signs in while `DEFAULT_LANGUAGE` is `en`; until then
  `preferred_language` is `null` in the API. `--lang en` keeps English.
- For module authors: a control that appears on hover is hidden with
  `hoverable:md:opacity-0` instead of `md:opacity-0`, or a tablet never shows it.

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
- A picking completed with nothing taken from stock answers `cancelled` instead of
  `completed`, for an integration that reads the result.
- A client that posts a receipt whose batch is known under another expiry date is
  refused with `LOT_EXPIRY_CONFLICT`. It sends the call again with the chosen
  `expiry_date` and the other as `rejected_expiry_date`.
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
  /maker/production/shelf-lives/{template_id}` are gone: read and write
  `shelf_life_days` on the product, in the item payload of `POST /items` and
  `PUT /items/{id}`, or on `POST /items/product-templates`. The Grocy import's
  report names `days_after_thawing` where it named `default_best_before_days`.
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
  that used one switches to its replacement:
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

Update as DEPLOYMENT.md's *Updating* says; its migration step also renames
locations that share a name under one parent: the newer one gets a number, such
as "Cellar (2)". Fourteen changes break a client, a script or a module, and each
says what the affected party must do:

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
  `COMPOSE_PROFILES` in `.env` before its next update.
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
