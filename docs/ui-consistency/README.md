# One look across every screen: baseline, matrix, target

This directory measures how far the screens of the app are from the rules in
[`frontend/UI_GUIDELINES.md`](../../frontend/UI_GUIDELINES.md), draws the target as mockups
(open [`docs/ui-consistency/mockups/index.html`](mockups/index.html) in a browser), and lists the work that closes the
gap ([`FIXES.md`](FIXES.md)). It changes no product code.

The aim is consistency **between modules**, with one place to change it: every pattern is
rendered by exactly one shared component (or one small kit of them), so a change there reaches
every module, and a new module assembles its screens from the kit instead of drawing its own.

## 1. How it was measured

- Source: `npm run scan:ui` (every detector) and `npm run check:raw-palette` on the branch's tree,
  plus searches over `frontend/src/modules` and `frontend/src/pages` (the patterns below, counted
  per module, non-test `.tsx`).
- Screens: an isolated stack, signed in as an administrator with the demo data, language Polish,
  every module switched on. 86 routes at 1600 px and at 390 px (172 screenshots), 18 create
  sheets at both widths, the list error state and the loading state of eight lists, one
  per-route probe of button heights, header placement, controls past the right edge and
  elements that scroll sideways.
- Not the main stack and not the public demo.

### 1.1 The detectors are green

`npm run scan:ui` reports **0 findings in all 31 detectors** (the blocking ones included), so the
differences below are what the gates cannot see: they compare *between* screens, which no
per-file rule does. `npm run check:raw-palette` lists **477** raw palette classes in module
screens (print previews excluded).

## 2. Baseline counts per module

Non-test `.tsx` under `frontend/src/modules/<module>`. "Hand `<table>`" is the
`check:hand-built-tables` baseline (42 elements; one of them in `src/components`). "Scroll
wrappers" counts `overflow-x-auto` outside `components/ui` and outside `<pre>`/`<code>` (44).

| module | raw palette | hand `<table>` | scroll wrappers | Radix `Dialog` files | `ModalShell` files | `fixed inset-0` | own `<h1>` | hand pills | hand empty text | raw checkbox | `animate-spin` | header actions `size="sm"` | `ListControlBar` files |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| warehouse | 81 | 11 | 6 | 2 | 0 | 0 | 0 | 3 | 1 | 7 | 13 | 2 | 4 |
| inventory | 71 | 3 | 7 | 0 | 1 | 0 | 0 | 0 | 0 | 2 | 17 | 0 | 9 |
| equipment | 53 | 3 | 4 | 10 | 0 | 0 | 6 ¹ | 0 | 2 | 3 | 16 | 1 | 4 |
| recipes | 41 | 6 | 7 | 0 | 0 | 3 | 1 ² | 2 | 1 | 0 | 23 | 2 | 3 |
| shopping_lists | 33 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 8 | 0 | 1 |
| maker (production) | 29 | 4 | 5 | 0 | 0 | 0 | 0 | 1 | 4 | 0 | 5 | 1 | 2 |
| stats | 27 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 0 | 0 | 0 |
| settings | 27 | 3 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 8 | 0 | 0 |
| shared | 25 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 5 | 0 | 0 |
| webhooks | 19 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| stock_takes | 19 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| nutrition | 11 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| announcements | 9 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| example_widgets | 7 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 |
| launcher | 6 | 0 | 0 | 0 | 0 | 0 | 1 ² | 0 | 0 | 0 | 0 | 0 | 0 |
| approvals | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 1 |
| spaces | 4 | 3 | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 4 | 0 | 1 |
| purchase_orders | 3 | 4 | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 1 | 2 |
| onboarding | 3 | 0 | 0 | 0 | 0 | 0 | 2 ² | 0 | 0 | 0 | 1 | 0 | 0 |
| printing | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 0 |
| api_keys | 2 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| partners | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| rentals | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 1 | 0 | 0 | 0 |
| **total** | **477** | **42** | **44** | **12** | **1** | **5** | **10** | **9** | **14** | **16** | **105** | **7** | **29** |

¹ Public attestation page outside the shell (allowed). ² Print view and pages outside `ModuleShell` (allowed).

Other counts that anchor the fixes:

