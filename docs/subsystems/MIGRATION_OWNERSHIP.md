# Module Migration Ownership

## Architecture

Inventari uses a **dual-track Alembic migration system**:

| Track | Version table | Scope |
|-------|---------------|-------|
| **Core** | `alembic_version` | Domain-neutral tables (items, users, organizations, stock, etc.) |
| **Per-module** | `alembic_version_<module>` | Module-owned tables (webhooks, warehouse, recipes, etc.) |

Each module's migrations live in `app/modules/<module>/migrations/` and are
completely independent — they have their own `env.py`, `versions/` directory,
and Alembic branch label (`<module>`, except `warehouse`, whose label is `documents`). This means:

- `alembic heads` with `backend/alembic.ini` shows only the core chain's
  heads. Module chains are separate script locations, not additional core
  branches; their presence does not depend on which organizations enable them.
  Inspect a module with its own Alembic config, or use `manage.py db doctor`
  to compare each discovered module's recorded revision to its head.
- Modules can be enabled/disabled without affecting other modules' schema.
- Module migrations run at startup after core migrations
  (`backend/entrypoint.sh` → `manage.py db upgrade-modules`) and at install
  (`BaseModule.on_install()` → `_run_module_migrations('upgrade')`). The base
  `on_enable()` hook does not run migrations; organization toggles and schema
  installation are different operations.

## Table Ownership Matrix

### Module-owned tables (12 modules, 70 tables)

The inventory below describes the current models and migration chains in
0.11.0, not just each module's initial revision. Each link contains the full
chain (including incremental changes); do not infer the current schema from
`001_initial.py` alone.

| Module | Tables | Migration chain |
|--------|--------|-----------------|
| `api_keys` | `api_keys` | [versions](../../backend/app/modules/api_keys/migrations/versions/) |
| `approvals` | `approval_decisions`, `approval_requests`, `approval_workflows` | [versions](../../backend/app/modules/approvals/migrations/versions/) |
| `warehouse` | `document_cost_variances`, `document_extra_costs`, `document_lines`, `document_number_sequences`, `document_package_lines`, `document_packages`, `document_profiles`, `document_relations`, `document_shipments`, `document_type_configs`, `document_warehouse_receiving`, `document_work_item_overlays`, `documents`, `inventory_periods`, `putaway_capacity`, `putaway_home_silenced`, `putaway_location_settings`, `putaway_rule_locations`, `putaway_rules`, `tax_rate_assignments`, `tax_rates`, `wms_pick_line_lots`, `wms_pick_lines`, `wms_pick_session_documents`, `wms_pick_sessions` | [versions](../../backend/app/modules/warehouse/migrations/versions/) |
| `equipment` | `audit_campaigns`, `audit_response_items`, `audit_responses`, `equipment_assignments`, `equipment_attachments`, `equipment_maintenance_logs` | [versions](../../backend/app/modules/equipment/migrations/versions/) |
| `example_widgets` | `example_widgets` | [versions](../../backend/app/modules/example_widgets/migrations/versions/) |
| `maker` | `maker_bom_lines`, `maker_module_settings`, `maker_production_order_lines`, `maker_production_orders`, `maker_recipe_cost_lines`, `maker_recipes` | [versions](../../backend/app/modules/maker/migrations/versions/) |
| `printing` | `print_agents`, `print_jobs` | [versions](../../backend/app/modules/printing/migrations/versions/) |
| `purchase_orders` | `po_partner_pricelist`, `po_reorder_rules`, `po_settings`, `purchase_order_lines`, `purchase_orders` | [versions](../../backend/app/modules/purchase_orders/migrations/versions/) |
| `recipes` | `ingredient_nutrition_defaults`, `meal_plan_entries`, `meal_plans`, `picking_session_items`, `picking_sessions`, `recipe_collection_members`, `recipe_collections`, `recipe_ingredients`, `recipe_tag_configs`, `recipes`, `shopping_exclusions`, `unit_conversions` | [versions](../../backend/app/modules/recipes/migrations/versions/) |
| `shopping_lists` | `shopping_list_history`, `shopping_list_items`, `shopping_lists` | [versions](../../backend/app/modules/shopping_lists/migrations/versions/) |
| `stock_takes` | `cycle_count_schedules`, `stock_take_closed_locations`, `stock_take_counts`, `stock_take_items`, `stock_takes` | [versions](../../backend/app/modules/stock_takes/migrations/versions/) |
| `webhooks` | `webhook_delivery_logs`, `webhook_endpoints` | [versions](../../backend/app/modules/webhooks/migrations/versions/) |

### Runtime-managed tables (excluded from Alembic)

