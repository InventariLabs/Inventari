# Inventari — Frontend UI Guidelines

> **This file is the single source of truth for all frontend styling decisions.**
> AI agents and developers MUST follow these rules when creating or modifying UI components.

---

## 0. Read this first

Read this section for any UI change, then the sections below for what your change touches.
The rest of the file is reference: you do not need it end to end.

1. **Use the component, never hand-rolled markup** — §2.1 lists them, §0.2 maps "I need to…" to
   one, §13 lists the helpers (`<Sheet>`, `<StatusBadge>`, `<EmptyState>`, `<QueryResult>`,
   `runWithToast`).
2. **`className` is appearance, never geometry the component already declares** — a width, a
   height or a margin it states is changed through a variant or `wrapperClassName` (§2.0).
3. **Colour by meaning**: `success-*` for "it worked", `accent-*` only for profile-tinted emphasis,
   `text-on-*` for text on a tint (§1.1).
4. **Type**: the scale is 10/12/14/16/18/20, `font-semibold` for titles only (§1.2).
5. **A page inside `ModuleShell`** hands its header to `useModulePageHeader()` and returns
   `<div className="space-y-4 md:space-y-6">` — no `<h1>`, no `<PageContainer>` (§2.6, §11); a list page starts
   with `<ListControlBar>` (§2.7).
6. **A modal or sheet is `<Sheet>`** with `SheetHeader`, `SheetBody`, `SheetFooter` + `SheetActions`
   (§4.3); one Escape closes one layer.
7. **Every user-visible string** is an i18n key in the six maintained languages — en, pl, de, fr,
   es, pt — (`frontend/AGENTS.md` §4).
8. **A settings page** has one save model, named sections with navigation, and its links to other screens
   set apart from the fields (§11.9).

**What the gates already catch.** These run in `make check-frontend` (and `npm run lint:ui` /
`npm run scan:ui`), and each prints the rule it enforces; the sections below give the why only where
the message does not: sizes off the type scale (`check-type-scale`), `border-2`, a `<select>` without
`appearance-none`, a mis-sized `ChevronDown` in `components/ui/`, geometry over `size="icon"`, a
filled destructive button in a row (§2.10, §2.13a — `lint:ui`), a label without a field, a
destructive action in a neutral variant, a hover-only reveal (`lint:ui`), a `<Sheet>` without a
scroll layer, a footer with widths on its buttons or two action rows (§4.3 — `lint:ui`), a page
`<EmptyState>` without a description (`check:empty-state`), `...` in a catalogue string
(`check-i18n-keys`), a native `input[type=date]` (§2.8), a hand-written z-index number (§4.1), a raw
`slate-*` or `emerald-*` class (§1.1), a `Button` icon off the sizes its button allows (§6 — all
`lint:ui`) and, in a module screen outside a print preview, a colour from Tailwind's own palette
instead of the theme's (`bg-white`, `text-zinc-500` — `check:raw-palette`: a file the change touches may hold fewer than at its base, never more). `npm run scan:ui` reports every detector, blocking or not, and never fails. Why a rule
is what it is — the measurements behind it — is in [`UI_RATIONALE.md`](UI_RATIONALE.md), not here.

### 0.1 What to read for your change

| Your change                              | Read                                            |
| ---------------------------------------- | ----------------------------------------------- |
| A new list page                          | §11.1, §2.7, §11.6, §11.7, §13.4, §14.1, §14.1a |
| A detail page                            | §11.8, §2.6, §11.4                              |
| A form, or a field in one                | §2.10, §2.8, §2.0, §5                           |
| A modal, a sheet or a picker             | §4.3, §4.1, §13.3                               |
| A list of products, or what a row opens  | §4.5, §14.1                                     |
| Buttons and the actions on a row         | §2.2, §2.13a, §2.13b, §2.13c, §11.4             |
| A settings page or a module's navigation | §11.9, §2.14, §2.14a                            |
| Colour, type, spacing, borders           | §1, §2.9, §2.12                                 |
| A status, a badge, a count               | §2.4, §13.2                                     |
| Words the reader sees                    | §14, `frontend/AGENTS.md` §4                    |
| A row that scrolls sideways, or tabs     | §2.13, §2.5                                     |
| Headings, icons, motion, accessibility   | §2.11, §6, §7, §8                               |

### 0.2 Quick decision matrix

| "I need to..."                    | Use this                                                  |
| --------------------------------- | --------------------------------------------------------- |
| State what a page offers          | `<PageActions actions={[…]}>` in the header (§11.4)       |
| Show a clickable action           | `<Button variant="..." size="...">`                       |
| Wrap content in a box             | `<Card>` + `CardHeader/Content/Footer`                    |
| Show status text                  | `<Badge variant="...">`                                   |
| Collect text input                | `<Input label="..." error={...}>`                         |
| Choose from a list                | `<Select>` (few items) or `<SearchableCombobox>` (many)   |
| Display an icon                   | Lucide import or `<DynamicIcon name="...">`               |
| Confirm a destructive action      | `<ConfirmDialog>` from `components/ui/`                   |
| Show a full-screen loading state  | `<LoadingSpinner>`                                        |
| Layout 2 fields side by side      | `grid grid-cols-1 md:grid-cols-2 gap-4`                   |
| Start a new list/dashboard page   | Copy the canonical layout from §11.1                      |
| Write a page title                | `text-lg md:text-xl font-semibold text-on` (§11.2)        |
| Add a "Create" CTA to page header | `PageActions`, the action with `role: "create"` (§11.4)   |
| Add search + filters bar          | Follow toolbar pattern from §11.6                         |
| Draw a list of records on a phone | `PhoneListTop` + `PhoneList` / `PhoneListRow` (§14.7)     |
| Turn a view option on or off      | `<Switch>` (§5.4)                                         |
| Show an empty list state          | `<EmptyState>` (§11.7, §13.4)                             |
| Create a detail page with "back"  | Follow detail header pattern from §11.8                   |
| Create a new modal/sheet          | `<Sheet>` from `components/ui/` (§13.3)                   |
| Show an entity status             | `<StatusBadge status={...}>` (§13.2)                      |
| Run one-off action + toast        | `runWithToast(fn, {...})` (§13.1)                         |
| Render loading/error/data states  | `<QueryResult query={...}>` (§13.4)                       |
| Resize or reposition a component  | A variant, or `wrapperClassName` — not `className` (§2.0) |
| Add an action row to a modal      | `<SheetFooter>` + `<SheetActions>` (§4.3)                 |

---

## 1. Design Tokens

### 1.1 Color Palette (named in `tailwind.config.js`, valued in `src/index.css`)

| Token        | Tailwind prefix | Main shade | Usage                                                                |
| ------------ | --------------- | ---------- | -------------------------------------------------------------------- |
| **Primary**  | `primary-*`     | `700`      | Brand actions; text and links through `text-on-primary`              |
| **Accent**   | `accent-*`      | `500`      | Profile identity / positive emphasis (repainted per product profile) |
| **Success**  | `success-*`     | `500/600`  | Semantic "it worked": confirmations, completed/available statuses    |
| **Danger**   | `red-*`         | `500/600`  | Delete, errors                                                       |
| **Warning**  | `amber-*`       | `500/600`  | Warnings, expiring items                                             |
| **Info**     | `blue-*`        | `500/600`  | Informational, neutral modals                                        |
| **Neutrals** | `gray-*`        | Zinc-based | Text, borders, backgrounds                                           |
| **Freezer**  | `freezer`       | `blue`     | Freezer storage type                                                 |
| **Fridge**   | `fridge`        | `sky`      | Fridge storage type                                                  |
| **Pantry**   | `pantry`        | `amber`    | Pantry storage type                                                  |
| **Module**   | `bg-module-*`   | one value  | A module's identity behind its icon (§6); never a status or control  |

#### ⛔ RULE: Use `success-*` for success semantics — NEVER raw `emerald-*`, and not `accent-*`

Product profiles repaint `accent-*` (and `primary-*`) with the profile's identity colour
(ADR-013), so `accent-*` is **not** guaranteed green and must not carry the "it worked" signal.
The `success` token maps to emerald values for every profile. Use `success-*` for success
buttons, badges, and completion feedback; keep `accent-*` only for profile-tinted positive
emphasis that is not a status signal (progress bars, highlighted values).
The only exception is where `emerald` is needed for non-semantic decorative purposes (e.g., checkbox accent color where Tailwind requires a standard color name).
`success-palette-literal` (`lint:ui`) fails on a raw `emerald-*` / `green-*` class, and
`slate-palette-literal` (`lint:ui`) on a raw `slate-*` one — the neutral is `gray-*`. A colour the
user picks as an identity (a category or widget swatch) is neither status nor chrome and says so at
the call site: `ui-pattern: palette-identity — <why the token would be wrong here>`.

#### Common color combos

| Context            | Classes                                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Primary button     | `<Button>` (default) — `bg-primary-700 hover:bg-primary-800 active:bg-primary-900 text-white`, `dark:bg-primary-800` |
| Success button     | `<Button variant="success">` — `bg-success-800 hover:bg-success-900 active:bg-success-900 text-white`                |
| Danger button      | `<Button variant="destructive">` — `bg-red-600 hover:bg-red-700 active:bg-red-800 text-white`                        |
| Success badge/pill | `bg-success-100 text-on-success` (no border)                                                                         |
| Danger badge/pill  | `bg-red-100 text-on-danger` (no border)                                                                              |
| Warning badge/pill | `bg-amber-100 text-on-warning` (no border)                                                                           |
| Info badge/pill    | `bg-blue-100 text-on-info` (no border)                                                                               |
| Ghost hover        | `hover:bg-surface-raised active:bg-surface-raised` (`<Button variant="ghost">`)                                      |
| Selected/active    | `bg-primary-50 border-primary-500 text-on font-semibold`                                                             |

A filled button is the `<Button>` variant, never these classes by hand: the steps are where white
labels clear WCAG AA in both themes, and `Button.tsx` says why each one sits where it does.
The success button marks the chosen member of a set; it is never a call to action (§2.2).

#### ⛔ RULE: Coloured text on a coloured tint uses `text-on-*` — never a ramp step

The status tints flip to **dark tints** under `.dark` — `success-50…400`, and `red-`, `amber-`,
`blue-` `50…200` (their higher steps are plain Tailwind colours that do not flip) — because they carry
backgrounds. A component that also reads a step from that range for its text gets a
dark-on-dark pair in dark mode (the measurement is in `UI_RATIONALE.md` §1.1).

- Pair the status tint — `bg-<status>-100` for a badge, `bg-<status>-50` for a larger fill
  such as a callout — with **`text-on-success` / `text-on-danger` / `text-on-warning` /
  `text-on-info`**. Those four tokens are the text half of the pair and flip with the theme,
  so the component needs **no `dark:` override**, and no border either (§2.12).
- `src/components/ui/__tests__/statusTokenContrast.test.ts` computes the ratios from the
  token values in `index.css` and fails below 4.5:1 in either theme.

#### ⛔ RULE: An active/selected state tints the background — the label stays on `text-on`

Brand-coloured text on a brand-coloured tint cannot be made safe centrally: product profiles
repaint the whole `primary-*` ramp with their own hue (ADR-013), so the pair's contrast
depends on data the shell does not control (`UI_RATIONALE.md` §1.1).

Carry the state with `bg-primary-50` + `border-primary-500` + `font-semibold` and leave the
label on the neutral `text-on`, which is high-contrast in both themes by construction.

### 1.2 Typography

**Font family**: Red Hat Text for all interface text (`font-sans` in tailwind.config.js), and Red Hat
Display for `h1` and `h2` titles (`src/index.css`). `font-size-adjust` on `:root` sets how large both
are drawn (form controls too: the browser resets it on them, so `index.css` hands it back), and it is
the one place where the size of the letters changes; a screen or a module never sets its own:

| Text            | Below `md` and on paper  | From `md` up           |
| --------------- | ------------------------ | ---------------------- |
| Every size      | 0.54, as its number says | 0.49, a tenth smaller  |
| `text-[10px]`   | 0.54, drawn at 11px      | 0.54, drawn at 11px    |
| Headline figure | 0.54, drawn at 22px      | 0.646, drawn at 26.5px |

The class keeps its number and its line height, so controls, fields and spacing stay as they are.
Red Hat Display is
drawn tight, so an `h1` or `h2` takes no `tracking-tight`, `CardTitle` and `DialogTitle` included
(`typeface.test.ts` fails on one). Red Hat has no Cyrillic, so Golos Text follows it in both stacks
for Russian: four faces, declared for the Cyrillic range only, so a page in another language never
fetches them.

| Role                   | Classes                                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| Page title             | `text-lg md:text-xl font-semibold text-on`                                                                |
| Card title             | `text-sm md:text-lg font-semibold text-on` (`CardTitle`, an `h2`)                                         |
| Sheet or dialog title  | `text-base md:text-lg font-semibold text-on` (`SheetTitle`, `DialogTitle`)                                |
| Section title          | `text-sm md:text-base font-semibold text-on`                                                              |
| **Record name**        | `text-sm font-semibold text-on`                                                                           |
| Body text              | `text-sm text-on-secondary`                                                                               |
| Secondary/hint text    | `text-sm text-on-secondary font-medium`                                                                   |
| Muted/disabled text    | `text-on-muted`                                                                                           |
| Form label             | `FIELD_LABEL_CLASS`: `text-xs font-medium text-on-secondary`; uppercase with `tracking-wide` from `md` up |
| Micro label (metadata) | `text-[10px] font-medium uppercase tracking-widest text-on-muted`                                         |
| Phone bar label        | `text-xs`, `font-semibold` on the open tab; sentence case (§2.14)                                         |
| Code/mono              | `font-mono text-[10px] font-bold tracking-tighter`                                                        |

#### ⛔ RULE: each weight has one job

| Weight              | Its one job                                                                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `font-semibold` 600 | **Titles only**: page (20), card (18), section (16), **record name (14)**, a step less each on a phone — and the selected state (§1.1). |
| `font-medium` 500   | Labels: form label, column header, micro-label, status pill.                                                                            |
| (none) 400          | Content and data. Digits get `tabular-nums`, not weight.                                                                                |
| `font-bold` 700     | **Retired**, except a monospace code — there weight is the only thing separating a serial from prose.                                   |

- **Nothing below `text-sm` may carry `font-semibold`** (`check-type-scale` fails on it). A
  micro-label is the smaller and lesser of the two label roles; the heavier weight inverts the pair.
- **A monospace code is exempt from both weight rules.** On a serial, SKU or
  label, weight is the only thing separating the code from prose, so
  `font-mono` lines follow the Code/mono token above and the type-scale gate
  skips them. The exemption covers _codes_, not data: quantities, prices and
  totals set in `font-mono` are still data and obey the table.
- **Digits get `tabular-nums`, not weight — with one step of emphasis.** Data
  sits at 400; the row's _primary_ figure (the quantity in a stock row, the
  gross in a register row) may step up to `font-medium`. In dense tables
  secondary figures render `text-xs`, the primary figure `text-sm` — size
  ranks within the role, weight never leaves it.
- Size ranks _within_ a role; weight names _which_ role. Both axes only work
  while each says one thing.
