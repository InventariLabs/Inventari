# Maker Module — universal "own production" engine

**Status:** Official module (`module_type: official` in its manifest).
**Dependency direction:** `maker` consumes other modules' public APIs (`recipes_api`), never the reverse.

The module describes **making**: the moment ingredients become a new product.
One model covers three user profiles — the home producer ("how much did I
save?"), the DTC craftsperson ("what is the margin?"), the micro-business ("do
I have the ingredients?").

> **Terminology** — a maker recipe (`maker:`) is not a culinary recipe
> (`recipes:`). A maker recipe describes a production batch (composition +
> yield + costs + steps); a culinary recipe has servings and picking. The
> module's i18n namespace is `maker:`.

## Tables

| Table | Role |
|---|---|
| `maker_recipes` | Production recipe for a product template. Several variants per product, **at most 1 default** (partial unique index). `source_recipe_id` = bare UUID with no FK — a soft stamp from a culinary recipe. `estimate_method` = how its last run from ingredients estimated the output (`WEIGHT`/`LIMITING`), the next one's default. `consumption_rule` = what closing a run with another quantity of an ingredient than the run takes does (`ALLOW`, `WARN` — the default —, `BLOCK`; see *What a run really used*). |
| `maker_bom_lines` | BoM line: ingredient units per batch (`qty_per_batch`), `uom_id`, `yield_loss_pct`, `make_fresh` (an ingredient with a recipe is made through it every time instead of taken from stock first). The line's unit is its `uom_id`, or the catalogue unit its free text names (a line written before units kept its symbol): a save refuses a line whose unit cannot be converted to the ingredient's stock unit, naming both, and a run refuses a line stored before that check — the composition tab marks it as a unit mismatch until one is set. Unique `(recipe_id, child_template_id)`. `parent_template_id` denormalises `recipe.output_template_id` (the invariant is enforced on every write). |
| `maker_recipe_cost_lines` | Fixed batch costs (labour, packaging, overhead). |
| `maker_ingredient_prices` | A price typed once on a product, org-scoped: the last answer a cost estimate asks, after the layers and supplier quotes. One row per product, shared by every formula that uses it. |
| `maker_production_orders` | Production order: DRAFT → COMPLETED / CANCELLED, DRAFT → IN_PROGRESS → COMPLETED / CANCELLED for a run started and finished apart, and COMPLETED → REVERSED when a finished run is taken back. Holds a snapshot of the financial result; for a started run also `started_on` / `started_at`, `material_cost` (what the start took — the run's work in progress) and `steps` (the formula's process steps copied at the start; a ticked one keeps `done_on` and, when given, `done_time` and `weight_g`). A run from ingredients keeps `estimate_method`, `batches_put_in`, `estimate_yield_qty` (the formula's batch yield when it was estimated) and `ingredient_inputs` (what went in, per formula line); all four NULL on a run planned by its output. `output_layer_id` names the cost layer the run's output opened, so undoing the run takes the goods off the books at what the run put in rather than at the product's oldest layer; NULL on a run filled in portions (each portion keeps its own layer). |
| `maker_production_portions` | One portion of an in-progress run's output: quantity, day, batch, the record it opened and the unit cost it was booked at. The closing quantity of `finish` is a portion too. |
| `maker_production_order_lines` | Per-ingredient consumption audit recorded on completion: what the run took (`consumed_qty`, what was really used where the closing said so) beside the formula's standard for the planned run (`estimated_qty`). An ingredient changed at the closing is one line. |
| `maker_module_settings` | The `*_module_settings` pattern (org_id PK, typed columns), including `labor_hourly_rate` — what an hour of the organization's own work costs. |
| `maker_label_facts` | What a product's label says of it, one row per organization and product: `label_name` (the name it goes under in an ingredient list), `allergens` (the EU keys a person confirmed; NULL until someone checked, which is not the same as an empty list) and `may_contain`. A made product's list is computed from these facts on its ingredients. |
| `maker_production_attachments` | Photos and files filed under a run; the files live under the organization's `maker/` storage folder and `/uploads/` serves them through `ProductionAttachmentResolver`. |

## Batch math

```
batches = planned_qty / recipe.batch_yield_qty
effective_qty(line) = batches * qty_per_batch * (1 + yield_loss_pct / 100)
```

- **Leaf** — an ingredient with no default recipe → drawn from the stock
  records across every location (`core_api.stock.take_from_the_records_async`);
  under `availability_check_scope=PER_LOCATION` only from the run's output
  location, the set the availability check judged.
- **Sub-assembly** — an ingredient with a default recipe → what its own stock
  covers is taken from the shelf first and only the rest is exploded
  recursively, depth-limited (`_MAX_DEPTH = 10`). `stock_first.StockPool` is
  the one answer to "how much of this intermediate can a run take": the
  explosion asks it line by line, and availability (`max_batches` is searched
  for, since the need is no longer proportional to the batches), the preview
  and cost breakdown, the shortage list and purchase/shopping-list needs, the
  recipe tree (`stock_on_hand` per sub-assembly line) and completion all
  explode through it, under the scope the availability check resolves. The pool
  is spent as it is asked, so two lines naming one intermediate do not count the
  same stock twice. A line with `make_fresh` never asks it. The catalogue's
  per-batch formula cost (`cost_rollup`) still explodes whole: it prices the
  formula, not the shelf.
- **Whole pieces** — an ingredient whose stock unit steps in whole units
  (pieces, packs) is rounded up over everything one run takes of it
  (`bom_service.whole_pieces`): the preview and `/maker/breakdown`, the
  availability and shortage checks, the list of needs, the shelf plan and the
  draw agree. The catalogue's formula cost counts the share used. A product
  counted so is not planned as a fraction: create, preview and a resize refuse
  it (`uom_quantity_requires_whole_number`).
- A run planned by its output (the rest of this list) is sized by
  `planned_qty`; a run started from what went in is described under *A run
  from its ingredients*.
- `complete` requires `actual_qty > 0`; consumption is against **planned**,
  output against **actual**; `actual > planned` is possible only with
  `allow_overproduction=true` (sets the `overproduced` flag); `actual < planned`
  produces `scrap_qty` and raises the unit cost — and consumes the full
  planned ingredients unless the closing says what each really used (*What a
  run really used*).
- Consumption is exploded **at completion**, not frozen when the order is
  created — editing a formula while an order is open changes what that order
  will take (the recipe journal records every such edit). The draft screen
  says the same: its planned-consumption section notes the quantities are
  read from the formula when the run closes. A draft keeps the output it was
  planned at when the recipe's yield or expected loss changes; only the
  ingredients it takes follow the formula, and the confirmation of such an
  edit says so.
- Cycles are detected by `template_id` (ValueError, 400).

## A run from its ingredients

A run may state what went into it instead of what should come out
(`from_ingredients` on create, `/orders/made` and `/orders/preview`:
`{method, ingredients: [{template_id, qty, uom_id}]}`, `planned_qty` left
out). Every line of the formula is stated exactly once, `0` for one left out;
a quantity may be written in any unit that converts to the line's — a unit of
the same category, or of another one through what one stock unit of the product
weighs (`labelling.Units`). A unit nothing converts is refused with the
ingredient named.

A quantity finer than the product's stock unit takes (half an onion counted in
whole ones) is refused too, since the run could not take it.

`planned_qty` is the **estimate** (`ingredient_run.estimate`):
`batch_yield_qty × batches_put_in`, on the output unit's step (the nearest one,
at least one).

