# Frontend Module Developer Guide

> Your module's view layer: how to register routes, inject UI slots, override labels, and test your components.

---

## Quick Start (3 steps)

### 1. Scaffold the module

```bash
make new-module
# Enter a name, e.g.  warranty_tracker
```

This creates `frontend/src/modules/warranty_tracker/` with boilerplate `module.ts`, `pages/IndexPage.tsx`, i18n files, and an empty `moduleApi.ts` — the one file other modules may import from yours ([Depending on another module](#depending-on-another-module-its-moduleapits)).

### 2. Write your page

The shell draws the page's title as its `h1`: the page hands the title over
with `useModulePageHeader()` instead of drawing a heading of its own.

<!-- typecheck: pages/IndexPage.tsx -->

```tsx
// frontend/src/modules/warranty_tracker/pages/IndexPage.tsx
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, useModulePageHeader } from "@/module-sdk";

export default function IndexPage() {
  const { t } = useTranslation("warranty_tracker");
  const { setHeader } = useModulePageHeader();

  useEffect(() => {
    setHeader({ title: t("title"), subtitle: t("description") });
  }, [t, setHeader]);

  return (
    <div className="space-y-6">
      <Card>
        <CardContent>
          <p className="text-muted-foreground">{t("description")}</p>
        </CardContent>
      </Card>
    </div>
  );
}
```

### 3. Register in `module.ts`

<!-- typecheck: module.ts -->

```typescript
import { lazy } from "react";
import { Shield } from "lucide-react";
import { moduleRegistry } from "@/module-sdk";

const IndexPage = lazy(() => import("./pages/IndexPage"));

moduleRegistry.register({
  name: "warranty_tracker",
  readPermission: ["warranty_tracker:read"],
  routes: [{ path: "/warranty-tracker", component: IndexPage }],
  moduleNav: {
    basePath: "/warranty-tracker",
    items: [
      {
        path: "/warranty-tracker",
        icon: Shield,
        labelKey: "warranty_tracker:navigation.title",
      },
    ],
  },
});
```

That's it — `src/lib/moduleRegistry/moduleLoaders.ts` globs every `module.ts`
and imports one when its module is enabled; the file's side effect is the
registration. The import is lazy: a module's code reaches the browser only
for organizations that switched the module on, and never in the entry chunk.

Do **not** import your `i18n/*.json` catalogs into `module.ts`, and do not pass a
`translations` object: every `modules/<name>/i18n/<lang>.json` is discovered by the
i18n backend (`src/i18n/config.ts`) and fetched as a chunk of its own, so a
translation never travels in the entry bundle and a disabled module never costs a
reader its catalog. Your screens open with your catalog already loaded. A key of
a module that is switched off (`t("equipment:status.retired")` in a history
view) fetches that module's catalog when it is first read; until it arrives the
key renders as its `defaultValue`, so pass one.

### Languages: English is the only one you must ship

A module must ship `en.json` in its `i18n` folder; every other language is optional. The core
ships six maintained languages: `en`, `pl`, `de`, `fr`, `es` and `pt` (Português
(Brasil)). A module may add a catalog for any of them — but it cannot add a
language the core does not know: the loader skips a file such as `it.json` that is
not one of the six.

A reader whose language the module does not cover sees the module in English,
key by key: a missing file and a missing key both fall back to `en.json`. The
one thing that breaks a module is shipping other catalogs and no English one,
since there is then nothing to fall back to and the screens show raw keys.
`module new-community` writes the English catalog only, and
`module new-community -l pl -l de` writes others beside it. A module that lives
in this repository (`make new-module`) is held to all six maintained languages,
`en`, `pl`, `de`, `fr`, `es` and `pt`.

---

## Imports: one door into Core

`@/module-sdk` is that door. It re-exports the registry and the contract types declared in
`moduleInterfaces.ts` and `slotProps.ts`, the pre-configured API client, the
design-system components a module builds with, the hooks that answer what the
signed-in user may do, and the few helpers a module screen would otherwise
reach for. Import the name you need from there:

```typescript
import {
  Button,
  Card,
  CardContent,
  api,
  moduleRegistry,
  useCanWrite,
  useModuleQuery,
  type SlotDataMap,
} from "@/module-sdk";
```

Everything else under `@/` is Core's own business. `npm run check:boundaries`
(part of `make check-frontend`) reports a module importing a core path outside
the SDK; the modules written before the SDK existed keep the paths they already
use, and that record cannot grow. If the SDK does not export something your
module needs:

- **In a module inside this repository,** add the export to
  `frontend/src/module-sdk.ts` — an added export cannot break an existing
  module, so it is a supported change, and the next module finds it there
  instead of copying an internal path.
- **In a package you keep in your own repository,** you cannot change the
  SDK. Open an issue on the Inventari repository naming the export and what
  you use it for, and until it lands write the few lines you need inside your
  module. Do not import the internal `@/` path: `check:boundaries` reports it,
  and the path may move in a release without the notice an SDK export gets.

A module's backend half follows the same arrangement: it talks to Core through
`core_api` and never imports `app.core` internals.

### Depending on another module: its `moduleApi.ts`

A module that needs something from another module does not import the other
module's files. Three ways in, in order of preference:

1. **A slot.** The other module contributes what it knows to a place you
   render, and your module works without it. The official modules reach the
   Approvals module this way: the warehouse renders `approval_decision_panel`
   and `approval_parked_requests`, and the badge, stages and decision panel
   are drawn by Approvals when it is on.
2. **The other module's `moduleApi.ts`.** One file at the root of a module,
   `src/modules/<name>/moduleApi.ts`, re-exporting what that module offers the
   modules that declare it in `requires`. `check:boundaries` lets exactly this
   path through and counts every other path into the module as an edge. The
   owner documents each name there and treats removing or renaming one as a
   breaking change. The warehouse publishes its catalogue search, its product
   search hook and its document status badge for purchase orders:

   ```typescript
   import { documentsProductsApi } from "@/modules/warehouse/moduleApi";
   ```

   Add a name to a module's `moduleApi.ts` when a second module needs it, never
   to save a path. `make new-module` writes the file empty, so the module's
   first dependant finds the door rather than reaching past it. A module you depend on only optionally is reached through a
   slot, not through its `moduleApi.ts` — an import cannot be optional.
3. **Your own screens.** Build what you need in your module, from `@/module-sdk`.

---

## API Client (`api`)

The frontend ships a pre-configured Axios instance. Import it and call standard Axios methods:

```typescript
import { api } from "@/module-sdk";

// GET
const { data: items } = await api.get("/my-module");

// POST
const { data: created } = await api.post("/my-module", { name: "Test" });

// PATCH
await api.patch(`/my-module/${id}`, { status: "active" });

// DELETE
await api.delete(`/my-module/${id}`);
```

**Behaviour:**
- `baseURL` is `/api/v1` — all paths are relative to the API root.
- `Authorization: Bearer <token>` is attached automatically from in-memory token store.
- `Accept-Language` header is set from the current i18next language.
- **401 handling:** on the first 401, the client attempts a silent token refresh via `/auth/refresh`. If refresh succeeds, the original request is retried. If the server refuses the refresh, or has no session to refresh, the token is cleared, the `auth:logout` event is dispatched and the promise rejects. If the refusal asks for a new sign-in at the sign-in provider, the browser goes there and back instead; while a form registered with `useFormGuard` holds unsaved work, the page stays and offers that sign-in in a new tab, and a later request on the page asks for a token again. If the refresh gets no answer at all (a network failure, an outage), the session is kept and the promise rejects.
- **Session ended:** the rejection is a `SessionEndedError` whose message says the session has ended. For a request that was going to save something it adds that the work was not saved. A GET, and a POST that only computes an answer (a preview, a rendered label, a dry run), gets the plain sentence without that claim. The client knows a few such routes by their last path segment; for any other POST that writes nothing, pass `{ readOnly: true }` as the request config: `await api.post("/my-module/work-out-price", body, { readOnly: true })`.
- **Time limit:** a request with no answer is given up after 30 seconds and reported like a lost connection. An upload or a download gets ten minutes by itself. For any other request that is long by nature, an AI answer above all, pass `{ timeout: LONG_REQUEST_TIMEOUT_MS }`.
- **Errors:** non-401 errors propagate as rejected Axios promises to the calling hook/component. The client itself shows no toast — handle errors in your `useMutation` / `useQuery` `onError` callbacks, or read `mutation.error` where the screen can show it.

**Showing the server's message.** A refusal a person can act on (a `409`, a `404`, a `422`) carries a sentence in the reader's language in the response wherever the backend has a translation for it; a `422` keeps pydantic's English wording for a constraint the catalogue does not cover. `extractApiError` returns it, or the fallback you pass when the response has none, as for a `5xx` or a lost connection:

```typescript
import { extractApiError } from "@/module-sdk";

{createItem.isError && (
  <p role="alert" className="text-sm text-on-danger">
    {extractApiError(createItem.error, t("messages.createFailed"))}
  </p>
)}
```

The `example_widgets` page shows it on a failed create.

Where a screen acts on the refusal itself, `apiErrorStatus` returns its status and `extractApiErrorDetail` its `detail`, whatever shape that has; nothing outside `lib/` reads `error.response`. A request for a file or plain text also gets its refusal in that form, so end it with `.catch(unwrapBlobError)` or `.catch(unwrapTextError)`.

**With TanStack Query (recommended):**
```typescript
import { useQuery } from "@tanstack/react-query";
import { api } from "@/module-sdk";

interface MyItem { id: string; name: string }

const { data, isLoading } = useQuery<MyItem[]>({
  queryKey: ["my-module", "list"],
  queryFn: () => api.get("/my-module").then(r => r.data),
});
```

> For module-specific hooks, create a dedicated `hooks/` file (e.g. `hooks/useMyModule.ts`) rather than calling `api` inline in components. Use `useModuleQuery` from `@/module-sdk` to auto-disable when the module is off.

---

## `FrontendModule` Interface Reference

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | Unique module identifier. Must match backend `manifest.json` name. |
| `routes` | `ModuleRoute[]` | Yes | React Router routes registered by this module. |
| `readPermission` | `string[]` | No | The permission keys that open the module's screens (`["warranty_tracker:read"]`), any one of them; a role holding none gets the standard refusal, naming the first key, instead of the page. A route sets its own `readPermission` where its endpoints ask for another key, and `[]` where the screen is every role's. The name shown is `<module>:permissions.<action>` from your catalogue. Omitted, the pages open to every role and answer a refusal themselves. |
| `moduleNav` | `ModuleNavConfig` | No | Navigation tabs: the desktop bar rendered by `ModuleShell`, the phone bar by `AppShell`. |
| `slots` | `SlotContribution[]` | No | UI components injected into predefined core slots; a contribution to `partner_tab` names its tab in `tab` (`PartnerTab`), one to `dashboard_activity_aside` its tile on a phone (`SlotTab`). |
| `launcher` | `LauncherConfig` | No | Tile shown in the App Store / Launcher grid. |
| `settingsSections` | `SettingsSection[]` | No | Extra pages injected into Settings sidebar. |
| `navOverrides` | `NavOverride[]` | No | Replace/hide navigation items per organization. |
| `standalone` | `StandaloneDeclaration` | No | Declares how the module can run as the single focus module, for the organization or for one member. |
| `backgroundFeatures` | `Record<string, ComponentType>` | No | Route-free surfaces offered to focused modules. |
| `i18nOverrides` | `Record<lang, Record<key, string>>` | No | Override translations at runtime (keys as `ns:path`; see the gate test). Only the module's own namespace takes effect unless the key is in `adoptedI18nKeys`. |
| `adoptedI18nKeys` | `string[]` | No | The keys of `i18nOverrides` that belong to another namespace, written as in `i18nOverrides`; an unlisted foreign key is ignored. |
| `theme` | `{ cssVariables: Record<string, string> }` | No | Organization-scoped CSS variables. |
| `labelPurpose` | `LabelPurposeConfig` | No | Offers a module-owned purpose for generated and scanned labels. |
| `bulkActions` | `Omit<BulkAction, "moduleName">[]` | No | Actions shown when multiple items are selected (rendered by `ItemsBulkActionBar.tsx`). |
| `validationRules` | `ValidationRule[]` | No | Validators contributed to core forms (`item_create`, `item_edit`). Run on submit; core errors win; a throwing rule is logged and skipped. See MODULES_GUIDE "Validation Rules". |
| `columnContributors` | `ColumnContributor[]` | No | Additional columns for the Items list table. |
| `listFilterContributors` | `ListFilterContributor[]` | No | Filter chips for the Items list; the module answers with the template ids the chip narrows to. |
| `documentColumnContributors` | `DocumentColumnContributor[]` | No | Columns for the warehouse documents lists (History and Documents), keyed by document — see "Contributions to the warehouse documents". |
| `documentFilterContributors` | `DocumentFilterContributor[]` | No | Filters for the documents lists, answered on the server by the module's registered filter. |
| `documentActionContributors` | `DocumentActionContributor[]` | No | Buttons for a document's action row. |
| `useActionItems` | `() => ActionItem[]` | No | Hook returning launcher action items ("Things to do"). |
| `useStatusBadge` | `() => { count: number; labelKey: string; failed?: boolean } \| null` | No | Hook returning a badge count or read failure for the launcher tile; the tile translates `labelKey` with `{ count }`. |
| `statusBadgePermission` | `string` | No | The read the badge's endpoint asks for; the launcher calls `useStatusBadge` only for a role holding it. Omitted, every role is asked. |
| `searchProvider` | `SearchProvider` | No | Supplies command-palette results while the module is enabled. |
| `staleAfter` | `{ stock?: QueryKey[]; purchaseOrders?: QueryKey[] }` | No | The module's queries a write made elsewhere leaves out of date — see [Query Keys](#query-keys). |

---

## Navigation with `moduleNav`

`moduleNav` describes the navigation tabs of your module: the desktop bar `ModuleShell` renders, and the phone bar `AppShell` renders, when the user is inside your module.

```typescript
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const AssetsPage = lazy(() => import("./pages/AssetsPage"));

moduleRegistry.register({
  name: "equipment",
  routes: [
    { path: "/equipment", component: DashboardPage },
    { path: "/equipment/assets", component: AssetsPage },
  ],
  moduleNav: {
    basePath: "/equipment",              // the URLs that belong to this module
    items: [
      {
        path: "/equipment",              // the overview
        icon: LayoutDashboard,
        labelKey: "equipment:nav.overview",
        titleKey: "equipment:dashboard.title",    // Optional page <h1>
        subtitleKey: "equipment:dashboard.subtitle", // Optional subtitle
        order: 10,
        showOnMobile: true,
        showOnDesktop: true,
      },
      {
        path: "/equipment/assets",       // the assets list
        icon: Monitor,
        labelKey: "equipment:nav.assets",
        titleKey: "equipment:list.title",
        order: 20,
      },
    ],
  },
});
```

**Rules:**
- Item paths are absolute (`/equipment/assets`): the shell links to each one as written. `basePath` says which URLs the module owns; it is not a prefix.
- An item may name `matchPaths`: route patterns of screens that belong to it although their address sits outside its `path`. An asset's card at `/equipment/:id`, its edit form and the add form at `/equipment/add` are still the assets list's tab. A path under the prefix of another item that has a tab wins, so a pattern cannot take a deeper section's screens.
- Every `moduleNav` item path must have a matching entry in `routes`.
- An item may name `roles` or a `permission` (`sales:margin`): it is then listed only to a reader who has one of the roles, or holds the permission. This hides the entry and is not access control — the screen behind it is refused by the route's `readPermission`.
- `ModuleShell` renders the page title and subtitle from `titleKey` / `subtitleKey` (the title falls back to `labelKey`); when the page sets `backTo` through `useModulePageHeader()`, a link to that screen stands over the title, named by the `labelKey` of the `moduleNav` item with that `path` (after `navOverrides`), or by `launcher.displayName` when the module has one item. A page names a level no menu lists itself, with `backLabel`, or with `parent` to show the link on a phone too.
- Never render your own `<h1>` inside page components — use `useModulePageHeader()` instead.
- Hand the page's buttons over as `actions: <PageActions actions={[…]} />`: a list of what the page offers, with `role: "next"` on the step that is due, `role: "second"` on one more beside it and `role: "create"` on a list's create button. On a phone the first two stand in a bar at the bottom of the screen and the rest behind three dots; from `md` up each is a button. `ActionBar` is the same bar for the end of a form. An element of your own in `actions` still works, and wraps under the title on a phone. The rule is `frontend/UI_GUIDELINES.md` §11.4.

---

## UI Slots

Slots let you render React components inside the core application without editing core files.

### Typed slots (recommended)

Type the component's `data` with the slot's entry in `SlotDataMap`, and register
it wrapped in `slotComponent()`. The registry keeps every slot's component under
one type, `ComponentType<{ data: unknown }>`, and a component that asks for a
narrower `data` is not assignable to it — the bare component fails
`tsc --noEmit` with TS2322. `slotComponent()` stores it under that type once
the compiler has checked your props; the slot hands the component the data of
the slot it was registered into.

<!-- typecheck: components/ExtraFields.tsx -->

```tsx
import { moduleRegistry, slotComponent, type SlotDataMap } from "@/module-sdk";

const ExtraFields = ({ data }: { data: SlotDataMap["item_edit_extra"] }) => (
  <div>
    Custom fields for {data.item.name}
    <input
      value={String(data.formData["custom_field"] ?? "")}
      onChange={(e) => data.handleInputChange("custom_field", e.target.value)}
    />
  </div>
);

moduleRegistry.register({
  name: "my_feature",
  routes: [],
  slots: [
    { slot: "item_edit_extra", component: slotComponent(ExtraFields), priority: 10 },
  ],
});
```

### Complete Slot Reference

| Slot name | Render location | Props shape | Status |
|---|---|---|---|
| `item_edit_extra` | Item Edit modal — below standard fields | `item`, `formData`, `handleInputChange(field, value)`, `storageType?`, `requestLeave?`, `registerBeforeSubmit?`, `reportDirty?(dirty)` | Active |
| `quick_action_extra` | Quick Actions panel per item | `item` | Active |
| `stock_action_extra` | Stock Action modal (barcode scan) | `barcode`, `template` | Active |
| `global_notifications` | Global notification layer | `{}` | Active |
| `items_page_header_extra` | Items list page — above the table | `{}` | Render site only (extension point) |
| `dashboard_widgets` | Dashboard — widget grid | `{ organizationId }` | Render site only (extension point) |
| `quick_add_product_info` | Quick-add form — product info | `formData`, `storageTypeCode?`, `categoryContextTag?` | Active |
| `dashboard_replenish_action` | Dashboard — the attention card's actions, beside "view all"; not on a home's start page on a phone | `onOpen` | Active |
| `dashboard_replenish_modal` | Dashboard replenishment modal | `isOpen`, `onClose` | Active |
| `dashboard_activity_aside` | Dashboard — beside the recent moves; on a home's start page on a phone, a tile of its own (see "A tile on a home's start page") | `layout?` (`"tile"`) | Active |
| `storage_item_edit_modal` | Storage detail — item edit modal | `itemId`, `onClose` | Active |
| `item_detail_extra` | Product detail page — below the movement history | `item` | Active |
| `recipe_cook_for_stock` | Recipe detail page — the "cook a batch for stock" sheet | `open`, `onClose`, `recipe` | Active |
| `maker_recipe_extra` | Production recipe page — below the tabs, for a trade add-on's calculator panel; the recipe's `meta_data` holds each module's own fields under its name | `recipe` | Render site only (extension point; `examples/cured_meats` registers one) |
| `maker_batch_extra` | Production batch page — after the ingredients and stock moves, for a trade add-on's log of the batch; the batch's `meta_data` holds each module's own fields under its name | `order` | Render site only (extension point; `examples/cured_meats` registers one) |
| `shopping_list_add_item` | Shopping list — add item modal | `listId`, `onClose`, `onSuccess` | Active |
| `settings_ai_module_config` | Settings → AI tab | `{}` | Render site only (extension point) |
| `settings_module_card` | App Store page (`/apps`) — standalone card | `{}` | Render site only (extension point) |
| `organization_people` | Settings → organization — in the card of its people, under the member list | `{}` | Active |
| `storage_detail_extra` | Location page → Settings tab — below the warehouse strip | `storageId`, `storageTypeCode` (may be undefined) | Render site only (extension point) |
| `storage_tree_row_extra` | Location tree — beside each location's name | `storageId` | Active |
| `storage_warehouse_strip` | Location page → Settings tab — below the location's settings | `storageId`, `storageName`, `fullPath`, `sequence` | Active |
| `partner_goods_extra` | Partner sheet — under the goods that stand at the partner's locations, when they hold any | `partnerId`, `partnerName`, `places` (each with its id, name and full path) | Active |
| `storage_moves` | Location page → Moves tab | `storageId`, `storageTypeCode` (may be undefined) | Active |
| `document_detail_extra` | Document detail page — below the lines and totals | `documentId`, `documentStatus`, `stockAlreadyApplied?`, `metaData?`, `saveMetaData?` | Active |
| `document_detail_line_extra` | Document detail page — under each line, in the table and the phone's cards | `documentId`, `documentStatus`, `line`, `saveMetaData` | Active |
| `document_form_extra` | Receive, Issue and the document form — among the document-level fields | `action`, `documentType`, `partnerId`, `lines`, `metaData`, `setMetaData`, `registerBeforeSubmit` | Render site only (extension point) |
| `document_line_form_extra` | Receive, Issue and the document form — under each line. Receive on the desktop only, in a row of its own below the line's lot and expiry panel (a phone counts its goods on the receiving session instead); Issue and the document form on desktop and phone | `action`, `documentType`, `line`, `setMetaData`, `registerBeforeSubmit` | Render site only (extension point; `examples/lot_certificates` registers one) |
| `approval_status_badge` | Document/resource detail — approval status | `targetType`, `targetId`, `approval?`, `requestModule?`, `requestConsequence?`, `onApprove?`, `onRequest?`, `onReject?` | Active |
| `approval_request_badge` | A queue card or list row of a target module — the state of an approval request | `status` | Active |
| `approval_decision_panel` | A queue card of a target module — the request's progress through its stages and the approve / reject panel | `approval`, `onApprove(request, notes?)`, `onReject(request, notes)` | Active |
| `approval_parked_requests` | Above a target module's approval queue — the open requests parked at a stage nobody can decide | `targetType`, `targetHref(targetId)` | Active |
| `document_approval_setup_notice` | The warehouse's document approval settings — what the threshold and types do given the workflows that exist | `approvalRequested` | Active |
| `partner_tab` | Partner page (`/partners/:id`) — one tab per contribution, after the partner's Details; the contribution's `tab` names it (see "A tab on the partner page") | `partner` | Active |
| `partner_header_actions` | Partner page — the header, after **Edit** | `partner` | Render site only (extension point) |
| `asset_detail_extra` | Equipment asset page → Timeline tab — below the asset timeline | `itemId`, `itemName` | Active |

> **Status semantics — what does "Active" vs "Extension point" mean for you?**
>
> Both statuses are **fully functional render sites** — the Core renders a `<TypedSlot>` at that location regardless. The difference is only about reference implementations:
>
> - **Active** = at least one module under `frontend/src/modules/` currently registers a component into this slot. You can look at an existing contributor for a working example.
> - **Render site only (extension point)** = Core renders the `<TypedSlot>` placeholder, but no module under `frontend/src/modules/` fills it yet. The slot is fully wired and ready — your module can register into it and it will render. Think of these as reserved extension points that third-party modules can populate without touching Core.
>
> In practice: **you can register into any slot listed above**, regardless of status. The slot will render your component. "Extension point" just means "no module under `frontend/src/modules/` fills it yet"; where the status names an example outside that tree, copy from it.
>
> **SlotDataMap types** live in `frontend/src/lib/moduleRegistry/slotProps.ts`. Import `type { SlotDataMap }` for compile-time checking.

### A tab on the partner page

The partner page draws each contribution to `partner_tab` as a tab of its own,
after the core's **Details**, in `priority` order (purchase orders register 20,
the warehouse documents 30). The contribution's `tab` says what the tab shows:
`key` is its address (`/partners/<id>?tab=<key>`, kept once published, since
links carry it; `data` is the core's), `label` an i18n key, `icon` a Lucide
icon, `count(partner)` the number beside the name — the partner carries the
counts its list row carries — and `permission` the read your tab's content asks
for, so a role without it is not offered a tab that would open on a refusal. A
contribution without `tab` is not drawn. The partner's quick-view sheet links to
each tab by the same name and number. Buttons for the page's header go into
`partner_header_actions`.

<!-- typecheck: components/PartnerOrdersTab.tsx -->

```tsx
import { Receipt } from "lucide-react";
import { moduleRegistry, slotComponent, type SlotDataMap } from "@/module-sdk";

const OrdersTab = ({ data }: { data: SlotDataMap["partner_tab"] }) => (
  <p>Orders of {data.partner.name}</p>
);

moduleRegistry.register({
  name: "my_feature",
  routes: [],
  slots: [
    {
      slot: "partner_tab",
      component: slotComponent(OrdersTab),
      priority: 10,
      tab: {
        key: "orders",
        label: "my_feature:partnerTab",
        icon: Receipt,
        permission: "my_feature:read",
      },
    },
  ],
});
```

### A tile on a home's start page

On a phone, `/inventory` of a home opens with small tiles that switch the list
under them: products, locations, moves, then one for each contribution to
`dashboard_activity_aside` that carries a `tab`, in `priority` order. The `tab`
has the fields of a partner tab without `count`: `key` is the address
(`/inventory?tab=<key>`; `products`, `places` and `moves` are the page's),
`label` an i18n key of one short word, `icon` a Lucide icon, and `permission`
the read your list asks for, so a role without it is offered no tile.

Your component is mounted while its tile is open, with `layout: "tile"`. It is
then all that stands under the tiles, so it draws its own `ListHead`, loading,
failed and empty state. Without `layout` it is the card beside the recent moves.
A contribution without a `tab` is drawn as that card under the open list, and so
is whatever is in `dashboard_widgets`.

### A slot of your own

A screen of your module can offer a place other modules fill. Declare its data
shape from your module, in a `.d.ts` beside `module.ts`, and render it with
`TypedSlot` — `slotProps.ts` stays untouched:

```typescript
// warranty_tracker/slots.d.ts
export {};

declare module "@/lib/moduleRegistry/slotProps" {
  interface SlotDataMap {
    warranty_card_extra: { warrantyId: string };
  }
}
```

```tsx
<TypedSlot name="warranty_card_extra" data={{ warrantyId: warranty.id }} />
```

Keep the `export {};` line: a file with no top-level import or export is a
script, and TypeScript then reads the block as a declaration that *replaces*
`slotProps` instead of merging into it — your slot is refused and the core
slots disappear from every file that uses them. The type-check compiles this
exact form (`slotAugmentation.fixture.d.ts`).

This is the one specifier outside `@/module-sdk` the boundary check lets a module
write, and only as that `declare module` line: TypeScript merges an interface
through the module that declares it, which a re-export cannot carry. Prefix the
slot name with your module's name so two modules cannot pick the same one.

### A field of your own on a document

The two document form slots are how a module adds a field to a warehouse
document. `line.metaData` (or, in `document_form_extra`, `metaData`) holds
what the document stores under each module's name; your component reads its
own key and writes it back with `setMetaData("<your_module>", values)` —
`null` removes it. The value is sent with the document on every post or save,
and an edited draft sends back every module's fields with it. On the document
page, `saveMetaData(module, values)` writes to the saved document at once (a
promise) — the way to fill a field on a confirmed document before it is
posted; it is refused once the document is completed or cancelled. Make the field
required where it matters with your module's pre-post check, which reads the
same `meta_data`; see `docs/subsystems/CROSS_MODULE_EXTENSION.md`, Pattern 4,
and the worked example in `docs/MODULE_ADVANCED_GUIDE.md`.

<!-- typecheck: components/GradeField.tsx -->

```tsx
import { Input, moduleRegistry, slotComponent, type SlotDataMap } from "@/module-sdk";

const GradeField = ({ data }: { data: SlotDataMap["document_line_form_extra"] }) => (
  <Input
    label="Grade"
    value={String(data.line.metaData.my_feature?.grade ?? "")}
    onChange={(e) => data.setMetaData("my_feature", { grade: e.target.value })}
  />
);

moduleRegistry.register({
  name: "my_feature",
  routes: [],
  slots: [{ slot: "document_line_form_extra", component: slotComponent(GradeField) }],
});
```

### A bar of your own on a phone

On a phone notifications stand at the bottom of the screen. The shared
`ActionBar`, `SelectionToolbar` and sheet footer keep them above themselves. A
bar you draw yourself, whose controls a notification must not cover, carries
`data-keep-clear` on its outermost element:

```tsx
<div
  data-keep-clear
  className="sticky bottom-[calc(var(--mobile-nav-height)+env(safe-area-inset-bottom,0px))] md:bottom-0"
>
  …
</div>
```

### Contributions to the warehouse documents

The items list takes a module's columns and filter chips
(`columnContributors`, `listFilterContributors`); the warehouse documents take
the same three kinds of contribution, keyed by document. Each is shown while
your module is enabled for the organization, and each receives the document
as a `DocumentView` — its id, type, number, status, its `metaData` and its
lines with theirs — the shape a module that keeps its own fields on a
document needs to read them back.

| Field | Where | What it does |
|---|---|---|
| `documentColumnContributors` | The documents lists, History and Documents, one value per row | `render(doc)` draws the value, `label` names it (neither list has a header row, so the name is printed with each value), and `hasValue(doc)` lets the list leave the column out when no row on the page fills it. |
| `documentFilterContributors` | The documents lists — a chip on History, and in the Documents filter panel | `key` is the name your backend registered with `warehouse_api.register_document_filter(module, key, provider)`; while it is on, the list asks the server for `?module_filter=<module>:<key>` and the provider answers which of your fields a line must carry. The narrowing is the server's, so the count and the paging stay true. |
| `documentActionContributors` | A document's action row, after its own actions | `isAvailable(doc)` says whether the button belongs on this document; `run(doc)` is the press. It is offered to a reader who may write documents; a rejection shows its message (throw a `ReadableError`, or let your API's 4xx through), and the page reads the document again once `run` resolves. |

```ts
moduleRegistry.register({
  name: "lot_certificates",
  routes: [],
  documentColumnContributors: [
    {
      key: "certificate",
      label: "lot_certificates:column.certificate",
      hasValue: (doc) => certificateNumbers(doc).length > 0,
      render: (doc) => certificateNumbers(doc).join(", "),
    },
  ],
  documentFilterContributors: [
    { key: "certified", label: "lot_certificates:filter.certified" },
  ],
  documentActionContributors: [
    {
      key: "file",
      label: "lot_certificates:action.file",
      isAvailable: (doc) =>
        doc.type === "IN" && ["DRAFT", "CONFIRMED"].includes(doc.status),
      run: async (doc) => {
        await fileCertificates(certificateNumbers(doc));
      },
    },
  ],
});
```

The whole module — these three, the line field, the receiving rule and the
pick order — is the worked example in `docs/MODULE_ADVANCED_GUIDE.md`
("Extending the warehouse"), and its source is `examples/lot_certificates/`.

---

## App Store / Launcher Tile

Register a tile in the Launcher grid so administrators can discover and enable your module.

```typescript
moduleRegistry.register({
  name: "my_feature",
  routes: [],
  launcher: {
    displayName: "my_feature:launcher.title",
    // Optional: a shorter name for the phone tile, when a word of the name is wider than ~80px
    mobileDisplayName: "my_feature:launcher.titleShort",
    description: "my_feature:launcher.description",
    icon: Shield,
    category: "business",     // "core" | "business" | "analytics" | "integrations" | "system"
    color: "bg-module-blue",  // One background class (UI_GUIDELINES §6); tints the icon square
    order: 20,
    required: false,          // true = tile always shows, can't deactivate
    hidden: false,            // true = invisible infra module (e.g. "printing")
  },
});
```

---

## Query Keys

Keep your module's TanStack Query keys in `warranty_tracker/queryKeys.ts`,
beside your hooks, and import them from there:

```typescript
export const warrantyKeys = {
  all: ["warranty_tracker"] as const,
  list: (filters: unknown) => ["warranty_tracker", "list", filters] as const,
  detail: (id: string) => ["warranty_tracker", "detail", id] as const,
};
```

Start every key with your module's name, so a prefix invalidation
(`invalidateQueries({ queryKey: warrantyKeys.all })`) reaches your queries and
nobody else's. Do not add a namespace to `hooks/queries/keys.ts`: it is Core's
file, every module PR would edit it, and a test fails on a new top-level
namespace there.

### What a write leaves out of date

An answer stays fresh for five minutes, so a write has to say what it changed.

- **Your queries, other people's writes.** List them in `staleAfter`. `stock`
  covers every write that changes quantities, places or assets (documents,
  hand-outs, counts, product edits); `purchaseOrders` covers what is on order.

  ```typescript
  moduleRegistry.register({
    name: "warranty_tracker",
    staleAfter: { stock: [warrantyKeys.all] },
    // ...
  });
  ```

- **Your writes, other screens.** When your endpoint posts a warehouse document,
  hands out an asset or drafts a purchase order, say which after it succeeds.
  Core's screens and every module's `staleAfter` follow:

  ```typescript
  useAppMutation(warrantyApi.sendBack, (queryClient) => {
    invalidateAfterWrite(queryClient, "documents"); // or "equipment", "purchaseOrders"
  });
  ```

A list another person can change while it stays open also sets
`refetchOnWindowFocus: "always"`, so it is read again when the reader comes back
to the tab or window. Leave it off a record a form is filled from.

---

## A page without an account

A link somebody opens with no account: a confirmation, a shared record. The
reference is the example widgets module:
`frontend/src/modules/example_widgets/pages/PublicWidgetPage.tsx` and
`backend/app/modules/example_widgets/router_public.py`.

Declare the page in `modules/<name>/public.ts`:

```typescript
import type { PublicPageDeclaration } from "@/module-public-sdk";

const page: PublicPageDeclaration = {
  path: "/public/warranty-tracker",
  titleKey: "warranty_tracker:public.pageTitle", // the tab's title
  page: () => import("./pages/PublicWarrantyPage"),
};

export default page;
```

A module with several pages (a list and one record of it, say) exports an array
of such declarations. Each has its own path and tab title, and a link between
them carries the token on:
`<Link to={{ pathname: "/public/warranty-tracker/terms", hash: token }}>`.

- **The path starts with `/public/`**; any other pattern is passed over. Begin
  it with your module's hyphenated name. Only an address matching a declared
  pattern is served without sign-in.
- **The page imports from `@/module-public-sdk`**, never from `@/module-sdk`:
  that one carries the application, and `check:public-bundle` fails a
  declaration that reaches the module registry. A visitor gets no `module.ts`,
  no signed-in client and no permission hooks.
- **The page draws itself whole**, from the parts described below: there is no
  shell around it.
- **A list and a form on a phone** are the application's own, from the same
  SDK: `PhoneList` with a `PhoneListRow` per record, and `Sheet` with
  `SheetHeader`, `SheetBody`, `SheetFooter` and `SheetActions`
  ([UI_GUIDELINES.md](../frontend/UI_GUIDELINES.md) §14.7 and §13.3).
  `PhoneListTop`, with its search and filters, is in `@/module-sdk` only.
- **It reads with `publicApi`** and keys the query with
  `queryKeys.publicPage.read("warranty_tracker", token)`.
- **Its words** come from your module's catalogs, in the language of `?lang=`
  or the browser. Of the core's catalogs a visitor has `common`, `auth` and
  `categories`; another one is fetched when the page first reads a key of it,
  and the key shows until it arrives.

### A page behind a public link

The token follows the `#` of the address, which a browser does not send:

```tsx
export default function PublicWarrantyPage() {
  const { t } = useTranslation("warranty_tracker");
  const token = usePublicLinkToken();
  const warranty = useQuery({
    queryKey: queryKeys.publicPage.read("warranty_tracker", token),
    queryFn: async () =>
      (
        await publicApi.get<PublicWarranty>(
          "/public/warranty-tracker/warranty",
          { headers: { [PUBLIC_LINK_HEADER]: token } },
        )
      ).data,
    enabled: Boolean(token),
    retry: false,
  });

  if (!token || apiErrorStatus(warranty.error) === 404)
    return <UnknownPublicLink />;
  if (warranty.isPending) return <LoadingSpinner fullScreen />;
  if (!warranty.data)
    return (
      <PublicPageFailed
        message={t("public.loadFailed")}
        onRetry={() => void warranty.refetch()}
      />
    );
  return (
    <PublicPageFrame
      owner={warranty.data.owner}
      title={warranty.data.name}
      footer={<p className="m-0">{t("public.footer")}</p>}
    >
      …
    </PublicPageFrame>
  );
}
```

- **`usePublicLinkToken()`** reads the token and keeps the page out of search
  engines.
- **`PublicPageFrame`** shows the owner's name and colours, the page's `<h1>`
  and your footer. `owner` is what `visit.page_owner(db)` answers: the frame
  then shows the organization's logo and address too, each where it has one.
  With `public_page_owner(db, organization_id)` it shows the name alone.
  `heading="title"` sets your title large and the owner's name above it, for a
  page whose reader came for that one thing. Under your footer, which you may
  leave out, the frame adds "Powered by Inventari" with a link to inventari.app;
  do not repeat it in your own. A page laid out without the frame ends with
  `<PoweredByInventari />`.
- **`UnknownPublicLink`** is the page of every link that opens nothing;
  `PublicPageNotice` is the same page with your own words.

The people who hand the link out get it from `PublicLinkCard` of
`@/module-sdk`: the address, its QR code, copy, replace and switch off.

```tsx
<PublicLinkCard
  endpoint={`/warranty-tracker/${warranty.id}/public-link`}
  canWrite={canWrite}
/>
```

It reads that path with `GET`, issues with `POST`, replaces with
`POST …/replace` and switches off with `DELETE`.

### The endpoints it calls

```python
LINKS = PublicLinks('warranty_tracker', page='/public/warranty-tracker')
router_public = APIRouter(tags=['Warranties (Public)'])


@router_public.get('/warranty', response_model=PublicWarrantySchema)
@limiter.limit('30/minute')
async def get_public_warranty(
    request: Request,
    visit: PublicLinkVisit = Depends(LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> PublicWarrantySchema: ...


module = define_module(router=router, public_router=router_public)
```

#### Pictures

A stored file is served to signed-in users only, so the endpoint hands the page
a signed address for each picture it lists:

```python
return PublicWarrantySchema(
    name=warranty.name,
    photo_url=visit.picture_url(warranty.photo),  # None where there is none
    owner=await visit.page_owner(db),  # with the logo and address
)
```

The page puts it in `<img src>` as it is. The address opens that one file, for
15 minutes and only while the link does: replacing or switching off the link, or
switching off the module, closes it at once. It is given for a JPEG, PNG, GIF or
WebP in the organization's own storage and for nothing else, and what a
photograph's file says about the camera and the place is not sent.

`reference` is the storage key `core_api.file_storage.save_for_org_async`
answered, or the `/uploads/…` address of it. List only pictures of records you
have read by the visit's ids: the signature vouches for whatever you hand it.

A class-based module returns the router from `register_public_routes()`. Core
mounts it under `/public/<module>/` (hyphenated) and runs it as your module.
There is no session in front of it, so the endpoint answers for itself:

- **The organization and the record come from the link**, never from anything
  else the caller sends. Read the record by `visit.organization_id` and
  `visit.record_id` together, and raise `unknown_public_link()` where it is gone.
- **Answer with a schema of its own** that holds only what a stranger may read,
  and rate-limit the route with `limiter`.
- **The signed-in endpoints** issue, replace and switch off the link; check there
  that the record is the organization's
  ([MODULES_GUIDE.md](../MODULES_GUIDE.md#endpoints-without-an-account)).
- **With a token of your own** instead of a public link, answer "not found" for
  an unknown one and where `core_api.organizations.is_module_enabled_async` says
  the module is off.

---

## Retiring one of your module's addresses

`lib/legacyRedirects.tsx` is a table of addresses Core itself once answered (the
inventory tree, the settings tabs). It is not where a module's own address goes
when the module moves a page: mount the forwarding route in the module, as a
`routes` entry whose `component` renders a `<Navigate>`. Core's table stays
closed to modules on purpose, so no module PR edits it.

---

## Settings Sections

Add a dedicated settings page for your module inside the Settings shell. The
route is mounted from this contribution; `App.tsx` is not edited.

```typescript
const MySettingsPage = lazy(() => import("./pages/SettingsPage"));

moduleRegistry.register({
  name: "my_feature",
  routes: [],
  settingsSections: [
    {
      title: "my_feature:settings.title",
      path: "my-feature",        // → /settings/my-feature
      icon: Settings,
      component: MySettingsPage,
    },
  ],
});
```

---

## Core Overrides (White-Labeling)

### `navOverrides` — Relabel or hide navigation

```typescript
moduleRegistry.register({
  name: "library",
  routes: [],
  navOverrides: [
    { targetPath: "/inventory/items", icon: BookOpen, labelKey: "library:nav.books" },
    { targetPath: "/shopping-lists", hidden: true },
  ],
});
```

### `i18nOverrides` — Change terminology at runtime

```typescript
moduleRegistry.register({
  name: "library",
  routes: [],
  // Keys outside the module's own namespace (`library`) take effect only
  // when they are listed here.
  adoptedI18nKeys: ["inventory:nav.items", "items:title"],
  i18nOverrides: {
    en: {
      "inventory:nav.items": "Catalogue",
      "items:title": "Catalogue",
    },
    de: {
      "inventory:nav.items": "Bibliothekskatalog",
      "items:title": "Bibliothekskatalog",
    },
    // fr, es, pl — optional. Declare the languages you have terms for; a
    // reader in a language you skip keeps the core's own wording.
  },
});
```

Keys carry their namespace: `"inventory:nav.items"` overrides the
`inventory` bundle, a key without a prefix overrides `common`. The override
must name the key the reader actually calls `t()` with — the sidebar reads
`inventory:nav.items`, not `common:navigation.items`. The
`i18nOverridesGate` test fails the build when an override targets a key that
is missing from the shipped bundles or that nothing in `src/` reads.

**Only your own namespace is yours.** A key in the namespace named after your
module needs nothing more. A key of any other namespace — core vocabulary or
a neighbour's — is applied only when you list it in `adoptedI18nKeys`;
otherwise it is ignored and, in development, the console names it. When two
enabled modules override the same key the one enabled last wins, and the
console names both modules.

**A rename carries the page it opens.** Renaming a navigation tab without the
page title that tab leads to puts one concept under two names — the reader
follows "Assets" and lands on "Products". The equipment module used to do
exactly that; it declares no `i18nOverrides` today, and
`lib/moduleRegistry/navLabelVocabulary.test.ts` holds the four inventory tab and
page pairs (`inventory:nav.items` with `items:title`, and three more) to one word
in every maintained language, whichever enabled module renames them.

> Original translations are restored automatically when the module is disabled.

### `theme` — Organization-scoped colors

```typescript
moduleRegistry.register({
  name: "equipment",
  routes: [],
  theme: {
    cssVariables: {
      "--color-accent-500": "59 130 246",
      "--color-accent-600": "37 99 235",
    },
  },
});
```

---

## Launcher Hooks: `useActionItems` & `useStatusBadge`

Provide dynamic content for the Launcher: `useStatusBadge` feeds the badge on a tile, and `useActionItems` feeds the "Things to do" feed.

### `useActionItems` — "Things to do" feed

```typescript
moduleRegistry.register({
  name: "warranty_tracker",
  routes: [],
  useActionItems: () => {
    // Asked for every enabled module: only a role holding the read may ask.
    const mayRead = useHasPermission("warranty_tracker:read");
    const { data } = useQuery({
      queryKey: ["warranties", "expiring"],
      queryFn: fetchExpiring,
      enabled: mayRead,
    });
    if (!mayRead || !data) return [];
    return [{
      id: "warranties-expiring",
      labelKey: "warranty_tracker:expiringSoon",
      icon: AlertTriangle,
      severity: "warning",
      linkTo: "/warranty-tracker",
      count: data.length,
    }];
  },
});
```

### `useStatusBadge` — Tile badge count

```typescript
moduleRegistry.register({
  name: "warranty_tracker",
  routes: [],
  useStatusBadge: () => {
    const { data } = useQuery({ queryKey: ["warranties", "count"], queryFn: fetchExpiringCount });
    if (!data) return null;
    return { count: data, labelKey: "warranty_tracker:expiringSoon" };
  },
  // The read the badge's endpoint asks for: the launcher calls the hook only
  // for a role holding it.
  statusBadgePermission: "warranty_tracker:read",
});
```

> Both hooks run inside a React component context — you can use `useQuery`, `useState`, etc. They must handle loading/error states internally (return `[]` or `null` while loading); the tile shows no badge until the hook answers, and nothing times it out. Both hand over an i18n key in full form, never words: the feed translates an action item's `labelKey` with its `labelValues`, the tile a badge's `labelKey` with `{ count }`, so a plural form (`expiringSoon_one` / `_other`) follows the number. A failed read returns the same shape with `failed: true`: for `useStatusBadge`, `{ count: 0, labelKey, failed: true }`, and the tile says the badge could not be read. The launcher shows a tile for every enabled module, whatever the signed-in role may read, so a role is asked only for what it may read: a badge names the read its endpoint asks for in `statusBadgePermission`, and the launcher calls `useStatusBadge` only for a role holding it (omitted, every role is asked); an action-items hook asks its endpoint only when `useHasPermission` grants the read, and returns `[]` otherwise. A refusal the role was always going to meet is not a failed read, and the tile and the feed must not say it is.

**A badge is a reader, not a poller.** Every tile on the launcher mounts its module's hook, so each query a badge adds is one more request on the screen people leave open on a tablet all day. Read the query the module's own screen already owns, under the same key, and the launcher, the dashboard and the list share one request and one cache entry: export the module's `queryKey` and `queryFn` from one place and use them in both. (Inventory's badge reads the attention counts the dashboard heading and the statistics card read.) Give the hook its own `refetchInterval` only for a read no screen of the module fetches, and never for a heavy aggregate: a long `staleTime` with writes invalidating the key keeps the badge fresh without a loop. The same goes for a feed: when a socket pushes the change (notifications), poll only while the socket is down.

### `useRecordVisit` — "Recently visited"

The launcher's **Recently visited** panel and the command palette's recent list show the record
pages a person opened. A page that shows one record a person comes back to — Core's product page,
an equipment asset, a recipe — adds it with one call, made before any early return:

```typescript
import { useRecordVisit } from "@/module-sdk";

const { data: warranty } = useWarranty(id);
useRecordVisit("warranty_tracker", warranty); // { id, name, detail? } once loaded, undefined before
```

The entry is stored under the page's own address and named by the record's `name`, with `detail` (a
place, a date, a serial number) under it where two records can share a name; the list names
the module the way its launcher tile does. Lists and forms do not call it.

---

## Testing a Frontend Module

We use **Vitest** + **React Testing Library**.

### Recommended layout

```
frontend/src/modules/warranty_tracker/
├── pages/
│   ├── IndexPage.tsx
│   └── IndexPage.test.tsx          ← colocated test
├── components/
├── hooks/
└── module.ts
```

### Example test

The page's title is not in what the page itself renders: the page hands it to
the shell through `useModulePageHeader()` (step 2), and the shell draws it. A
test renders the page without the shell, so it puts a `PageHeaderContext`
around the page and checks what the page handed over. Every module's
`i18n/*.json` is loaded by the test setup, and English is the test language.

<!-- typecheck: pages/IndexPage.test.tsx -->

```tsx
// frontend/src/modules/warranty_tracker/pages/IndexPage.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { PageHeaderContext } from "@/module-sdk";
import IndexPage from "./IndexPage";

function renderPage(setHeader = vi.fn()) {
  // Minimal QueryClient for tests (no retries)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
          {children}
        </PageHeaderContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>
  );
  render(<IndexPage />, { wrapper });
  return setHeader;
}

describe("IndexPage", () => {
  it("hands the module title to the shell", () => {
    const setHeader = renderPage();
    expect(setHeader).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Warranty Tracker" }),
    );
  });

  it("renders the description", () => {
    renderPage();
    expect(screen.getByText("Warranty Tracker module — add your description here.")).toBeInTheDocument();
  });
});
```

### Running tests

```bash
cd frontend
npm run test:run              # CI mode
npm test                      # watch mode: re-runs the tests you change
```

### Mocking the module registry

You rarely need to mock `moduleRegistry` directly. If your component consumes module context, mock hooks rather than the registry:

```typescript
vi.mock("@/modules/my_feature/hooks/useMyFeature", () => ({
  useMyFeature: () => ({ data: mockData, isLoading: false }),
}));
```

---

## Best Practices

1. **Lazy load everything.** Use `lazy(() => import("..."))` for pages and heavy components. For a part inside a screen (a sheet, a panel) use `lazyPart` from `@/module-sdk` instead of `lazy`: if its code cannot be fetched, the screen and what was typed into it stay.
2. **Use `@/` imports.** Never use `../../` relative paths beyond one directory.
3. **Never hardcode strings.** Always use `t("namespace:key")` from `react-i18next`.
4. **Use UI components.** Import `<Button>`, `<Card>`, `<Input>`, `<Badge>` from `@/module-sdk` instead of raw HTML.
5. **Keep functions simple.** ESLint enforces `complexity` ≤ 20 (the branches in a function); it sets no line limit, per file or per function. A component with more than one responsibility splits into sub-components inside `modules/{name}/components/`.
6. **Never use `any`.** Prefer `unknown` + type guards or proper interfaces.
7. **Guard module hooks.** Check `enabledModules.includes("module_name")` (from `useModules()`, exported by `@/module-sdk`) before calling module-specific API hooks.
8. **Write through `useAppMutation`.** The SDK exports it; it reports a failed write to the reader, which a bare `useMutation` does not.
9. **Build a list from the shared pieces.** `<Table>` and `<Th>` are the table, `<TableOrCards>` swaps it for cards on a phone, and `useFilteredList` keeps the search, filters, order and page in the address. All four come from `@/module-sdk`.

---

### Borrowed tabs in focus mode

A standalone module whose work happens partly on another module's screens lists
them in `standalone.keepModuleNav`, as `{ module, path, order }`: `path` is the
provider's `moduleNav` item, `order` its place among your tabs. Every page under
the provider's `basePath` then renders under your banner, and `matchPaths` names
further addresses the borrowed tab claims. The provider must be enabled: require
it in the manifest, or name it in `focus_background_modules`. Rentals keeps the
equipment register and the clients this way.

### Background features in focus mode

A standalone module may declare `standalone.backgroundFeatures` as an array of
`{ provider, feature, labelKey }`. Each provider registers a matching component in
its `backgroundFeatures` map. The shell resolves only explicitly declared features
from enabled providers and opens them in a sheet over the focused module. Provider
components must be embedded surfaces: no page headers or links into provider routes.
They mount only while the sheet is open, so background reads do not run on every page.

The backend module declares additional providers in `focus_background_modules`.
The existing focus profile planner expands those providers' normal dependencies,
keeps them enabled, and restores the pre-focus snapshot on exit. This declaration
is specific to focus; optional integrations remain optional in ordinary workspaces.
Recipes uses stock from inventory and the active shopping list, while ingredient
coverage, product linking/creation and adding shortages remain inline recipe actions.

---

*For the backend counterpart, see [MODULES_GUIDE.md](../MODULES_GUIDE.md).*
