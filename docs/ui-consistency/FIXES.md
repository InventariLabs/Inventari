# Work that closes the gap

Order: **shared kit first** (K1–K8: one component per pattern, with its guideline section), then
**per-module migrations** (M1–M8, each depends on the kit parts it uses), then **gates** (G1–G9:
one per rule that has none, so a module cannot drift again). Gates are ratchets: their baseline is
the count at the time they land, and a count may fall, never rise.

Every package names its screens, the guideline section it quotes, the mockup figure, and the count to
bring to zero. Counts are from [`README.md`](README.md) §2. Figures are in
[`mockups/`](mockups/index.html). Work packages that need a decision from the maintainer are
marked **needs decision**.

## Shared kit (these reach every module at once)

| id | package | quotes | figure | count to zero |
|---|---|---|---|---|
| K1 | **Module page header contract.** `ModulePage` wraps `useModulePageHeader`; header actions are always default height (40 px desktop, 44 px phone), the primary at the right edge, secondary actions before it, the rest in an overflow menu; on a phone the actions drop under the title and keep the right edge; back arrow at button height. | §2.6, §11.3, §11.4, §2.13b | 1 | `size="sm"` in `setHeader` actions: 7 files; 32 px header buttons: 5 screens; 30 px back arrows: 12 screens; phone actions on the left: 7 screens |
| K2 | **`DataTable` + `RecordCard`.** One column description renders the table (desktop) and the cards (phone). Owns the frame, header fill, row height, right-aligned tabular numbers, status column, row actions at the right end, and the only sideways scroll (`ScrollRow` fade, sticky first column, from `md` up). `MoneyCell`, `QuantityCell`, `DateCell` as column kinds. | §2.13, §14.1, §14.1a–b, §14 | 3, 4 | hand `<table>`: 42; `overflow-x-auto` wrappers: 44; tables scrolling sideways at 390 px: 2 |
| K3 | **`ListPage`.** `ModulePage` + `ListControlBar` + `DataList` + the three states; extends `ListControlBar` for what rentals and the document register need (a labelled select, a date-range chip, sort chips) so no page keeps its own filter form; optional `virtualize` for lists of several hundred rows. | §2.7, §11.1, §11.6, §11.7 | 2 | list pages without a control bar: 19 |
| K4 | **`RowActions`.** At most two visible actions on a row, the rest in `ActionMenu`, a destructive one only in the menu and confirmed; icon buttons keep a 44 px touch target on a phone. | §2.13a, §2.13b, §2.13c | 2, 3 | rows with three or more visible actions (the products row has five; measured by gate G2) |
| K5 | **`DetailPage`.** Back link, title, status badge, subtitle, actions (one primary, overflow menu with the destructive one), one tab style, main card with a two-column label→value grid, a 320 px side panel that goes under the card on a phone. Removes the "own hero header" exception. | §11.8, §2.6, §2.3 | 5 | detail pages with their own header and tab style: 12 |
| K6 | **`SettingsPage`.** Named sections (list on desktop, tabs on a phone), one save model through `SettingsSaveBar` (appears on change, with Discard), a `RelatedScreens` row at the foot of a section, `Advanced` closed by default. The native checkbox/switch is replaced by the app's own. | §11.9, §2.14a, §5.4 | 9 | settings compositions: 6 → 1; pages with their own Save or two Saves: 4; raw checkboxes: 16 |
| K7 | **Sheet header and footer.** One Cancel style (outline), a header with title and an optional one-sentence description, the primary named after the action, and a footer slot for a destructive action. **Needs decision** on where the destructive action goes (A: header menu, B: footer left); the slot is built for the chosen one. | §4.3, §13.3, §2.13a | 7, 8 | sheet footers with a ghost Cancel: 3 |
| K8 | **States.** `ListSkeleton` for loading (one announcement, reduced motion honoured); `QueryResult` error with a title naming what failed, a sentence and a retry that does not replace the page; module-list failure shown inside the shell; `EmptyState` for every list. | §11.7, §13.4 | 10 | raw `animate-spin` loaders: 105 occurrences in 88 files; uppercase loading texts: 2 lists; hand empty text: 14; error variants: 3 |
| K9 | **One status badge.** `StatusBadge`/`Badge` render one size (12 px, 24 px high), sentence case, a dot with the word for failing states; the uppercase variant goes. **Needs decision** (see README §5). | §1.2, §2.4, §13.2 | 4 | status renderings: 5; hand pills: 9 |
| K10 | **Guideline text.** Add the kit to §0.2/§2.1 and the sections named above; remove the §2.6 detail-page exception; add the phone rule for header actions; add the table-scroll rule. | §0.2, §2.1 | 12 | – |

## Per-module migrations (depend on the kit packages named)

