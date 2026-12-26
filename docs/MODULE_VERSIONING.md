# Versioning a Module

Two numbers live in a `manifest.json`, and they answer different questions:

| Field | Question it answers |
|---|---|
| `version` | How far along is *this module*? |
| `inventari_min_version` | What does it need from *the platform underneath it*? |

Keeping them apart is the whole point. A module cannot express "I am finished"
and "I run on anything from 0.8.0 up" with one number, and the two facts move
independently: a module can mature for months without needing anything new from
the platform, and a one-line change can raise its floor overnight.

## `version` — the module's own maturity

### The ceiling: no 1.0.0 while the platform is on 0.x

The public surface of a module is the platform's extension API. A module that
declares 1.0.0 is promising stability it does not control — the ground it
stands on can still move. So while `backend/pyproject.toml` says `0.x`, no
module in this repository reaches `1.0.0`.

This is enforced for the modules shipped here:
`backend/tests/unit/test_module_versions.py` fails the build if a manifest
claims 1.0.0 or above while the platform has not. It reads the store cards as
well, so a module without a manifest — partners, whose card is built in
`backend/app/api/modules.py` — is held to the same ceiling. The test is written
to fail once the platform reaches 1.0.0, so that the change lifting the ceiling
deletes it on purpose.

Nothing stops a community module from numbering itself above 0.x: the platform
checks only that `version` is three numeric parts (`MAJOR.MINOR.PATCH`, nothing
after them, so the upgrade check can compare it), and says nothing about the level. The reasoning is offered, not imposed.

### The level within 0.x

A number that means "how complete does this feel" means nothing to anybody
else. The modules in this repository are placed by four signals a stranger can
check from the repository and its issue tracker:

1. **Review cycles closed** — the strongest signal. A module whose defects were
   found by a review, fixed, and then checked again counts for more than one
   that was only fixed, because somebody went back and confirmed the fix held.
   What a stranger can check is what such a cycle leaves behind: tests that pin
   each defect that was found and, for fixes made after the first public
   release, the commits that made them.
2. **Defects still open** — how much is known not to work, as reported in the
   issue tracker. A module with a list of open defects is not mature, however
   many cycles it has been through.
3. **Test lines against source lines** — a ratio, not a count. Absolute numbers
   only say how big the module is.
4. **A complete wrapper** — permissions declared in the manifest, migrations
   the module owns, a six-language catalogue.

Roughly, that gives:

| Range | What it takes |
|---|---|
| `0.9.x` | Several closed review cycles, nothing substantial open, tests at least at parity, complete wrapper |
| `0.7`–`0.8` | Heavily built and exercised, but defects remain open or fewer cycles are closed |
| `0.5`–`0.6` | Complete and tested, not yet through a review cycle |
| `0.3`–`0.4` | Small or partial surface |
| `0.1`–`0.2` | A stub, or a worked example that demonstrates part of the extension API |

The numbers in this repository were calibrated three times before the first
public release: on 24 August 2026, because the previous ones correlated with
nothing; on 17 October 2026, by the same four signals, to confirm what the
first pass set; and on 2 November 2026, on the release commit itself, before
the numbers went into the store listing. The fourth pass, on 23 December 2026
before 0.15.0, is the one recorded below. From the second calibration on they
only go up.

### Record of the 23 December 2026 calibration

Every module the repository ships was measured again, twenty of twenty: the
nineteen with a manifest (the store lists eighteen of them; `example_widgets` is
a reference module and has no card), and partners, whose card is built in
`backend/app/api/modules.py`. The tree measured is commit `abdbfd8915`, the head
of the 0.15.0 line that day.

How each signal was read, so it can be repeated:

- **Review cycles** — the only signal with no mechanical count. Searching the
  module tests for review-found wording, as November did, no longer works: the
  tests name the behaviour they pin, not how the defect was found. The reading
  comes from the defect record instead. The whole application was walked twice
  since November, before 0.14.0 and before 0.15.0. The defects found were fixed
  and then checked again, apart from those a row lists as open. A walk counts as
  a closed cycle for a module when three or more of the fixed defects were the
  module's own; one or two are too few to say it was looked through. The fixes
  stand under "Fixed" in `CHANGELOG.md` as the tags `v0.14.0` and `v0.15.0` hold
  it. Cycles that the November record counted are carried forward.