- `WEIGHT` — the weight put in over the weight one batch takes (each line
  weighed with its yield loss, as the label weighs it). A line nothing weighs
  (garlic counted in pieces, a casing by the metre) is left out of both weights,
  as the recipe's own figure leaves it out, and named in `unweighed`; so is a
  class line filled with a product nothing weighs. The estimate is refused when
  no line can be weighed, and when a line cannot and neither can the output: a
  counted recipe's yield is stated, not read off what its batch weighs.
- `LIMITING` — the line with the fewest batches' worth, put in over taken per
  batch; a line put in as `0` is left out of the count.

The stated quantities are kept on the order with the formula's batch quantity
beside each, and **they are what the run consumes** — at completion or start,
not a fresh expansion of the formula. A made ingredient is still taken from its
stock first and the rest made through its recipe. Every reader of a run's needs
reads them the same way, as a formula of its own
(`ingredient_run.entered_formula`, whose yield is the planned quantity):
shortage checks and signals, the plan's coverage and needs, the batch plan
(`order_id` on `GET /production/ingredient-batches`; a run not yet saved reads
`ingredient_batches` off its preview), the cost breakdown (`order_id`) and the
preview. Each order line keeps `estimated_qty` = the formula's batch quantity
× the batches the run was planned at (for a run from ingredients,
`planned_qty / estimate_yield_qty`), so the quantity effect is the difference
between what went in and what was planned. An ingredient put in as `0` is a
line that consumes nothing beside its standard; the batch record and the
unpriced counts leave it out.

### Classes

A line may stand for a class (`group_name` on the line, "Meat class I"): any
product fills it at the run. An ingredient stated with `fills` names the line
it fills, and `template_id` is then the product that went in — any product but
the output and another line's own, refused when its stock unit cannot take the
line's quantity (it is counted among `mismatched`). The estimate and the closed
run read `class_split`: each class's share of the classes' weight in the recipe
beside its share in what went in, and the product that filled it. It is a hint,
never a refusal. A line with no class takes no other product (400
`production_estimate_not_a_group`). Each estimate line says what one of its
unit weighs (`grams_per_unit`), the finest quantity the run can take of it
(`qty_step`: its own unit's step, or its stock unit's when that is coarser —
whole grams for salt kept in kilograms) and, per unit it may be written in,
how many of its own unit one is (`unit_options[].factor`), so the form scales a
run from the meat on the scale without asking: every line the person has not
typed follows the classes' total weight (or the heaviest line in a recipe
without classes) in proportion, rounded up to its step.

### The expected processing loss

A recipe may state `expected_loss_pct` — what a batch loses in curing, smoking
or cooking, from 0 to below 100. Stated, it sets `batch_yield_qty` from what a
batch weighs (`processing_loss.batch_weight`: every line in grams with its
yield loss): `weight × (1 − loss) / weight of one output unit`, kept in step
when a line is added, changed or removed. A line nothing weighs — a casing by
the metre, a jar by the piece — is no mass the batch loses: it is left out of
the weight, and the recipe read names it in `loss_leaves_out`. A recipe none of
whose lines can be weighed refuses a loss (`recipe_loss_unweighed`, naming
them; `recipe_loss_output_unweighed` for an output with no weight). A recipe
whose yield nobody stated refuses a line nothing weighs while another line can
be weighed (`recipe_yield_unknown`, naming it): the figure counted from the
others would leave that ingredient out of what a run plans, so how much a batch
makes is asked instead. Stating the recipe's yield or its loss lets such a line
stay, and so does an output counted in pieces: no weight of its ingredients
says how many pieces a batch makes. An edit that moves no quantity, unit or
yield loss — a class, a freshness flag, a note — does not recount the yield or
ask for one. A yield stated
outright — "Use the average" of the recipe's runs among them — moves the loss
to what that yield implies. The recipe read says `batch_weight_g` and
`implied_loss_pct`.

A closed run snapshots `weight_in_g` (what its lines consumed) and
`weight_out_g` (what came out), and `expected_loss_pct` — the recipe's stated
loss, else the one its yield implies. The order reads `processing_loss`:
`lost_g`, `percent`, `expected_percent` and `expected`, true while the loss is
at most five points above the expected one. A line nothing weighs is left out
of `weight_in_g` as it is from the recipe's; a run none of whose ingredients can
be weighed, or whose output cannot, has none.

The estimate is not a target: completion and finish ignore
`allow_overproduction`, a run never reads `overproduced`, `scrap_qty` is the
shortfall only, and portions of a started run may pass the estimate (each takes
no more of the material cost than is left). `planned_qty` of a draft cannot be
edited. The closed run reads `from_ingredients.batch_yield_qty` (actual per
batch put in) beside `recipe_yield_qty`, and `loss_percent` / `loss_cost`
(negative when more came out). The loss is read against `batches` x
`recipe_yield_qty`, not against `planned_qty`, which is that figure on the
output's step: 9.45 jars are estimated as 9, and 9 made is a loss of 4.8%. An
order says `planned_is_estimate` on the list and on its own page.