| Module | Table | Created by | Reason |
|--------|-------|------------|--------|
| `nutrition` | `off_products_local` | `OFFBase.metadata.create_all(bind=products_engine)` at startup | Uses a separate `DeclarativeBase` (`OFFBase`) and separate database (`PRODUCTS_DATABASE_URL`). Alembic only tracks Core `Base.metadata`. |

### Core-owned tables (40 tables at the current head)

Core tables are owned by `backend/migrations/versions/`: the baseline plus
incremental revisions, not the baseline alone.

`ai_connections`, `ai_usage_logs`, `announcements`, `audit_log`, `categories`, `document_templates`, `email_jobs`, `event_deliveries`, `event_outbox`, `item_attachments`, `item_history`, `item_import_jobs`, `items`, `label_pool`, `location_relocations`, `module_installations`, `notifications`, `organization_invitations`, `organizations`, `partners`, `product_barcodes`, `product_templates`, `public_links`, `public_requests`, `registration_requests`, `roles`, `sign_in_providers`, `stock_anchors`, `stock_ledger_totals`, `stock_lots`, `stock_moves`, `stock_reservations`, `stock_valuation_layers`, `storage_locations`, `storage_types`, `system_settings`, `uom_categories`, `uoms`, `user_identities`, `user_roles`, `users`.

The retired `stock_quants` table is not part of the current schema
(the archived `quantdrop01` dropped it); the `stock_quants_from_records` read view is
core-owned. Alembic's bookkeeping tables (`alembic_version` and
`alembic_version_<module>`) are excluded from the counts above. The nutrition
cache is listed separately because it lives in another database.

### Exceptions

| Module | Status | Reason |
|--------|--------|--------|
| `example_widgets` | Has its own migrations | Demo/reference module, not a required production feature. Has its own `migrations/versions/001_initial.py` (it is a normal module-migration setup, not a baseline exception). The `e4f5a6b7c8d9` core migration (archived with the previous chain) is also guarded with `to_regclass` for the table. |

## How to Add a New Table to a Module

1. **Define the model** in `app/modules/<module>/models.py` (or `models/` package),
   on the base the module SDK exports:
   ```python
   from app.core.module_sdk import CoreModelBase


   class NewThing(CoreModelBase):
       __tablename__ = 'new_things'
       ...
   ```

2. **Create a migration** in `app/modules/<module>/migrations/versions/`:
   ```bash
   # If this is the module's first table:
   # Copy the pattern from api_keys/migrations/versions/001_initial.py

   # If the module already has 001_initial.py, add a new revision:
   # 002_add_new_things.py
   ```

3. **Verify** the architecture linter passes:
   ```bash
   docker compose exec backend uv run python -m app.core.architecture_lint
   ```

4. **Verify** the table ownership test passes:
   ```bash
   docker compose exec backend uv run pytest -n 4 tests/integration/test_table_ownership.py -q --no-cov
   ```

**NEVER** add module table `create_table` calls to `migrations/versions/baseline_002_full_schema.py`.
The `test_table_ownership.py` test will block CI if you do.

## Existing Environment Migration (Stamp Procedure)

When deploying to an environment where module tables already exist (created by
the core baseline that preceded the module split), every `001_initial` is idempotent: its
`create_table` / `create_index` calls go through
`app/core/migration_helpers.py`, which skips what is already there. The
baseline no longer dies on `relation already exists`, and
`db upgrade-modules` stamps the module and carries on.

For manual stamping — before enabling a module, or to repair drift:

```bash
docker compose exec -T backend python manage.py db stamp-module webhooks 002_claimed_at
```

`stamp-module` verifies with `to_regclass` that the tables the target
revision's chain creates actually exist, and refuses otherwise. Stamping ahead
of the schema hides missing DDL until the first query fails. `--force`
overrides, for the case where the tables live under a different name.

## Drift Check (`db doctor`)

`backend/entrypoint.sh` runs `manage.py db doctor` inside the migration
advisory lock, before any migration. It compares every
`alembic_version_<module>` table against its migration chain and exits 1 on any
drift status in the table below. The schema *ahead* of the version table is
the state that crash-looped the backend, since the pending migration re-creates DDL that already exists and
`restart: unless-stopped` runs it again.

```bash
docker compose exec -T backend python manage.py db doctor
```

| Status | Drift? | Meaning |
|---|---|---|
| `ok` | no | version table at head |
| `pending` | no | behind head, and none of the pending DDL is in the database yet |
| `fresh` | no | no version row, no tables — a fresh install |
| `reconcilable` | no | baseline leftovers; `db upgrade-modules` stamps this itself |
| `schema_ahead` | **yes** | DDL from unapplied revisions already exists |
| `partial_schema` | **yes** | some of the module's tables exist, some do not |
| `unknown_revision` | **yes** | version table names a revision no migration file defines |