| what | count |
|---|---|
| list-like pages with no `ListControlBar` (neither in the page nor in what it imports) | 19: warehouse 4, rentals 3, recipes 2, purchase_orders 2, api_keys, equipment, inventory, maker, settings (audit log), spaces, webhooks 1 each |
| pages written as a detail page, each with its own header composition | 12 (product, purchase order, asset, booking, recipe ×2, partner, document, shopping list, batch, stock take, location) |
| shared `Table` files vs hand-built `<table>` | 10 files vs 42 elements |
| `TableOrCards` files | 18 |
| `Sheet` files vs `Dialog` / `ModalShell` / hand overlays | 99 vs 12 / 1 / 5 |
| `Sheet` footers whose Cancel is `outline` vs `ghost` | 9 vs 3 |
| `StatusBadge` files (uppercase 10 px) vs `Badge` files (sentence case) | 6 vs 86 |
| `LoadingSpinner` files / raw `animate-spin` / skeletons | 76 / 88 files / 9 files |
| direct `toast.*` calls vs `runWithToast` | 576 in 183 files vs 13 in 4 files |
| `window.confirm` | 1 (recipes: ingredient defaults) |
| settings pages that use `SettingsSaveBar` | 2 of the 8 modules with a settings page (warehouse, global settings) |
| header buttons of 32 px on the desktop | 5 screens (documents, document templates, putaway rules, meal planner, assets), 7 files set `size="sm"` in `setHeader` |
| header back arrow at 30 px on the desktop | 12 screens |
| phone: header action left of the screen / right | 7 / 16 screens |
| phone: tables scrolling sideways | 2 measured (ingredients without a product, equipment overview) |
| phone: controls past the right edge of the document | 0 (the page never scrolls sideways; the overflow is inside tables and tab rows) |

### 2.1 What did not reproduce

- A barcode over the issuer's name in the built-in document template preview: not reproduced with
  the demo organisation's short name; the preview scales to about 4 px text on a phone and
  is unreadable there.
- English field labels or unit symbols in Polish screens, and money without a currency: not
  found in the text of 86 desktop screens (every amount next to a money label carried its
  currency). These depend on the data typed in; they are not covered by this pass.
- Controls off screen at 390 px in the webhook form: the sheet fits (no overflow); the recipe
  collection sheet was not opened on a phone (see §8).

## 3. Cross-module matrix

Cell = *component that renders it* and, after `/`, *how many hand-rolled renderings exist*. A cell
with more than one rendering, or with no shared component, is a priority finding.

| pattern | warehouse | inventory (+spaces, stock takes) | production (maker) | recipes (+shopping) | equipment | rentals | purchase orders, partners | settings, integrations |
|---|---|---|---|---|---|---|---|---|
| page header | shell `PageHeader` / 2 files with `size="sm"` actions | shell / 0 | shell / 1 | shell / 2 | shell / 1 (+ one header via a sub-component) | shell / 0 (no subtitle) | shell / 1 | shell / 0 |
| list page | `ListControlBar` 4, own 3-row filter, **4 pages without** | `ListControlBar` 11, 2 without | `ListControlBar` 2, 1 without | `ListControlBar` 4, 2 without | `ListControlBar` 4, 1 without | **none: own labelled filter form ×3** | `ListControlBar` 3, 2 without | audit log, webhooks, API keys: **3 without** |
| table | 11 hand `<table>`, 6 wrappers | 6 hand, 10 wrappers (`Table` 5) | 4 hand (`Table` 2) | 7 hand, 7 wrappers | 3 hand (`Table` 1) | cards only | 5 hand (`Table` 2) | 4 hand |
| table on a phone | `TableOrCards` 1, rest scrolls | `TableOrCards` 8, rest scrolls | 1 | scrolls (ingredients without a product) | scrolls (overview widget) | cards | 1 | 3 |
| detail page | own ×2 | own ×4 | own ×3 | own ×3 | own ×2 | own ×1 | own ×2 | – |
| form | `Input`/`NativeSelect`, 7 raw checkboxes | 3 raw checkboxes | none | 0 | 3 raw checkboxes | 1 raw checkbox | 1 raw checkbox | 1 raw checkbox |
| sheet / dialog | `Sheet` 25 files, Radix `Dialog` 2 | `Sheet` 22, `ModalShell` 1 | `Sheet` 6 | `Sheet` 20, hand overlays 3 | **Radix `Dialog` 10**, `Sheet` 1 | `Sheet` 4 | `Sheet` 5 | `Sheet` 8, hand overlays 2 (unit picker, notification tray) |
| settings page | `SettingsSaveBar` + section list | – | own cards, instant save | own switches (native blue) | own cards, no visible save | – | own card with own Save | **two Save buttons on one page** |
| empty state | `EmptyState` 7, hand 1 | `EmptyState` 16, 0 | `EmptyState` 5, hand 4 | `EmptyState` 9, hand 3 | `EmptyState` 7, hand 2 | `EmptyState` 7 | `EmptyState` 6 | `EmptyState` 8, hand 0 (stats: hand 3) |
| loading | `LoadingSpinner` 16 files, raw `animate-spin` 11 files | 19 / 20 | 0 / 5 (uppercase text) | 6 / 22 | 15 / 14 | 4 / 0 | 5 / 0 | 3 / 8 |
| error | `QueryResult` 1 | 3 | 0 | 3 | 0 | 5 | 2 | 0 |
| confirm destructive | `ConfirmDialog` 18 files | 16 | 15 | 12 (+1 `window.confirm`) | 11 | 4 | 8 | 16 |
| toast | direct 113 calls, `runWithToast` 6 | 68 | 66 | 151 | 35 | 0 | 38 (`runWithToast` 7) | 91 |
| badge / status | `Badge` 19, `StatusBadge` 1, hand 3 | 17 | 5, hand 1 | 10, hand 2 | 8, `StatusBadge` 2 | 1, hand 1 | 5 | 13, `StatusBadge` 2 |
| money, quantity | one formatting family (`useFormatMoney`-style helpers, gated) | same | same | same | same | – | same | – |
| date | `DateInput` 10 | 8 | 10 | 3 | 5 | 1 | 2 | 1 |

