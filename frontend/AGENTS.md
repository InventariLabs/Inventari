# Frontend Conventions (frontend/AGENTS.md)

Applies to everything under `frontend/` — read together with the root [`AGENTS.md`](../AGENTS.md)
(workflow, branches, gates). Before creating or modifying a UI component, read §0 of
[`UI_GUIDELINES.md`](UI_GUIDELINES.md) ("Read this first"), then the sections it names for what you touch.

## 🎨 Frontend Engineering Standards (React / TypeScript)

### 1. The "No-Any" Policy (Type Safety)
`any` is refused by eslint (`@typescript-eslint/no-explicit-any`): use `unknown`, a static i18n key
(``t(`status.${status}` as const)``) or a type from the API schema below.

#### Hand-written types and the wire

`src/types/api-generated.ts` is generated from the backend's OpenAPI schema
and is the truth about what arrives; a hand-written interface in `src/types/*`
can drift from it while `tsc` stays green (the defects that cost:
`docs/TECHNICAL_DECISIONS.md` §21). Three states, in order of preference:

1. **Alias.** `export type Item = components["schemas"]["Item"]` — the
   schema's own name, the schema's own shape, nothing in between. Nothing can
   drift; `types/inventory.ts` has the precedent. This is where a type ends up,
   and a type whose name **is** a key of `components["schemas"]` must be this:
   `npm run check:api-types-mirror` (part of `make check-frontend`) fails on a
   new declaration that keeps a schema's name and is not that bare alias. Its
   baseline, `scripts/api-types-mirror-baseline.txt` (one `path::Name` per
   line), is empty. Never add a line.
   The same gate refuses the copy under the schema's name **minus its suffix**
   — an interface `AiConnection` beside `AiConnectionDTO` (`DTO`, `Response`,
   `Out`, `Read` and `Schema` are the suffixes it strips). That one is an alias
   of the suffixed schema, a `Omit<…>`/`Pick<…>` of it with the difference
   stated in a comment, or an interface carrying `@mirrors` for it; a form's
   working shape takes a name of its own (`AiConnectionDraft`).
2. **Mirror.** A hand-written interface whose doc comment carries
   `@mirrors components["schemas"]["XDTO"]`. `npm run check:mirrors` (part
   of `make check-frontend`) compares the two field by field — presence,
   optionality, and the primitive type where both state one — and fails on a
   difference. Use this when the screens need a shape the alias cannot give
   yet. It is for a type named something **other** than the schema's — a
   working shape under its own name — which is why it and the rule above do
   not overlap.
3. **Neither.** A type that is not a copy of one schema — a list response
   with computed counts, a form's own working shape. Say so in the comment,
   the way `LabelScanView` in `types/inventory.ts` does: tagging it `@mirrors` would make the check
   meaningless, and silence would leave the next reader guessing.

The direction of travel is 3 → 2 → 1: a mirror is a stop on the way, never
the destination. When you touch a hand-written type, ask whether the alias
works now.

**UI-only types stay hand-written.** `…Props`, `…State`, `…Options`, a form's
working state, a list response with computed counts — these are the frontend's
own vocabulary, not a schema in different words. They carry no schema name, so
neither check sees them. When one *does* collide with a schema's name, rename
it; do not put a frontend shape under a wire name to keep the gate quiet.

**The type at the call.** `api.get<T>` takes any `T`, so `tsc` cannot tell that
the route answers something else. `npm run check:api-response-types` (part of
`make check-frontend`) compares `T` with what `paths` holds for the route and
method: declaring fewer fields is allowed; a field the answer lacks, may leave
out or may answer null, a narrower value, and a read result with no `T` are
not. Its baseline, `scripts/api-response-types-baseline.json`, lists the calls
that differ today, most because the route has no response model. It only
shrinks: give the route a model, declare the schema's type, then run
`check:api-response-types:baseline`.

**Tests:** mock data and waiting follow [`TESTING.md`](TESTING.md).