| Endpoint | Description |
|---|---|
| `POST /production/orders/estimate` | `{output_template_id, recipe_id?, method?, ingredients?}`, read-only. Without `ingredients`: one batch. The method defaults to the recipe's, else `WEIGHT`. Answers the formula's lines (with the units each may be written in), `planned_qty`, how it was reached, or `problem` (`weight`, `unit`, `nothing`) with the ingredients behind it. |
| `GET /recipes/{id}/yields` | The last ten completed runs from ingredients: day, what went in, what came out, the yield per batch, and their mean. Runs planned by output are not counted: they consume the formula's own quantities. The recipe takes the mean through `PATCH /recipes/{id}` `batch_yield_qty`, which is journalled. |

## What a run really used

Every door that closes a run — `complete`, `/orders/made` and `finish` —
takes `used: [{template_id, qty}]`, in each ingredient's stock unit: what an
ingredient really used where that differs from what the run takes. The closing
dialogs list every ingredient of the run filled in with that quantity (the
batch plan's need; at a finish, what the start took, from the run's lines) and
send only the lines the person changed (`used_ingredients`). Quantities are
compared at four places, the precision a line keeps, so the form's own figure
sent back is no difference; an ingredient the run does not take is refused by
name (`production_used_not_in_run`).

- **Complete and made** — the flat list is exploded as before, then each
  changed ingredient's lines keep their places, the quantity stated shared
  between them as they took it (or as the formula takes it when nothing was
  put in), their standards kept. That quantity is checked against the shelf
  (a shortage is the usual 422 list; a run recorded as made records the rest
  as its shortfall), drawn, costed, and is what the chosen batches must add
  up to. An intermediate stated that way is drawn from its own stock, not
  made. A run from ingredients moves each stated line by its share of the
  difference, in its own unit, and estimates its batches again by its method
  (`ingredient_run.restate`), so its yield and loss — and the recent yields
  its BOM averages — are read against what really went in; `planned_qty`
  stays the estimate it was planned with.
- **Finish** — the start took what the run takes. An ingredient used beyond
  that is drawn now from the scope the start drew on. One used less comes off
  the line's `shortfall_qty` first, which never left the records; the rest is
  put back on the records the run took it from, the latest draw first, at
  what it cost when it was taken (`production_reversal.give_back`, history
  reason `production_run_unused`). The lines keep their places, each at its share of
  what was used, and the run's `material_cost` follows. A portion is not a
  closing: the run's use is stated once, at its finish. When the run then
  costs less than its portions were booked at, their cost layers give up the
  difference, spread by what each was booked at
  (`add_value_to_layer_async` with a negative amount), and
  the closing quantity comes out at a stated zero: the output on the shelf is
  worth what the run cost. What units sold or used before the finish took
  above that stays on the run as a negative `unshelved_cost`.
- **A run that cost nothing** — every door states the run's cost when each
  ingredient it consumed carried a price, a zero included: a run that used
  none of them puts its output on at a stated zero, never at the rate of the
  product's older stock, which Core gives a layer nobody named a price for.
  An ingredient the ledger could not price leaves the cost unstated.
- **The rule** — the recipe's `consumption_rule` decides on a difference:
  `ALLOW` takes it; `WARN` refuses it (`production_used_differs`, every line
  as "name taken → used unit (±change)") until the request carries
  `confirm_difference: true`, which the dialog sends once the person ticked
  the list it showed before the click; `BLOCK` refuses it naming the lines
  (`production_used_refused`) whatever the confirmation — the run then takes
  the formula, as before. The order read and the preview carry the rule
  (`consumption_rule`), and changing it is journalled on the recipe.
- **Undoing** — `reverse` and a cancelled run's way back read the run's draws
  net of what a finish put back (`production_reversal.still_out`, matched by
  product, shelf, batch and owner), so each ingredient returns what the run
  really took. The batch record of a completed run reads the same net draws;
  a run taken back reads its draws as they were made.

## Which calendar the figures are cut on

`monthly_result` buckets a completed run by the organization's month, and its
window (six months by default) opens at local midnight on the first day of its
earliest month —
`core_api.organizations.today_async` / `.timezone_async`, never the server's
`date.today()`. So does a run's own day: completing a run with no production
date asks the period guard about the organization's today and stamps the run
with that same day. The run number comes from the document numbering
register (`PR` type, shape `PR/{YEAR}/…` unless the organization changed it),
which takes the year of an undated document — a run is one — from the same
clock. `completed_at` itself stays a UTC instant; the clock decides how it is
read, not how it is stored. See TECHNICAL_DECISIONS.md §19.

## HTTP API (`/api/v1/maker/*` — gated by `require_module('maker')`)

### Recipes and catalogue