Each drift row prints the exact `db stamp-module` command that fixes it.

Two more lists follow the table and never fail the check: constraints still
`NOT VALID`, and columns whose live type differs from the type their model
declares (Alembic's `compare_type`, over every table that exists on both
sides). The second is how a database that grew through an older chain shows
itself — `timestamp without time zone` under a `DateTime(timezone=True)` model,
for one. The doctor runs before the migrations, so a pending revision may be
about to fix what it lists; a row that is still there after a restart is drift
no migration will repair.

`convert_naive_timestamps_to_utc` (`app/core/migration_helpers.py`) is the
repair for that timestamp case: core `tzaware01` (archived with the previous
chain) and one revision in each module chain except `example_widgets` pass it
the columns their models declare aware, and it alters
only those the database holds naive, reading the stored values as UTC.
`example_widgets` needs none: both revisions that have ever created its table,
its own `001_initial` and the archived core `e4f5a6b7c8d9`, declared the
timestamps aware from the first version, so no database holds that table
naive and the `create_table_if_absent` guard skips nothing that needs repair.
`make new-module` copies this chain, so a repair revision here would also
land in every new module, where there is nothing to repair.

## What a Revision May Import

A fresh installation replays every revision from the first, so a revision that
imports a model, a service or a seed list runs today's code against yesterday's
schema, and the first refactor of that code breaks installs that have nothing to
do with it. A revision (`migrations/versions/*.py`, core or module — not
`env.py`) therefore imports **nothing from `app` except the migration helpers**.
What it needs besides — a table's columns, a seed list, an inference map — it
freezes in its own file, as `tzaware01` does with its column list and `aiconn02`
does with its table definitions.

The helpers live in `app/core/migration_helpers.py`, and they are **frozen and
additive-only**: add a helper when a revision needs one, but never rename,
remove or change the behaviour of an existing public name — committed revisions
call them by name. A revision this repository ships imports them from
`app.core.migration_helpers`; a revision of a module installed from outside
imports the same names from `app.core.module_sdk`, because the install-time scan
refuses the internal path to a module it does not ship (see *The Declared Import
Surface* in `docs/MODULE_CAPABILITIES.md`). The test in *CI Guards* fails on a
stray import in this repository's chains and on a vanished helper.

## CI Guards

| Test | File | What it catches |
|------|------|-----------------|
| Table ownership | `tests/integration/test_table_ownership.py` | Module table accidentally added to core baseline |
| Round-trip | `tests/integration/test_module_migration_roundtrip.py` | Module migration upgrade/downgrade broken; schema/model mismatch in columns, indexes, unique constraints or FKs; `001_initial` not idempotent (auto-discovers new modules) |
| Drift detection | `tests/integration/test_migration_doctor_drift.py` | `db doctor` stops catching the crash-loop state, or starts flagging a fresh install |
| Architecture lint | `app/core/architecture_lint/` | Module with tables but no `versions/` directory |
| Frozen imports | `tests/unit/test_migrations_import_no_application_code.py` | A core or module revision importing from `app` other than `app.core.migration_helpers`; `migration_helpers` losing a public name or gaining one nobody froze |
| Blocking revisions | `backend/scripts/check_blocking_migrations.py` (`make lint`) | A new revision whose `upgrade()` builds a plain index on, or runs an unbatched `UPDATE`/`DELETE` over, a table it does not create |

## Revisions on a Table That Already Holds Rows

A revision runs on every installation, including one whose `items`, `stock_moves`
or `documents` hold millions of rows, and a deploy waits for it: the entrypoint
migrates before the backend starts. Two statements turn a short revision into a
long outage, and each has a standard form here.

**A new index on an existing table is built `CONCURRENTLY`.** A plain
`CREATE INDEX` holds a `SHARE` lock for the whole build, so nobody can write to
the table meanwhile; the concurrent form does not. It cannot run inside a
transaction, so it goes in an autocommit block, and it is not transactional: an
interrupted build leaves an `INVALID` index that `IF NOT EXISTS` would keep
forever, so the revision drops that leftover first. A table the same revision
creates is empty — a plain `create_index` is right there, and so is a table
that cannot grow (a settings table).