**Quantities and money follow `docs/TECHNICAL_DECISIONS.md` §18.** A stock
quantity or an amount of money crosses the API as a string, never a JSON
number; §18 lists what deliberately stays a float.

### 2. UI Development Workflow
Follow the **"Component-First, Isolation-Second"** pattern to minimize visual bugs:

1.  **Atomic Design:** Build small, stateless **generic** components in `src/components/ui/` first.
2.  **Size & Complexity:** No line limit, per file or per function; ESLint guards a function's branches —
    `complexity` ≤ 20 (see `frontend/eslint.config.js`). A component split to fit a line count reads worse, not
    better: split it where it holds more than one responsibility, or move logic into hooks. A function already over
    the limit is frozen at its number in `scripts/function-baseline.json`, whose files `eslint.config.js` relaxes:
    `check:function-baseline` (part of `make check-frontend`) refuses a frozen function that grew, a new
    function above the limit in a listed file, and an entry that silences nothing. Only `--write-baseline`
    changes the numbers, never a hand edit — new code must comply.
    - Sub-components go into the module directory (`src/modules/<module>/components/`), not into `src/components/`.
3.  **Module-First File Placement:** New business components, pages, and hooks go in `src/modules/<module>/`.
    `src/components/` is only for generic Design System components with zero business-logic imports —
    if it is not usable by *any* module, it does not belong there.
    - **`src/modules/settings/` and `src/modules/shared/` are shared layers, not vertical modules.**
      `settings` owns the installation-level hooks and components every module may import
      (`useOrganization`, `useModuleSettings`, `ModuleSettingsForm`, `useProfileLabels`, `useAiConnections`,
      `PurposeBindingSelect`) — import them, don't duplicate them. `useModules` is not among them: it
      lives in `src/contexts/ModulesContext.tsx`. Everything else under `settings/` is
      its own screens, and stays off-limits like any other module's internals.
4.  **Visual Consistency and dialogs:** `UI_GUIDELINES.md` §0 (the components, the colours, `<Sheet>` for every modal).