- **Every table cell declares its own size; an inherited 16 px is out of
  scale.** No size class means the root's step — one above the sizes a table
  is meant to use — and the type-scale gate is line-scoped: it sees declared
  sizes and weights, never what a cell inherits. Name the step on the cell,
  or once on the row where the children agree, the way the products list sets
  the column-header classes on its `<tr>` and carries them down.

#### ⛔ RULE: uppercase is a label role, a column header or a status, nothing else

The label roles are the two uppercase rows of the table above — form label and micro label. Below `md` a form label is in sentence case too, and the heading of a form's part
takes `PHONE_FORM_SECTION_TITLE` (14px semibold) to stand above it. Content is never uppercase: the signal "this is a label" dies when fifty
things are labels.

- `<Badge>` is sentence case. `<StatusBadge>` adds the uppercase back.
- Counters, meta, chips, buttons and section captions are sentence case.

#### ⛔ RULE: the type scale is 10 / 12 / 14 / 16 / 18 / 20

`text-[10px]` is the only bracketed size in the product; everything else is a
Tailwind step. 7, 8, 9, 11 and 13px are not sizes — `frontend/scripts/check-type-scale.mjs`
fails the build on a new one, and on a step above `text-xl`.

Headline figures are drawn by `StatStrip` (a label, the figure, a note) at every width, never as a
card each; what draws those figures again (a bar of the two weights) is the strip's `footer`, in the
same frame. A figure that stands alone is a `StatFigure`, the same figure without the strip. Its class
is `text-xl`, and from `md` up it is drawn at 26.5px, larger than the scale's 20px (`.stat-figure` in
`index.css`). In a sheet or a column the strip takes `narrow`. A total inside a table or a list row
stays ordinary text. `check-headline-figures.mjs` fails the build on a figure drawn by hand and names
the other large text, each with its reason. Two places write a step above 20px, and the gate names them: the
active step and its timer in cooking mode (`StepCard`), read across the kitchen, and the product's
name on the sign-in page's brand panel (`AuthLayout`), which is a logo.

**Text token values** (WCAG AA ≥4.5:1 for sub-18px text on `surface-bg`/`surface-card`):

| Token              | Light    | Dark     | Contrast (card, light/dark) |
| ------------------ | -------- | -------- | --------------------------- |
| `--text-primary`   | zinc-900 | zinc-50  | 17.7:1 / 14.3:1             |
| `--text-secondary` | zinc-600 | zinc-300 | 7.7:1 / 10.1:1              |
| `--text-muted`     | zinc-500 | zinc-400 | 4.8:1 / 5.8:1               |

Brand-coloured text is `text-on-primary`, warning text `text-amber-700` or `text-on-warning`: the 500
and 600 steps miss 4.5:1 on a card and stay for icons and borders. An `opacity-*` on small text takes
it under the minimum too.

**⛔ RULE: focus is the `ring` token, 3:1 on every surface**
A focused element gets a 2px outline in `--ring` from `src/index.css` and needs no class. `--ring` is
`primary-700` in light and `primary-500` in dark, so it follows the profile's palette. A field draws
`border-ring` with a faint `ring-ring/20` glow; a control that draws its own ring, such as `<Button>`,
uses `ring-ring`. Where the row fills a card that clips it, the ring goes inside: `-outline-offset-2`,
or `focus-visible:ring-inset` on a `<Button>`. `focus-ring-token` (`lint:ui`) fails on a palette step,
a faint ring without its border, or a ring without a colour.

**⛔ RULE: `text-on-muted` never sits directly on `surface-raised` / `surface-inset`**
Muted text measures 4.4:1 (light) / 4.1:1 (dark) on `surface-raised` and 3.8:1 (light) on
`surface-inset` — below AA for small text.
Use `text-on-secondary` there instead (≥6.1:1 in both modes). Icons on those surfaces may
stay muted (non-text contrast needs only 3:1).

#### ⛔ RULE: Form labels always use `font-medium` — NEVER `font-bold`

`Input`, `Select`, `Textarea` and `DateInput` share one label: the Form label row above. A
custom field (`DynamicFieldsCard`, any other) matches it rather than writing its own.

### 1.3 Spacing Scale

| Use case           | Standard values                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Inline gaps        | `gap-1.5` (xs), `gap-2` (sm), `gap-3` (md)                                                                        |
| Section gaps       | `gap-4` (lg), `gap-4 md:gap-6` (xl)                                                                               |
| Card padding       | `p-6`                                                                                                             |
| Modal padding      | `p-5` header, `px-5 pt-3` footer (`SheetHeader`/`SheetFooter`); `p-5` body, by the caller (`SheetBody` sets none) |
| Page container     | `p-3 lg:p-4 2xl:p-6 3xl:p-8`                                                                                      |
| Form section space | `space-y-3.5 md:space-y-5`                                                                                        |
| Form field space   | `space-y-1.5` (label-to-input)                                                                                    |
| Section divider    | `border-t border-border mt-4 pt-4`                                                                                |

A divider separates **sections of a form**. A list card is not a form: its
header and its action row are already told apart by spacing and by the
contrast of the buttons, so a rule across the middle only adds a line to
look at. Card footers carry `pt-3` and no border.

### 1.4 Border Radius

| Component                       | Radius           |
| ------------------------------- | ---------------- |
| Button (sm/md)                  | `rounded-lg`     |
| Button (lg)                     | `rounded-xl`     |
| Card, a list's frame on a phone | `rounded-xl`     |
| Form control (all)              | `rounded-lg`     |
| Badge                           | `rounded-lg`     |
| Modal (desktop)                 | `rounded-2xl`    |
| Bottom sheet (mobile)           | `rounded-t-3xl`  |
| Bottom sheet (desktop)          | `sm:rounded-2xl` |
| Confirm dialog                  | `rounded-2xl`    |

### 1.5 Shadows

| Context                      | Class              |
| ---------------------------- | ------------------ |
| Card default                 | none (border only) |
| Card elevated                | `shadow-md`        |
| Card hover                   | `hover:shadow-lg`  |
| Button primary               | `shadow-sm`        |
| Modal                        | `shadow-xl`        |
| Dropdown menu                | `shadow-2xl`       |
| Select listbox, date popover | `shadow-lg`        |

---

## 2. Component API Reference

### 2.0 Who owns which class

The rest of this document says what things should look like. This section says
**who gets to say it** — the component, or the call site — because most of the
visual bugs a review keeps missing are neither party being wrong about the look.
They are the call site restating geometry the component had already declared,
in a way that only half works.

| Layer                         | Owner     | Declared as                                       |
| ----------------------------- | --------- | ------------------------------------------------- |
| Height of a control           | component | `size` on `<Button>`, the base classes on a field |
| Width of a field's box        | call site | `wrapperClassName`                                |
| Width of a footer's buttons   | component | `<SheetActions>`                                  |
| Overflow of a horizontal row  | component | `<ScrollRow>`, `<TabsList>`                       |
| Colour, type, padding, radius | call site | `className`                                       |

So: **`className` describes appearance, never geometry the component has already
declared.** A width, a height, a margin or a share of a flex row that the
component states is not yours to restate from outside — either the component
offers a variant for what you need, or it needs one adding.

`npm run lint:ui` (in `make check-frontend`; the commit hook does not run it) fails on a class that
restates one (`button-size-override`, `field-box-class`, `label-line-box`, `footer-half-width`), each
detector printing why and the variant or prop to use instead; `npm run scan:ui` lists every finding
(`frontend/scripts/ui-patterns/`). What the messages do not say: a class moved to the wrapper changes
meaning — `w-fit` where you meant "as wide as its content", `focus-within:` where you had `focus:` (a
box never takes focus itself).

### 2.1 Mandatory Components — ALWAYS use these

> **⛔ NEVER write inline button/card/input/badge styles. Use the component from `src/components/ui/`.**

| Component              | Import from                        | When to use                     |
| ---------------------- | ---------------------------------- | ------------------------------- |
| `<Button>`             | `components/ui/Button`             | ALL clickable actions           |
| `<Card>` family        | `components/ui/Card`               | ALL content containers          |
| `<Input>`              | `components/ui/Input`              | ALL text inputs                 |
| `<Select>`             | `components/ui/Select`             | Icon and colour pickers         |
| `<NativeSelect>`       | `components/ui/NativeSelect`       | Option-based selects            |
| `<SearchableCombobox>` | `components/ui/SearchableCombobox` | Searchable dropdowns            |
| `<Badge>`              | `components/ui/Badge`              | Status labels, tags             |
| `<ConfirmDialog>`      | `components/ui/ConfirmDialog`      | Destructive action confirmation |
| `<Checkbox>`           | `components/ui/Checkbox`           | Every on/off setting (§5.4)     |
| `<DynamicIcon>`        | `components/ui/DynamicIcon`        | Icons by name string            |
| `<ModuleIcon>`         | `components/ui/ModuleIcon`         | A module's icon square (§6)     |
| `<DateInput>`          | `components/ui/DateInput`          | ALL date fields (§2.8)          |
| `<Tabs>` family        | `components/ui/Tabs`               | ALL tab navigation (§2.5)       |
| `<ListControlBar>`     | `components/ui/ListControlBar`     | Controls of a list page (§2.7)  |
| `<HelpField>`          | `components/ui/HelpField`          | A rare field's "?" (§2.13d)     |

`make component-catalogue OUT=<folder>` builds one HTML page that shows these controls live, from
`frontend/catalogue/`. A new shared control, or a new variant or size of one, gets its specimen in
`catalogue/specimens.tsx` and its Polish name in `catalogue/pl.json`; `check:component-catalogue`
fails on a `<Button>` or `<Badge>` one that has none.

### 2.2 Button variants

```tsx
// Primary action (main CTA)
<Button variant="primary">Save</Button>

// Secondary action
<Button variant="secondary">Cancel</Button>

// Outline (less emphasis)
<Button variant="outline">Filter</Button>

// Ghost (minimal)
<Button variant="ghost" size="icon" aria-label={t("common:a11y.close")}><X size={18} /></Button>

// Danger, filled — the confirmation dialog's own action only (§2.13a); `destructive` is the same
<Button variant="danger">Delete</Button>

// Danger in a row — the label carries the warning at rest (§2.13a)
<Button variant="ghostDanger">Deactivate</Button>

// No variant renders `default`, the same as `primary`; `link` is an underlined text action
<Button variant="link">Learn more</Button>

// Success (marks the chosen member of a set — a state, never an action; see below)
<Button variant="success" aria-pressed>Chosen</Button>

// Sizes: sm, md (default), lg; icon (no frame, a 44px square on a phone),
//        iconSm (h-8 w-8), inline (intrinsic), row (full width, height from
//        content), content / contentSm (height from content).
//        How tall each is drawn: "The height of a control" below
<Button size="sm">Small</Button>

// Loading state
<Button isLoading>Saving…</Button>

// With icons
<Button leftIcon={<Plus size={16} />}>Add item</Button>
```

**`success` reports a state; it never asks for an action.** The variant is a
status colour — "this is on", "this member of the set is chosen" — and it sits
one ramp step from `primary` (`success-800` against `primary-700`), which in the default profile is green as well. A screen that
used it as a call to action put two almost identical greens in one column:
`Consume 1` in `primary` beside `Add to shopping list` in `success`, two actions
of entirely different consequence reading as the same weight, with the shade
difference looking like a rendering artefact rather than a distinction. A button
that _does_ something is `primary` (the one main action), or `outline` / `ghost`
by weight. Where several buttons form a set and one of them is chosen, `success`
may mark the chosen one.

**Never shrink an icon button with a class — pick the smaller size** (`lint:ui`,
`button-size-override`, says why). `iconSm` is for a compact control in a row or an action bar;
`inline` for an icon inside content — a colour swatch, a star on a tile — sits below the 44px touch
floor deliberately, so use it only next to a larger target or on a surface clickable as a whole.

#### The height of a control

A control's height has a name. The values are in `src/index.css`, one set for a phone and one for
everything wider, where `control-lg` also differs by the pointer, so a height is changed there and
nowhere else:

| Name         | Below `md` | A finger from `md` up | With a mouse                        | Text and icon on a phone | For                                                                                                                                                |
| ------------ | ---------- | --------------------- | ----------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `control`    | 36px       | 44px                  | the `md:` step beside it, `md:h-10` | 14 / 16                  | A field, a list, a date, a search field and the filter button joined to it, `Button` `md`                                                          |
| `control-sm` | 32px       | 44px                  | `md:h-8`, chips `md:h-7`            | 12 / 14                  | `Button` `sm`, also the create button in the header; filter chips, tabs, a filter button in their row, small choices, the paging line under a list |
| `control-lg` | 40px       | 48px                  | 40px, with no step                  | 14 / 16                  | The buttons of a bottom bar and of a sheet's footer, menu rows, name-and-value rows                                                                |
| `record-row` | 48px       | 56px                  | the step beside it                  | 14                       | A row that opens something, the tiles of a start screen                                                                                            |
| `touch`      | 44px       | 44px                  | the step beside it                  | its own glyph            | An icon with no frame, the label around a checkbox: what is pressed and not drawn                                                                  |

- Write the name and the mouse's step after it: `h-control md:h-10`, `min-h-touch md:min-h-0`.
  `lint:ui` (`control-height`) refuses a control height written as a number outside
  `components/ui`. A height that is not a control's (a thumbnail, an avatar) keeps its number; where
  the rule takes one for a control, a `ui-patterns: allow control-height` comment names the reason.
- **With a mouse a button or a field is 40 or 32px high, never more**, `Button` `lg` and the sign-in
  screens included, and its letters are 14px (12px on `sm`), so a large button stands evenly beside an
  ordinary one. Under a finger from `md` up the letters of `lg` are 16px. `lint:ui` (`control-height`)
  refuses a `md:` step over 40px on a control; a tile of stacked lines is as high as its lines. Cooking
  mode is no exception: its step and timer are large because they are read across the kitchen (§1.2),
  and its buttons, pressed from close by, follow the scale.
- `bar-controls` on the box around a row of buttons gives them the 40px step. `SheetFooter`,
  `SheetActions` and `DialogFooter` carry it.
- **The drawn size and the target are two things.** `hit-y` lets a control answer 4px above and
  below its edge, 3px where it has a border: a 36px control has a target of 42–44px, a 32px one of
  38–40px. Controls one above the
  other therefore stand at least 8px apart; a pair that stands closer drops the area with
  `max-md:after:hidden`, as two targets never overlap. Every shared control has it, except a typed
  field, which cannot draw one. A row that scrolls sideways clips it, so it goes in a `ScrollRow`,
  whose track leaves 4px.

**The pointer decides the size of a control, the width decides the layout.** A tablet, and a phone
held sideways, are as wide as a desktop window and are pressed with a finger.

- Under a finger (`pointer: coarse`) `index.css` keeps a named size as the floor at any width, so the
  `md:` step applies to a mouse alone. The width is kept too on `w-control`, `w-touch`, `min-w-touch`
  and on a button that is an icon with an `aria-label`. A laptop with a touch screen and a touchpad
  counts as a mouse. A module from outside the repository may still write `h-11`.
- A label short enough to fall under 44px across names `touch:min-w-touch` itself. Do so only where
  the button cannot be squeezed: a minimum width lets a tight row cut a longer label.