```python
_INDEX = 'ix_widgets_org_name'


def _drop_if_invalid(conn) -> None:
    invalid = conn.exec_driver_sql(
        'SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid '
        'WHERE c.relname = %s AND i.indisvalid = false',
        (_INDEX,),
    ).fetchone()
    if invalid:
        conn.exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {_INDEX}')


def upgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        _drop_if_invalid(conn)
        conn.exec_driver_sql(
            f'CREATE INDEX CONCURRENTLY IF NOT EXISTS {_INDEX} '
            'ON widgets (organization_id, name)'
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.get_bind().exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {_INDEX}')
```

Dropping an index on a large table takes the same form (`DROP INDEX
CONCURRENTLY`; the downgrade then builds it back as above). The same applies to
a unique index: build it `CONCURRENTLY`, after a revision of its own that has
removed whatever would violate it. The core chain has the pattern in the
archived `smvmoved01` (`migrations/versions_archive/`) and in `auditidx03`.

**A backfill runs in batches, in a revision of its own.** One `UPDATE` over the
whole table is one transaction: it locks every row it touches until the end,
and bloats the table by the size of the table. Update a bounded slice per
statement instead, each committed on its own, and select the rows still to do
by the same predicate that keeps a finished row out — that is what makes an
interrupted run resume where it stopped — and walk the key forward from where
the last batch ended, so a batch never reads the rows already finished. The
predicate alone would read every finished row again on each batch, and a
backfill would cost the square of the table; the predicate also has to leave
out the rows the update cannot change (here a row with no `name`), or the loop
never ends:

```python
_BATCH = 5000
_FIRST_ID = '00000000-0000-0000-0000-000000000000'


def upgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        last = _FIRST_ID
        while True:
            moved = conn.exec_driver_sql(
                'WITH batch AS (SELECT id FROM widgets WHERE id > %s '
                'AND label IS NULL AND name IS NOT NULL ORDER BY id LIMIT %s) '
                'UPDATE widgets SET label = lower(name) FROM batch '
                'WHERE widgets.id = batch.id RETURNING widgets.id',
                (last, _BATCH),
            ).fetchall()
            if not moved:
                break
            last = max(row[0] for row in moved)
```

A backfill whose rows cannot be told apart from finished ones by a predicate
(it rewrites a value to another valid value) gets a marker column, or drops the
predicate and relies on the key walk alone — then an interrupted run starts
from the beginning. A revision that must see
one consistent snapshot, as `ledgertotals02` does under `LOCK TABLE ... SHARE`,
cannot be batched; it says so in its docstring and is announced in the release
notes as a revision that blocks writes for as long as it takes. There is no
helper for either: the application code a revision may import is frozen
(`tests/unit/test_migrations_import_no_application_code.py`), so the snippets
above are written out in each revision.

**`make lint` checks both forms.** `backend/scripts/check_blocking_migrations.py`
reads what `upgrade()` of every core and module revision does and refuses an
index built without `CONCURRENTLY` (a unique or primary key constraint builds
one too) and an `UPDATE` or `DELETE` that is not batched, unless the same
revision creates the table. `downgrade()` is not read. An exception is a table
that cannot grow, or a revision that needs one consistent snapshot; its
docstring names the table and gives the reason, and without a reason the check
does not accept it:

```text
Blocks writes to widget_settings: one row per organization.
```

The revisions older than the check are frozen in
`backend/scripts/blocking-migrations-baseline.json`, which only shrinks: a new
revision is written in the documented form or states its exception, never added
there.

**How the chain reads against this.** Reviewed for a replay on a large database;
the revisions are listed by what they would hold up there.

- *Core chain, built non-concurrently on a table that grows:* `itemsname01`
  (`items`, `product_templates`) and `listreads01` (`items` trigram, serial
  number) — both shipped in 0.11.0 and are `IF NOT EXISTS`, so a database that
  already ran them is unaffected; a pre-0.11 database stamped onto the baseline
  runs them once. `archivedat01` (`items`) was still unreleased and is
  `CONCURRENTLY` now. `ledgertotals02` takes `stock_moves` in `SHARE` mode by
  design, see above.
- *Core chain, rewriting a table:* `aicost01` changes the type of a column of
  `ai_usage_logs`, which blocks that table while it is rewritten. Its rows are
  small and only AI calls write them; the revision says why that is accepted.
- *Core chain, harmless at any size:* `itemtypes01`, `fknames01` and `locnames02`
  (catalog-only changes or tables that stay small), `locnames01` (touches only the
  duplicate names), `fieldwords01` (`categories`), `itemimportjob01`,
  `ledgertotals01`, `ledgertotals03` (replaces a trigger function).