### 3. Server State Management (TanStack Query)
- **Hooks over Inline Queries:** Move `useQuery` and `useMutation` logic from Components to dedicated hooks (e.g., `src/modules/recipes/hooks/useRecipes.ts`).
- **Invalidation:** Always use `queryClient.invalidateQueries({ queryKey: [...] })` after a successful mutation to keep the UI in sync.
- **Every failure has an addressee.** `useAppMutation` (`src/lib/api/mutationFactory.ts`) reports a failed
  `mutate()` as a toast — the API's message when it sends one, `errorFallback` when it does not. It steps
  aside only where the error already has somewhere to go: an `onError` on the call or on the hook, a
  `mutateAsync` whose awaiter catches and says something, or an explicit `silentError: true`. Never rely
  on omitting a parameter to keep a screen quiet. A bare `await m.mutateAsync(v)` in a click handler is
  not one of those: nothing catches it, so the refusal is lost — `npm run check:mutate-async` refuses a
  new one (it accepts a `try/catch`, `.catch`, `runWithToast`, and a component that shows the reason
  itself, such as `ConfirmDialog`'s `onConfirm`).

### 4. Code Quality & Formatting
- **Tailwind:** Use `cn(...)` utility (from `src/lib/utils.ts`) for conditional classes.
- **Lucide Icons:** sizes per context (16 in buttons, and the rest) come from `UI_GUIDELINES.md` §6 "Icon Guidelines"; don't pick one here. Default `strokeWidth` is `2`.
- **Translations:** Do not hardcode Polish or English strings in `.tsx` files; use `i18n` keys.
- **TypeScript 7 compiles, the API stays on 6:** `npx tsc` is `@typescript/native`, `typescript` is
  aliased to `@typescript/typescript6` for the tools that import the compiler API — keep both
  aliases (why, and when they collapse: `docs/TECHNICAL_DECISIONS.md` §16).
- **6-language support:** Every module ships translations in the 6 maintained languages: **en, pl, de, fr, es, pt**. A new or updated `i18n` key in `en.json` comes with corresponding entries in `pl.json`, `de.json`, `fr.json`, `es.json` and `pt.json`. Do not ship partial translations.
- **Module display names:** the user-visible name of a module lives in `frontend/src/i18n/locales/*/modules.json` under `modules.<technical_name>.name` (single source of truth; manifest `display_name` is only a fallback for community modules). The approved cross-language name table and the naming glossary are in `docs/MODULE_NAMES.md` — change names there first, not in code.
- **Workspace mode names:** the user-visible name and description of a product profile live in `frontend/src/i18n/locales/*/common.json` under `profiles.<profile_id>.name` / `.description` (single source of truth). Components resolve them through `useProfileLabels`, never by reading `profile.name`. The approved cross-language table lives in `docs/MODULE_NAMES.md` § "Workspace mode names".

### 5. Import Conventions
- **Use the `@/` alias** across directories; eslint refuses `../../../` (`no-deep-relative-import`).
- **Import order** (a convention — no formatter or lint rule enforces it): React → external libs → `@/components/ui` / `@/lib` → `@/modules` → relative (same module).

### 6. Timers Must Be Owned
`setTimeout`/`setInterval` outside an effect are refused by eslint `local-rules/timers-in-effects`,
whose message says how to own one; exceptions go in `frontend/scripts/timer-exceptions.json`, counted per site.

---

### 7. Entry vector: where would a module plug in?

A change to the shared shell (`frontend/src/components`, `frontend/src/lib`, `frontend/src/store`, a Core
page) is finished only when its description answers: *where would a module from outside change or extend
this screen?* Exactly one answer is admissible: **here** — the slot, hook or override is in the same diff,
with a test in which a module registers into it (existing ones are listed in `docs/FRONTEND_MODULE_GUIDE.md`
and, with the backend vectors, in `docs/subsystems/CONTRACTS_STABILITY.md`, "Entry vectors"); **nowhere, on
purpose** — the screen shows an invariant of Core, such as a stock figure that only the posting path
produces, and the change says so in a sentence; or **not yet** — the seam is wanted but unbuilt, and a
tracked issue or task names the debt. Most changes land on "nowhere"; the rule asks for the decision at
writing time, not at an audit. A change whose description does not answer it is not finished. The backend
counterpart, with worked examples, is `backend/AGENTS.md` §4.

## ⚠️ An i18n key with no `t()` call site is not automatically dead

Keys also travel as data (field definitions, reason lists, backend manifests' `title_key`/`label_key`) and
are translated by a generic renderer. Before deleting a reported orphan, grep the raw key across `src/`
**and** `backend/app/modules/`. After touching a manifest run `npm run check:i18n:sync-backend`, which rewrites
`frontend/scripts/i18n-backend-keys.json`; the gate is `npm run check:i18n` (part of `make check-frontend`),
which fails while that snapshot and the manifests disagree.

---

## Frontend Anti-Patterns

Replace each pattern on the left with the one on the right:

| ❌ Anti-Pattern | ✅ Correct Pattern |
|---|---|
| Unconditional `useModuleHook()` (e.g. `useStatsOverview`) | Guard with `enabledModules.includes('module_name')` first |
| Own page header or ad-hoc `<ArrowLeft>` back link in a module page | Use `useModulePageHeader()` (with `backTo`) — the shell renders title, actions, and back arrow |
| `<Tabs>`+`<Input>` combos or custom per-page filter bars | Use `<ListControlBar>` (`search`, `primaryTabs`, `secondaryFilters`, `filterButton`) |

`<h1>`, `<PageContainer>` and raw `<input>`/`<select>`/`<button>` in a module page are refused by eslint
(`no-restricted-syntax` / `no-restricted-imports` in `eslint.config.js`), each with its replacement in the message.