- A control written with a small size alone (`h-8`, `py-1.5`) stays small under a finger. Name
  `min-h-touch` with its `md:` step on it, or `touch:min-h-touch` where a narrow window with a mouse
  is to keep the small size.
- `touch:` is for what a grown control needs around it: a strip that gives up its inset
  (`touch:py-0`), or a negative margin that lets the press area grow over empty space while the row
  keeps its height (`touch:-my-2 touch:min-h-touch`). The margin never reaches the next control's area.
- A table row holding a bare `<Checkbox touchTarget>` is at least 44px under a finger, so the boxes of
  two rows do not meet. `index.css` does this for every table.
- Columns, tables and navigation follow the width as before; never use `touch:` to switch a layout.
- Smaller on purpose: `iconSm` and `inline` as above, and a link inside a sentence or a table cell.

### 2.3 Card compound components

```tsx
<Card>
  {" "}
  {/* or variant="elevated" | "ghost" */}
  <CardHeader>
    <CardTitle>Title</CardTitle>
    <CardDescription>Subtitle</CardDescription>
  </CardHeader>
  <CardContent>{/* main content */}</CardContent>
  <CardFooter>
    <Button variant="primary">Save</Button>
  </CardFooter>
</Card>
```

### 2.3a The clickable card

A card that navigates should navigate from anywhere on it — that part is not in
question. What matters is what does the navigating, and there are exactly two
shapes.

**No actions inside the card** → wrap the card in the link.

```tsx
<Link to="/inventory/items">
  <Card hoverable className="p-5">
    …
  </Card>
</Link>
```

**The card has its own buttons** (edit, delete, a status action) → a real link
on the title, stretched over the card by a pseudo-element. Buttons never nest
inside an `<a>`; that is invalid HTML and browsers repair it in ways nobody
designed.

```tsx
<Card hoverable className="group relative …">
  <h3>
    <Link
      to={`/lists/${list.id}`}
      className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
    >
      {list.name}
    </Link>
  </h3>
  …
  <div className="relative z-10">
    <Button …>Edit</Button>
  </div>
</Card>
```

**Never `<div onClick>`.** It takes no focus, has no role, is not announced,
and cannot be reached from a keyboard. Three cards did it before this rule and
each was unusable without a mouse.

`hoverable` raises the shadow and nothing more. The pointing cursor comes from
the link — the element that actually goes somewhere — so a card with no
destination cannot look like it has one.

What the pattern costs, and where it does not apply:

- The overlay sits above the card's text, so selecting that text with the mouse
  is no longer possible. Acceptable for a card of labels; not for one holding a
  paragraph a reader would want to copy.
- A second link to the same place inside the card (a "Open" button, say) is a
  duplicate for a screen reader. Hide it with `tabIndex={-1}` and
  `aria-hidden="true"` — or drop it, since the whole card is the link now.
- **One destination only.** A card with two equally important places to go
  keeps no stretched link at all; the reader picks from the links themselves.

### 2.4 Badge variants

```tsx
<Badge variant="success">Active</Badge>    // green
<Badge variant="danger">Expired</Badge>     // red
<Badge variant="warning">Expiring</Badge>   // amber
<Badge variant="info">Frozen</Badge>        // blue
<Badge variant="secondary">Draft</Badge>    // gray
<Badge variant="outline">Custom</Badge>     // border only
<Badge>Default</Badge>                       // primary brand
```

---

### 2.5 Tabs component

Use `<Tabs>`, `<TabsList>`, `<TabsTrigger>`, `<TabsContent>` from `@/components/ui/Tabs` for **all tab navigation**. Never hand-roll tab buttons.

```tsx
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/Tabs";

// Uncontrolled (simplest)
<Tabs defaultValue="info">
  <TabsList>
    <TabsTrigger value="info" icon={<Info size={16} />}>
      Info
    </TabsTrigger>
    <TabsTrigger value="history">History</TabsTrigger>
  </TabsList>
  <TabsContent value="info">
    <InfoPanel />
  </TabsContent>
  <TabsContent value="history">
    <HistoryPanel />
  </TabsContent>
</Tabs>;

// Controlled (when external state is needed)
const [tab, setTab] = useState<"info" | "history">("info");
<Tabs
  defaultValue="info"
  value={tab}
  onValueChange={(v) => setTab(v as "info" | "history")}
>
  ...
</Tabs>;
```

**Rules:**

- `defaultValue` is always required, even in controlled mode.
- Do NOT mix `TabsContent` with manual `{activeTab === "x" && ...}` — pick one pattern per component.
- `TabsList` is `inline-flex` by default (sizes to content). Pass `className="w-full"` to force full width on mobile/desktop.
- Always use `icon` prop on `TabsTrigger` instead of embedding the icon in `children`.
- The start screen of a phone may draw its tabs as small tiles: `TabTiles` in place of `TabsList` (§11.10).

---

### 2.6 Module Page Headers

Both `ModuleShell` and `SettingsShell` render the page header (title + subtitle + actions slot) via `PageHeaderContext`. Pages **must not** render their own `<h1>` when inside either shell — use the `useModulePageHeader()` hook instead.

An ESLint rule (`no-restricted-syntax`, an error) forbids `<h1>` in `src/modules/**/*.tsx`; the few
files that own a heading of their own are named in its `ignores` in `eslint.config.js`.

```tsx
import { useModulePageHeader } from "@/hooks/useModulePageHeader";

export default function MyModulePage() {
  const { t } = useTranslation("myModule");
  const { setHeader } = useModulePageHeader();

  useEffect(() => {
    setHeader({
      title: t("pageTitle"),
      subtitle: t("pageSubtitle"),
      actions: (
        <PageActions
          actions={[
            {
              id: "add",
              label: t("addButton"),
              icon: <Plus size={16} />,
              role: "create",
              onSelect: () => setOpen(true),
            },
          ]}
        />
      ),
    });
  }, [t, setHeader]);

  // Return content only — no <h1>, no <PageContainer>
  return <div className="space-y-4 md:space-y-6">{/* ... */}</div>;
}
```

**Rules:**

- Works in **both** `ModuleShell` pages (e.g. Items, Recipes) and `SettingsShell` pages (e.g. General, Webhooks, Access & Roles).
- `useEffect` registering `setHeader` **must** be placed before any early returns (`if (isLoading) return ...`).
- **No manual cleanup needed.** `useModulePageHeader()` resets the header to empty automatically when the page unmounts — do NOT add `return () => setHeader({})` in your own effect.
- **Detail pages** (e.g. `RecipeDetailPage`, `AssetDetailPage`) with custom hero layouts and back navigation keep their own inline header markup; one that renders an `<h1>` is in the rule's `ignores`
  (`StorageDetailHeader`, `StockTakeHeader`), since the rule is an error, not a warning.

---

### 2.7 ListControlBar — unified search/filter bar

Every list page MUST use `<ListControlBar>` instead of building ad-hoc search inputs or tab bars. This ensures consistent layout, spacing, and accessibility across all modules.

```tsx
import { ListControlBar } from "@/components/ui/ListControlBar";

// Minimal — search only
<ListControlBar
  search={{ value: search, onChange: setSearch, placeholder: t("searchPlaceholder") }}
/>

// Full — search + tabs + secondary filter chips + view toggle
<ListControlBar
  search={{ value: search, onChange: setSearch, placeholder: t("searchPlaceholder") }}
  primaryTabs={{
    value: activeTab,
    onChange: (v) => setActiveTab(v as TabType),
    options: TABS.map((tab) => ({ value: tab.value, label: t(tab.labelKey) })),
  }}
  secondaryFilters={[
    { key: "expiring", label: t("onlyExpiring"), active: expiringFilter, onToggle: () => setExpiringFilter((p) => !p) },
  ]}
  viewToggle={{ mode: viewMode, onChange: setViewMode }}
  filterButton={{ activeCount: activeFilterCount, onClick: () => setShowFilters((p) => !p) }}
  resultCount={filteredItems.length}
/>
```

**Props:**

| Prop                    | Type                                     | Description                                                                       |
| ----------------------- | ---------------------------------------- | --------------------------------------------------------------------------------- |
| `search`                | `{ value, onChange, placeholder? }`      | Renders a search input with clear button                                          |
| `primaryTabs`           | `{ value, onChange, options[], label? }` | Renders `<Tabs>` inline with search; `label` names what the row filters by        |
| `secondaryFilters`      | `{ key, label, active, onToggle }[]`     | Chip toggles on row 2                                                             |
| `secondaryFiltersLabel` | `string`                                 | What the chip row filters by — two unlabelled rows read as one filter             |
| `primaryAction`         | `ReactNode`                              | The page's actions ("Add", "Import"…) at the end of row 1; a fragment for several |
| `viewToggle`            | `{ mode, onChange }`                     | Grid/List toggle buttons                                                          |
| `filterButton`          | `{ activeCount, onClick }`               | Filter tray trigger with badge                                                    |
| `resultCount`           | `number`                                 | Shows "N results" when set                                                        |
| `resultCountLabel`      | `string`                                 | Custom noun after the count (default: the translated "N results")                 |
| `resultCountCapped`     | `boolean`                                | The list stopped counting at `resultCount`: reads "more than N"                   |
| `paging`                | `PagingProps`                            | Two arrows beside the count, from `xl` up, where they cut no filter               |
| `className`             | `string`                                 | Extra classes on the outer wrapper (spacing in the page layout)                   |

**Rules:**

- Place `<ListControlBar>` as the **first element** inside the page's `<div className="space-y-4 md:space-y-6">`.
- Pass no props when there are truly no controls — the component returns `null` for consistent vertical spacing.
- An ESLint rule forbids a raw `<select>`, and a raw `<input>` with no `type` or `type="text"`, in `src/modules/**/pages/*.tsx`.
- Use `primaryTabs` for **mutually exclusive** status/type filters; use `secondaryFilters` chips for **independent** boolean toggles.

**State:** a list's search, filters, order and page live in the address, through
`useFilteredList` (`@/hooks/useFilteredList`), so Back returns the list as it stood.
Name each filter with its default; mark one that only orders or switches the view
`narrows: false`, so it neither counts as narrowing nor goes with "clear filters".
The hook debounces the search; a page-numbered list reads `skip` / `limit`, a
cursor-paged one `cursor` / `goNext` / `goPrev`.

---

### 2.8 DateInput — the only date field

Every date field MUST use `<DateInput>`. A native `input[type=date]` formats
itself from the _browser's_ locale while the rest of the UI formats from the
_app's_, so the same date read one way in a list and another in the form that
edits it; it also cannot be styled for dark mode.

```tsx
import { DateInput } from "@/components/ui/DateInput";

<DateInput
  label={t("fields.expiryDate")}
  value={expiryDate} // "yyyy-MM-dd" or ""
  onChange={setExpiryDate} // receives the string, not an event
  presets={["plus1Week", "plus1Month", "plus6Months"]}
  min={today} // optional range
/>;
```

- **Presets belong to the field, not the component.** A shelf-life date thinks
  in intervals ("in a month"); a purchase date thinks backwards. System fields
  declare theirs via `date_presets` in `src/config/systemFields.ts`. The
  component's own default is an empty list — a field with no case for shortcuts
  renders no bar above the calendar.
- **A shortcut earns its place only if it saves navigation or names the usual
  value.** The panel opens on a six-week grid around the field's value, or around
  today when it is empty, so "Today", "Yesterday" and "A week ago" are already one click away: a button for them
  costs the same click, takes a strip above the calendar, and implies those are
  what the field normally holds — nobody puts food in the freezer with last
  week's date. Offer a shortcut when its target lies outside the open grid (six
  months, a year, three years out), or when it is the overwhelmingly common
  value for that field, not merely a plausible one. List filters are a different
  thing: there "last week" names a range, not an event, and this rule does not
  apply.
- **Distance is the header's job, not the bar's.** Month chevrons alone put a
  date three years out 36 clicks away, which is what the shortcut bar kept being
  asked to paper over. The header carries year arrows too, one year a click, so a
  date three years out is three clicks rather than 36.
- **"Today" is local.** Never compute a date through `toISOString()` — between
  midnight and 02:00 local time it answers with yesterday.
- The panel is a popover on desktop and a bottom sheet on phones (§4.3), the
  grid is keyboard-navigable (arrows, PageUp/PageDown, Home/End, Enter,
  Escape), and day cells are 44px tall.
- **The desktop field is a text box, and reads a date in the reader's format**
  on Enter or when it is left. A click opens the calendar and leaves the focus in
  the box; Arrow Down moves it into the calendar. Text it cannot take keeps its
  own error in front of the caller's `error`, and `onChange` never receives it: a
  `required` field turns empty, an optional one keeps the date it had. A phone
  keeps a button that opens the sheet.
- **A save waits for a refused date.** A form the browser validates stops by
  itself. A button that saves by its click carries `saves`: `FormSheetFooter`,
  `ConfirmDialog` and the due step of an `ActionBar` or of `PageActions` already
  do. A screen that draws its due step itself passes it.

#### ⛔ RULE: Never render `input[type="date"]`

`grep -rn 'type="date"' src --include=*.tsx | grep -v test` must stay empty — the
`native-date-input` detector (`lint:ui`) fails on a new one.

### 2.9 Type scale floor

**10px is the smallest text in the product** (`text-[10px]`, the micro-label
role in §1.2); `check-type-scale.mjs` fails on a smaller one.

- Do not stack `opacity-*` on top of small text to de-emphasise it; use
  `text-on-secondary` / `text-on-muted`, which keep AA contrast.
- The labels of the phone's bottom bar are 12px (§1.2, §2.14).

### 2.10 Form control geometry — one scale

Controls that do the same job must **look** like they do the same job. Every form control — `Input`, `Textarea`, `NativeSelect`, `Select`, `DateInput`,
`SearchableCombobox` — uses one scale:

| Property        | Value                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------- |
| Height          | `h-control md:h-10` (§2.2); `Textarea` is `min-h-24 resize-y`                                |
| Radius          | `rounded-lg` (8px)                                                                           |
| Border          | `border border-border` (1px, in every context)                                               |
| Horizontal pad  | `px-3`; a `<select>` takes `pr-10` for its indicator                                         |
| Text            | `text-sm`; typed text is 16px below `md` and on touch screens (`index.css`), hints stay 14px |
| Label → control | `space-y-1.5` (6px), owned by the control's own wrapper                                      |
| Label case      | sentence case below `md`, uppercase from `md` up (§1.2)                                      |
| Label display   | `block` — an inline label inherits the wrapper's line-height                                 |
| Error message   | `text-xs text-red-600 font-medium`, below the control (`Select` shows it inside its trigger) |

- **Pass `label` to the control; never hand-roll a `<label>` beside it** — the wrapper owns the
  gap, and only the prop puts the name in the accessibility tree. `lint:ui` (`label-without-field`)
  says why and what to do where the label sits beside the field.
- **A group of options is labelled as a group, not with a `<label>`.** A row of
  chips where exactly one is chosen has no single field for a label to point at.
  `ChoiceGroup` (`components/ui/ChoiceGroup.tsx`) names the group through
  `aria-labelledby` (a `radiogroup`) and marks the chosen chip `aria-checked`, so the choice
  is not carried by colour alone. What the chosen option leads to ("The office gets: Receipt") is its
  `outcome`, not a paragraph of the page's own: it stands under the options, and on a screen no higher
  than 500px on the label's line, clear of the bar at the bottom.