- *Module chains:* `doc_register_pagination01`, `doc_post_key01_add_column`
  (`documents`), `doc_list_reads01` and `doc_corrects_line01_add_column`
  (`document_lines`) build a plain index on tables that grow with every
  document; `doc_line_unit_backfill01` rewrites `document_lines`, and
  `doc_pending_approval_fix01_data`, `doc_held_by02_data` and
  `doc_neutral_type_codes01_data` rewrite `documents`, each in one `UPDATE`
  statement per table; `equipment/005_serial_number_to_column` and
  `006_reconcile_equipment_status` do the same to `items`; `recipes/003` and
  `006` (ingredients, picking items) are one `UPDATE` each. They shipped in 0.11.0 and ran on empty or demo-sized databases; they
  are the ones to rewrite in this form before they could run against a large
  one.
- *Written after this section and still against it:* `po_received_unit01`
  recounts every row of `purchase_order_lines` in one `UPDATE` and repairs
  `purchase_orders` in a second; `recipes/017` fills `meal_plan_entries` in two
  `UPDATE` statements over the whole table, and `recipes/018` builds a plain
  index on `recipes`; `maker/026` copies shelf lives onto `product_templates` in
  two `UPDATE` statements. They are released and stay as they are.
  `doc_damaged_layers01`, `recipes/016`, `recipes/019` and `notifinbox01` are of
  the same period and show the documented form.

The baseline of the check holds the full set, small tables included.

## Core Migration Chain

The core chain starts with `baseline_002`, which builds the domain-neutral
schema, and `itemtypes01`, which removes the item-type table and
`items.item_type` before the first release. Later revisions add indexes,
item import jobs and ledger totals. Module tables stay
in their own chains and the baseline never creates one (`test_table_ownership`
enforces that). Objects the models cannot express — the audit trigger, the
stock guard, the quantities-from-records view, the trigram indexes — are
written by hand in the baseline, and the tests named in the migration section
of `CONTRIBUTING.md` keep them there.

A database created before v0.11.0 records a revision that no longer exists.
`manage.py db stamp-baseline` requires the previous chain's last revision and a
schema the models still recognize — short of what the module revisions still
pending in that database will close, since those chains run after the stamp: a
missing column one of them adds, a spare one it drops, a differing one it
alters, and the indexes and constraints they build; a revision that only alters
a column does not excuse that column missing — then stamps it onto `baseline_002`, from
where the core upgrade runs the remaining revisions;
`DEPLOYMENT.md` step 4b has the deploy procedure. The chain that came before
is kept in `migrations/versions_archive/` for reading.

## Reference Implementation

The `api_keys` module is the canonical reference for the module migration pattern:

- `app/modules/api_keys/migrations/env.py` — Alembic env.py per-module config
- `app/modules/api_keys/migrations/versions/001_initial.py` — initial migration
- `backend/tests/integration/test_module_migration_roundtrip.py` — round-trip test covering every module (auto-discovers them)

## Migration Module 001_initial.py Conventions

- `revision = '001_initial'`
- `down_revision = None`
- `branch_labels = ('<module_name>',)`
- `depends_on = None`
- Use `create_table_if_absent` / `create_index_if_absent` — from
  `app.core.migration_helpers` in this repository's modules, from
  `app.core.module_sdk` in a community module — instead of `op.create_table` /
  `op.create_index`.
  A baseline runs against schemas that may already contain its tables, and
  `test_module_migration_roundtrip.py::TestBaselineIsIdempotent` enforces it.
  **Only in `001_initial`** — later revisions carry real schema changes, and a
  guard there would turn a failed upgrade into a silent one.
- FKs to core tables (organizations, users, etc.) are inline — OK.
- FKs to other module tables are inline — OK.
- Downgrade drops tables in **reverse FK order** (child before parent).
- For modules extracted from baseline: include the **FINAL state** of all
  columns, not the state the baseline first created.
- **No native enum types.** An enumerated column is `varchar` with a
  `CHECK (<column> IN (...))` constraint, never `postgresql.ENUM` / `CREATE
  TYPE`. A label added to a native type later needs `ALTER TYPE ... ADD VALUE`,
  which cannot run in the migration's transaction, in every installation, and a
  renamed one is a type rebuild; a text column's next label is a constraint swap.
  The `CHECK` lists the PyEnum members' **values** (lowercase for a `StrEnum`), and
  the model column persists those same values:
  `Enum(MyEnum, values_callable=lambda x: [e.value for e in x], native_enum=False,
  length=20, create_constraint=True, name='ck_<table>_<column>')` — a plain
  `Enum(MyEnum)` would send member **names** (`'DAILY'`), so keep
  `values_callable`. `test_no_native_enum_types_exist.py` enforces it, on a native
  `Enum` column in the models and on any enum type a migration chain leaves in the
  database.
