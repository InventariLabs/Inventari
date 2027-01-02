# Contracts Stability Policy

**Status:** active
**Enforcement:** DTO, `core_api` signature and module SDK snapshots in `backend/app/core/`, checked by `python manage.py arch lint`; other surface-specific guards are listed below.

This is the compatibility policy for Inventari's public surfaces, including the
Core contract layer (`app/core/contracts`). A surface's class, rather than its
presence in the repository or OpenAPI, defines what consumers can build on.

## 0. Public surfaces

### Versions and releases

Inventari is at version 0.x. A minor release goes out every two weeks, on a
Monday. A change that breaks a client, a module or an installation ships only in
a minor release and is marked **Breaking** in
[CHANGELOG.md](../../CHANGELOG.md) with what the affected party must do; a stable
surface also takes the deprecation window of §2.

Three parts of the REST API are stable from 0.11.0, each with a guard:

- **Lists.** Every route that returns a collection answers with a pagination
  envelope (`items`, `total`, `limit`, `offset`, `has_more`, or `next_cursor`
  for the cursor feeds), described in [PAGINATION.md](PAGINATION.md). A route
  that deliberately returns a plain array (a fixed vocabulary, the expiry
  buckets, the newest-N activity feed) says why beside the route with
  `# list-envelope-exception: <reason>`. The cursor feeds (item history, webhook
  deliveries, the stock movement ledger, the audit journal) keep `next_cursor`.
  The exceptions and the cursor feeds are part of the contract, not gaps in it.