- **A quantity field shows its unit, in the field or in a picker right beside it.** A bare number
  does not say whether it is a kilogram, a gram or a piece. `QuantityInput` prints the unit of the
  `uomId` or `uomSymbol` it is given inside the field and reads it with the field; where a picker or
  a caption right beside the field already names it, pass `unitShownBeside` so it is not said twice.
  A record with no unit shows nothing.
- **Filled is not a state.** Having a value never recolors the border, the
  background, or the font weight — two filled controls of different kinds must
  read as the same kind of field, and only `error` and `:focus` may tint the
  frame. The placeholder-vs-value distinction is carried by text colour alone
  (`text-on-muted` / `data-[placeholder]` vs `text-on`), exactly like `Input`.
- **No `border-2` for emphasis** — on controls, cards and selection tiles alike; emphasis is
  colour plus a tint. `lint:ui` (`border-weight`) names its one exception.
- `size="sm"` on `Select` is the one compact variant (`h-control-sm md:h-8`, `text-xs` — the
  height of `Button size="sm"`); it keeps the same radius and border weight.
- **Label geometry is shared, not negotiated per screen.** `labelClassName` exists for what is
  _not_ geometry — today, responsive visibility (`xl:sr-only` in `LineItemsEditor`, where a column
  header takes over). It never re-decides size, case, weight, tracking, colour or margins; a screen
  that wants another label voice changes the shared one for everyone. Margins belong to the
  wrapper's `space-y-1.5` — a label adding `mb-*` stacks its own gap on top.
- **One disclosure indicator** — lucide `ChevronDown` at `size={18}`, `text-on-muted`, trailing
  edge, on anything that opens a list or expands a section; `lint:ui` (`disclosure-indicator`)
  says how a native `<select>` and a section header follow it.

- **A picker without a frame is for a row of a list, and only there**: a choice every row repeats,
  such as who the work is for. `NativeSelect rowIcon={…}` draws an icon (14), the chosen words and the
  chevron (16), as wide as they are, at the small height of the row's button (`h-control-sm md:h-8`,
  `text-xs`). The row shows no label, so the `aria-label` names the choice and the record
  ("Person: …"); an empty choice is `text-on-secondary`. In a form, a filter bar or a page header
  the field keeps its frame.

### 2.11 Heading levels — never skip one

A screen-reader user navigates a page by its heading outline; a skipped level reads as a
missing one.

| Level | Who renders it                                                       |
| ----- | -------------------------------------------------------------------- |
| `h1`  | The shell (`PageHeader`). A module page **never** renders its own.   |
| `h2`  | The first level of content: a card/section title, a list row's name. |
| `h3`  | Only inside a section that already has an `h2`.                      |

- Every screen has exactly one `h1`. A screen the shell draws no title for names
  itself with `<CardTitle as="h1">`, `sr-only` where the name is a field.
- `<CardTitle>` renders `h2` by default. Pass `as="h3"` only for a card nested
  inside a section with its own `h2`.
- A raw `<h3>` directly under the page title is the bug this rule exists for.
  Check with: `document.querySelectorAll('h1,h2,h3,h4')` — the levels must not
  jump by more than one going down the page.

### 2.12 Borders — only where a layer ends

When everything is framed nothing stands out.

- **Keep the outline** where one layer ends and another begins: a card on the
  page, a dialog over the page, a form control the user can type into.
- **Inside a card, and inside a filter bar, use a fill or a gap instead.** The
  status badge is `bg-<status>-100` with no border; the filter chip is
  `bg-surface-raised` (inactive) or `bg-primary-50` + `ring-1` (active).
- A container that already has its own background (`bg-surface-inset`) does not
  also need a border.

### 2.13 Horizontal scrollers announce themselves

A row with `overflow-x-auto` and nothing else hides its overflow behind a hard
edge, while the browser's own scrollbar reads like a UI element. Use `<ScrollRow>` (`@/components/ui/ScrollRow`) for any horizontally scrolling
row of controls. It hides the scrollbar, and whichever end still has content behind it shows an arrow
that moves the row on, over content faded with a mask, so it works on any background. A `TabsList`
does the same for its own tabs; one that must not goes inside a `<ScrollRow>` (`lint:ui`,
`overflow-row`).

- What gives the row its place in the parent (`flex-1`, `h-full`, a margin) goes in
  `containerClassName`; `className` lays out the entries.
- A table or a calendar takes `arrows={false}` and only fades: an arrow as tall as the content would
  cover cells.
- Below `md` a row that switches or filters what a page shows (tabs, a view switch, filter chips) is
  one line and scrolls, with the entry in force brought into view: `aria-current="page"` on a link,
  `data-current` on a filter chip; a `TabsList` does it for its own. The answers to a form question
  or a setting may wrap, so that each can be read before one is picked.
- From `md` up a page's own handful of sections may take `<TabsList wrap>` and break onto a second
  line. The module menu (§2.14) never wraps.

### 2.13a Destructive actions in a row are separated and coloured

`lint:ui` enforces both sides and prints the variant and the divider to use:
`destructive-outside-confirm` (a filled red button outside a dialog) and `destructive-as-neutral` (a
destructive i18n key on a neutral variant; a variant given as an expression is skipped). What the
messages do not say:

- The divider keeps its explicit `h-5` — `self-stretch` collapses to nothing inside the
  `items-center` row it sits in — and follows the axis it separates: `h-px w-full my-1` where the
  actions stack (below `sm`, a full-width block).
- An action that is destructive **in one state only** (deactivate/activate)
  switches variants with the state.
- **In a sheet**, a destructive action leaves the footer for the header's `ActionMenu` (§4.3).

A filled red button that is right says so at the call site, with a reason of five words or more:

```tsx
{
  /* ui-pattern: filled-destructive — the section has already expanded into its
    confirmation step, so this button is the confirm and not the trigger */
}
```

### 2.13b Card-row actions hug the right edge in both layouts

The canonical list-card row is `flex flex-col gap-3 sm:flex-row sm:items-center
sm:justify-between`: content left, actions right. From `sm` up the buttons sit
on the card's right edge; below `sm` the row folds into a column and the
buttons, given no alignment of their own, land on the left — hanging mid-card
with an empty band to their right, and the edge they belong to flips side with
the window width.

- Give the actions container `self-end sm:self-auto` — one pair of classes on
  the button container, no change to the content layout. (`items-end` on the
  parent is the wrong tool: it would shrink the text block to its content
  width too.)
- The rule is about **actions**, not whatever stands on the right. A row whose
  right side carries text, an amount or a badge — `ApprovalsDashboard`,
  `ExecutionLineCard`, `DocumentApprovalsPage`, `POLinesCard` — keeps folding
  that content under the left column: it is still content, not a control, and
  pulling it right would fake a second column.

### 2.13c A control hidden by transparency comes back on focus

`lint:ui` (`hover-only-reveal`) enforces it and prints the classes; a tooltip
(`pointer-events-none`) is exempt.

`hover:` and `group-hover:` do nothing on a touch screen, a wide tablet
included. So what a hover brings back is hidden with `hoverable:`, never with a
breakpoint alone.

### 2.13d A rare field explains itself behind a "?"

A field few people meet carries a "?" beside its label (`HelpField`, or
`help` on `ChoiceGroup`): one plain sentence, opened by a click, a tap or the
keyboard. Never a hover tooltip, which a finger cannot open, and never a
standing paragraph under the field. A field most people fill needs neither.
A column heading whose figure needs saying what it counts does the same, with
`HelpField` and no children.

### 2.14 Module navigation bar — from two items up

`ModuleShell` renders the module nav bar only when the module has **more than
one** desktop nav item. A tab that selects the module's only page is noise, so a
single-screen module (partners, shopping lists) renders no bar — and that is the
rule, not an oversight to fix.

The bar is a segmented control: one track on `surface-raised` that holds the
module's screens, the open one on `surface-card` with the small shadow and hairline
ring of an open `TabsTrigger`. It borrows the look of the tabs and stays
navigation: links in a `nav`, the open one with `aria-current="page"`, never a
`tablist`. `Tabs` is for tabs (§2.5), which switch what one page shows. The label
stays neutral (§1.1): a profile repaints the primary colour. An item is 32px with a
mouse and 44px under a finger; a menu that does not fit scrolls inside its track
(`ScrollRow`, §2.13).

The app bar and the menu are one header: the track starts level with the logo, no
line stands between the two, and the one under the menu belongs to both. The app
bar draws its own line only where no menu follows (`data-module-nav`).

A single-screen module draws no bar and no blank spacer in its place; its page
title starts under the app bar. Do not add a placeholder tab or an empty band to
stand in for it.

Below `md` the module's views are in `MobileModuleNav`, the bar at the bottom, and
nowhere else: a page draws no row of links to them, and its title is the first
thing under the app bar (in the settings shell the section picker is that title).
The manifest marks the views the bar holds with `mobileBar`, settings last; the
rest go under **More**.

A tab of the bar is a 20px icon over a label of 12px on one line. The cells are
equal, and with four tabs and **More** each is 72px wide on a 360px phone. A label
that does not fit gives the item a `mobileLabelKey`: one shorter word that is still
clear without the icon. Prefer that word to a smaller size or an abbreviation. A
label with no short form, or one from a module outside the repository, ends in an
ellipsis. Under **More** a label may take two lines. In single-module mode, where
the bar also carries scanning, it holds four tabs and the module's last one goes
under **More**.

### 2.14a A module's settings live in the module, last in its nav

Options that change how a module behaves belong to that module's own nav bar,
as the **final** item (`order: 90` by convention) — never wedged between two
working screens, and never only in the global settings shell.

- The global `/settings` shell groups module-contributed `settingsSections`
  under **Integrations**. An inventory or production module's options are not an
  integration; sections there are for things that talk to the outside world
  (API keys, webhooks). Contributing a section is opt-in, not the default home.
- Reason for "last": the nav bar is read left to right as a workflow, and
  configuration is not a step in it. Maker's settings sat only in the global
  shell; purchase orders and recipes had theirs in the middle of the bar, so the
  eye had to step over configuration to reach the next working screen.

## 3. Layout Patterns

### 3.1 Page structure

```
┌─── APP SHELL (top bar, always visible) ─────────────────────────────────────┐
│  [🏠] [📦][🖥️][👨‍🍳][📊]  · Active Module ·  [⌘K]  🔔  👤              │
│  MODULE SHELL (module-scoped nav, when module has nav; no line above it)     │
│  ( [Dashboard]  Items   Storages   Labels   Scan )       (desktop: 44px bar) │
├─── MODULE CONTENT ──────────────────────────────────────────────────────────┤
│  Header / Title / Filters (sticky if needed)                                 │
│  Content: grid/list                                                          │
│  Pagination (if applicable)                                                  │
└─────────────────────────────────────────────────────────────────────────────┘

Mobile:
┌──────────────────────────┐
│ 🏠  [📦 Inventory ▾] 🔔 👤│  ← AppShell top bar
├──────────────────────────┤
│ Module Content           │
├──────────────────────────┤
│ Module-scoped bottom nav │  ← MobileModuleNav, rendered by AppShell;
│                          │    the action bar while a step is due (§11.4)
└──────────────────────────┘
```

### 3.2 Responsive grid

```tsx
// Standard 2-column form
<div className="grid grid-cols-1 md:grid-cols-2 gap-4">

// Responsive card grid
<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
```

### 3.2a Page Container Sizing

> **⛔ RULE: Page width is set exclusively by `<PageContainer>` — NEVER put `max-w-*` (+ `mx-auto`) directly on a page root.**
> A view root either uses `<PageContainer>` (standard or `wide`) or sets no width limit at all.
> `max-w-*` **inside** content (forms, paragraphs, empty-state cards) is intentional and stays.
>
> **Exception — Module pages inside ModuleShell**: Module pages rendered inside `ModuleShell` must NOT use `<PageContainer>`. The shell already provides padding — `AppShell` pads the page, and `ModuleShell` adds the wider desktop gutter from `md:` up (below that it adds nothing, because two 12px layers ate 6% of a 390px phone screen). Return `<div className="space-y-4 md:space-y-6">` directly from your module page component.

```tsx
import { PageContainer } from '@/components/ui/PageContainer';

// Outside ModuleShell only. Standard (1536px) — forms, lists
<PageContainer className="space-y-4 md:space-y-6">
  {/* content */}
</PageContainer>

// Outside ModuleShell only. Wide (1920px) — dashboards, data tables, grids
<PageContainer wide className="space-y-4 md:space-y-6">
  {/* content */}
</PageContainer>
```

| Tier     | Max-width                   | When to use                                                           |
| -------- | --------------------------- | --------------------------------------------------------------------- |
| Standard | `max-w-screen-2xl` (1536px) | A page outside the shells that reads as a column (forms, text, gates) |
| Wide     | `max-w-[1920px]`            | A page outside the shells that needs the full width (the app store)   |

Module pages take 1920px from `ModuleShell` and settings pages from `SettingsShell`, whatever
their content; the tiers are for pages outside both. `<PageContainer>` also sets `pb-32`, so a
page inside it adds no bottom padding of its own.

### 3.2b Grid Scaling Guide (recommended patterns)

```
Cards/tiles:
  grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 3xl:grid-cols-5

Stats cards:
  grid-cols-2 lg:grid-cols-4 3xl:grid-cols-6

Settings panels:
  grid-cols-1 md:grid-cols-2 2xl:grid-cols-3

Page padding:
  p-3 lg:p-4 2xl:p-6 3xl:p-8
```

### 3.3 Breakpoints

| Breakpoint | Width  | Purpose                                                                                                 |
| ---------- | ------ | ------------------------------------------------------------------------------------------------------- |
| `xs`       | 475px  | Small phone adjustments                                                                                 |
| `sm`       | 640px  | Modal layout shift, padding increase                                                                    |
| `md`       | 768px  | **Major shift**: desktop module nav and settings sidebar appear, mobile bottom nav hides; grid 2-column |
| `lg`       | 1024px | Wider page gutter (`lg:p-4`); no navigation change                                                      |
| `xl`       | 1280px | Larger modals, 4-column grids                                                                           |
| `2xl`      | 1536px | Wide desktop: 4–5 columns, larger padding                                                               |
| `3xl`      | 1920px | Ultra-wide / 4K: 5–6 columns, max-width cap                                                             |

### 3.4 Page Container Standard (MANDATORY)

Every new page outside `ModuleShell` MUST use `<PageContainer>` (wraps `max-w-screen-2xl` or `max-w-[1920px]`). `AppShell.tsx` provides `p-3 lg:p-4 2xl:p-6 3xl:p-8` padding — pages must NOT add their own top-level padding.

> **Module pages** (inside `ModuleShell`) are an exception: they must NOT wrap in `<PageContainer>` because the shell already provides sizing and padding. Return `<div className="space-y-4 md:space-y-6">` directly.