- **Open** — what the issue tracker holds against the module that day, defects
  only. Plus the counts from the tree. The refusal ledger
  (`backend/app/core/refusal_sentences_baseline.txt`) and the
  transaction-ownership baseline
  (`backend/app/core/transaction_ownership_baseline.txt`) hold no entry for any
  module, so the rows leave them out. The rows give the untranslated plain
  `ValueError` sentences in
  `backend/app/core/value_error_sentences_baseline.txt` ("value errors"), the
  reads `frontend/scripts/check-query-error-read.mjs` lists when run without its
  baseline ("unread queries"), and the frozen functions in
  `frontend/scripts/function-baseline.json`. A count a row does not name is zero.
  The query gate has grown stricter since November: it now also lists a read
  that is still loading, so its counts do not compare with November's.
- **Tests to source** — test lines against source lines. Backend: the module's
  own `tests/` directory and the tests under `backend/tests/` whose file name
  carries the module's name (partners, which has no module directory, counts its
  core files: its router, model, schema, services, the storage one included, and
  `core_api` facade, and the tests whose file name carries `partner`). Frontend:
  the unit specs under `frontend/src/modules/<module>/`; end-to-end specs under
  `frontend/tests/e2e/` are not in the ratio. The module's migrations are left out
  of the source lines.
- **Wrapper** — permissions declared in `manifest.json`, migrations the module
  owns, and the six-language catalogue under its `i18n/`. Every module has all
  six backend languages (de, en, es, fr, pt, pl).

How the cycles were turned into a number, the same way for every module. One
closed cycle is the top of the 0.5–0.6 range, `0.6.0`, as stock takes and
webhooks were placed in November. 0.7 takes a heavily built module with more than
one, and tests past parity on both sides. A small surface or an incomplete
wrapper holds a module down however many cycles it has closed. The two numbers in
"Tests to source" are the backend's and then the frontend's.