- **Refusals.** A business refusal answers with its own code, the upper-cased
  catalogue key, listed in [ERRORS.md](../api/ERRORS.md#refusal-codes).
- **API keys.** A key has its own header, its own permission list and
  permission-bound scopes (the table below).

The rest of the REST API is **experimental**: the routes and bodies that are not
lists, errors or keys follow the screens they serve and are still being shaped
(the experimental namespaces in §4 and the frontend module interface are the
clearest examples), and the OpenAPI artifact is checked against the current
code, not against the last release. Consumers should pin the platform version
and read the release notes on upgrade. Module authors can build on the contract
DTOs, stable `core_api` namespaces, the module SDK, the manifest and the webhook
envelope: these have validation, snapshots or contract tests.

### What the classes promise

**Stable** means compatible evolution from 0.11.0 onward: additions are allowed
when existing consumers continue to work. A breaking change needs a replacement,
a changelog entry and the two-minor-release window in §2. For command and
configuration renames, keep the old command/option or variable as a working
alias during that window. Stability describes the public interface, not frozen
implementation details, output wording or database table layouts.

**Experimental** means a surface may change in a minor release with a changelog
entry and migration instructions, without a deprecation window. Its current
schema describes the current release; it is not a compatibility guarantee.
Consumers should pin the platform version and review release notes on upgrade.

| Public surface | Class | Promise and current guard |
|---|---|---|
| Core contract DTOs and enums (`app/core/contracts`) | Stable | Additive-only shapes (§1); `contracts_snapshot.json` and architecture lint (§3, §5). |
| Backend `core_api` facade | Stable, except the experimental namespaces in §4 | Additive-only call signatures; `core_api_snapshot.json` and architecture lint (§5). DTO stability does not automatically extend to REST responses. |
| Backend module SDK (`app.core.module_sdk`) | Stable | The exported names and the hook signatures a module implements are additive-only; `module_sdk_snapshot.json` and architecture lint (§5). It is one of the three paths an installed module may import (`app.core.contracts`, `app.core.public_api`, `app.core.module_sdk`); the other two are covered by their own rows. |
| Module `manifest.json` | Stable | Existing valid manifests remain loadable; the typed `ModuleManifest` schema, loader validation and manifest tests guard the current format. New required fields or renamed vocabulary need the stable window. |
| Outbound webhook envelope | Stable | Version 1 fields and delivery identity remain compatible; `schema_version`, envelope and delivery tests guard the wire format. The event-specific `data` follows its own event contract; see [WEBHOOKS.md](WEBHOOKS.md). |
| Administrator CLI (`python manage.py` documented commands and options) | Stable | Existing documented invocations continue to work; compatible additions are allowed. Human-readable output is not a parsing contract; use a documented structured output where available. |
| Documented environment variable names | Stable | Existing names continue to be accepted. Defaults and operational behaviour can evolve with release notes; secrets and values are not fixed by this promise. |
| Database upgrade path | Stable | Forward migrations preserve existing data from supported released versions. Core and per-module Alembic chains, ownership and round-trip tests guard upgrades; see [MIGRATION_OWNERSHIP.md](MIGRATION_OWNERSHIP.md). This promises an upgrade path, not direct SQL compatibility or a lossless downgrade. Back up before upgrading. |
| REST API, outside the rows below | Experimental | The [OpenAPI artifact](../api/openapi.json) and generated frontend types are checked against the current code, not against the last release. `/api/v1` does not override this classification. |
| REST error shape and refusal codes | Stable from 0.11.0 | An error body is `{"detail": ...}` in one of the three shapes on [ERRORS.md](../api/ERRORS.md); a client reads the object, the list or the string in that order. The string is only the framework's own 404 for a path no route matches and 405 for a method a route does not take; every refusal the application answers, a request with no credential at all included (`NOT_AUTHENTICATED`), is the coded object. A documented `code` keeps its meaning and a body may gain fields. A refusal's code is the upper-cased catalogue key. Guarded by the generated refusal-code table, which the test suite checks against the message catalogue, and by the architecture lint's baseline of routes that still answer a bare sentence. |
| REST list and pagination envelopes | Stable from 0.11.0 | A route that returns a collection answers with `PaginatedResponse` (`items`, `total`, `limit`, `offset`, `has_more`), `KeysetPaginatedResponse` (the same plus `next_cursor`) or `CursorPaginatedResponse` (`items`, `next_cursor`, `has_more`), described in [PAGINATION.md](PAGINATION.md). Fields are added, never renamed, removed or repurposed, and a list does not return to a bare array. A dashboard section (`{items, total}`) and the result of an action are documented shapes of their own, not lists. The routes marked `# list-envelope-exception` and the cursor feeds (item history, webhook deliveries, the stock movement ledger, the audit journal) are part of the contract as they stand. Guarded by the architecture lint (`app/core/architecture_lint/_quality_checks_list_envelopes.py`), which refuses a route whose list is `response_model=list[...]`, an optional list or a `-> list[...]` return annotation unless it carries `# list-envelope-exception: <reason>`, and by `make check-openapi-fresh` and `make check-api-types`, which fail when `docs/api/openapi.json` or the generated frontend types drift from the code. |
| API key format, authentication and scopes | Stable from 0.11.0 | A key is `inv_live_` followed by 32 hex characters, sent in the `X-API-Key` header or, by a client that can only send that, as `Authorization: Bearer <key>` (`API_KEY_HEADER`, `API_KEY_PREFIX` in `app.core.contracts`). Both forms are supported and carry the same permissions, limits and refusals. A key carries its own permission list, chosen when it is issued from what its creator holds; `API_KEY_WITHHELD_PERMISSIONS` can never be on it. A scope is a name a module registers with `register_api_key_scope` and binds to permissions: a scoped key reaches only the endpoints that guard one of them. A new scope, a new permission or a wider default is an addition; renaming or removing a scope, or narrowing what existing keys carry, needs the window in §2 and a migration that keeps issued keys working. Guarded by the api_keys module's tests and its migration test over keys issued before the lists existed. |
| Frontend module interface | Experimental | Module registration, routes, slots, hooks and shared component interfaces may change between minor releases, with release notes. Guarded by the module-contract gate (`frontend/scripts/check-module-contract.mjs`, part of `make check-frontend`), which compares the `FrontendModule` and slot shapes with the snapshot in `frontend/scripts/module-contract.json` and fails on a removed or renamed slot or field, a changed type or a new required field; additions pass. A deliberate break is made by refreshing that snapshot in the same change, so the release notes can name it. |
| Print agent protocol | Stable from 0.11.0 | The registration names the agent's release and the protocol it speaks, and the server refuses a protocol outside `PROTOCOL_MIN_VERSION`–`PROTOCOL_VERSION` (`app.modules.printing.schemas`) with a reason the agent prints; the rule for raising the version is in [PRINTING.md](PRINTING.md). |
| Module package signature format | Stable from 0.11.0 | `module.sig` names its format (`SIGNATURE_FORMAT` in `app/cli/_module_signing.py`; the first format is 1). A later format is added beside format 1, never in its place, and the verifier keeps reading format 1, so signatures already issued stay valid; a signature in a format this installation does not read is refused at install with the format named. |
| Module settings validator keywords | Experimental | The supported validation vocabulary can change. This is separate from the stable manifest format; current settings schema checks do not promise keyword compatibility across releases. |
| Import/export column headers and file layouts | Experimental | Columns, names and layouts may change with release notes; do not treat a current CSV/XLSX file as a versioned interchange contract. |

A new public surface starts experimental. Promotion to stable requires a
maintainer-reviewed change to this table (or the namespace/method tables below),
a defined contract, a compatibility guard or contract test, and a changelog entry
naming the release from which the promise applies. Stability is not inferred
from usage or age. Moving a stable surface back to experimental is itself a
breaking change: announce it and honour §2 for existing consumers before the
reclassification takes effect. Undocumented implementation details are not
public contracts.

### REST deprecation rule

When deprecating a REST route, its author must:

1. Provide and document the replacement, set `deprecated=True` on the FastAPI
   route so OpenAPI marks it, and return a dated `Deprecation` response header
   from the deprecated route.
2. Add a changelog entry naming the old route, replacement and removal release.
3. For a stable route, keep it working through release N+1 after announcing in
   N; removal is allowed in N+2, two minor releases later (§2). Experimental
   routes may change or be removed in a minor release without that
   window, with the change and migration instructions in the changelog.

This is the author/reviewer rule, not an automatic HTTP deprecation mechanism:
there is no general `Deprecation`/`Sunset` header middleware. Implement the
marker and header on the route when it is deprecated. A change to an
experimental route uses the experimental exception.

### Diagnostic, demo and reference routes in OpenAPI

The schema includes routes for these purposes; their presence does not promote
them to stable integration contracts:

| Routes in `openapi.json` | Purpose and availability |
|---|---|
| `POST /api/v1/ai-connections/test` | Operator diagnostic for stored or draft provider credentials and output capability; it can make a billed provider call. It is an application feature, not a test-suite backdoor. |
| `POST /api/v1/webhooks/endpoints/{webhook_id}/test` | Operator diagnostic that sends a webhook test ping; normal module and authorization guards apply. |
| `POST /api/v1/organizations/my/test-email` | Operator diagnostic that sends a test email; normal authorization applies. |
| `POST /api/v1/demo/sandbox` | Public demo sign-in; answers 404 unless `INVENTARI_DEMO` is enabled. It is not a general provisioning API. |
| `/api/v1/example-widgets` and `/api/v1/example-widgets/{widget_id}` | Reference module CRUD for module authors; available when that module is enabled and the caller has its permissions. Example schemas are experimental, not business integration contracts. |

## 1. The additive-only rule

For every public contract (Pydantic DTO, frozen dataclass DTO, enum):

| Change | Verdict |
|---|---|
| Add a new contract | ✅ allowed |
| Add an **optional** field (has a default) | ✅ allowed |
| Add an enum member | ✅ allowed |
| Relax required → optional (same type) | ✅ allowed |
| Add a **required** field | ❌ breaking |
| Remove or rename a contract / field / enum member | ❌ breaking |
| Change a field's type | ❌ breaking |
| Make an optional field required | ❌ breaking |

Breaking changes are not forbidden forever — they require the **deprecation window** (§2) and an explicit, reviewed snapshot update.

## 2. Deprecation window

1. **Release N:** add the replacement (new field / new contract). Mark the old one deprecated (docstring + `deprecated` note in the changelog). Old and new coexist.
2. **Release N+1:** consumers migrate. Old field still present.
3. **Release N+2 (2 minor releases later):** the old field may be removed — with the removal called out in the changelog.

The lint cannot enforce the window by itself; it enforces that *any* breaking change is deliberate: the snapshot only moves when someone runs the update command and commits the diff, which is visible in PR review.

The window counts from **0.11.0, the first public release**. A surface added
before it and replaced before it had no consumer outside the repository to
protect, so it leaves without a window — the reviewed snapshot diff is the
deliberate step. A removal that lands after 0.11.0 takes the window above.

## 3. The snapshot workflow

- The committed snapshot (`backend/app/core/contracts_snapshot.json`) records every contract: kind (`model` / `enum`), field names, field type reprs, required flags, enum members.
- On every lint run (local pre-commit and CI) the live contracts are diffed against the snapshot. Breaking changes fail the lint with `::error` per change; additive changes pass silently.
- After an intentional contract change, regenerate and commit:

  ```bash
  docker compose exec backend uv run python manage.py arch lint --update-contracts-snapshot
  ```

  The snapshot diff **must be reviewed in the PR** like a migration. A snapshot conflict from parallel PRs resolves by re-running the update command in a separate commit.

- Unit tests: `backend/tests/unit/test_contracts_snapshot.py` (diff rules + drift guard).

## 4. Stability classes

Namespaces of `app/core/public_api` are classified by how strong the stability promise is. **Stable** namespaces follow the additive-only rule strictly from 0.11.0. **Experimental** namespaces may still change shape with a changelog note but without the full deprecation window.

### Stable

| Namespace | Covers |
|---|---|
| `items`, `item_history` | item CRUD, lifecycle, history |
| `locations`, `location_types` | storage locations & types |
| `categories` | categories & field definitions |
| `product_templates` | catalog templates, barcode lookup |
| `partners` | suppliers/customers |
| `stock`, `stock_moves`, `valuation` | stock quantities, moves (including the moves of one reference, with their state, and whether stock has left a group since a moment), FIFO/FEFO, valuation |
| `organizations`, `users`, `roles` | tenancy & identity |
| `uoms` | units of measure |
| `attachments`, `file_storage` | files |
| `audit_log` | audit trail reads |
| `labels` | label pools |
| `notifications`, `email`, `announcements` | messaging |
| `settings`, `secrets` | org settings & encrypted secrets |
| `periods` | inventory period guards |
| `queries` | read-side query helpers: analytics read-models, partner display names and ids for the names a screen asks, storage-location display names for a set of ids, the reservations each document holds grouped by product and shelf |

### Experimental

| Namespace | Why experimental |
|---|---|
| `admin`, `ai_usage` | global-admin surface; evolving metrics shape |
| `ai_connections` | LLM provider config; provider matrix still settling |
| `events` | event registration and dispatch interface; exported payload DTOs are covered separately by the contract snapshot |
| `llm`, `pdf`, `scheduler`, `templates` | newer integration namespaces; not yet graduated to stable |

New namespaces start as **experimental** and graduate by maintainer decision recorded here.

### Module APIs

A shipped module's door for other modules is its `app.modules.<m>.<m>_api`
(`app.modules.<m>.<m>_api.<m>_api`). A module installed from outside may import
it when its manifest lists `<m>` under `requires`. The two APIs classified below
are the ones with stable methods; every other module API is experimental, by the
rule above that a new public surface starts experimental.

### Module APIs: `warehouse_api`

`app.modules.warehouse.warehouse_api.warehouse_api` is the warehouse's door for
other modules — the shipped ones, and a module installed from outside whose
manifest lists `"requires": ["warehouse"]` (the install-time scan opens this one
path to it). Its methods are classified the same way, method by method. A
method is **stable** when it takes and returns only Core contracts
(`app.core.contracts`) and plain values; it is **experimental** when it hands
over the warehouse module's own rows or schemas, whose shape follows the
warehouse screens, or when the feature behind it is still settling. Every
public method is listed here — `test_warehouse_api_stability_list.py` fails
when one is missing.

| Method | Class | What it is for |
|---|---|---|
| `register_pre_post_check` | stable | stop a posting with your own rule — see `CROSS_MODULE_EXTENSION.md` Pattern 6; the check receives `DocumentToPostDTO` and refuses with `InterceptorError`, or answers `'hold'` to park the document for your module; `on_withdrawn` hears of a cancelled or deleted document |
| `get_document_state_async` | experimental | where a document stands — its status, who confirmed it, which module holds it — as `DocumentStateDTO` |
| `get_document_states_async` | experimental | `get_document_state_async` for many documents in one read, by id; an id that names no document of the organization is left out |
| `packed_shipments_async` | experimental | of the documents you name, those completed in packages, by id with their numbers: the shipments a packing slip can be printed for |
| `packing_slip_pdf_async` | experimental | the packing slip of a document as a PDF, one sheet per package, in the language you name |
| `document_sign_off_async` | experimental | what the document profile says about signing a document off; read by the approvals module's gate |
| `documents_sign_off_async` | experimental | `document_sign_off_async` for a page of documents in a fixed number of queries; read by the approvals module's list form of the rule |
| `document_value_unknown_async` | experimental | whether a value limit is set and the document has no value to weigh, so a receipt without a price waits for sign-off; read by the receiving screens to say why |
| `fill_line_tax_rates_async` | experimental | put the rate a document line would take — the product's, its category's, then the profile's default — on your module's own priced lines that name none; the purchase orders' lines are priced this way |
| `prepare_receipt_async` | experimental | write a supplier's document down as one receipt a person decides about, as `ReceiptToPrepareDTO`: it moves no stock, marks the lines it could not match, and answers the same document prepared twice with the first receipt |
| `get_prepared_receipt_async` | experimental | what became of that receipt — waiting, approved, or rejected and why — as `PreparedReceiptDTO` |
| `line_amounts` | experimental | the net, the tax and the gross of one priced line, rounded as the document rounds them, so an order's lines add up to what its WZ is worth; returns `LineAmountsDTO` |
| `list_document_lines_async` | experimental | where each line of a document stands — its planned and done quantity and the `meta_data` your module wrote on it — as `DocumentLineStateDTO`, to read shipped quantities back from the documents you created |
| `partner_lacks_required_tax_id_async` | experimental | the partner's name when the invoicing hand-off demands a tax id the partner has not got, otherwise `None`; the profile entry or, when it has none, the country default decides — a warehouse document only warns on that default |
| `default_dispatch_location_async` | experimental | the place the warehouse takes goods from for a dispatch when nothing says otherwise, or `None` |
| `hold_document_async` | experimental | park a confirmed document for your module outside a confirmation |
| `release_document_async` | experimental | let a document your module holds go on, posting it when the one-step action submitted it |
| `withdraw_hold_async` | experimental | take a hold back with nothing decided |
| `return_to_draft_async` | experimental | refuse a document your module holds: back to a draft, reservation released |
| `register_work_item_provider` | stable | add tasks to To do and the work board — Pattern 5; the provider answers `WorkItemDTO` tasks |
| `register_pick_order_strategy` | stable | walk the warehouse your own way — Pattern 7; the strategy receives the session's lines as `PickOrderLineDTO` and returns those lines in pick order |
| `register_putaway_criterion` | experimental | turn down shelves a putaway rule would send a receipt line to — Pattern 8; the criterion receives `PutawayCandidateDTO` and answers the shelves that may not take the line |
| `register_document_filter` | stable | narrow the documents list by your module's own fields — the provider answers `DocumentFilterDTO`, the line `meta_data` under your module's name a document must carry |
| `generate_number_async` | stable | the next number in the organization's register for a type |
| `renumber_for_date_async` | stable | keep a number filed in the period its date names |
| `highest_sequence` | stable | seed a register kept outside the documents table |
| `record_count_differences_async` | stable | write the adjustment a count found, from `CountDifferenceDTO` |
| `get_pending_receipt_quantities_async` | stable | per order line, what open receipts still expect, in that line's own unit |
| `get_active_received_quantities_async` | stable | per order line, what completed receipts brought, in that line's own unit |
| `get_held_received_quantities_async` | stable | per order line, the part of what completed receipts brought that was held back as damaged or on a quality hold, in that line's own unit |
| `in_flight_inbound_map_async` | experimental | per shelf, what confirmed or approval-held transfers have promised into it, in the product's stock unit; a move waiting for a signature is already on its way |
| `list_po_line_ids_with_confirmed_receipt_async` | stable | order lines a confirmed receipt is waiting to receive |
| `search_document_ids_by_number_async` | stable | find documents by their number |
| `putaway_capacity_for_pair_async` | experimental | a shelf's limit for one product |
| `putaway_capacity_map_async` | experimental | the same for many pairs in one read |
| `create_and_confirm_document_async` | experimental | takes the module's `DocumentCreate` with its `DocumentLineCreate` lines (both importable from `warehouse_api`) and returns its document row; `module=` records your module as the one that created it |
| `change_document_lines_async` | experimental | change, remove and add the lines of a confirmed document your module created — `CROSS_MODULE_EXTENSION.md` Pattern 9; lowering releases, raising holds more or refuses naming the record, and a refusal (`DocumentChangeRefusedError`, with `reason` and `line_id`) changes nothing |
| `cancel_document_async` | experimental | cancel a document your module created that is not completed, releasing what it holds |
| `complete_document_async` | experimental | complete a confirmed document your module created: a dispatch ships the quantities its confirmation held, a receipt books the quantities it expects |
| `correct_receipt_async` | experimental | correct a completed receipt your module created, by a change per line; returns the correction, and refuses more than is left of the line or in stock — `CROSS_MODULE_EXTENSION.md` Pattern 9 |
| `planned_date_meta` | experimental | the `meta_data` of a document whose date is only the day your module plans the goods to move; completion then dates it the day they did, unless a person chose another date |
| `shelf_life_meta` | stable | the `meta_data` of a dispatch line whose goods must have so many days of shelf life left; completion then takes only records that last that long |
| `register_line_remainder_owner` | stable | keep the unshipped rest of your lines on your order instead of a backorder — the claim receives `DocumentLineToPostDTO` |
| `register_partner_settlement_booker` | experimental | while your module is on for an organization, book what sold at a partner's place yourself: you are given the dispatch as the warehouse would post it and the call that posts it |
| `register_partner_settlement_terms` | experimental | while your module is on for an organization, name the currency a settlement is written in for a partner and the last rate used for it — the warehouse's settlement preview and screen read it |
| `records_at_partner_place_async` | experimental | what the records hold at a partner's place, per product, in a batch that may leave |
| `create_document_draft_async` | experimental | the same, left as a draft |
| `create_customer_return_async` | experimental | record that a customer sends goods of a completed dispatch back: a confirmed return of the named lines and quantities, announced with `document.returned`; no stock moves until it completes; returns the document row |
| `set_module_meta_data_async` | experimental | keep your module's own fields on a document or a line, under its name in `meta_data` — see `CROSS_MODULE_EXTENSION.md` Pattern 4 |
| `create_receipt_from_po_async` | experimental | builds a receipt from `ReceiptLineFromPODTO`, returns the document row |
| `list_by_source_po_line_ids_async` | experimental | returns document rows |
| `committed_to_order_lines_async` | experimental | per order line, in the product's stock unit, what documents have already spoken for (a completed receipt what it brought, an open one what it expects), leaving out the document being weighed; for a module's own ceiling on an order |
| `order_surplus_async` | experimental | the over-receipt rule for a quantity past what is left on an order line: the organization's tolerance and hard ceiling and the `warehouse:receive_over_tolerance` permission; answers `None`, or the `OverReceiptRefusedError` to raise, carrying the refusal, the holder's question and the open documents that hold the line |
| `post_reserve_replenishment_async` | experimental | carries out the reserve move a reorder rule's alert proposes (`ReplenishmentProposalDTO` in, `DocumentStateDTO` out) |
| `get_target_summaries_by_ids_async` | experimental | approval target summaries; the summary shape is not a contract yet |
| `get_target_lines_async` | experimental | a document's lines beside an approval decision; the line shape is not a contract yet |

**`source_po_line_id` is a permanent column.** A document line names the order
line it receives against in `source_po_line_id`, and it stays that way: the
column is the warehouse's record of *which order line this line was received
against*, whatever module wrote the order, and not a dependency on the
purchase orders module — the warehouse never imports it when it loads (its few calls into the orders module reach `purchase_orders_api` only at call time, once that module is installed and enabled; see `backend/app/modules/warehouse/_order_side.py`). A pre-post check sees
it as `DocumentLineToPostDTO.source_po_line_id`, and weighs the line against
its own ordering module (the purchase orders module's over-order check is the
example: `DocumentToPostDTO.may_exceed_over_receipt` carries the posting
person's `warehouse:receive_over_tolerance`). A module that orders by some
other record of its own keeps that record's id under its own name in the
line's `meta_data`, and claims the line's unshipped rest with
`register_line_remainder_owner`, as the purchase orders module claims the
lines this column names.

A stable method follows the additive-only rule of §1 for its parameters and
for the contracts it takes and returns (new optional parameters are fine,
removals and renames are breaking); the contracts themselves are in the
snapshot (§3). An experimental method may change with a changelog note.

### Module APIs: `equipment_api`

`app.modules.equipment.equipment_api.equipment_api` is the equipment
register's door for other modules — the shipped ones, and a module installed
from outside whose manifest lists `"requires": ["equipment"]`. It is the only
way a module reads the assets it may book and hands one out or takes it back;
the status machine, the item history, the journal and the hand-over events
stay in the equipment module. Every public method is listed here.

| Method | Class | What it is for |
|---|---|---|
| `is_enabled_async` | stable | whether the organization has the equipment module on; a consumer whose manifest requires it may still be enabled while the provider is off |
| `list_bookable_assets_async` | experimental | the organization's bookable units with the open hand-out attached, as `EquipmentAssetDTO`; retired units, and those with no stock left (`in_stock`), are left out unless asked for, a held one is always listed, and every page is read so a large fleet is not silently cut off |
| `checkout_async` | experimental | hand one unit out against a booking's window, returning `EquipmentAssignmentRefDTO` with the assignment the return will close; `None` when the module is off |
| `checkin_async` | experimental | take one unit back with its condition, closing the assignment `checkout_async` opened; `None` when the module is off |
| `register_return_listener` | experimental | hear of every assignment the register closes, whichever screen closed it, as `EquipmentReturnDTO`; called once per module at import, and the listener writes in the return's own transaction |
| `get_return_async` | experimental | how a closed assignment ended (when, condition, note) as `EquipmentReturnDTO`; `None` while it is open or the module is off |
| `set_expected_return_async` | stable | move the return a hand-out expects, keeping the journal entry; `False` when the module is off or the assignment is already closed |

"Stable" and "experimental" mean the same as for `warehouse_api` above: a
stable method takes and returns only Core contracts and plain values, while
an experimental one hands over the equipment module's own DTOs, whose shape
follows its screens.

### Module APIs: `sales_api`

`app.modules.sales.sales_api.sales_api` is the sales module's door for other
modules. A module that takes orders from customers (a link the customer opens,
a message the seller forwards) puts them in front of the seller through it: the
order waits "from the customer, to confirm", holds no goods and has no expiry
until the seller confirms it. Every public method is listed here.

| Method | Class | What it is for |
|---|---|---|
| `submit_order_async` | experimental | save an order a customer sent, priced as any order is, waiting for the seller; returns `SubmittedOrderDTO` |
| `withdraw_order_async` | experimental | the customer takes an order back before the seller confirmed it; the order keeps that the customer ended it |
| `customer_offer_async` | experimental | every product with a price for the customer, with its free stock and the first day more of it can come |
| `price_basket_async` | experimental | the products and quantities priced as the order will be, before anything is saved |
| `submitted_request_async` | experimental | what the customer sent with an order, as they sent it, whatever the seller changed since |
| `partner_orders_async` | experimental | the customer's orders, newest first: what was asked beside what was confirmed, what is owed and by when, and the packing slips of what was sent |
| `last_confirmed_lines_async` | experimental | the goods of the customer's latest confirmed order, to fill in the next one |
| `customer_confirmation_pdf_async` | experimental | the confirmation of the customer's own order as a PDF, with the note they sent in place of the seller's own; refused while the seller has not confirmed the order, or once it is cancelled |
| `customer_packing_list_pdf_async` | experimental | one of the packing slips `partner_orders_async` names, as a PDF; it stays available when the rest of the order is cancelled |
| `add_order_history_async` | experimental | tell the order's history what your module did about it, such as a mail it sent |
| `register_confirmation_block` | experimental | add your module's block at the end of the order confirmation e-mail |
| `register_confirmation_print_block` | experimental | the same at the end of the printed confirmation; an offer, an order not confirmed yet and the packing slip never carry it |

## 5. Scope & limits

- Covered: the DTO/enum surface of `app/core/contracts` (DTOs and enums), plus two enums that live outside `contracts.__all__` but that an out-of-repo module names: `SystemEvent` (the event names it subscribes to — dropping one silences the subscription without an exception) and `LlmCapability` (declared per LLM purpose).
- Public enums deliberately **not** snapshotted: `ManifestCapability` (a vocabulary validated against `manifest.json` at load, never imported by a module), `LlmProvider` / `LlmProtocol` (configured by the operator in the admin UI and stored as strings; no module names them), and every module's own event enum (owned and snapshotted by its module).
- **Event names** — the core table plus every name an in-tree module registers with `register_payload` — are frozen in `backend/app/core/event_names_snapshot.json` by `backend/tests/unit/test_event_names_snapshot.py`: a name may be added, never removed or renamed without a reviewed regeneration (`UPDATE_EVENT_NAMES_SNAPSHOT=1`). A module outside the tree owns the snapshot of its own names.
- Covered by other guards, not by this snapshot: import boundaries (AST lint), ORM leaks in `public_api` (model-leak guard), ORM imports inside `contracts/` (abstraction guard).
- The **module SDK** (`app.core.module_sdk`) is snapshotted in `backend/app/core/module_sdk_snapshot.json` by `app/core/architecture_lint/_module_sdk_snapshot.py`: every exported name, a function's parameters, a class's constructor, bases, methods and properties (with their parameters and abstractness). The diff rejects a removed name, a removed or renamed parameter, a new required parameter, a removed hook, a concrete hook becoming abstract, a new abstract hook, and a changed base class; new names, new optional parameters and new concrete methods pass. Regenerate deliberately with `python manage.py arch lint --update-module-sdk-snapshot` and review the diff. The SDK has no deprecation registry of its own: a removal is a reviewed snapshot diff, made after the window of §2.
- Method **signatures** of `core_api.*` are snapshotted in `backend/app/core/core_api_snapshot.json` by `app/core/architecture_lint/_core_api_snapshot.py`, alongside the DTO snapshot on every architecture lint run. The guard detects removed namespaces/methods, removed/renamed/reordered parameters, optional parameters becoming required, and new required parameters; additive changes pass. It records parameter names, kinds and requiredness, not annotations, defaults' values or runtime semantics. Regenerate deliberately with `python manage.py arch lint --update-core-api-snapshot` and review the diff. Registered method deprecations in `app/core/_core_api_deprecations.py` allow removal; their deadlines and registration are checked by `backend/tests/unit/test_core_api_deprecations.py`. The snapshot is a guard, not a substitute for the window or review (including the experimental exceptions in §4).
- Event payload DTOs exported by `app/core/contracts` are already in `contracts_snapshot.json` (for example `ItemCreatedPayload`); the event registry lives in `app/core/contracts/events/_registry.py`. The experimental class of the `core_api.events` registration/dispatch interface does not weaken those exported DTO contracts.

## 6. Entry vectors: where a module plugs in

A change to Core says where a module from outside would change or extend it (`backend/AGENTS.md` §4,
`frontend/AGENTS.md` §7). An author answering "here" points at one of these before inventing another.
Stability classes are the ones above; a vector is listed with the file that owns it.

| Entry vector | What a module does with it | Owned in |
|---|---|---|
| Module manifest | declares name, version, permissions, capabilities, `requires` and `optional_requires`, module type and category, and whether it has settings (`has_settings_schema`); navigation and slots are declared by the frontend module, not the manifest | `backend/app/core/module_manifest_schema.py`; `docs/MODULE_CAPABILITIES.md` |
| Module APIs | reaches another module's one public door, listed with its stability classes above, rather than importing its models, services or helpers | `backend/app/modules/<module>/<module>_api.py` (`warehouse_api`, `equipment_api`, `maker_api`); `docs/subsystems/CROSS_MODULE_EXTENSION.md` |
| Module lifecycle | runs code at startup, shutdown, install, upgrade and uninstall, and registers the module's services, contributions, routes, interceptors and scheduled tasks | `backend/app/core/_base_module.py` (`BaseModule`) and `backend/app/core/define_module.py` (`define_module`); [MODULES_GUIDE.md](../../MODULES_GUIDE.md), "Creating a New Module" |
| Module routes | serves HTTP endpoints and WebSocket endpoints under `/api/v1/<module>`; a WebSocket handshake runs with the module's identity, exactly as its HTTP routes do, so a module the repository does not ship may name only its own settings, secrets and scheduler tasks, and may claim or emit only its own event namespace (core events stay open to every module). A module the repository ships keeps its reviewed allowances. | `BaseModule.register_routes` / `define_module(router=...)`; `backend/app/core/module_identity.py` (`ModuleIdentityMiddleware`) |
| Public routes and pages | serves a page that opens from a link without an account, and the endpoints it calls, under `/public/<module>/`. The endpoint runs with the module's identity, finds its organization from its token and answers "not found" where the module is off; the request-scope lint takes a declared public router as global by design. The page is declared in `modules/<name>/public.ts` and reaches Core through `@/module-public-sdk`, whose names follow the same rule as `@/module-sdk`'s. `PublicLinks` keeps a link to one record of the module: Core issues, replaces and switches it off and turns a visitor's token into the organization and the record; the visit also signs short-lived addresses for the stored pictures a page lists | `BaseModule.register_public_routes` / `define_module(public_router=...)`; `backend/app/core/public_links.py` (`PublicLinks`, exported by `app.core.module_sdk`); `frontend/src/module-public-sdk.ts`; [FRONTEND_MODULE_GUIDE.md](../FRONTEND_MODULE_GUIDE.md), "A page without an account" |
| Events | subscribes to or emits `<module>.<event>`, with payload DTOs from `app.core.contracts`, and registers the payload model of its own events with `core_api.events.register_payload` | `backend/app/core/public_api/events.py`, `backend/app/core/contracts/events/_registry.py`; [EVENTS.md](EVENTS.md) |
| Interceptors | runs before or after an item, storage-location or category write, inside the write's transaction; a `before_*` hook may amend the data or refuse the write with `InterceptorError` | `backend/app/core/_interceptor_base.py` (`ItemInterceptor`, `StorageInterceptor`, `CategoryInterceptor`, `InterceptorError`) and `backend/app/core/_interceptor_pipeline.py`; declared with `define_module(interceptors=[...])` or the `item_interceptors`, `storage_interceptors` and `category_interceptors` contribution points; [ADR-007](../adr/ADR-007-interceptors-and-eventbus.md) |
| Idempotency keys | lets a write endpoint answer a request sent again under the client's `Idempotency-Key` with its first answer: the endpoint takes `Depends(idempotency)` and runs its body through `once.run(...)` | `backend/app/core/idempotency.py` (`idempotency`, `Idempotency`, exported by `app.core.deps`); the warehouse receiving, picking and packing scans are the module example |
| Scheduled tasks | runs a periodic task under `<module>.<name>` | `backend/app/core/public_api/scheduler.py` (`core_api.scheduler.register_task`); `schedules=[ModuleScheduledTask(...)]` in `define_module` (`backend/app/core/define_module.py`) |
| LLM purposes | declares an AI purpose a feature uses, with its capability, label and owning module, so the settings screen can bind a connection to it | `backend/app/core/public_api/llm.py` (`core_api.llm.register_purpose`); `LlmCapability` in `backend/app/core/contracts/_system_dtos.py` |
| Contributions | supplies a quota provider, an upload-path resolver or the ownership metadata of files under `/uploads/` | `backend/app/core/contributions.py` (`contribution_registry`, `QuotaProvider`, `UploadPathResolver`, `OwnedFileMeta`, all exported by `app.core.module_sdk`); [MODULES_GUIDE.md](../../MODULES_GUIDE.md), "Contribution Points" |
| Scan providers | answers "what is this code?" at a chosen priority | `backend/app/core/scan_registry.py`; [SCAN.md](SCAN.md) |
| Work-item providers | adds tasks to To do and the work board | `backend/app/modules/warehouse/work_item_providers.py` (`warehouse_api.register_work_item_provider`); [CROSS_MODULE_EXTENSION.md](CROSS_MODULE_EXTENSION.md) Pattern 5 |
| Pre-post checks | stops a posting, or parks the document for the module | `backend/app/modules/warehouse/pre_post_checks.py` (`warehouse_api.register_pre_post_check`); [CROSS_MODULE_EXTENSION.md](CROSS_MODULE_EXTENSION.md) Pattern 6 |
| Line remainder owners | keeps the unshipped rest of a module's lines on its own order when a document completes short, instead of a backorder | `backend/app/modules/warehouse/line_remainder_owners.py` (`warehouse_api.register_line_remainder_owner`); [CROSS_MODULE_EXTENSION.md](CROSS_MODULE_EXTENSION.md) Pattern 9 |
| Partner settlement bookers | books a settlement with a partner who sells on commission as the module's own record — the sales module writes an order — around the warehouse's dispatch, and names the currency and last exchange rate its screen shows | `backend/app/modules/warehouse/partner_settlement_bookers.py` (`warehouse_api.register_partner_settlement_booker`, `warehouse_api.register_partner_settlement_terms`) |
| Document filters | narrows the documents list (History) by the module's own line fields, on the server | `backend/app/modules/warehouse/document_filters.py` (`warehouse_api.register_document_filter`); the frontend half is `documentFilterContributors` in `docs/FRONTEND_MODULE_GUIDE.md` |
| Document metadata | keeps a module's fields on a document or line under its own key | `backend/app/modules/warehouse/warehouse_api.py` (`set_module_meta_data_async`); [CROSS_MODULE_EXTENSION.md](CROSS_MODULE_EXTENSION.md) Pattern 4 |
| Document columns and actions | adds columns to the documents list or buttons to a document's action row | `documentColumnContributors` and `documentActionContributors` in `frontend/src/lib/moduleRegistry/moduleInterfaces.ts` |
| Product list columns and filters | adds columns and filter chips to the Core product list | `frontend/src/lib/moduleRegistry/moduleInterfaces.ts` (`columnContributors`, `listFilterContributors`); [FRONTEND_MODULE_GUIDE.md](../FRONTEND_MODULE_GUIDE.md) |
| Frontend module | registers slots, settings sections, the launcher tile, module navigation, launcher hooks, the command-palette search and the queries a write elsewhere leaves out of date (`staleAfter`) | `frontend/src/lib/moduleRegistry/moduleInterfaces.ts` (`FrontendModule`); [FRONTEND_MODULE_GUIDE.md](../FRONTEND_MODULE_GUIDE.md) |
| Lot-trace sources | names the movements it writes in a batch's recall trace — a number and a partner per reference — and by that number in the movement ledger (`reference_label`), and, with `transforms`, makes its reference a hop from the batches it consumed to the batches it made | `backend/app/core/lot_trace.py` (`register_lot_trace_source`, exported by `app.core.module_sdk`); [STOCK.md](STOCK.md), "A batch's trace reads the ledger by source" |
| Work in progress | holds the cost of goods it has taken off the records and not yet finished — a started production run — and registers a reader so Core adds it to the stock value, on the dashboard and on a past date | `backend/app/core/work_in_progress.py` (`register_work_in_progress_provider`, exported by `app.core.module_sdk`); [VALUATION.md](VALUATION.md) |
| Held-back locations | sets apart the places goods wait in rather than live in — a receiving area, a quarantine location, and everything inside each — with a short reason code (`receiving`, `quarantine`) the caller turns into a sentence; the location list leaves them out on request (`exclude_held_back`, asked by the Add stock sheet and the production output picker), and a production run refuses one as the place for what it makes | `backend/app/core/held_back_locations.py` (`register_held_back_locations`, exported by `app.core.module_sdk`; read through `core_api.locations.held_back_async`); the warehouse registers its receiving area and quarantine location |
| Away goods | tells a count of a location which of the records' goods are rightly not there: picked for a document or out with someone (added to a count that comes up short), or only held by a document (asked about before anything is posted) | `backend/app/core/away_stock.py` (`register_away_goods`, `AwayGoods`, `away_goods_async`, exported by `app.core.module_sdk`); the warehouse registers its picks and reservations, equipment its open assignments |
| Product merge | settles its own rows when two products become one, before Core points every reference to the merged product at the kept one: renames what it keeps outside a foreign key, joins rows that Core would drop as repeated, or refuses the merge | `backend/app/core/product_merge.py` (`register_product_merge`, `ProductMerge`, exported by `app.core.module_sdk`); production registers its recipes and runs, the warehouse its home shelves, purchasing its low-stock rules; [STOCK.md](STOCK.md) |
| Frontend slots | renders a component inside a Core screen | `frontend/src/lib/moduleRegistry/slotProps.ts`; `docs/FRONTEND_MODULE_GUIDE.md` "UI Slots" |
| Room for notifications | keeps a phone's notifications above a bar the module draws itself: the element carries `data-keep-clear` | `frontend/src/hooks/useToastPlacement.ts`; [FRONTEND_MODULE_GUIDE.md](../FRONTEND_MODULE_GUIDE.md), "A bar of your own on a phone" |
| Label pools and print templates | reads and issues label codes; supplies the label image renderers and document templates | `backend/app/core/public_api/labels.py`, `backend/app/core/label_rendering.py`, `backend/app/core/public_api/templates.py`; the renderer registration (`register_label_renderers`) is in-tree only, as for export enrichers |
| API key scopes and permissions | declares a permission in its manifest, guards its endpoints with it (`require_permission`), and registers a key scope bound to it with `register_api_key_scope`; a key can then be issued with that permission, or confined to that scope and reach those endpoints only | `backend/app/core/api_key_auth.py`, exported by `app.core.module_sdk`; the printing module's `printing` scope is the example |
| Export enrichers | adds a module's own columns to the XLSX export of Core rows | `backend/app/core/export_enrichers.py` (`register_export_enricher`); in-tree modules import it from Core directly, and `app.core.module_sdk` does not re-export it, so a module installed from outside has no door to it |
| Move contributors | brings a module's part of a move from another program — Grocy's shopping lists from its database file — after Core has filed the products and stock, given the file's rows and the products and units Core matched; names the kind of record it takes over, so the summary stops counting it as staying behind unless that part fails | `backend/app/core/move_contributors.py` (`register_move_contributor`, `MoveContributor` and `MoveMatches`, with the Grocy file's rows as `GrocyFile`, all exported by `app.core.module_sdk`); the shopping lists module registers for `grocy` |
| Record placement | lets a module say where its records stand while they are away from their home location | `backend/app/core/module_ownership.py` (`register_record_placement`); in-tree only, as for export enrichers |
| Template ranking | orders product templates by a module's usage ranking | `backend/app/core/template_ranking.py` (`register_template_ranker`); in-tree only, as for export enrichers |
| Supplier prices | supplies organization-scoped supplier prices to cost estimates | `backend/app/core/cost_estimates.py` (`register_supplier_price_provider`); in-tree only, as for export enrichers |
| Typed prices | supplies organization-scoped, per-product prices typed by hand to cost estimates, asked after the supplier quotes | `backend/app/core/cost_estimates.py` (`register_typed_price_provider`); in-tree only, as for export enrichers |
| Period guard | supplies the closed-period check that Core's stock-changing paths call | `backend/app/core/period_guard.py` (`register_period_guard`); in-tree only, as for export enrichers |
| Product profiles | bundles modules and seed data for a kind of organization | `backend/app/core/product_profiles.py` |
| `core_api` and its queries | reads and writes Core data through the facade; read models in `core_api.queries` | `backend/app/core/public_api/`, `backend/app/core/public_api/queries.py`; [CORE_API.md](CORE_API.md) |
| Putaway criteria | turns down shelves an operator's putaway rule would send a receipt line to (a cold-chain or hazmat check); the ranking walks the rest by capacity, in the plan and the booking alike | `backend/app/modules/warehouse/putaway_criteria.py` (`warehouse_api.register_putaway_criterion`); [CROSS_MODULE_EXTENSION.md](CROSS_MODULE_EXTENSION.md) Pattern 8 |
| Pick order strategies | orders the lines a picker walks through; the organization chooses the strategy in warehouse settings | `backend/app/modules/warehouse/pick_order_strategies.py` (`warehouse_api.register_pick_order_strategy`) |
| Production events | hears a batch start, a portion added and a batch finish — what went in, what came out and the loss, as strings — from `maker.batch_started`, `maker.portion_added` and `maker.batch_finished`; reading is all an add-on does, stock posting, costing and batch numbering stay production's | `backend/app/modules/maker/batch_events.py`, payloads `BatchStartedPayload`, `BatchPortionAddedPayload`, `BatchFinishedPayload` in `app.core.contracts`; [EVENTS.md](EVENTS.md) |
| Goods on their way | reads what open runs will make, by product and day, and the open lines of confirmed purchase orders, and hears them change: a run moved, resized, cancelled or finished (short when `came_out` is under `planned_qty`), a purchase order cancelled, completed or received short | `maker_api.planned_output_by_day_async`, `batch_outputs_async`, `maker.batch_moved`, `maker.batch_cancelled`, `maker.batch_finished`; `purchase_orders_api.open_supply_async`, `line_supply_async`, `purchase_order.cancelled`, `purchase_order.completed`, `purchase_order.received_short`; `IncomingSupplyDTO` and the payloads in `app.core.contracts` |
| Production fields | keeps its own fields on a recipe, a recipe line and a batch under its own key of the record's `meta_data`, without production gaining a table per module; the REST reads of the three return `meta_data` | `backend/app/modules/maker/module_data.py` (`maker_api.set_module_data_async`, `get_module_data_async`); [CROSS_MODULE_EXTENSION.md](CROSS_MODULE_EXTENSION.md) Pattern 4 |
| Label rules | supplies, for the products it knows, the order of the ingredient list, statements added after it and ingredients left out, asked while the module is on for the organization | `backend/app/modules/maker/label_rules.py` (`maker_api.register_label_rules`, `LabelRulesDTO` in `app.core.contracts`) |
| Coming demand | tells production what the module expects to be asked for on coming days, before any order says so; asked while the module is on for the organization, and the planning screen lists the products that have a recipe | `backend/app/modules/maker/demand.py` (`maker_api.register_demand_provider`, `DemandDTO` in `app.core.contracts`); the sales module's standing orders register it |
| Recipe and batch creation | creates a recipe with its lines, and a batch sized from a base ingredient, under the checks the production screens run | `backend/app/modules/maker/maker_api.py` (`create_recipe_async`, `create_batch_async`; `RecipeInputDTO`, `BatchInputDTO` in `app.core.contracts`) |
| Production slots | draws a panel on the recipe page (`maker_recipe_extra`) or a section on the batch page (`maker_batch_extra`) | `frontend/src/lib/moduleRegistry/slotProps.ts`; [FRONTEND_MODULE_GUIDE.md](../FRONTEND_MODULE_GUIDE.md); the worked example is `examples/cured_meats` |

A new vector is added to this table in the same change that creates it.

### Decisions: shared administration behaviour has no entry vector, on purpose

The answers below were asked of changes to account identity, mail routing, the
language preference and the refusal catalogue. Each is "nowhere, on purpose"
unless it names a seam that already exists; none of them calls for a new hook.

| Behaviour | Decision | Invariant, or the existing seam |
|---|---|---|
| Account identity (sign-in, password reset, who a session belongs to) | Nowhere, on purpose | Only Core's auth services establish who a person is and which organization they belong to. A module receives the result as `UserContextDTO`; it never mints or checks a credential. |
| Mail routing and SMTP authentication | Nowhere, on purpose | One resolver (`_resolve_smtp_config` in `backend/app/services/email_service.py`) picks the server: the organization's own settings, else the installation's. A server the organization names brings its own login or none, so the installation's credentials are never offered to a host an administrator typed; the stored password is encrypted at rest; a demo ignores the organization's server. A module that needs to reach a person addresses the person (`core_api.notifications`), not a mail server. |
| The language preference and the language selector | Nowhere, on purpose | The set of languages is the build's (`frontend/src/i18n/languages.ts`, the list `LanguageSelector` shows), and the preference is the user's. A module adds words in the languages that exist (its own `i18n/<lang>.json`, see below), never a language. |
| The organization's name at onboarding | An existing seam | `core_api.organizations.apply_onboarding_profile_async` takes an optional `organization_name`. The addition is backward compatible: the parameter is optional and appears in `backend/app/core/core_api_snapshot.json` as not required. Covered by the service test (`test_onboarding_profile.py`, a founder's name replaces the default) and the endpoint test (`test_onboarding_setup_access.py`, the name is trimmed); a caller that omits the argument keeps the default name. |
| Translated refusals: `CodedRejectionError` and the catalogue | Nowhere, on purpose, for rendering | Two Core invariants. A refusal is rendered in the request's language by Core's exception handlers (`backend/app/main.py`) from a catalogue key; a module does not render its own. A diagnostic about cryptography — an `UndecryptableSecretError`, a key that no longer opens a secret — is for the operator's log and the `secrets` CLI and never becomes a sentence for a reader: such an error is not reader-facing, and the callers that tell a reader to re-enter a secret say so with a catalogue key of their own. A machine `code` on a `CodedRejectionError` is a client contract, so a module cannot rename or reuse one of Core's. |
| Module-owned refusal messages | An existing seam | The module's `backend/i18n/<lang>.json` (keys at the top level) answers through `get_module_error_message`, which `app.core.module_sdk` exports; English is the catalogue a module must ship and answers for any language or key the module lacks. A module's own refusals use it; nothing new is added for them. |