| id | package | after | screens and counts to zero |
|---|---|---|---|
| M1 | **Equipment**: ten `Dialog`-based windows onto `Sheet`; asset and campaign pages onto `DetailPage`; tables onto `DataTable`; settings onto `SettingsPage`; header `size="sm"`. | K1, K2, K5, K6, K7 | Radix `Dialog` files 10 → 0; hand `<table>` 3 → 0; raw checkboxes 3 → 0; raw palette 53 → 0; detail pages 2 |
| M2 | **Warehouse**: the three-row document filter onto `ListControlBar`; tables onto `DataTable`; two `Dialog` windows onto `Sheet`; document detail onto `DetailPage`; header `size="sm"`. | K1, K2, K3, K5, K7 | hand `<table>` 11 → 0; Radix `Dialog` files 2 → 0; raw checkboxes 7 → 0; raw palette 81 → 0; header `size="sm"` 2 → 0 |
| M3 | **Inventory, spaces, stock takes**: row actions onto `RowActions` (products list), `ModalShell` in the product editor onto `Sheet`, tables onto `DataTable` (including the label pool actions and the archived locations Restore), detail pages onto `DetailPage`. | K2, K3, K4, K5, K7 | hand `<table>` 6 → 0; `ModalShell` 1 → 0; scroll wrappers 10 → 0; raw checkboxes 3 → 0; raw palette 94 → 0 |
| M4 | **Production**: tables (batches), cards, hand empty text, one hand pill; recipe and run detail onto `DetailPage`; settings onto `SettingsPage`; header `size="sm"`. | K1, K2, K5, K6, K8, K9 | hand `<table>` 4 → 0; hand empty 4 → 0; raw palette 29 → 0; spinner-with-uppercase text 1 → 0 |
| M5 | **Recipes and shopping lists**: ingredients-without-a-product table onto `DataTable` (cards on a phone); three hand overlays and the finished-recipe screen onto the kit or an allowed full-screen; the browser `confirm` onto `ConfirmDialog`; settings with native switches onto `SettingsPage`; header `size="sm"`. | K1, K2, K6, K8 | hand `<table>` 7 → 0; hand overlays 3 → 0; `window.confirm` 1 → 0; hand pills 2 → 0; raw palette 74 → 0; raw `<input>` 1 → 0 |
| M6 | **Rentals**: bookings, kits and blocks onto `ListPage`; booking page onto `DetailPage` (title is the booking, name below is the subtitle); the own filter form removed; hand pill and raw checkbox. | K1, K3, K5, K9 | list pages without a control bar 3 → 0; hand pills 1 → 0; raw checkboxes 1 → 0 |
| M7 | **Purchase orders and partners**: tables onto `DataTable`, row actions (Edit / Confirm / menu) onto `RowActions`, order detail onto `DetailPage`, own Save onto `SettingsPage`. | K1, K2, K4, K5, K6 | hand `<table>` 5 → 0; scroll wrappers 6 → 0; header `size="sm"` 1 → 0; own Save 1 → 0; raw palette 4 → 0 |
| M8 | **Settings, integrations and the rest** (settings, webhooks, API keys, approvals, stats, announcements, shared): audit log, API keys and webhooks onto `ListPage`; the two Save buttons on the general settings onto one save bar; unit picker and notification tray onto the kit; raw palette. | K2, K3, K6, K8 | hand `<table>` 4 → 0; hand overlays 2 → 0; hand empty (stats) 3 → 0; list pages without a control bar 3 → 0; raw palette 142 → 0 (including nutrition, example widgets, launcher, onboarding and printing, 29) |

## Gates (one per rule that has none)

| id | gate | what it fails on | baseline | after |
|---|---|---|---|---|
| G1 | `check:header-actions` | `size="sm"` or a fixed height in `setHeader` actions | 7 files | K1 |
| G2 | `check:list-page` | a page that renders a list (`useFilteredList`, a table or cards) with no `ListControlBar`; a row component with more than two visible action buttons | 19 pages | K3, K4 |
| G3 | `check:overlays` | Radix `Dialog`, `ModalShell` or `fixed inset-0` outside `components/ui` (full-screen modes listed with a reason) | 18 files | K7 |
| G4 | `check:table-frame` | a `<table>`/`Table` outside `DataTable`; `overflow-x-auto` around a table | 42 + 44 | K2 |
| G5 | `check:states` | a raw `Loader2` + `animate-spin` outside `Button`/`LoadingSpinner`; a centred "empty" paragraph where `EmptyState` belongs; uppercase loading text | 105 + 14 | K8 |
| G6 | `check:badges` | `rounded-full` + tint classes outside `Badge`; `uppercase` on a status | 9 + 6 files | K9 |
| G7 | `check:raw-controls` | `<input type="checkbox">`/`radio` outside `Checkbox`; a native `confirm()` (an ESLint `no-restricted-globals` covers the second) | 16 + 1 | K6 |
| G8 | `check:detail-page` | a page that passes `backTo` to the header and renders its own tab style | 12 pages | K5 |
| G9 | phone check in the browser suite | at 390 px: no table scrolls sideways, header actions keep the right edge, every button is 44 px (40 px at 1600 px) across every module route | 2 tables, 7 screens, 5 screens | K1, K2 |

A gate is written like the existing ones: one script in `frontend/scripts/`, one line in
`package.json`, one in `make check-frontend`, a baseline file, and a planted violation to prove
the exit code before it is believed.