> **Shell height tokens**: AppShell top bar = `var(--app-bar-height)` (56px plus the status bar's inset, `top-0`); whatever stands under it takes its offset from that variable, never from `3.5rem`. ModuleShell nav bar = `var(--module-nav-height)` (44px, 52px under a finger; `sticky` below the top bar and any app notice: `top-[calc(var(--app-bar-height)+var(--app-notice-height,0px))]`). The mobile bottom nav (`MobileModuleNav`, rendered by AppShell) is `fixed bottom-0` at `--mobile-nav-height` (3.25rem, 52px). A screen with a step that is due shows its action bar there instead (§11.4), and the bar sets the same variable to its own height. AppShell pads `<main>` by that height and the safe-area inset on phones, so a page adds no bottom padding for either. The page reaches the screen's edges (`viewport-fit=cover`): `body` pads the top and side insets for what is in the flow, and anything `fixed` to an edge of the screen pads that edge's `env(safe-area-inset-*)` itself (`Sheet` and `ModalShell` already do).

The widths are the two tiers of §3.2a — `<PageContainer>` (1536px) and `<PageContainer wide>`
(1920px) — and `PageContainer` sets them; a page root never writes `max-w-*` itself.

#### Rules

1. **Never add `p-*` or `px-*` padding** — the app shell (`AppShell.tsx`) provides it. Duplicate padding creates inconsistent gutters.
2. **`space-y-4 md:space-y-6`** for vertical section spacing, the same rhythm as a module page (§10 #17).
3. **Optional entry animation**: `animate-in fade-in slide-in-from-bottom-2 duration-300`.

```tsx
// ❌ BAD — a width on the page root, duplicate padding
<div className="max-w-4xl mx-auto px-4 py-6 space-y-4 md:space-y-6">

// ✅ GOOD — outside ModuleShell
<PageContainer className="space-y-4 md:space-y-6">
```

---

## 4. Modal / Sheet Patterns

### 4.1 Z-Index Layer System

> **⛔ RULE: Follow this layer system. Do NOT invent new z-index values.**
>
> Tokens are defined in `frontend/src/index.css` (`--z-*` block). Always use the CSS variable form (`z-[var(--z-…)]`) — never hardcode numeric values.
> The `numeric-z-index` detector (`lint:ui`) fails on `z-[100]` and on `zIndex: 30` in a style object;
> write `zIndex: "var(--z-sticky)"` there. Tailwind's own `z-10`/`z-50` steps stay legal for
> stacking inside one component, never for a layer that has to beat another component's.

| Layer                           | Token              | Class                             | Components                                                                                                                                                          |
| ------------------------------- | ------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page content                    | —                  | `z-0`                             | Normal content                                                                                                                                                      |
| Sticky headers                  | `--z-sticky`       | `z-[var(--z-sticky)]`             | `sticky` elements within page                                                                                                                                       |
| Page that keeps the phone bar   | —                  | `z-[calc(var(--z-module-nav)-1)]` | The inventory scan page, the one page that fills the phone's screen while leaving the bottom bar visible; it sits under the bar so the **More** sheet grows over it |
| ModuleShell nav                 | `--z-module-nav`   | `z-[var(--z-module-nav)]`         | Module nav (`sticky`, under the top bar), mobile bottom bar, the AppShell notice strip (demo, notifications slot)                                                   |
| AppShell top bar                | `--z-app-bar`      | `z-[var(--z-app-bar)]`            | Persistent top bar (`AppShell.tsx`)                                                                                                                                 |
| Standard modals                 | `--z-modal`        | `z-[var(--z-modal)]`              | ItemEditModal, ImportModal, StockActionSheet, WebhooksPage                                                                                                          |
| Popovers                        | `--z-popover`      | `z-[var(--z-popover)]`            | EmojiPicker, dropdowns anchored to a trigger                                                                                                                        |
| Nested modals                   | `--z-modal-nested` | `z-[var(--z-modal-nested)]`       | BulkEditModal, the mobile SettingsShell nav sheet, every other `<Sheet zIndex="modal-nested">`                                                                      |
| Confirm / high-priority dialogs | `--z-confirm`      | `z-[var(--z-confirm)]`            | ConfirmDialog (ui/), Select, SearchableCombobox (desktop panel; its phone sheet is `modal-nested`), DateInput, AssetStatusMenu, ReplenishSuggestionsModal           |
| Fullscreen wizards              | `--z-fullscreen`   | `z-[var(--z-fullscreen)]`         | StorageWizard (onboarding), CookingMode, FinishedScreen, CommandPalette (portaled to `body`)                                                                        |
| Notifications & loading screen  | `--z-notification` | `z-[var(--z-notification)]`       | NotificationTray, LoadingSpinner (full-screen)                                                                                                                      |

A page that fills the screen but leaves the phone bar visible (today only the inventory scan page)
sits one step under `--z-module-nav`. At the bar's layer it paints over the **More** sheet, and a tap
on More looks like nothing. A page that covers the bar on purpose — a fullscreen wizard or the
command palette — uses `--z-fullscreen` instead.

A camera that scans into a screen is `<ScanCameraPanel>`, never a small preview of your own. Below `md`
it is a full-bleed `Sheet` over the screen it was opened from and closes back onto it, with everything
typed still there; from `md` up it is a panel in the page. Pass `zIndex="modal-nested"` when it opens
from a sheet. What a read came to goes in its `children`, with the buttons in `actions`, so the person
settles it without leaving the camera.

A surface that opens over _whatever_ is on screen — the command palette, reachable with Ctrl+K from
any sheet or wizard — stands on the highest sheet tier and renders at the end of `body`: equal tiers
paint in document order, so the one opened last lands on top. On a lower tier it opens under the
sheet it was called from, invisible and pointer-dead while it still takes the keyboard. A question it
raises itself (a dirty-form guard) goes on the same tier, or it opens under the surface that asked.

### 4.2 Modal backdrop

**Standard backdrop**: `bg-black/50` (50% opacity)

Use `bg-black/60` only for modals that need stronger separation (sheets with content behind them).
Use `bg-black/80` only for image/scan viewers.
Use `backdrop-blur-sm` sparingly — only for high-priority overlays like category creation or imports.

### 4.3 Bottom sheet pattern (mobile → desktop)

`<Sheet>` is this pattern: a bottom sheet below `sm`, centred above it, with the layer, backdrop,
focus trap and Escape handling built in. Compose it — never hand-roll the `fixed inset-0` wrapper:

```tsx
<Sheet
  open={isOpen}
  onClose={onClose}
  maxWidth="md"
  aria-label={t("dialogTitle")}
>
  <SheetHeader title={t("dialogTitle")} onClose={onClose} />
  <SheetBody>{/* scrollable content */}</SheetBody>
  <SheetFooter>
    <SheetActions>
      <Button variant="outline" onClick={onClose}>
        {t("common:actions.cancel")}
      </Button>
      <Button variant="primary" onClick={save}>
        {t("common:actions.save")}
      </Button>
    </SheetActions>
  </SheetFooter>
</Sheet>
```

**`SheetActions` owns the footer's widths, and a footer holds one row about this edit** — `lint:ui`
(`footer-half-width`, `footer-action-rows`) says why and where the record's own actions go. Cancel
(`variant="outline"`) comes before the primary action; in the header's `ActionMenu` the
non-destructive actions come first and the destructive ones after the separator. A button that must
keep its own width says `!flex-none` (the row's selector outranks a plain utility); content that
belongs on the left — a count of what is about to be saved — takes `mr-auto`.

`SheetFooter` is the chrome around it: the separator, the padding, the buttons' height on a phone
(40px, §2.2) and the bottom safe-area inset. Use
it even where the surface is not a `Sheet` — a page whose footer is pinned to the bottom of the
viewport gets the same inset; never hand-roll one.

**The scroll layer is `SheetBody`** (`flex-1 min-h-0 overflow-y-auto`), with the header and footer
outside it so they keep their place while the body scrolls (`lint:ui`, `sheet-scroll-layer` — any
`overflow-auto` / `overflow-y-auto` in the file satisfies it, so the layer itself is a review check).
`min-h-0` is mandatory: without it a flex child refuses to shrink below its content and
`overflow-y-auto` never engages.

**Backdrop-click-to-close requires the press to have _started_ on the backdrop.**
Guarding `onClick` with `e.target === e.currentTarget` alone is not enough: when an
action on `mousedown` shortens the content (switching a tab, collapsing a section,
removing a row), the dialog shrinks and re-centres, `mouseup` lands on the backdrop,
and the browser dispatches `click` to the nearest common ancestor of the two — the
backdrop. `Sheet` and `ModalShell` already carry that guard; any new overlay shell
must repeat it.

**One Escape closes one layer.** A `Sheet` opened from inside a dialog — the date
picker below `sm:` is the common case — closes itself from its own `document`
listener, while Radix listens for the same key in the capture phase and registered
first, so one press would take down both layers. `Sheet` therefore announces itself through `components/ui/overlayStack.ts` while
open, and **only the highest sheet acts on the key**: one standing under another
stands idle, and `DialogContent` prevents the Escape it is handed while a sheet is
the highest layer. `ModalShell` holds a layer of its own there, so a sheet it was
opened over stands idle too, while a dialog opened from its form still closes. Any
new overlay shell that can be opened from inside a dialog or over a sheet must
register the same way.

**The browser's back button closes one layer too** — how a phone closes a sheet. `BackButtonGuard`,
mounted once over the shell, answers it for every overlay on the stack above, so a screen adds nothing
for it. Where text typed into the top layer would go with it, the guard asks first. A surface that asks
its own question says so with `useAsksBeforeClosing(isDirty)` (`useDiscardGuard` does), or the reader
is asked twice; a search box in a sheet carries `data-search-field`, so a typed query is not taken for
work worth keeping.

**A question hands the focus back where it came from.** `ConfirmDialog` is Radix's
alertdialog, whose default returns focus to whatever had it when the question
opened; when that element sat in a list that closed meanwhile, the reader landed
on `body`, outside the sheet, and the next Tab walked the page behind it. The
dialog remembers the element as it opens and restores it on the way out, falling
back to `getTopmostOverlaySheetPanel()` — which is why a `Sheet` panel carries
`tabIndex={-1}`.

**A panel that fills the screen is a sheet on a phone, never a popover.** A popover
taller than the space under its trigger is flipped above it and clamped against the
top of the _layout_ viewport, which on a phone is behind the browser's own chrome.
Below `sm:` such a panel is a `Sheet` — `DateInput` and `SearchableCombobox` both are.
Above it, the popover states `collisionPadding` and caps its height with
`--radix-popover-content-available-height`, so a short window shrinks the list
instead of pushing the panel off the top of the screen.

**A sheet opened from inside a Radix `DialogContent` is measured against the dialog,
not the screen.** `DialogContent` centres itself with `translate-x-[-50%]
translate-y-[-50%]`, and a transform makes an element the containing block for every
`position: fixed` descendant — so the sheet's `inset-0` resolves to the dialog's box
rather than the viewport, and the panel runs off the bottom of the screen. A form that holds a picker belongs in a `Sheet` or a `ModalShell`, neither of
which transforms, until `DialogContent` centres without one.

### 4.4 Centered modal pattern (desktop-only)

There is no desktop-only modal: a `<Sheet>` (§4.3) is already centred from `sm` up. Older
components hand-rolled one with a numeric `z-[100]` and `bg-white`; both break §4.1 and dark mode,
so a component touched for another reason moves to `<Sheet>`.

### 4.5 A record's card — docked beside its list, a sheet on a phone

A list of products opens a record in its card (`ProductCard` of the inventory module): the record's
facts and its actions in words. The product list, a place's contents and a scan open this one card;
no screen draws a second window of the same actions.

A scanned product's barcode stands for every record of it, so the scan lists them first
(`StockActionSheet`, with its own quantity buttons and new delivery), and a tap on a record opens the
card over that list. Closing the card returns to the list, read again.

- **A row that opens a card carries no action buttons.** The checkbox still selects and a link inside
  the row still goes where it says. Everything done to the record is on its card.
- The record's name is a real link to its page (`ProductNameLink`): a plain click or Enter opens the
  card, a middle or Ctrl click opens the page in a new tab. A click elsewhere on the row opens the
  card too: on a table row through `openOnRowClick`, on a card row by the name's link stretched over
  it (§2.3a).
- **Docked** (`DockedPanel`) where the list beside it keeps its columns readable: the right edge,
  `25rem`, no backdrop, no focus trap. The list stays usable, a click on another row swaps the card,
  the open row is marked, and Escape or the close button closes it. What is fixed at the bottom of
  the page clears it by `var(--dock-width)`.
- **A sheet** (§4.3) below that width, after a scan and on a phone.
- A window that crosses that width changes the card's shape only once nothing stands over it, so a
  tablet turned in the middle of a question keeps what was typed.
- The card's title is the record's name, it takes the focus when it opens and returns it to the row
  when it closes.
- The actions, their words and their rules are defined once (`useItemQuickActions`) for the card and
  the header of the record's own page. The destructive one is last, behind a divider (§2.13a).

---

## 5. Form Patterns

### 5.1 Standard form field

```tsx
<Input
  label="Product name"
  placeholder="e.g. Milk 2%"
  value={name}
  onChange={(e) => setName(e.target.value)}
  error={errors.name}
/>
```

Field labels are `font-medium` (as `<Input>` renders them) — never `font-bold` or `font-semibold`.

### 5.2 Form layout

```tsx
<div className="space-y-4">
  {/* Single column */}
  <Input label="Name" ... />

  {/* Two columns */}
  <div className="field-row grid grid-cols-1 md:grid-cols-2 gap-4">
    <Input label="Quantity" ... />
    <Select ... />
  </div>

  {/* Section divider */}
  <div className="border-t border-border pt-4">
    <h3 className="text-base font-semibold text-on mb-4">Details</h3>
    {/* more fields */}
  </div>
</div>
```

Fields side by side take `field-row` (`lint:ui`, `field-row-baseline`), never
`items-end`: it lines them up by their bottoms, and by their tops while one of
them has a hint or an error under it. `Input` and `NativeSelect` mark their own
hint; a hint written by hand carries `data-field-note`.

`make check-layout` (part of `make check-frontend`) opens every screen and main
form at 1440 and 390 px in Polish, German and French, and at 1024, 768 and
320 px in German. The records it opens are as long as people really type, or
have every optional field empty (`scripts/screen-layout-screens.mjs`). It fails
on controls of one row that differ in top or height by more than 2 px, a button
or badge label on a second line, a control or table cell cut at the edge of its
container, a field under 16px below `md` (an iPhone zooms the page on it), and
a text that leaves its box, is cut without an ellipsis or is
squeezed into a column a few letters wide. At 1440 and 390 px it also runs axe's
`color-contrast` in the light palette of every product profile; a text axe cannot
judge, such as one over a blurred shape, fails as `unmeasured`.
Every such fault fails; there is no baseline. A layout that is meant to differ
goes to `scripts/screen-layout-exceptions.json` with its reason; a control with
no box of its own, a tile and two cards side by side are never compared as one
row.

Run `make compare-screens BASE=origin/dev` after changing what many screens
share, such as `Sheet`, `Button`, `FormSheetFooter` or a theme colour: it
photographs what the layout check opens at 1440 and 390 px in Polish, before and
after, and lists the screens that look different. It also names the windows no
visit opens, about which it says nothing.

### 5.3 Error display

```tsx
// Field-level: handled by Input/Select component props
<Input error="This field is required" />

// Form-level error banner
<div className="bg-red-50 border border-red-100 rounded-xl p-4 text-sm text-on-danger font-medium">
  Something went wrong. Please try again.
</div>
```

### 5.4 Checkbox / Toggle

`shape="round"` is for one place: marking a piece of work done in a list whose square boxes select
rows (§14.1).

```tsx
import { Checkbox } from "@/components/ui/Checkbox";

<Checkbox
  label={t("fields.archived")}
  checked={archived}
  onChange={(e) => setArchived(e.target.checked)}
/>;
```

A raw `<input type="checkbox">` or a hand-styled toggle `<button>` is not the `<Checkbox>` of §2.1.

`<Switch label checked onCheckedChange />` (`@/components/ui/Switch`) is for a view option that takes
effect as it is flipped, such as the switches in a phone list's filter sheet (§14.7). A field of a
form, saved with the form, stays a `<Checkbox>`. A switch that is off has a `gray-500` track: the
surface tokens are under the 3:1 a control needs against a card.

---

## 6. Icon Guidelines

### Library: Lucide React

```tsx
import { Plus, X, ChevronDown, Loader2 } from "lucide-react";
```

### Size standards

| Context              | Size prop                                 | strokeWidth |
| -------------------- | ----------------------------------------- | ----------- |
| Button icon (any)    | `16` (`14` on `sm`, `20` on `lg` — §11.4) | `2`         |
| Navigation icon      | `20-22`                                   | `2`         |
| Card header icon     | `24`                                      | `2`         |
| Hero/decorative icon | `32`                                      | `1.5`       |
| Icon-only button     | `18`                                      | `2`         |

### A module's icon square

A module's icon stands on a tint of the module's colour, never on the full colour:
on the start screen, in the module store and in the search. `<ModuleIcon>` draws
it from the background class in the manifest (`launcher.color`):

```tsx
<ModuleIcon size="tile" color={module.launcher.color}>
  <Icon strokeWidth={1.75} />
</ModuleIcon>
```

- The tint is 32% of the colour over white, and in the dark theme 24% over the
  card's surface, opaque in both. The icon is the same colour, darkened or lightened until it
  has 4.5:1 on the tint.
- A module names one background class (`bg-module-blue`) and nothing else. A missing
  class, or one that paints nothing, gives the primary colour.
- Every module of this repository names its colour, the ones without a tile too
  (in a `hidden` launcher block): the store shows them all. A module from outside
  may leave it out.
- Pick by what the module is for, from the theme's tokens: `bg-module-blue`,
  `bg-module-cyan`, `bg-module-indigo`, `bg-success-500` (green),
  `bg-gray-500` (neutral), `bg-primary-500` and `bg-accent-500` (both follow the
  profile). `check:raw-palette` refuses a new class from Tailwind's own palette.
- **A start screen tile below `md`**: a 48px square with a 14px corner and a 22px
  icon, no shadow, and the name under it at 12px on up to two lines. A count is a
  number in the badge at the corner; its words are in the link's accessible name
  and title. A count that could not be loaded says so under the name.
- **From `md` up** the tile is a card: a 56px square, the name, the description
  and the count in words.
- A name with a word wider than the tile of a 360px phone gets a short one in
  `launcher.mobileDisplayName` (`docs/MODULE_NAMES.md`). Without it the name is
  drawn at 10px, which is for modules outside the repository.

### Dynamic icons

```tsx
import { DynamicIcon } from "@/components/ui/DynamicIcon";

// Renders the Lucide icon registered under this name in DynamicIcon's ICON_MAP (any other name: Package)
<DynamicIcon name="Package" size={20} strokeWidth={2} />;
```

---

## 7. Animation Standards

### Transitions

| Element      | Duration                                                                                         | Easing           |
| ------------ | ------------------------------------------------------------------------------------------------ | ---------------- |
| Button hover | `duration-200`                                                                                   | default          |
| Input focus  | `duration-200`                                                                                   | default          |
| Modal open   | `duration-200` (fade) + `duration-300` (`Sheet` slide/zoom; `ui/Dialog` zooms in `duration-200`) | default (`ease`) |
| Card hover   | `duration-200`                                                                                   | default          |
| Color change | `transition-colors`                                                                              | default          |
| All props    | `transition-all`                                                                                 | default          |

### Modal animations

```
// Backdrop
animate-in fade-in duration-200

// Content (mobile bottom sheet)
animate-in slide-in-from-bottom duration-300

// Content (desktop centered)
animate-in zoom-in-95 duration-200

// Combined (responsive modal)
animate-in slide-in-from-bottom sm:zoom-in-95 duration-300
```

### Button press feedback

```
active:scale-[0.98]
```

---

## 8. Accessibility Checklist

- Modals: `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `aria-describedby`
- Escape key closes modals
- Focus trap in modals (the first focusable element takes focus on open; Tab and Shift+Tab stay inside — `useFocusTrap`)
- Form labels connected via `htmlFor` / `id`
- A `<button>` / `<Button>` that holds only an icon carries `aria-label` (or `aria-labelledby` / `title`); `jsx-a11y/icon-only-control-name` in `eslint.config.js` refuses one without, and its findings in a relaxed file are frozen by `scripts/a11y-baseline.json` like the plugin's own
- Loading states: `disabled` + spinner visual
- Disabled state: `opacity-50` + `pointer-events-none` / `cursor-not-allowed`
- Color contrast: text meets WCAG AA (4.5:1 for normal text) on its background, and a focus ring 3:1 (§1.1); `make check-layout` measures the text in every light palette

---

## 10. Anti-Patterns — NEVER Do This

1. **❌ Inline button styling** — Always use `<Button variant="..." size="...">`. Never write `<button className="px-4 py-2 bg-primary-600 text-white rounded-xl ...">`
2. **❌ Raw `emerald-*` classes** — Use `success-*` for success semantics or `accent-*` for profile-tinted positive emphasis (§1.1, ADR-013)
3. **❌ Raw `slate-*` classes** — Use `gray-*` (zinc-based) token
4. **❌ Arbitrary z-index** — Follow the z-index layer table
5. **❌ Hardcoded hex colors** — Use Tailwind classes
6. **❌ Custom CSS/inline styles** — Use Tailwind utility classes exclusively
7. **❌ `px`, `rem` in inline styles** — Use Tailwind spacing scale
8. **❌ A hand-rolled modal** — every modal is a `<Sheet>` (§4.3), which is a bottom sheet on a phone and centred on a desktop
9. **❌ Missing Escape key handler** — Every modal must close on Escape, unless it is `<Sheet dismissible={false}>` (a one-time secret or generated key, or an answer still being saved)
10. **❌ Missing `disabled` state** — Interactive elements must handle disabled state
11. **❌ Non-standard page width** — Pages outside `ModuleShell` use `<PageContainer>` or `<PageContainer wide>`; module pages use neither (§3.2a). Never use `max-w-2xl`, `max-w-4xl`, `max-w-5xl` as page root containers
12. **❌ Duplicate page padding** — Never add `p-*`/`px-*`/`py-*`/`pt-*`/`pb-*` to `<PageContainer>`; it sets its own `pb-32`, and `AppShell.tsx` provides outer padding
13. **❌ `text-2xl` / `text-3xl` for page titles** — Always `text-lg md:text-xl font-semibold text-on` (see §11.2)
14. **❌ `font-bold` for page titles** — Always `font-semibold`
15. **❌ Decorative icon before page title** — Module identity is in the ModuleShell nav bar, not repeated in page header
16. **❌ Oversized CTA (`h-12 px-6`)** — Use default Button size; use `size="lg"` only for onboarding/wizards
17. **❌ `space-y-4` or `space-y-8` or `space-y-10` on PageContainer** — Always `space-y-4 md:space-y-6` for consistent vertical rhythm
18. **❌ Raw `<main>` or `<div>` as page root outside `ModuleShell`** — wrap it in `<PageContainer>`. A module page inside `ModuleShell` returns `<div className="space-y-4 md:space-y-6">` instead (§3.2a)
19. **❌ `dark:text-white` on titles** — `text-on` already handles dark mode via CSS vars
20. **❌ A width or a height in `className` that the component already declares** — use a variant, or `wrapperClassName` for a field's box. `twMerge` drops the plain class and keeps the responsive one, so the override wins on a phone and loses on every desktop (see §2.0)

---

## 11. Page Anatomy Standard (MANDATORY)

> **⛔ Every page in every module MUST follow this anatomy.** This ensures Inventari looks like one product, not a collection of disconnected pages. Inspired by Odoo's module consistency.

### 11.1 The Canonical Page Layout

Every list/dashboard page in a module follows this exact structure. The shell (`ModuleShell`) renders
the header and sizes the page, so the page hands its header to the shell and returns a plain
`<div className="space-y-4 md:space-y-6">` — no `<PageContainer>`, no `<h1>` (§3.2a, §11.5):

```tsx
const { setHeader } = useModulePageHeader();

useEffect(() => {
  setHeader({
    // title/subtitle when the page needs one beyond the module's own
    // What the page offers; the shared header places it (§11.4)
    actions: (
      <PageActions
        actions={[
          {
            id: "export",
            label: t("common:actions.export"),
            icon: <FileDown size={16} />,
            variant: "outline",
            onSelect: exportList,
          },
          // The create button is last: rightmost from `md` up
          {
            id: "add",
            label: t("addButton"),
            icon: <Plus size={16} />,
            role: "create",
            onSelect: () => setOpen(true),
          },
        ]}
      />
    ),
  });
}, [t, setHeader]);

return (
  <div className="space-y-4 md:space-y-6">
    {/* === TOOLBAR (search + filters) — §11.6 === */}
    <ListControlBar
      search={{
        value: search,
        onChange: setSearch,
        placeholder: t("searchPlaceholder"),
      }}
    />

    {/* === CONTENT (list / grid / cards) === */}
    {/* ... */}
  </div>
);
```

A page outside any shell (§11.5) renders the same header itself (§11.3) inside `<PageContainer>`.

### 11.2 Page Title Rules

| Token             | Classes                                                               | Usage                                                                                                        |
| ----------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Page title**    | `text-lg md:text-xl font-semibold text-on` (18px phone, 20px desktop) | ALL page h1 titles. The files ESLint's `<h1>` rule exempts are listed in its `ignores` (`eslint.config.js`). |
| **Page subtitle** | `text-sm text-on-muted mt-0.5 hidden sm:block`                        | Optional description below title; **desktop-only** (product standard — mobile headers stay compact)          |

#### ⛔ RULES

- **NEVER** use `text-2xl` or `text-3xl` for page titles — `text-xl` keeps density.
- **NEVER** use `font-bold` for page titles — `font-semibold` is the standard.
- **NEVER** use `text-on-secondary` for subtitles — always `text-on-muted`.
- **Subtitles are desktop-only** (`hidden sm:block` in `PageHeader`): mobile headers stay compact — the subtitle is supplementary context, not navigation. This is a product-wide standard, not a per-module choice.
- **NEVER** add `leading-none`, `leading-tight`, or `mb-1`/`mb-2` to titles — spacing is controlled by the parent flex gap.
- **NEVER** add a decorative icon (Monitor, ChefHat, etc.) before the page title — module identity comes from the ModuleShell nav, not the page title.
- **NEVER** add `dark:text-white` — `text-on` already handles dark mode via CSS variables.

### 11.3 Page Header Layout

Inside `ModuleShell` or `SettingsShell` the shell's `PageHeader` renders this from what the page passes to
`useModulePageHeader()`; a page there never writes it. The markup below is its shape from `md` up, and what
a page outside any shell writes itself.

**Below `md` the header is one row**: the title, the status badge, then the three-dots menu at the right
edge, and on a list the create button after it. No action takes a second row; `PageActions` (§11.4) sees to
that, and `check:layout` fails a screen whose header actions stand on more than one row.
From `md` up the actions stand right of the title and drop under it only when they do not fit beside it:

```tsx
<div className="flex flex-row flex-wrap items-center justify-between gap-4">
  {/* Left: title + subtitle */}
  <div>
    <h1 className="text-lg md:text-xl font-semibold text-on text-balance">
      {title}
    </h1>
    <p className="text-sm text-on-muted mt-0.5 hidden sm:block">{subtitle}</p>
  </div>
  {/* Right: the page's actions */}
  <PageActions actions={actions} />
</div>
```

#### ⛔ RULES

- **Always** `gap-4` between title block and actions from `md` up. Not `gap-6`.
- **Never** lay the actions out yourself: no wrapper, no wrapping row, no `hidden sm:inline` on a label.
- **Never** wrap the CTA in `<Link>` — use `onClick` + `navigate()` or the Button's `onClick`.

### 11.4 Page actions

A page **states** its actions and which one is due; it does not place them. It hands the list to the header,
and `PageActions` (`@/components/ui/PageActions`, in `@/module-sdk`) puts each one where it belongs at
the width it has:

```tsx
setHeader({
  title: document.number,
  statusBadge: <StatusBadge status={document.status} />,
  actions: (
    <PageActions
      actions={[
        { id: "edit", label: t("edit"), role: "second", onSelect: edit },
        { id: "post", label: t("post"), role: "next", onSelect: post },
        {
          id: "pdf",
          label: t("pdf"),
          icon: <Download size={16} />,
          onSelect: pdf,
        },
        {
          id: "cancel",
          label: t("cancel"),
          destructive: true,
          onSelect: cancel,
        },
      ]}
    />
  ),
});
```

**Below `md`:**

| `role`     | Where it stands on a phone                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| `"next"`   | The filled button, on the right of a bar fixed to the bottom of the screen                                   |
| `"second"` | The outline button on the left of that bar, of the same width; at most one, and never without a `next`       |
| `"create"` | A list's create button or the way out of a mode: in the header, right of the three dots; icon alone if tight |
| none       | In the sheet behind the three dots, icon and label per row; a `destructive` one last, red, after a line      |

Both buttons of the bar are 40 px high whatever their words, so a label of the bar fits two lines at 320 px
in every maintained language.

- **`next` is the step that is due in the record's current state**, so it changes with the state: a draft
  is posted, a confirmed dispatch is picked, a picked one is sent out. An action that waits for something
  else (an approval, a scan session) has no role until it is due.
- **A state with nothing to do has no `next`.** There is no bar then, and the module's bottom navigation
  stays. While there is a bar it takes the navigation's place; the back arrow stays in the top bar.
- **Leave out what the person may not do**; do not put a disabled row in the menu to say so.
- `only: "wide"` and `only: "phone"` are for an action that a phone, or a desktop, already offers elsewhere
  on the page.

**A form or a step inside the page** ends in `ActionBar` (`@/components/ui/ActionBar`), which takes the same
`next` and `second`: the same bar on a phone, a card that stays in reach from `md` up, or a plain row at the
end of its form with `inline`. When the page and a part of it both have a step that is due, the part's
stands in the bar and the page's goes into the menu. Do not fix a second bar to the bottom of a screen: the
footer of a list, a settings page or a packing step is this one. A screen no higher than 500px (a phone held
sideways) is too low for a bar and a first choice at once: while nothing is entered yet, a page that passes
`nothingEntered` has its buttons at the end of the page (Receive goods, Issue goods, Move goods). Lines an
order brought are not entered: a receipt opened from one has its buttons there until something is changed.
On a phone
notifications stand above every element that carries `data-keep-clear`, as these bars do; a bar drawn by
hand carries it too.

**From `md` up** every action is a button, in the order of the list, **left-to-right by importance**; one with
`folded` is in a menu there too:

```
[Tertiary: ghost/outline] → [Secondary: outline] → [Primary CTA: default/primary]
```

| Position                    | Variant                        | Size           | Example                             |
| --------------------------- | ------------------------------ | -------------- | ----------------------------------- |
| **Primary CTA** (rightmost) | `variant="primary"` (default)  | default (`md`) | `+ Add Product`, `+ New Stock Take` |
| **Secondary actions**       | `variant="outline"`            | default (`md`) | `Import`, `Export`, `Categories`    |
| **Tertiary actions**        | `variant="ghost"` or icon-only | `sm` or `icon` | Filter toggle, view mode            |

#### ⛔ RULES

- **NEVER** override button height with `className="h-12 px-6"` — use `size="lg"` if you truly need larger buttons (rare).
- **NEVER** use raw `<button>` with inline classes — always `<Button>`.
- **NEVER** use `size="sm"` for page-level CTAs — `sm` is for inline/table actions only.
- **All icon sizes in buttons**: `size={16}` for `leftIcon`/`rightIcon`. Not 18, not 20. Two
  sanctioned exceptions, both by the button's own size: `size="sm"` / `contentSm` (`text-xs`) may
  use `14`, and `size="lg"` (`text-base`) may use `20`. On a phone the button sets the icon to its
  own step (§2.2), whatever number is written. The
  `button-icon-size` detector (`lint:ui`) fails on any other number; icon-only buttons are not read.
- **Primary CTA always has a `<Plus size={16} />` icon** when the action is "create/add".
- **An icon-only button carries `aria-label` _and_ `title` — both, with the same
  words.** With no text inside, there is nothing for the accessibility tree to
  read, and the control announces as "button" and nothing more. `title` alone
  does not close the gap: it is the last resort of the accessible-name
  algorithm, screen readers treat it inconsistently, and it never appears on a
  touch screen. The same omission kept coming back in the same module, so
  `recipes` now gates it in `iconButtonNames.test.ts` — copy that test when a
  module accumulates icon buttons.
- **The pointer half of that rule can be carried by the app's own `Tooltip`.**
  That bubble appears on hover **and** on keyboard focus, which `title` never
  does; where it stands, `title` is not set — the browser's bubble opens over
  the app's own a second into the hover. The words are then the same two ways
  as always: the tooltip and the `aria-label`.
- **The mirror of that rule: a button that already shows text must not carry an
  `aria-label`.** `aria-label` replaces the visible label rather than adding to
  it, so putting a tooltip ("Add meals first") on a button reading "Generate
  shopping list" renames the control to the tooltip — the name a user says and
  the name the machine hears stop matching (WCAG 2.5.3).

### 11.5 Page Container Rules

| Page type                                                           | Container                                                 | Example                                                |
| ------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------ |
| Module page inside `ModuleShell` (list, detail, settings tab, CRUD) | none — return `<div className="space-y-4 md:space-y-6">`  | Items, Storages, Stats, Asset Detail, Categories       |
| Page outside `ModuleShell`, full width                              | `<PageContainer wide className="space-y-4 md:space-y-6">` | App Store (`modules/settings/components/AppStore.tsx`) |
| Page outside `ModuleShell`, standard width                          | `<PageContainer className="space-y-4 md:space-y-6">`      | the focus-mode gate (`components/FocusLockGate.tsx`)   |

#### ⛔ RULES

- **Inside `ModuleShell`, never** use `<PageContainer>` — the shell sizes and pads the page (§3.2a).
- **Outside `ModuleShell`, ALWAYS** use `<PageContainer>`. Never use raw `<div>` or `<main>` as page root.
- **NEVER** add `px-*`, `pt-*`, `py-*`, or `p-*` to `<PageContainer>` — `AppShell.tsx` provides outer padding.
- **NEVER** override `max-w-*` inside `PageContainer` (e.g., `max-w-2xl mx-auto`). If content should be narrow, use a `max-w-2xl` inner wrapper, not on the container.
- **Always** include `space-y-6` on `PageContainer`. This is the standard vertical rhythm for all pages.
- **Optional**: add `animate-in fade-in duration-300` for page entry animation.

### 11.6 Toolbar / Filter Bar

When a page has search, status tabs or filters, it uses `<ListControlBar>` — one component for the
whole row, never a hand-built `<Input>` + `<Button>` row or a row of raw tab `<button>`s:

```tsx
<ListControlBar
  search={{
    value: search,
    onChange: setSearch,
    placeholder: t("searchPlaceholder"),
  }}
  primaryTabs={{
    value: statusFilter,
    onChange: setStatusFilter,
    options: STATUSES.map((s) => ({ value: s, label: t(`status.${s}`) })),
  }}
  filterButton={/* opens the filter sheet */}
/>
```

#### ⛔ RULES

- Search, status tabs (`primaryTabs`), chip filters (`secondaryFilters`), the filter button and the view
  toggle all go through `ListControlBar`'s props; the component owns their layout, spacing and the
  pill styling of the tabs.
- A filter the props cannot express is a change to `ListControlBar`, not a second bar beside it.
- A record list drawn with `PhoneList` uses `PhoneListTop` below `md` instead (§14.7).

### 11.7 Empty State

Every list page has an empty state, and it is `<EmptyState>` (§13.4), which carries the icon,
type and spacing:

```tsx
<EmptyState
  icon={Package}
  title={t("empty.title")}
  description={t("empty.description")}
  primaryAction={
    <Button leftIcon={<Plus size={16} />}>{t("empty.action")}</Button>
  }
/>
```

#### ⛔ RULES

- A CTA only when the reader can act on it: a read-only account gets the title and the
  description, no button it cannot use.
- **A page's empty state carries a title and a description; the CTA belongs
  to the page, not always to the empty state.**
  The title names the absence ("No locations yet"); the description is a
  separate sentence, never the second half of the title. A heading reading
  "No locations yet. Add your first." renders both sentences in heading
  weight and size, so the invitation reads as an error message. The action
  goes in the empty state's `primaryAction` unless the page already shows it
  where the reader looks first — its header, its tab toolbar or the form
  above the list — in which case the empty state either leaves it out or
  repeats it as `EmptyStateAction` with `variant="outline"`, never as a
  second filled button (two filled buttons are competing first moves).
- **A compact empty state inside a card, panel, tab or modal may keep a single
  line** — the description is optional there, and `EmptyState`'s `description`
  prop stays optional for them. The description rule is what a _page_ owes its
  reader.
- `check:empty-state` (part of `make check-frontend`) fails when a file under
  `modules/<module>/pages/**/*Page.tsx`, or a `*EmptyState.tsx` helper a page
  hands its empty state to (anywhere under `modules/<module>/`), renders
  `<EmptyState>` without a `description`. It checks the description only; the
  title and the CTA are for the author and the reviewer.

### 11.8 Detail Page Header (with back navigation)

A detail or edit page inside a shell writes no header of its own (§2.6): it passes `backTo`, and from
`sm` up the shell's `PageHeader` draws a link over the title, a chevron and the name of the level above
("‹ Purchase Orders"). The title itself starts on the line of the tabs and the cards; nothing stands
beside it.

- `backTo` is the address of the screen **directly above**: a list for its record, the record for its
  form. Not one that redirects, and never "where the reader came from". The link pops when that screen
  is the entry before, which keeps its filters, page and scroll; otherwise it takes this entry's place.
- **The name is the menus' own.** The shell looks the address up: the menu item with that path, or the
  module's own name when the module has one screen (Partners). A new screen writes no text for it.
- A level no menu lists (a record, the list of batches) is named by the page with `backLabel`: the
  order's number, the asset's name. With neither, the link says "Back".
- The row is 28px. Under a finger the link's press area is 44px and reaches 8px past the row above and
  below, so the page starts no lower than with a mouse; under a module's menu the header also gives up
  its top inset there. A long name wraps.
- On a screen no higher than 500px (a phone held sideways) the link takes the subtitle's line: under it a
  subtitle is drawn only where a phone keeps it too (`subtitleOnPhone`). Under a finger and a module's
  menu the header also moves up by 8px, into the menu's margin.
- Below `sm` the app bar's arrow goes back and the link is not drawn, except over a page that passes
  `parent`.

```tsx
const { setHeader } = useModulePageHeader();

useEffect(() => {
  setHeader({
    backTo: "/purchase-orders",
    title: po ? po.number : t("title"),
    subtitle: partnerName ?? undefined,
    statusBadge: po ? <StatusBadge status={po.status} /> : undefined,
    actions: <PageActions actions={actions} />,
  });
}, [setHeader, po, partnerName, t]);
```

A page that goes through a tree one level at a time passes `parent` instead: the same link under a name
of the page's own, shown on a phone too (`OccupancyPage`). Give each level its own address, and let `onSelect` go
through `useBackToScreen`, so the link and the phone's back button take the same step.

A record that goes through stages passes them as `steps` (`BookingStages`): from `md` up the header
draws them between the title and the actions, or on a line of their own where they do not fit. On a
phone the page draws them under the header.

### 11.9 Settings pages

A module's settings screen (the last item of its nav, §2.14a) is a page a person comes back to a few times a
year, so it is built to be found and read, not to be a form that grew. Three rules, all of them checked the
same way: open the page at 1440x900 and 390x844 and count.

#### ⛔ RULES

- **One save model.** Either one Save for the whole page — it appears only while something changed, on a phone
  in the bar at the bottom of the screen (§11.4), from `md` up in a card stuck to its foot
  (`<SettingsSaveBar>` with `PageSaveProvider` and `usePageSavePart`, `@/hooks/usePageSave`), and the page asks before it is left with unsaved work (the bar arms `useFormGuard` itself) — or every control
  saves on change and says so with a visible confirmation. Never a Save per fragment, and never the two models
  on one page: a select that writes at once next to a text field that waits for a button teaches the reader
  that neither can be trusted. A section that keeps its own state registers it with `usePageSavePart`; it does
  not grow a button of its own.
- **Sections with navigation, not a wall of fields.** More than about one screen of controls is split into
  named sections, one on screen at a time, with a section list beside the content on a desktop and the same
  list as scrolling `<Tabs>` on a phone. Every section stays mounted (`forceMount` and `hidden`) so an edit
  made in one is still waiting for Save after the reader moves to another. The open section may be kept in the
  address (`?section=`) so it can be linked to.
- **Links are navigation, set apart from the fields.** A link to a sub-screen (the rules, the occupancy view,
  the templates) is a plain link in a "Related screens" row at the foot of the section it belongs to
  (`RelatedScreens`), never a card among the inputs. Settings written once and rarely changed (a numbering
  format, the names of document types) sit under an Advanced disclosure inside their section, closed.

Where a page cannot meet a rule yet, the gap is tracked as an issue, not left as a comment in the code.

### 11.10 One record on a phone

Below `md`, the screen of one record (an asset, a batch, a recipe, an order) is frames of rows, built
from `@/components/ui/RecordRows` (also exported by `@/module-sdk`). Cards with an icon per field and a
card per figure or per line spend the screen on frames.

#### ⛔ RULES

- **A field is one row** (`FieldRows`): name on the left, value on the right, a long value under its name.
  No icon per field. Such a row is 40px high, one that opens something 48px (§2.2).
- **Empty fields are folded** behind one line that counts them, and a section where all are empty says so
  in one sentence. `FieldRows` does both; a field that needs attention sets `attention` and stays.
- **Small related sections share one frame** (`RecordFrame`), e.g. purchase, warranty and valuation.
- **The two or three figures that matter** go in one `StatStrip`, never a card each.
- **Lines** (ingredients, used materials, order lines) are `LineRow`s in one frame: name and a quiet line
  on the left, amount on the right. A press opens the line with its edit and remove. Adding a line is the
  frame's last row (`AddRow`).
- **A rarely used part** is one row with an arrow that opens it (`FoldRow`; `amount` says what its rows
  add up to), or that leads to its own page (`LinkRow`).
- From `md` up the screen keeps its cards and tables.
- **Which of the two to draw** comes from `useRecordOnPhone`, not from the media query: a phone turned
  on its side crosses `md`, and a rebuilt screen would close an open dialog and drop what was typed.
  The hook sees an open dialog and a focused field by itself. A form or an inline editor that is part
  of the page marks its root `data-holds-input` while it holds input, as the focus may have left it.

---

### 11.10 A module's start screen

Below `md` the start screens of the modules read the same way:

- **Counters are one `StatStrip`**, not a card each, from `md` up too. A `tone` (late, warning) colours a
  count only above zero, as a red nought reads as trouble: the strip sees to it where `value` is
  the number, and a value formatted as text needs the caller's own check. `phoneRow` keeps three short counts side by
  side; leave it off where a figure carries a currency.
- **Work to do is one list of rows in one frame**, not a card with a button for each task: what it
  is, then one small line with what tells it apart, then one outline button that says the step, or an
  arrow where the whole row opens the record. A row's other actions are behind its three dots
  (`ActionMenu`). The filled button stays the screen's one main action.
- **A section with nothing in it is not drawn.** One sentence says that nothing is due.

**Small tiles that switch a list** are for a start screen with two to four lists of its own, each as
wanted as the next, where stacked they would push the one people came for off the first screen.
`/inventory` is one: products, locations, moves, and what modules add.

- **They are the page's tabs** (§2.5), drawn by `TabTiles` inside `Tabs` in place of `TabsList`: icon
  (20) over one word, all in one row. They switch the list under them and never leave the page; a
  tile that is a link belongs on the launcher.
- **The open tile is in the address** (`?tab=`), the first one as no parameter, and switching replaces
  the address, so Back leaves the page and Back from a record returns to the same list.
- **Only the open list is mounted**, so only it asks the server, and each has its own loading, failed
  and empty state.
- **Over the list stands a `ListHead`**: what the list holds in `text-xs`, and the link to all of it.
  The rows are the ones of the list's own page (`PhoneList`), so a tap and a swipe do the same.
- **A list longer than its first page is paged under its rows** by `Pagination`; the page is in the
  address (`?page=`), and turning one brings the top of the list into view.
- **What needs attention stands above the tiles** as an `AttentionCard variant="compact"`: a heading
  with the link to all of it, and the counters above zero in short words.
- A module adds a tile through a slot whose contribution carries a `tab`; a tile whose module is off,
  or that the role may not read, is not there and the others fill the row.

From `md` up the start screen of the warehouse takes these sizes:

- **A row of work** has `py-2.5`: 56px with one line of sentence and one small line, higher when the
  sentence wraps. The sentence is a record name (§1.2) and the line under it `text-xs`. Everything
  pressed in the row is `Button size="sm"` or the picker without a frame (§2.10), and the step buttons
  are `outline`, all as wide as the longest.
- **An action tile** has its icon (20) beside its words, a `text-sm font-semibold` title over a
  `text-xs` sentence, `px-4 py-3.5`, and is as high as its words; the tiles of one row are equally high.

## 12. Quick Decision Matrix

Moved under §0, as §0.2.

---

## 13. Canonical Helpers

Use these helpers instead of writing new hand-rolled copies. The four below are the ones reached for
most; the blocking detectors in `frontend/scripts/ui-patterns/` name the canonical helper for their
own class in the message they print — `useMoney`, the locale formatters in `utils/formatters.ts`,
`extractApiError`, `QueryFailure` / `RecordNotFound`, `useCanWrite` / `ReadOnlyNotice`,
`FormSheetFooter`, `ActionMenu`, `ScrollRow`.

### 13.1 `runWithToast` — one-off async actions with toasts

For **imperative, one-off async calls** (button handlers that call an API function directly, outside React Query), use `runWithToast` from `@/lib/api/runWithToast`:

```tsx
import { runWithToast } from "@/lib/api/runWithToast";

const handleExport = async () => {
  const result = await runWithToast(() => exportCsv(listId), {
    success: t("exportSuccess"),
    errorFallback: t("exportFailed"),
  });
  if (result) downloadFile(result);
};
```

**When NOT to use it:** for standard CRUD mutations that must invalidate React Query caches, keep using `useAppMutation` / module hooks (`useXMutations.ts`) — they handle `queryClient.invalidateQueries`, optimistic updates and pending state. `runWithToast` is for fire-and-forget actions (exports, scans, one-shot commands), not for query-cache-managed mutations.

### 13.2 `StatusBadge` — canonical status pill

Do NOT hand-roll per-module status badge components with local color maps. Use the generic `<StatusBadge>` from `@/components/ui/StatusBadge`:

```tsx
<StatusBadge status={order.status} ns="maker" />           // label via `status.${status.toLowerCase()}` in ns
<StatusBadge status={asset.status} variants={{ BROKEN: "danger" }} />  // extend default variant map
<StatusBadge status={x} label={t("customLabel")} />        // explicit label, skips i18n
```

- Ships a default semantic map (`DRAFT`→secondary, `PENDING`→warning, `ACTIVE`→info, `APPROVED`/`COMPLETED`→success, `CANCELLED`/`REJECTED`→danger, …); override/extend via `variants`.
- Label resolution: the `label` prop; otherwise the translation of `labelKey` when given, else of `${labelKeyPrefix}.${status.toLowerCase()}`; when that key has no translation, the raw status text.

### 13.3 `<Sheet>` — canonical modal container

New modals MUST use `<Sheet>` from `@/components/ui/Sheet` — do NOT hand-roll `fixed inset-0` wrapper markup. §4.3 shows the composition and the rules behind it.

```tsx
<Sheet
  open={isOpen}
  onClose={onClose}
  maxWidth="md"
  aria-label={t("dialogTitle")}
>
  {/* header (with <Button variant="ghost" size="icon"> close), scrollable content, footer */}
</Sheet>
```

- Bottom sheet on mobile, centered on desktop — built in.
- `maxWidth`: `"sm"`…`"6xl"`; `zIndex` tiers per §4.1 (`"modal"` default, `"modal-nested"`, `"confirm"`, `"fullscreen"` — mapped internally to `var(--z-*)`); `backdropOpacity` 50/60/80.
- Inside a Sheet, still use `<Button>` for all clickable actions (close, cancel, submit).

### 13.4 `QueryResult` / `EmptyState` — canonical list states

List pages MUST NOT hand-roll `isLoading ? <Spinner/> : error ? ... : data.map(...)` chains.

```tsx
<QueryResult query={itemsQuery}>
  {(items) =>
    items.length === 0 ? (
      <EmptyState icon={Package} title={t("empty.title")} description={t("empty.desc")} primaryAction={<Button … />} />
    ) : (
      <ItemTable items={items} />
    )
  }
</QueryResult>
```

- `QueryResult` (`@/components/ui/QueryResult`) renders loading (default `<LoadingSpinner/>`), error (default retry panel), or `children(data)`; with no data (null or undefined) it renders nothing unless `renderWhenEmpty` is set. Give a list `errorMessage`, so the panel names what could not be loaded.
- `EmptyState` (`@/components/ui/EmptyState`) is the canonical empty state (§11.7 styling built in): `icon`, `title`, `description`, `primaryAction`, `secondaryAction`, `variant="default" | "compact" | "steps"`.

---

## 14. Lists and Vocabulary

The words for the core concepts — storage, location, product, record, on hand, reserved,
available, remove, move — are one table, `docs/MODULE_NAMES.md` ("Domain vocabulary"), with the
words each one retires. §14.2–14.4 below are the rulings that table grew from;
`scripts/check-vocabulary.mjs` fails a retired word in a new or changed English string.

### 14.1 A list of records is a `<table>`

Product-style lists MUST be tables — not `div`s in a CSS grid. A grid gives a sighted
reader columns and gives a screen reader nothing: no cell-to-heading association,
no table navigation, no place to put `aria-sort`.

Build one from `<Table caption={…}>` and `<Th>` (`@/components/ui/Table`) around plain
`<thead>` / `<tbody>` / `<tr>` / `<td>`. The pair carries the header style, the
caption that names the table and `scope="col"`. `npm run check:hand-built-tables`
fails a new `<table>` written by hand.

- The column the list is ordered by passes `sort="asc" | "desc"`, which sets
  `aria-sort`. Columns with no bearing on the current order pass nothing.
- A column the server can order by also passes `onSort`, which makes its heading a
  button. Sorting may instead be driven by a control outside the table.
- A list with a phone layout hands both to `<TableOrCards table={…} cards={…}>`
  (`below="sm" | "md" | "lg" | "xl"`, `md` by default). It renders one of the two; do not
  render both and hide one with CSS.
- A table has no `fr` unit. Translate grid proportions into percentages of the
  flexible total and let `table-fixed` scale them (see `ItemTable`).
- Virtualise with spacer rows, never with absolutely positioned `<tr>` elements: a
  row taken out of flow stops being a row of that table, for layout and for the
  accessibility tree alike.

**A list of work is rows that share one grid.** The desktop start list of the warehouse is not a
table of records but a list of steps: a mark, a sentence with its quiet lines, a person, one action.
The section declares the columns once and the card, the list and every row are `grid-cols-subgrid`
of it, so pickers start at one edge and buttons take the widest label's width.

- Rows stand in the list's one frame with a hairline between them, never in a card each.
- The step is an `outline` button; filled is for the one action over several rows and for the form.
- Most cells can be missing, so each names its column (`col-start-3`). The gaps are the cells' own
  padding, so an empty column takes no room.
- A draft's "Discard" (`ghostDanger`) stands in the person column, one column away from the step. A
  round `Checkbox shape="round"` says the work is done; a square one selects the row.
- A form that adds to the list stands in the same columns.

### 14.1a Row height on the desktop list

A record row on the desktop list is built for reading many at once, not for
looking at one. Its cells carry `py-2` and its thumbnail is `w-10 h-10`
— together under 60px a row, a dozen or more rows on a 900px screen.

- The card branch used below `lg` keeps its height — there the row is a touch
  target and 44px is a floor, not a budget.
- If a density switch (comfortable / compact) is ever added, it changes this
  value; it does not exempt the default from having one.

### 14.1b The card is the content target

A press anywhere on `ItemMobileCard` opens the product's card (§4.5), so the card is the touch
target and the name's link stays at the height of its text. Do not pad the link to 44px.

### 14.2 Location vocabulary — one word for a place

A place stock is kept has one word, at every level of the tree:

| Language | Word            | Example                                        |
| -------- | --------------- | ---------------------------------------------- |
| en       | **Location**    | `Cold Storage`, `Receiving`, `Shelf A - Top`   |
| pl       | **Miejsce**     | `Chłodnia`, `Przyjęcia`, `Półka A - góra`      |
| de       | **Lagerort**    | `Kühllager`, `Wareneingang`, `Regal A - oben`  |
| fr       | **Emplacement** | `Chambre froide`, `Réception`, `Rayon A`       |
| es       | **Ubicación**   | `Cámara frigorífica`, `Recepción`, `Estante A` |
| pt       | **Local**       | `Câmara fria`, `Recebimento`, `Prateleira A`   |

"Storage", "place", "room", "zone", "spot" and "shelf" (as a generic noun) are not
synonyms to reach for — one concept, one word. In Polish, "magazyn" and "lokalizacja" are
retired for a place as well: "Magazyn" is the name of the warehouse module.

Applies to page titles, section headings, counters, empty states, toasts and search
placeholders, in all six languages. Internal identifiers (`zone` in component and
prop names, the `storages` module and route) may lag behind; user-visible strings may
not.

A tab of the phone's bottom bar may shorten the word where it does not fit
(§2.14): French « Lieux », Spanish «Ubicación». The page it opens keeps the word of
the table.

**Direction of movement — two labels, and they are not interchangeable:**

| Where stock comes from | **From location** | `From location`, `Z miejsca`, `Quell-Lagerort` |
| ---------------------- | ----------------- | ---------------------------------------------- |
| Where stock lands      | **To location**   | `To location`, `Do miejsca`, `Ziel-Lagerort`   |

"Output" names the produced _thing_, never the place — "Output product" is right,
"Output location" is a destination wearing the word for a source.

Guarded by `src/i18n/__tests__/movementDirectionVocabulary.test.ts`, which holds the
two windows to the wording the warehouse documents already use (`fields.targetLocation`).

### 14.3 The record is a Product

The thing on a shelf is a **Product**, in every user-visible string and all six
languages — never "item" beside it.

Guarded by `src/i18n/__tests__/productVocabulary.test.ts` over the core catalogues
(`items`, `common`, `locations`, `labels` and the `inventory` module in every maintained
language, `scan` in English only), where
the noun can only mean the stocked record.

**Out of scope, deliberately:** `warehouse`, `purchase_orders`, `shopping_lists` and
`stock_takes` use "item" for a _line of a list_. That is a different concept which
happens to share the English word, and telling the two apart is a judgement per
string rather than a rule.

**Internal identifiers may lag behind.** The model is `Item`, the route is
`/inventory/items`, the i18n namespace is `items` — all three stay, exactly as `zone`
does in §14.2.

### 14.4 One action, one name

A control that does the same job MUST carry the same label everywhere, regardless of
the state of the row it sits on. A card whose primary button read "Open" or "Items"
depending on whether the storage had child locations gave one action two names, keyed
to a property the reader could not see. Where a distinction genuinely matters, show it
in the content — the chips listing child locations already did.

### 14.5 One ellipsis — the character, not three dots

**`…` (U+2026), never `...`**, in every catalogue string — `check-i18n-keys.mjs` fails a run on three dots.

### 14.6 The WMS session row — one line, in both sessions

The picking session and the receiving session lay a document line out the same
way, because the same person works both with the same phone, often one after
the other: the product name and its context (location, lot, planned shelf) on
the left, the quantity, the status Badge and the icon actions on the right, all
in one flex row.

Action icons in both rows are `size="icon"` (44px for a finger, §2.2) and carry an
`aria-label` and the same `title`: two of them sit side by side, and neither has
a visible label, so their position must not be the only thing that says what
they do.

### 14.7 A record list on a phone — one top, one row

Below `md` a record list is `PhoneListTop`, then `PhoneList` holding one `PhoneListRow` per record
(`@/components/ui/PhoneList`, also in the module SDK; the list and its row in the public one too). The lists of products, documents,
partners, equipment, production, the warehouse, stock, purchasing, recipes, rentals, sales orders,
roles, modules and the audit log use them; a list that still draws a card per record moves to them.

**The header** stays one row: the title, `⋯`, the create button (§11.4). Actions that are not the
next step, "select" among them, are in the menu.

**The top** (`PhoneListTop`):

- The search field with the filter button joined to its end. The button opens one sheet holding
  **every** filter and the sorting, with "Clear" and "Show" at the bottom; `activeCount` puts the
  number of filters that are on onto the button. The order is not a filter and is not counted.
  A list with nothing to filter or sort leaves `sheet` out and has the search field alone.
  A list with no search leaves `search` out: the filter button then ends the line of chips, or
  the count line where there are none, and is `control-sm` like the chips.
  A journal that is read by its dates, such as the audit log, has neither search nor chips but a
  `shortcut`: the filter button then leads the line in words, the shortcut names the period in force
  and opens a small sheet of its two dates, and `end` holds one icon button, such as the export. The
  dates stay in the filter sheet too and count there as one filter. Nothing is limited unasked.
- `chips` — only the few filters worth one tap, with "All" first. The one in force is a tint, a thin
  ring and medium weight: in the light theme the tint alone cannot be told from the page. The rest are fields and
  `Switch`es in the sheet.
- One count line: `summary`, then `hidden` (what the list leaves out, as words to tap for the
  explanation), and `sortLabel` at the end. No notice block above the rows.

**The row** (`PhoneListRow`), inside one frame with dividers and the 12px corner of a card. The name
and the value are 14px, the quiet lines 12px:

- Left: the name, which is the row's heading (an `h2`; `titleAs="h3"` for a list under a section
  heading, §2.11) and what a tap on the row opens (§2.3a): a link with
  `to` where the record has a page, a button with `onOpen` where it opens a sheet or a form, plain
  words where there is nothing to open. The name wraps whole and is never cut: similar names must
  stay apart in the list. Then one or two quiet lines, each fact only where it has a value.
  A state worth a word (`badges`) stands beside the name, in sentence case.
  What a record in progress adds, such as how far a receipt got, goes in `footer`: one more line,
  as wide as the lines and the value together, cut short rather than wrapped. A third line with a
  fact at each end, such as an order's delivery date and what arrived of it, goes there too, so that
  the two share a width of their own; where both do not fit, the second goes under the first.
  What needs the whole row, such as a progress bar with its words in a row that also has a button,
  goes in `below`: it stands under the name, the number and the button, as wide as all three.
- A warning takes a mark only when it asks for something. The date a product is judged by stands on
  the quiet line beside its place: plain while there is time, warning text with an icon once it is
  near, a filled badge once it is past. Low stock follows it the same way.
- Right: the number that matters (`value`, with `subValue` under it), then **one** action — a button
  for what is done many times a day, or a `⋯` menu where there are several. A row that opens the
  record's card (§4.5) has neither.
- `aside` is a quiet fact at the end of the name's line, for a list read by it, such as the date and
  time of an audit entry. The lines under it run the row's width, and a row that opens in place then
  has no arrow.
- Codes, secondary facts and the rest of the actions are on the record's card or its own page.
  Whatever leaves a row's menu has to be reachable there first.
- `selection` draws the checkbox, only while the list is selecting.

**A row that opens in place** (`expanded`, `panel`) is for work done on the rows themselves, such as
counting a stock take, and for a record with no page of its own, such as a reorder rule:

- One row is open at a time, and what is typed in it survives opening another.
- Where the rows are worked through in order, saving closes the row and opens the next one with the
  cursor in its field, so the keyboard stays up and nothing has to be scrolled back to.
- A value edited on most visits is a field in the row (`action`), and why it was refused stands in
  the row's `footer`. What only the open row says, or offers, is in its `panel`.