### Decisions: a count that opens a list is the count of that list

A number on a launcher tile, an overview card, a To do row or a statistics tile that opens a list
counts the rows of that list, in the list's own unit or with the unit said on both sides.
`backend/tests/integration/test_a_count_agrees_with_the_screen_it_opens.py` holds each pair on an
organization seeded the way the demo seeds one.

| Behaviour | Decision | Invariant, or the existing seam |
|---|---|---|
| Inventory's "needs attention" number (`GET /items/attention-counts`, `records`), which the launcher tile, the overview card and the statistics tile read | Nowhere, on purpose | The number is the item list's own `needs_attention` filter, counted, so the three surfaces and the list they open cannot part. Why a record needs attention is Core's rule: it has expired, it expires inside the window, or its product is at or under its minimum. A module that added a reason to the count alone would split the number from its list again. A module with a reason of its own shows it on its own surfaces: its launcher tile (`useStatusBadge` on its `FrontendModule`), its own screen, or a filter chip on the product list (`listFilterContributors`) that narrows the list to its own products. |
| The attention card (`AttentionCard`, with its row type `AttentionItem`) | An existing seam | `@/module-sdk` exports both, so any module, one installed from outside included, renders the card at the top of its own overview. The card takes its rows, heading, summary and links as props, so each screen tells its own story with it; inventory and equipment both do, through the same export. No module adds rows to another module's card, on purpose: each card's heading counts the list its link opens, for the reason in the row above. |