| Module | Version | Review cycles | Open on the day | Tests to source | Wrapper | Decision |
|---|---|---|---|---|---|---|
| `warehouse` | 0.9.1 | several closed | about ten defects, most of them small; the heaviest are a phone layout where the button that posts a document covers a quantity field, and scan errors hidden in full-screen views; 12 value errors, 3 unread queries, 5 frozen functions | 2.51x, 1.24x | complete | **Unchanged.** "Nothing substantial open" is still not met, so it goes no higher; it keeps 0.9 because numbers only go up |
| `equipment` | 0.9.0 | several closed | a handful of small defects (the currency of a book value, where a warranty notice leads, screens shown to people without the permission); 1 value error, 2 unread queries, 1 frozen function | 2.33x, 1.41x | complete | **Unchanged.** The open list is short and small, but it is not empty |
| `recipes` | 0.8.0 | several closed | small defects (an ingredient's energy value overwritten when its name is left, labels cut on a phone); 9 value errors, 5 unread queries, 2 frozen functions | 2.02x, 1.10x | complete | **Unchanged.** The most unread queries and, after `warehouse`, the most value errors of any module; 0.9 waits for them |
| `purchase_orders` | 0.8.0 | several closed | small defects (a supplier price rounded to four places, tabs cut on a phone); 1 value error, 3 unread queries | 2.26x, 1.36x | complete | **Unchanged.** Defects and unread queries remain, which the 0.8 row describes |
| `approvals` | 0.8.0 | some closed | one small layout defect on a phone; 1 frozen function | 1.67x, 1.55x | complete | **Raised from 0.7.0.** The condition the November record set is met (see below) |
| `maker` | 0.8.0 | several closed | small wording and layout defects; 1 unread query | 1.92x, 1.07x | complete | **Raised from 0.7.0.** The items the November record named are closed (see below) |
| `stock_takes` | 0.7.0 | more than one closed | drafts and recurring count schedules exist in the API and have no screen; one defect in what a person without the permission is shown | 2.16x, 1.58x | complete | **Raised from 0.6.0.** Two more cycles closed, on counting an opened pack and on a record that appears during a count among others |
| `sales` | 0.6.0 | one closed | small defects (a product picked before the currency keeps its price, a refusal that points at the wrong remedy, wording and layout) | 0.79x, 0.73x | complete | **Raised from 0.1.0.** A complete module whose first cycle is closed. Tests below parity and a single cycle keep it out of 0.7 |
| `order_link` | 0.6.0 | one closed | nothing of its own | 0.97x, 0.70x | complete | **Raised from 0.1.0.** Complete for what it does, first cycle closed; tests below parity |
| `rentals` | 0.6.0 | more than one closed | the browser's Back button leaves an unfinished hand-out without asking; screens shown to people without the permission | 0.98x, 0.74x | complete | **Raised from 0.1.0.** Complete, and walked through before both releases. Tests below parity on both sides keep it out of 0.7 |
| `partners` | 0.6.0 | more than one closed | one small layout defect on a phone; 1 frozen function | 2.40x, 1.18x | no declared permissions, no migrations (its tables are core tables) | **Raised from 0.5.0.** It had no cycle of its own in November. Without declared permissions it goes no higher, like `webhooks` |
| `shopping_lists` | 0.6.0 | one closed | two small defects (a suggestion that counts an empty record, a long name cut on a phone); 3 unread queries | 1.79x, 1.06x | complete | **Raised from 0.5.0.** It had never been through a cycle in November. A single cycle keeps it out of 0.7 |
| `stats` | 0.6.0 | one closed | counts that disagree between two screens, wording; 1 frozen function | 3.61x, 1.22x | no tables, so no migrations of its own | **Raised from 0.5.0.** Totals that did not add up were found, fixed and checked |
| `webhooks` | 0.6.0 | more than one closed | a delivery's next retry time goes stale on an open page; 2 value errors, 1 frozen function | 2.38x, 1.39x | no declared permissions | **Unchanged.** Its cycles and tests would carry it further; the missing permissions hold it |
| `printing` | 0.5.0 | none; one or two defects of its own found and fixed | nothing of its own | 1.54x, 1.89x | complete | **Raised from 0.4.0.** November called this raise arguable once the wrapper was complete. The module is now larger than some placed in 0.5–0.6 and covers labels, the code pool and the print queue, so "small surface" no longer describes it |
| `mcp_server` | 0.4.0 | one closed | small layout defects on its settings screen | 1.36x, 0.89x | complete; no tables, so no migrations | **Unchanged.** New since November. Seven read tools and two write tools cover part of what the application does: a partial surface, whatever its cycles |
| `nutrition` | 0.4.0 | none; two defects of its own found and fixed | nothing of its own; 1 frozen function | 2.18x, 0.74x | no declared permissions, no endpoints, no migrations | **Unchanged.** Partial surface |
| `api_keys` | 0.3.0 | one closed | nothing of its own | 2.59x, 1.27x | no declared permissions | **Unchanged.** Small surface and no declared permissions |
| `vision` | 0.3.0 | none | nothing of its own | 2.11x backend (three of the named tests carry the word only inside "revision" or "provisions"; without them 1.96x); the frontend module has one 25-line source file and no specs | no migrations | **Unchanged.** Two endpoints; its weight sits in the core LLM subsystem |
| `example_widgets` | 0.2.0 | one, on its permissions | nothing | 1.42x, 1.37x | complete | **Unchanged.** A worked example of part of the extension API; the 0.1–0.2 row describes it whatever its other signals say |

**Approvals.** November set 0.8.0 for the day the last bug it named is fixed.
Deleting a workflow no longer asks for the waiting count of a workflow that is
gone, and `useApprovalWorkflows.test.tsx` pins it. The dead-end verdict judges
every stage a request has to pass, a stage that names only the requester beside
somebody who cannot decide no longer reads as decidable, and a request for a
target that does not exist is refused; backend tests pin each of the three.

**Maker.** November held it at 0.7.0 for two items and a grown list. The product
search that made the "New formula" browser spec flaky now stays open while its
form settles. The product list still holds only what has stock, by design, and an
empty list now says that a product created inside a recipe appears there once
it is stocked, which was the gap. The failing shortage specs and the
production-order quantities in the audit log are fixed as well.

For a module you write yourself, the ladder matters less than the habit behind
it: whatever you use as a signal, be able to answer "why 0.6 and not 0.8?" with
something checkable.

## `inventari_min_version` — the platform floor

This is the oldest platform version the module is **known** to run on. Not the
oldest it might run on, and not the one you happened to have installed.

```json
{
  "name": "warranty_tracker",
  "version": "0.3.0",
  "inventari_min_version": "0.9.0"
}
```

### What the platform does with it

At discovery, `_validate_manifest` compares the floor against the running
platform version (`backend/pyproject.toml`, read by
`app.core.version.get_platform_version`). A module that needs more than the
installation has **does not load**:

- it is recorded as rejected, with the reason in words —
  `Module 'warranty_tracker' requires Inventari >= 1.2.0, current version is 0.11.0.`
- the reason is available through `module_registry.get_rejected_modules()`
- the rest of the installation comes up around it

That is deliberately better than the alternative, which is a module that
imports fine today and reaches for a name that does not exist yet later, in
front of a user.

The floor is read from the raw JSON as well. `ModuleManifest` refuses fields
it does not know, so a manifest written for a newer platform would otherwise
fail with pydantic's "Extra inputs are not permitted" before the floor is ever
compared. When the strict parse fails, `ModuleManifest.load` looks at
`inventari_min_version` in the raw file first: a floor above the running
platform is reported as `requires Inventari >= X`, and only a manifest whose
floor is satisfied gets the field-level error.

### `manifest_version` — the shape of the file

`manifest_version` (an integer, default `1` when omitted) says which shape of
`manifest.json` the file is written in. This platform reads
`SUPPORTED_MANIFEST_VERSIONS` from `app/core/module_manifest_schema.py`, which
is `1`. A manifest that declares another value is refused with a sentence that
names the versions this platform reads
(`declares manifest_version 2, which this platform does not read (it reads: 1)`),
whether or not it also carries fields this platform does not know.

### `module.yaml` and `manifest.json` carry some of the same facts

A community package has two descriptors, on purpose. `module.yaml` is read by
the installer before any file is copied and is covered by the package
signature; `manifest.json` is read by the registry at every start. Both carry
`name`, `version`, `inventari_min_version` and `requires`, and both apply the
same name rule (`^[a-z][a-z0-9_]*$`, `MODULE_NAME_PATTERN`). Keep the two in
step when you edit one: `module new-community` writes them in agreement, and a
test (`test_manifest_floor_and_version.py`) pins that.

The floor protects forward only — it says nothing about the platform
**removing** something a module already uses. Removals are announced
instead: deprecated `core_api` surface is registered in
`app/core/_core_api_deprecations.py` with a replacement, a reason and a
`removal_release`, and a unit test fails the build once that release
ships (the same machinery `_event_deprecations.py` runs for events).
Before a release that removes registered surface, bump every affected
module's `version` and — if the module builds against a replacement —
raise its `inventari_min_version` to the release that carries it.

**A retirement has one spelling: `.. deprecated::`.** Prose does not count.
A `core_api` docstring reading "(legacy API)" with "Prefer `x`" underneath
retired a method in every way a reader could tell — and in none the registry
guard could, because that guard matches the literal token. The method then
had no deadline, no entry, and a green build over both. So the rule is
mechanical rather than a matter of judgement: a method that is going away
says so with the token and gets a registry entry with a date. The guard
(`backend/tests/unit/test_core_api_deprecations.py`) reads a method's docstring
in two ways, and an author should know which is which:

- **The first paragraph** is the method's own description. Any retiring word
  there is refused: `legacy`, `deprecated`, `obsolete`, `superseded`, "will be
  removed", "no longer supported".
- **Every later paragraph** is read for retiring *phrases* only: "is
  deprecated", "are deprecated", "is obsolete", "is being removed", "will be
  removed", "to be removed", "will be retired", "superseded by", "no longer
  supported". A sentence of that shape says the method is going away, wherever
  it stands, so it is refused with the method named.

What the guard deliberately lets through below the first paragraph is a bare
word. A legacy *data* shape still being read, or a historical field label, is
ordinary prose about something other than the method, and
`decrypt_for_module` and `get_current_rate_async` say exactly that. Keep such
sentences free of the phrases above ("rows written before the rename carry the
old shape" rather than "the old shape is deprecated"). If a sentence has to use
one of the phrases about something else, the method goes into `_PROSE_EXEMPT`
in that test with the reason, not into a narrower rule. A `.. deprecated::`
block is the registered spelling and is never read as prose, so its own
"will be removed in …" line is fine.

The install also scans packaged community modules for calls to deprecated
`core_api` methods (`validate_deprecated_core_api` in `app/cli/module_validator.py`,
run from `app/cli/module_packaging.py`). It names each call with the release that
removes the method, as a warning: the install is not refused for it, so the author
learns the deadline at install time instead of at the next restart.

### Leaving it out

The field is optional. An empty or absent value means *no constraint*, and the
module loads on any version. That is the honest answer for a module nobody has
actually placed against a floor — it is not a shortcut, it is a different
statement, and it is what every module that predates the field says.

### When to raise it

Raise it when the module starts using something the older platform does not
have: a new `core_api` facade, a new helper in `app.core`, a new extension
point. The floor is a claim about the module's dependencies, so it moves with
them and not with your own release schedule.

Do **not** raise it every time the platform releases. A floor of "whatever came
out last week" makes the field useless: it stops describing what the module
needs and starts describing when its author last looked at it.

A worked way to find the answer: for every platform API the module imports,
find the commit that introduced it and the platform version current at that
commit. The newest one is your floor. That is how the numbers in this
repository were set: thirteen of the nineteen modules with a manifest import
something that arrived after the platform reached 0.9.0, so they declare
`0.9.0`; `nutrition` and `stats` import nothing newer than the
0.8.0 consolidation and declare `0.8.0`; `mcp_server` declares `0.11.0`,
`rentals` `0.13.0`, `sales` and `order_link` `0.14.0`.

## Shipping the new version to an installation

Raising `version` is half of it. The other half is what an installation does
with the new package, and for a long time there was no answer: installing over
a tracked module was refused, and the refusal said to uninstall first — which
ran the module's default `on_uninstall`, an Alembic downgrade to base. The
documented route from v0.1 to v0.2 went through `DROP TABLE`.

```bash
python manage.py module upgrade ./warranty_tracker
python manage.py module upgrade https://github.com/you/mod.git --rev v0.3.0
```

`module upgrade` verifies the package's signature the way an install does,
replaces the module's files rather than copying over them (so a file v0.3
deleted stops running), runs the module's own migrations, and leaves every row
in place. The version in `module_installations` is deliberately *not* updated
by the command: it is what tells the next boot that a bump happened, which is
what makes `on_upgrade(old_version, context)` run — from the new version's
code, once per installation.

So the two halves of a release line up like this:

| In the package | On the installation |
|---|---|
| `version` raised in `module.yaml` and `manifest.json` | `module upgrade` copies the files and runs the migrations |
| a new migration under `migrations/versions/` | applied by that command, before any restart |
| data that has to be reshaped, not just migrated | `on_upgrade`, on the next restart, with the old version in hand |
| nothing else | the tables and their rows are untouched |

Uninstalling is the other direction and it is not a downgrade: it removes the
module's code and **keeps its data**, printing what stays behind before it asks.
Dropping the tables is a separate, explicit `--drop-data`, confirmed by typing
the word `data` — or skipped with `--force`, which exists for unattended
scripts and says so in the output before anything is destroyed. Full description in
[`MODULES_GUIDE.md`](../MODULES_GUIDE.md#uninstall-a-community-module).

## A manifest with both, to copy

<!-- validated: manifest.json -->

```json
{
  "name": "warranty_tracker",
  "version": "0.3.0",
  "inventari_min_version": "0.9.0",
  "display_name": "Warranty Tracker",
  "description": "Track warranties and service dates for equipment.",
  "icon": "shield-check",
  "module_type": "community",
  "requires": ["items"],
  "capabilities": ["database"]
}
```

The manifest schema is strict (`extra='forbid'`), so a typo in a field name is
a rejection, not a silently ignored line. Run
`python manage.py module schema` to export the full JSON Schema for your
editor, and `python manage.py module validate --module <name>` to check one
module.

## See also

- [`MODULES_GUIDE.md`](../MODULES_GUIDE.md) — the full `manifest.json` reference
- [`MODULE_CAPABILITIES.md`](MODULE_CAPABILITIES.md) — what `capabilities` may contain
- [`MODULE_NAMES.md`](MODULE_NAMES.md) — the approved display names, in six languages