Reading of the matrix: **forms, sheets (`Sheet`), confirmations and toasts are already one hand**;
the visible differences are in **page header details, list page, table and its phone reading,
detail page, settings page, status badge and the three data states**. These are the patterns with
more than one rendering or none shared.

### 3.1 What a user sees (from the screens)

- Eight lists, eight filter layouts: three rows (documents), tabs with the search (orders), two
  labelled fields (rentals), tabs + sort chips (recipes).
- Four phone cards for the same "a row" (documents with checkbox and menu, orders with an icon, a
  production card with two text buttons, a recipe card with three icon buttons).
- Status in five renderings: 10 px uppercase and 10 px sentence case, 20 px and 24 px high, radius 8
  and fully round, plus a 12 px grey pill for the partner type.
- Detail pages: a product page with five text buttons and a red text "Delete", an asset page with
  four icons and a red bin, a booking page whose title is "Reservation" and the person's name below,
  a partner page with one button and a narrow card.
- Settings: six pages, six compositions, three save models.
- Loading: an uppercase sentence in an empty card, a bare spinner, a spinner with a line of text.
  Error: "An error occurred", "Could not load the batches", or, when the module list fails, a page
  that replaces the whole screen.

## 4. The kit

The proposed kit and the guideline section that will carry each part are in
[`docs/ui-consistency/mockups/03-settings-states.html`](mockups/03-settings-states.html#mapa) (figure 12). In short:

| pattern | component | extends / replaces |
|---|---|---|
| page header | `ModulePage` | wraps `useModulePageHeader` + `PageHeader`; fixes button height, phone alignment, overflow menu |
| list page | `ListPage` | `ModulePage` + `ListControlBar` + `DataList` + three states |
| table / phone cards | `DataTable` + `RecordCard` | one column description → table (desktop), cards (phone); owns the frame and the sideways scroll |
| row actions | `RowActions` | at most two visible, rest in `ActionMenu`; destructive only in the menu |
| detail page | `DetailPage` | back, title, badge, subtitle, actions, one tab style, main card, side panel |
| settings page | `SettingsPage` | section list/tabs, `SettingsSaveBar`, `RelatedScreens` |
| states | `QueryResult` + `ListSkeleton` + `EmptyState` | adds the skeleton and a titled error |
| status | `StatusBadge`/`Badge` | one size and case; one source of colour and word |
| money, quantity, date cells | `MoneyCell`, `QuantityCell`, `DateCell` | thin wrappers over the existing formatters |

## 5. Decisions the mockups put to the maintainer

The mockups follow the guidelines everywhere except the two places where the best-looking target
and the text differ; each is drawn both ways with a recommendation:

1. **Destructive action in a sheet.** §2.13a puts it in the header menu; the rule used so far
   is "set apart on the left of the footer". Drawn as variant A and B in
   figure 7. Recommendation: B, with a red outline (never filled) and the confirmation of figure 8.
2. **Status case.** §1.2 allows uppercase for a status, and `StatusBadge` does it, while 86 files use
   `Badge` in sentence case. Recommendation: sentence case for status, uppercase kept for column
   headers and labels only.

Smaller additions to the guidelines (they do not contradict anything): the phone header actions
keep the right edge (§2.13b says it for card rows only); the table scrolls only inside `DataTable`
and only from `md` up (§2.13/§14.1); a skeleton, not text, for loading and a titled error that
does not replace the page (§13.4); the detail page exception in §2.6 goes away (§11.8 wins).

## 6. What mature interfaces do (structure only; our palette, fonts and API stay)

Read on 2026-12-12 from the public documentation:

- **Odoo 17 views** (documentation, Studio › Views): a *search* view is "added on top of other
  views to filter, group, and search records" and the list/kanban/form share it; "if the Kanban
  view exists, it is used by default to display data on mobile devices instead of the List view".
  Borrowed: one control row above every list (figure 2) and a card reading of a list on a phone
  (figure 3).
- **Carbon design system** (data table, button usage): the toolbar "gives a location for primary
  buttons, search, filtering and other utilities", the toolbar height "should always match the row
  height of the data table", and "each page should have only one primary button". Borrowed: one
  primary action per page at the right edge (figures 1, 5, 7), row and header from one height family
  (figure 3), a danger variant that is a kind of button, not a colour (figure 8).
- **GitHub Primer** (loading, forms): "rely on component-specific patterns before designing your
  own loading experiences"; a skeleton "shows users the general shape of the page", with a single
  announcement for a collection of skeletons. Borrowed: figure 10.
- **Shopify Polaris, Atlassian, Material 3, Linear, Stripe**: only the long-known shape of an
  index table with filters above it, an empty state with an icon, a title, a description and one
  action, and a settings page with a section list and a save bar that appears on change; the
  specific pages for these could not be quoted from this environment, so they are named, not
  cited.

## 7. UX, accessibility and performance check of each pattern

Checked against the UX, accessibility and React-performance guideline sets.

| check | where the target answers it |
|---|---|
| visible focus ring, keyboard order follows the layout | focus state drawn on the field (fig. 6); header actions in reading order |
| contrast 4.5:1 text, 3:1 glyphs | badge pairs are the app's `on-*` tokens on the 100 steps (≥ 4.5:1) |
| meaning never by colour alone | every badge carries a word; overdue adds a dot |
| touch target 44 px, 8 px between | all phone buttons 44 px, 8 px gap (fig. 1, 7) |
| every state drawn | hover, focus, pressed, disabled, loading (skeleton), empty (action), error (retry): figs. 6, 10 |
| errors beside the field, validation on blur | fig. 6 |
| one primary action per screen | figs. 1, 5, 7 |
| destructive: separated, confirmed, undo where possible | figs. 7, 8 |
| tabular figures in money and quantity | `.num` columns, fig. 3–5 |
| truncation with the full text available | cell rule in fig. 4 |
| 150–300 ms motion on shared tokens, reduced motion | toast 200 ms; skeleton animation off under `prefers-reduced-motion` |
| tables become cards or a scroller on a phone | fig. 3 (cards; the scroller only above `md`) |
| long lists virtualised | `ListPage` `virtualize` for lists of several hundred rows (fig. 2 caption) |

## 8. What was not reached

- Real empty lists on every screen: the demo data fills most lists, so empty states were seen
  on seven screens only (labels, archived locations, webhooks, document templates, and three
  empty lists on phones). The others are shown through the code.
- Long lists: only the products list (508 records) is long in the demo data; the others show a
  few rows.
- The stock-take counting screens, the warehouse receive/issue/move flows beyond their first
  screen, the equipment checkout/check-in sheets and the recipe collection sheet on a phone were
  not opened; those are the sheets built on `Dialog`, which are migrated by the work in `FIXES.md`.
- Sign-in and first contact were seen at 1600 px only.
- Dark theme, and the languages other than Polish (German is the longest), were not walked.
- Rentals appear with the demo bookings only; the rental charging, sales and order-link modules do
  not ship yet and follow the approved patterns when they land.