| Endpoint | Description |
|---|---|
| `GET /recipes` | Card catalogue (search/sort/pagination; `output_template_id=` narrows to one product's recipes). `unit_cost` = the rate the most recent COMPLETED order of that recipe closed at (six places; total / actual for a legacy run without one), with `uncosted_ingredients`; a recipe never run carries `estimated_unit_cost` instead; also `stock_qty`, `last_produced_at`, `ingredient_count`, `result`. |
| `GET /recipes/{id}` | Detail: lines (each carrying its product's `typed_unit_price`, and `typed_unit_price_in_use` — whether the estimate actually reached that fallback, since the layers and a supplier quote answer first) + fixed costs + `labour_cost` (the steps' time at the hourly rate) + `estimated_unit_cost` (materials from the shared Core estimate — layer-average rate, then a supplier offer, then the typed price — plus fixed costs and labour, per unit at the yield a run plans — the batch's yield on the quantity column's three places — so the cost tab, the recipe card and a new-batch sheet quote one figure) + `source_recipe_id`/`source_snapshot_at`. |
| `POST /recipes` | Create (a template's first recipe becomes the default automatically). `source_recipe_id` stamps `source_snapshot_at`. |
| `POST /recipes/from-recipe` | **The recipes→maker bridge**: snapshots a culinary recipe into a maker recipe plus BoM lines built from ingredients that carry a `template_id` (free-text ingredients stay on it as missing ingredients). Idempotent per (output_template_id, source_recipe_id). With a `run`, the recipe, the products typed as new (`new_output`, `new_product`; `items:write`), the `missing_answers` and the draft run are saved together or not at all: a recipe with missing ingredients returns 422 `missing_ingredients` with those left until `confirm_missing` is sent, and a shortage is refused as for `POST /production/orders`. A culinary recipe that does not exist in the organization returns a plain 404. |
| `PATCH/DELETE /recipes/{id}` | Update / delete (deleting the default promotes the oldest remaining recipe; a recipe that a production order references cannot be deleted, 409). |
| `POST /recipes/{id}/bom-lines` | Add an ingredient to that recipe (the parent comes from the recipe; a duplicate returns 409, a self-reference 400). |
| `PATCH/DELETE /recipes/{id}/bom-lines[/{line_id}]` | Edit a line in place (qty/uom/yield_loss/notes) / remove it. |
| `POST/PATCH/DELETE /recipes/{id}/cost-lines[/{line_id}]` | Fixed costs. |
| `PUT /recipes/ingredient-prices/{template_id}` | Type (or clear, with `unit_price: null`) a product's per-unit price. `maker:manage`: it is an input to the formula's costing, like the formula itself. |
| `POST /recipes/{id}/shortages/purchase-order` | Raise a draft purchase order for one batch's missing ingredients, one line per short ingredient at its typed price. What an open order (DRAFT, PENDING_APPROVAL, CONFIRMED) already expects comes off the shortfall, so a second click does not order the same shortage twice; `already_ordered_count` says how many ingredients it covered. `purchase_orders` must be on; needs `purchase_orders:write`; returns no order when the batch is covered or already on order. |
| `GET /recipes/{id}/availability?batches=&location_id=` | Per-ingredient {needed, available, shortage, uom, convertible} plus `max_batches`. Honours `availability_check_scope` (GLOBAL/PER_LOCATION); `location_id` overrides it. |

### BoM (legacy adapters and reverse lookup)

| Endpoint | Description |
|---|---|
| `GET /bom/summary?template_ids=` | Batched: has-BoM + line_count + `default_recipe_id` (badges on product lists). |
| `GET /bom/template-ids` | Every template in the organization that has at least one BoM line — feeds the "BOM" filter on the virtualised product list, which cannot decide row by row from data it has not fetched. |
| `GET /bom/where-used?template_id=` | The reverse edge — recipes that use a template (JOIN lines→recipes, direct use only, org-scoped, cycles have no effect). |
| `GET /bom/{template_id}` | Lines of one recipe of the product: `recipe_id=`, else the default recipe (adapter). |
| `GET /bom/{template_id}/cost-estimate` | Cost of one unit by the default recipe (shared Core estimated stock-unit costs); `qty=` and `recipe_id=` ask for a batch or a variant. |
| `GET /bom/tree/{template_id}` | Recursive tree (BomTreeEditor): the root is `recipe_id=` (a variant's page passes its own), else the default recipe; each sub-assembly below is its default recipe, as a run explodes it. |
| `POST /bom/{line_id}/move` / `DELETE /bom/{line_id}` | Move a line under a different parent / delete a line. |

`POST /bom` and `DELETE /bom/parent/{template_id}` were removed: they addressed
a *product* and always landed on its default recipe, so with two recipes per
product the write went somewhere other than where the operator was looking.
Line writes go through `POST /recipes/{id}/bom-lines`, and the `/maker/bom`
screen is gone (the route redirects to the catalogue).

### What a new formula costs on day one

A product made an hour ago has no cost layer and no supplier quote, so every
ingredient of a new formula used to price at zero and the formula's margin
said nothing. Three inputs now close that gap, and the estimate policy keeps
one order: **cost layers** (what the stock actually cost), then a **supplier
quote** (a live offer, registered by the purchase-orders module through
`register_supplier_price_provider`), then the **last purchase** (what a
product with none left was last bought for; goods a run made or put back and
unpriced arrivals do not count), then the **typed price** — one per
product per organization in `maker_ingredient_prices`, written from the
formula's ingredient card or bought through the shortage notice. A typed
price is a fallback, never an override: a product with stock or a quote is
costed by what the records say.

Labour is the formula's own: each process step carries an optional duration,
and the batch's labour is the sum of those minutes at
`maker_module_settings.labor_hourly_rate`. The recipe detail, the catalogue,
the production preview and a completed run all use the same helper, so the
computed labour line on the cost tab and the run's actual cost agree.

A step's `minutes` is work; its `wait_minutes` is waiting — curing, drying,
proving, maturing — which is kept on the step and copied to a started run's
steps, but never costed: ten days of curing at 30 an hour is not labour.

A formula's `process_steps` are objects (`{text, minutes, wait_minutes}`).
Steps saved before the duration existed are migrated when the module upgrades
— a bare sentence becomes `{text, minutes: null}`, and blank sentences are
dropped as
the write path drops them — while the reader also normalises an old-shaped
row, so a process still writing the old shape during a deploy cannot make a
formula unreadable.

### Estimate against actual

Completion reads the formula's answer before anything leaves the shelf — the
shared estimate over the same exploded list, at the planned run's standard
quantity, so a plan is not rewritten by the quantity that happened to come
out — and keeps it on the order (`estimated_total_cost`) and per line
(`estimated_qty`, `estimated_unit_cost_snapshot`). The page shows the two
totals side by side, and splits each ingredient's difference into a **price**
component (`(actual rate − estimated rate) × consumed qty`) and a
**quantity** component (`(consumed qty − standard qty) × estimated rate`).
The identity is exact: estimated material + price effect + quantity effect
equals the actual material cost.

### Production orders

| Endpoint | Description |
|---|---|
| `GET /production/orders` | List (status/output/date-range filters, sort, pagination). Each DRAFT row carries `shortage_count`: how many ingredients the planned consumption cannot cover, counted the way completion refuses — the shared `_shortages_from_needs` verdict at the order's own output location, unmeasurable ingredients included. `null` past the draft, and `null` for a draft without a recipe (nothing to forecast from) — null is "no answer", not a clean zero. Deliberately **not** a filter dimension: the count is computed after the page is cut, so filtering on it would break skip/total semantics; moving it into the query layer is a separate, conscious decision. |
| `POST /production/orders` | DRAFT. Takes a `recipe_id`, or looks up the default by `output_template_id` (no recipe → 400). Honours `create_on_shortage_strategy`: ALLOW / WARN (422 plus the shortage list; re-POST with `confirm_shortage=true`) / BLOCK (422, no DRAFT created — `confirm_shortage` does not lift it). |
| `POST /production/orders/made` | Record a run that already happened: created and completed in one step (`planned_qty` is what came out). Needs `items:write`. An ingredient the records hold too little of does not refuse the run: what they hold is consumed, the rest becomes the line's `shortfall_qty`, and the ingredient shows up as a count in To do (with `stock_takes` enabled). The shortage strategy is not asked. 422 `insufficient_stock` only for a line whose unit cannot be compared with its stock, 422 `empty_bom` for a recipe with no ingredients. |
| `POST /production/orders/started` | Create a run and start it in one step (`production_date` is the day the ingredients were taken; no planned day is kept). Takes `ingredient_lots`, and `used` for what was really put in, under the recipe's rule. As `/orders/made`, the shortage strategy is not asked: what the records lack becomes the line's `shortfall_qty`, and only an unmeasurable line (422 `insufficient_stock`) or a recipe with no ingredients (422 `empty_bom`) refuses, leaving no draft. Needs `items:write`. |
| `POST /production/orders/preview` | Cost dry-run, no stock mutation. |
| `POST /production/orders/shortages/shopping-list` | Puts what a planned run lacks on the active shopping list (needs `shopping_lists:write`); an ingredient already on the list is not added twice. |
| `GET/PATCH /production/orders/{id}` | Detail (with the result snapshot) / update a DRAFT's plan (`planned_qty`, or `from_ingredients` to size it again from what is put in; `production_date`), or the `notes` of a run at any stage — writable while it runs and after it closes, journalled with both sides, moving no stock. `good_batch` marks a COMPLETED run as an especially good batch (400 `production_good_batch_not_closed` before it closes); "Make again like this" opens a run from ingredients again from ingredients, starting at what that run stated for each line, and a run sized by its output again by its output, at its `planned_qty`: the consumed lines of such a run hold what the BOM was taken apart into (a make-fresh line is its own ingredients there), so they are not read back as the BOM's lines. Every door that answers with a single order — create, update, duplicate and the read — builds it through one constructor, so a draft carries the same `shortage_count` and `shortage_items` whichever way it came. `shortage_items` is the refusal's own list, the rows behind `shortage_count`, so the page marks every ingredient completion would refuse on instead of recomputing a forecast that could disagree. |
| `POST /production/orders/{id}/complete` | Consumes planned (drawn from the stock records) or what `used` states, under the recipe's rule, outputs `actual_qty` into `output_lot_name` (else the batch the run was planned with, else one named after the day), values the batch, writes `unit_cost_snapshot`/`reference_price_snapshot`/`result_per_unit`/`result_per_batch`, and keeps the formula's own answer beside it: `estimated_total_cost` on the order and `estimated_qty`/`estimated_unit_cost_snapshot` per line. Shortages → 422 with an actionable list (`insufficient_stock`); a recipe with no ingredients → 422 `empty_bom`. With `allow_shortfall: true`, for a run that was already made, a shortage does not refuse: what the records hold is taken and the rest is the line's `shortfall_qty`, as for `/orders/made`; only an ingredient whose stock cannot be measured against its line is still refused. Needs `items:write`. |
| `POST /production/orders/{id}/start` | Start a DRAFT: the same draw, lines and stock-first split as `complete`, at the start. The run becomes `IN_PROGRESS` with `started_on` (optional body, default today), `started_at`, `material_cost` and its `steps`. `used` states what is really put in, under the recipe's rule. Valued as work in progress until it closes: Core adds the registered providers' value (`app.core.work_in_progress`, this module's reader is `work_in_progress.py`) to the stock value and to `GET /stock-as-of` (`work_in_progress_value`, left out under a location or search filter). Same refusals as `complete`. With `allow_shortfall: true` an ingredient the records hold too little of does not refuse the start: what they hold is taken and the rest is the line's `shortfall_qty`, as for `/orders/made`; only an ingredient whose stock cannot be measured against its line is still refused. Cancelling or reversing such a run returns what was taken, at what that part cost. Needs `items:write`. |
| `POST /production/orders/{id}/portions` | Put a portion of an IN_PROGRESS run's output on the shelf: `qty`, `made_on`, `output_lot_name`. Booked at `material_cost / planned_qty`; the portion carries its share of the work in progress into the cost layers. The portions together cannot go above `planned_qty` (400); output above the plan comes out with `finish`. A portion whose ingredients carried no price is posted as not yet known (`unknown`, `unpriced_stays_unknown` on `core_api.valuation.record_receipt_async`), never at the rate of the product's older stock: until the finish its stock reads no value, and the finish puts the run's cost (fixed costs, labour) on it. A run that has no cost at all leaves such portions `unknown`. Needs `items:write`. |
| `POST /production/orders/{id}/finish` | Close an IN_PROGRESS run. `used` brings what the start took to what was really used first (*What a run really used*; 422 `insufficient_stock` when the shelf lacks the extra). `actual_qty` is what the whole run made, portions included (default: what the portions add up to for a run with portions, the plan for one without); the difference is put on the shelf as the closing portion at the rest of the run's cost (material + fixed costs + labour) — when the portions already carry all of it (output above the plan, or a rounding hair booked too much) that share is a stated zero, never "no price", which Core would value at the rate of the product's older stock. `unit_cost` = total / actual. Refused when `actual_qty` is below the portions. When the portions already hold the whole output, the part of the cost they were not booked at (yield shortfall, fixed costs, labour, a rounding cent) is added to the cost layers the portions opened (`core_api.valuation.add_value_to_layer_async`), spread by quantity in whole cents that add up to the rest (the cent a division leaves over lands on the last portion) and only for the units still on the shelf; the value is dated from the finish — a report about an instant before it reads what it did then (`docs/subsystems/VALUATION.md`, *A cost added after the receipt*). What belongs to units that were sold or used before the close is kept on the run as `unshelved_cost` and never refuses the finish. When the run costs less than the portions were booked at (a `used` far below the start), the difference comes off the portions' layers — spread by what each was booked at, so none goes below zero — the closing quantity is a stated zero, and what units already gone took above the run's cost is a negative `unshelved_cost`. Needs `items:write`. |
| `PUT /production/orders/{id}/steps/{index}` | Tick a step of an IN_PROGRESS run with `done_on`, optionally with `done_time` (`HH:MM` on the organization's clock) and `weight_g` (above zero) for what was weighed. Either one left out keeps what the step holds, null clears it, and `done_on: null` clears all three. The order's read and the batch record carry them. Journalled with the step, its day, time and weight. |
| `POST /production/orders/{id}/cancel` | Cancel a DRAFT or an IN_PROGRESS run (optional `reason`, stored as `cancel_reason`). An in-progress run gives its ingredients back through the same way back `reverse` uses (`production_reversal.put_ingredients_back`); refused once it has portions. Needs `maker:manage`, and `items:write` for a run in progress. |
| `POST /production/orders/{id}/reverse` | Take a COMPLETED run back: the ingredients return to the records and batches they were taken from, the output leaves the location it stands on at the value its own run put in (the cost layer the run opened, or each portion's own layer, not the product's oldest), every portion of a run filled in portions comes off its own record, every record is checked before any comes off (because portions share the batch they were filed under), and the run is marked REVERSED (it stays on record; the movements of the way back name it). Moving the output to another location does not refuse the undo; it is refused (400) for a run that is not completed or whose output has been used or taken off stock. Needs `maker:manage` and `items:write`. |
| `POST /production/orders/{id}/duplicate` | Duplicate as DRAFT (copies `recipe_id`). A copy is a new plan: under BLOCK a copy the stock cannot cover is refused like a creation (422 `shortage_blocked`); under WARN it is created and its page names the shortage. |
| `GET /production/orders/{id}/stock-moves` | The order's stock moves. |
| `GET /production/monthly-result?months=` | Aggregates `result_per_unit × actual_qty` per month (dashboard widget). |

### One shortage signal

The list's count, the detail page's banner and rows, and the 422 refusal are
one verdict: `availability_service._shortages_from_needs`. Completion refuses
through `compute_shortage_list`; the page batch reads
`shortage_signals_for_orders`, which explodes the page's recipes in one round
(`explode_by_recipes_with_uom` — recipes and lines in one select, every
child's default recipe resolved transitively, one query per depth level for
the whole set), reads stock once per distinct location scope, templates and
units once per page, and decides scope through the same `_resolve_scope` rule
the single-order check uses — the settings read unlocked (`for_update=False`),
so a GET never queues behind a maker write. No screen recomputes the forecast
client-side; the detail page reads `shortage_items` from the order payload.

### Planning across runs

Each draft read its availability alone, so two drafts that each needed six of
ten flour both read as covered. `planning_service` reads the drafts as one queue
(`queued_drafts`: planned day, then creation, a run with no day behind every
dated one) and walks it once (`walk_plan`); the coverage of each run and the
combined needs list both read that walk, so the plan cannot call a run covered
while the list under it says its dough is missing. The walk is per availability
scope (`_resolve_scope`): each scope has its own shelf, read once.

A run asks for its formula one level deep (`bom_service.plan_needs`): "dough",
not the dough's flour. A line marked make-fresh is the exception — the run makes
that sub-assembly itself and never takes it from the shelf, so the
sub-assembly's own ingredients stand in its place. The walk goes one planned day
at a time: what that day's draft runs make goes on the scope of the run that
makes it, so it serves the runs of that day (whatever was created first) and of
the days after, never a run planned before it. Each run then takes an ingredient
from the shelf first and from what planned runs made after that. What neither
covers is short: a sub-assembly nobody makes in time is a run to plan
(`plan-intermediates`), and the plan does not count on the flour the run could
take to make the dough itself. Completion still does that — it judges the shelf
as it stands and makes a missing sub-assembly inside the run (*Stock first*) —
so a draft can read `short` in the plan and still complete.

What is on its way is spent the same way. The runs before a period take the
shelf, then what planned runs make, and what they still lack from the open
purchase order lines (earliest delivery first), so the period reads only what
they left: a delivery ordered for one week, or a dough run planned for it, is
not counted again by the week after it.

| Endpoint | Description |
|---|---|
| `GET /production/orders`, `GET /production/orders/{id}` | `planned_from` / `planned_to` bound the planned day (`production_date`; a run with no day is in no such period) where `date_from` / `date_to` bound the creation date — the plan screen asks for the former. A draft also carries `coverage` (`covered`, `partial` — some of what it needs is there — or `short` — none of it) and `coverage_items`, the ingredients that fall short of what is left for it. `shortage_count` / `shortage_items` stay completion's verdict on the shelf as it stands; the two answer different questions, and a draft behind another in the queue can be `partial` while completion would still let it through. |
| `GET /production/needs?date_from&date_to` or `?order_id` | The combined needs of the draft runs planned in a period (or of one run), one level deep (`bom_service.plan_needs`): per ingredient `needed`, `in_stock` (what is left after the runs queued before the period took theirs), `on_order` with `expected` (open purchase order lines and their dates) and `planned` (what draft runs of the ingredient itself make in time for it, beyond the shelf) and `missing`, all in the ingredient's stock unit. With purchasing off `on_order` is `null` and `expected` empty — the column does not exist, which is not "nothing on order". An ingredient that has a recipe of its own is `action: make`, otherwise `buy`; a sub-assembly on a make-fresh line is listed as its own ingredients, since the run makes it itself. Ingredients whose unit cannot be compared with stock come back in `unmeasured`, not in the figures. |
| `POST /production/needs/order` | Needs `purchase_orders:write` and the module on. One DRAFT purchase order per supplier and currency (the organization's own currency first; a supplier quoting in two gets two orders), each missing `buy` ingredient from its cheapest current price (compared per stock unit, within one currency) in the supplier's own unit, rounded up to a whole step and to the supplier's minimum; a volume price the shortage does not reach is passed over unless the order it forces costs less in total; those nobody offers go to the shopping list (`put_missing_on_shopping_list`, the one door the run's own shortage uses too), or come back as `unplaced` when that module is off. A `make` ingredient is never bought: it comes back in `to_make`. Open orders count as on order, so ordering twice orders once. |
| `POST /production/needs/plan-intermediates` | A DRAFT run of each missing `make` ingredient, on the day it is first needed, for the missing quantity. The shortage strategy is not asked: the shortfall is the point. |

Purchasing is reached only through `purchase_orders_api`
(`list_open_order_lines_async`, `list_supplier_prices_for_template_async`,
`create_purchase_order_async`); the other way round, purchasing asks
`maker_api.list_template_ids_with_bom_async` which products have a recipe: a
reorder alert for such a product carries `make_instead`, proposes no supplier,
and To do gets a `produce` task (`source_kind: production_proposal`) opening
`/maker/production?plan=<product>&quantity=<n>`. With either module off the
other keeps working: no on-order column and no ordering without purchasing, a
purchase proposal as before without production.

### The output batch, its dates and the ingredients' batches

Every completed run files its output under a batch (`output_lot_name`,
`output_lot_id`). A run filled in portions files each portion under the batch
its person named (a portion nobody named a batch for goes into the run's own),
so its output may be several batches: `output_lot_*` is the run's own — the
first one its output went into, named as that batch is — and `output_batches`
lists them all, the run's own first. A run nobody named a batch for names its own from its day and
a counter, unique among the product's batches in the organization
(`20261115-1`, `20261115-2`, …) — computed under the output card's lock the
run takes from the top, so two runs of one product closing at once count on
from each other. The run's day is the day it was made, never the day a
draft was planned for: `made_on` on completion (and on each step of a run in
portions), else the organization's today, and for `/orders/made` its
`production_date`. Closing overwrites the plan's `production_date` with it
and keeps the plan's day in `planned_for` when the two differ. The batch is
opened with the run's day as `production_date`
and a best-before (`expiry_date`) of that day plus the product card's sealed
days (`product_templates.shelf_life_days`, read through
`core_api.product_templates`), unless the person closing the run names another
(`best_before` on completion and on `/orders/made`); a date before the run's
day is refused. The output record carries the same `expiry_date`, as a receipt
writes it, so FEFO, the expiry views and To do read made goods like received
ones. A batch that already existed keeps the dates it was opened with.

Before closing, `GET /production/ingredient-batches` answers per ingredient
what the run needs (stock unit) — exploded stock-first, as the run explodes it,
so an intermediate on the shelf is named rather than what it is made of — the draw it makes when nobody
chooses (`plan_draw_async`, the product's removal order, at the scope the run
draws under) and every batch with stock free to take. Held, recalled and
expired batches are in neither. A completion or a run recorded as made may send
`ingredient_lots` — `(template_id, lot_id, quantity)` — and the run then takes
exactly those batches: the choices of one ingredient must add up to its need,
or to what `used` states of it (compared at four places), a batch must belong to the ingredient, and on a
completion a batch that cannot give its part is refused before anything is
drawn (`production_batch_short`). A run recorded as made takes what a chosen
batch has and records the rest as the line's shortfall. The screen sends the
default plan back when every part of it names a batch, so the run takes what
the person saw.

The shelf life is the product card's sealed days, the one number every door
that dates a record of the product reads; it is set where the card is edited,
and the module keeps no copy. A module that dates its output another way opens
its batch with its own dates through `core_api.stock.get_or_create_lot_async`;
once a batch is open, the dates are the batch's.

Which batch a run takes an ingredient from is Core's draw: an opened pack
first, then the product's removal strategy (`records_in_removal_order`).

| Endpoint | Description |
|---|---|
| `GET /production/ingredient-batches?output_template_id=&planned_qty=&output_location_id=&recipe_id=` | The batch plan above, read-only. |
| `POST /production/orders/{id}/hold` / `…/release` | Hold every batch of the run's output (`reason` required) or release those on hold — Core's quarantine and release, journalled on each batch; the answer lists them all in `batches`. A batch that is not on hold keeps its state on a release. Needs `maker:manage`; refused for a run that filed no batch. |
| `GET /production/orders/{id}/record` | The batch record of a completed run: formula, quantities, every ingredient with the batches taken (read from the run's movements), costs, who and when, notes and files. 400 for a run that never completed. |
| `GET/POST /production/orders/{id}/attachments`, `DELETE …/{attachment_id}` | A run's photos and files, at a product attachment's limits (10 MB, the attachment types, the bytes checked against the declared type); each file filed or removed is a journal entry on the run. Writing needs `items:write`. |

The detail read of an order carries `output_lot_id`, `output_lot_status` (the
run's own batch's state now — a hold shows; before the run files output, the
state of the batch it was planned with), `best_before`, `output_batches`
(every batch the output was filed under, each with its state and best-before;
the batch record carries the same list) and, on a draft or a run still open,
`held_batches` — the product's batches on hold, since a closing may name a
batch an earlier run opened — and the output product's `shelf_life_days`; the
preview carries `shelf_life_days` too. Batch labels
print through the printing module's batch target (`lot_ids`,
`POST /printing/lot-labels/png`): the product, the batch code in bars, the
production date and the best-before, up to two hundred copies.

### A made product's label

`labelling.py` computes a made product's label from a recipe and its
ingredients' label facts, the way EU Regulation 1169/2011 asks a food
producer to write it:

- **Ingredient list** — each line weighed as used: `qty_per_batch × (1 +
  yield_loss_pct / 100)` in grams, converted through the line's unit (a
  weight directly; a count or a volume through the card's `weight_value`,
  what one stock unit weighs). Heaviest first; equal weights by name, so two
  reads print the same list; a line nothing says the weight of is named in
  `unweighed` and listed last. An ingredient with a default recipe is a
  compound ingredient: its own list follows it in brackets, ordered by its
  own weights, every level down (the same depth limit and cycle refusal as an
  explosion). An ingredient goes under its `label_name`, else its product
  name, and is emphasised when its card names an allergen.
- **Allergens** — every allergen any ingredient's card (at any level,
  intermediates included) confirms, each with the ingredients that bring it;
  one declared on the made product itself is kept (`declared_on_product`).
  A leaf nobody has checked is named in `unchecked` with what its name
  suggests (`recipes_api.infer_allergens`) — a suggestion is never counted.
  **May contain** collects the ingredients' and the product's own, minus what
  the product already contains.
- **Nutrition per 100 g** — from the figures on the ingredients' cards
  (`meta_data['nutrition']`: `calories_kcal`, `fat_g`, `saturated_fat_g`,
  `carbs_g`, `sugar_g`, `protein_g`, `salt_g`, per 100 g). A made ingredient
  is read through its recipe: what its lines put in, divided by what its
  batch weighs (`batch_yield_qty` in grams). The top level divides by what
  the batch yields, so the water a bake loses concentrates the figures as it
  does in the product. A figure an ingredient lacks makes that figure unknown
  and names the ingredient (`missing`); it is never counted as zero. kJ is
  kcal × 4.184; energy is rounded to a whole number, salt to a hundredth,
  the rest to a tenth. With no figure on any ingredient there is no
  declaration (`nutrition: null`).
- **Label text** — `label_text` writes "Ingredients: …" with the allergens in
  capitals (a one-colour label keeps them where bold may not survive), a
  "Contains: …" sentence only for an allergen declared on the product that no
  ingredient brings, and "May contain: …".

Where another rule set plugs in: the label name is free text, so an INCI
name goes in it; the allergens and the composing are the food regulation's.
A module with its own labelling rules (cosmetics, wine) has no seam here
yet — it would read the same facts and recipe tree through `maker_api` and
compose its own text.

| Endpoint | Description |
|---|---|
| `GET /labelling/products/{template_id}` | A product's `label_name`, `allergens` (null: not checked), `may_contain`, `suggested_allergens` (from its name), and for a made product its default recipe's `recipe_id` and `recipe_name`, `derived_allergens` and `derived_may_contain`, each with its sources. |
| `PUT /labelling/products/{template_id}` | Keep them (`maker:manage`); an unknown allergen key is a 422, everything empty clears the row. Journalled on the product with both sides. |
| `GET /labelling/recipes/{recipe_id}` | The label that recipe computes: `ingredients` (tree, `weight_g` per batch, `emphasised`), `text`, `allergens`, `may_contain`, `unchecked`, `unweighed`, `yield_weight_g`, `nutrition`. |

### Other

| Endpoint | Description |
|---|---|
| `GET /settings` / `PATCH /settings` | `maker_module_settings` (reference, overproduction, availability scope, shortage strategy, hourly labour rate). |
| `GET /breakdown/{template_id}?qty=` | Per-ingredient cost breakdown (optional `recipe_id=`). |
| `POST /pricing/compute`, `GET/PUT /pricing/margin/{template_id}` | Price calculator / reference margin. |

## `maker_api` — the cross-module public API (`app/modules/maker/maker_api.py`)

The only entry point other modules may use (the pattern in AGENTS.md
§Cross-Module). The methods also work when the maker module is disabled (empty
data / domain exceptions — a consumer does not have to guard every call):

| Method | Returns |
|---|---|
| `list_bom_lines_async(db, org_id, template_id)` | `list[BoMLine]` — the ingredients of the template's default recipe. |
| `list_template_ids_with_bom_async(db, org_id)` | `list[UUID]` — templates that have at least one BoM line. |
| `explode_bom_async(db, org_id, template_id, qty)` | `list[(child_template_id, effective_qty, unit)]` — a flat multi-level explosion. |
| `compute_total_cost_async(db, org_id, template_id, qty)` | Whole cost of making `qty` units — ingredients, fixed costs and labour; `compute_unit_cost_async` × `qty`. |
| `compute_unit_cost_async(db, org_id, template_id, planned_qty)` | Whole cost per unit — ingredients, fixed costs and labour (0 when nothing is rateable). |
| `get_breakdown_async(db, org_id, template_id, qty)` | `CostBreakdownResponse` (read-only). |
| `complete_production_async(db, org_id, order_id, user, actual_qty=None)` | Executes a DRAFT (consumption → production → valuation). |
| `label_text_async(db, org_id, template_id, lang, lot_id=None)` | `str \| None` — a made product's ingredient list and allergens as a label prints them. A batch (`lot_id`) is read from the recipe of the runs that filed their output under it (`recipe_id`, through `output_lot_id` or a portion's `lot_name`), which need not be the default; a batch no run filled, or no batch, from the default recipe. None for a product nobody makes, for a batch runs of two recipes filled (no single list is its own), and while the module is off. The printing module's product and batch labels print it. |
| `list_work_items_async(db, org_id, query)` | `(list[WorkItemDTO], total)` — To do's provider for this module, registered with the warehouse module: draft runs planned for the day or earlier, and the counts owed for runs that were short of an ingredient (recorded after the fact, or started with `allow_shortfall`). |

**What it uses from `recipes_api`:** `recipes_api.get_recipe_snapshot_async(db,
org_id, recipe_id)` returns a `RecipeSnapshot` (ingredients with `template_id`,
`quantity`, `uom_id`, `uom_symbol`), consumed by `POST /recipes/from-recipe`.
Org-scoped; `None` for a missing recipe, so the bridge degrades to a 404.
`recipes_api.infer_allergens(name)` and `recipes_api.ALLERGEN_KEYS` give the
label facts their suggestions and their closed list of keys; pure, so they
answer whether the recipes module is on.

## Module settings (`maker_module_settings`)

| Column | Default | Meaning |
|---|---|---|
| `reference_direction` | `MARGIN` | How `reference_price − unit_cost` reads (savings / margin) — a UI label. |
| `allow_overproduction` | `true` | Whether `actual > planned` is allowed on complete. |
| `availability_check_scope` | `GLOBAL` | `GLOBAL`/`PER_LOCATION` — the default context for availability checks. |
| `create_on_shortage_strategy` | `WARN` | `ALLOW`/`WARN`/`BLOCK` — what happens when a DRAFT is created despite shortages. |
| `labor_hourly_rate` | `0` | What an hour of the organization's own work costs; a batch's labour is its steps' minutes at this rate. `0` means an untimed or unpriced formula costs no labour. |

## Stock

The records are the stock (ADR-022): a run takes its ingredients off them
through `core_api.stock.take_from_the_records_async` — across every shelf (only
the run's output location under `PER_LOCATION`), in removal order
(`stock_consumption.py`) — which writes the records and one
movement per shelf and batch taken; the output is created with
`post_the_change=False` and posted through `core_api.stock.post_movement_async`.
The maker writes no movement of its own. `GET /api/v1/stats/reconciliation`
measures the records against the movement ledger and the cost layers.

## The recipes → maker bridge

1. In the culinary recipe screen's ⋯ menu: "Cook a batch for stock"
   (`RecipeDetailActions` + `CookForStockModal`) — shown only when the `maker`
   module is enabled (`isModuleEnabled`) and the account may plan production
   (`maker:write` and `maker:manage`).
2. The modal asks for the output product (search), the scale (× recipe) and the
   output location; `planned_qty = servings × scale`.
3. `POST /maker/recipes/from-recipe` with a `run` takes the snapshot
   (idempotent) and plans the draft run in one transaction. Ingredients without a
   product are shown first; each answer is checked by the same request, and
   nothing is saved before the run, so a sheet left halfway leaves nothing.
4. The snapshot is **frozen**: changes to the culinary recipe never propagate.
   The recipe card shows "Based on a recipe (snapshot from {{date}})".

## Where-used

`GET /maker/bom/where-used?template_id=` plus the `WhereUsedSlot` component in
the `item_edit_extra` slot (the product/ingredient card in ItemEditModal) — the
recipes that use an ingredient, linked to their cards. Direct use only (one
JOIN, no recursion).
