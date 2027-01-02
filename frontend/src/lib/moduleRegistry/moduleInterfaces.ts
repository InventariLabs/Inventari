import type { ComponentType } from "react";
import type { LucideIcon } from "lucide-react";
import type { QueryKey } from "@tanstack/react-query";
import type { Item, Partner } from "@/types";
import type { DocumentMetaData, SlotDataMap } from "./slotProps";
import React from "react";

export interface ModuleRoute {
  path: string;
  component: ComponentType<Record<string, unknown>>;
  exact?: boolean;
  /** When true, renders as a React Router index route (path "/"). */
  index?: boolean;
  /**
   * Any one of these modules being enabled is enough for the route to render;
   * omitted means always. With none of them on, the address is a 404, whereas
   * a nav item's `requiresModules` only hides the entry.
   */
  requiresModules?: string[];
  /**
   * Overrides the module's {@link FrontendModule.readPermission} for this
   * screen; any one key is enough, and `[]` opens it to every role.
   */
  readPermission?: string[];
  /**
   * The module whose shell (its `moduleNav` frame) this route renders in, when
   * that is not the declaring one. The host links to the address and never
   * imports the page. The route exists only while both modules are enabled;
   * otherwise the address is a 404.
   */
  shell?: string;
}

export interface SlotContribution {
  slot: keyof SlotDataMap;
  component: React.ComponentType<{ data: unknown }>;
  priority?: number;
  /**
   * Names the contribution where a page draws each one behind a tab. Required on
   * `partner_tab`, where a contribution without it is not drawn. On
   * `dashboard_activity_aside` it gives the module a tile on a home's start page
   * on a phone; without it the contribution stands under the open list there.
   * Ignored on other slots.
   */
  tab?: SlotTab | PartnerTab;
}

/** A contribution's tab: its content is the contribution's component. */
export interface SlotTab {
  /**
   * The tab's address, `?tab=<key>` on the page (`/partners/<id>`,
   * `/inventory`): unique there, and stable, since links carry it.
   */
  key: string;
  /** i18n key (with namespace) naming the tab. */
  label: string;
  icon?: LucideIcon;
  /**
   * The read the tab's content asks for (`"warehouse:read"`): only a role
   * holding it is offered the tab. Omitted, every role sees it.
   */
  permission?: string;
}

/** A module's tab on the partner page. */
export interface PartnerTab extends SlotTab {
  /**
   * How many of the module's records name the partner, shown beside the tab's
   * name on the page and in the partner's sheet; `null` or `undefined` shows
   * nothing.
   */
  count?: (partner: Partner) => number | null | undefined;
}

/**
 * Type-erases a slot component for registry storage. Its props are checked
 * where it is registered, and TypedSlot<K> restores the type for the consumer.
 */
export function slotComponent<P extends object>(
  component: React.ComponentType<P>,
): React.ComponentType<{ data: unknown }> {
  return component as React.ComponentType<{ data: unknown }>;
}

export interface LauncherConfig {
  /** i18n key for tile display name. */
  displayName: string;
  /**
   * i18n key for the tile's name on a phone, when a word of `displayName` is
   * wider than a tile at 360px (de "Einkaufsbestellungen" → "Bestellungen").
   * Falls back to `displayName`, which every other screen uses.
   */
  mobileDisplayName?: string;
  /** i18n key for one-line description (shown in App Store). */
  description?: string;
  /** Lucide icon for the tile. */
  icon: LucideIcon;
  /** Grouping category in App Store. */
  category?: "core" | "business" | "analytics" | "integrations" | "system";
  /**
   * The module's colour as one Tailwind background class (`bg-module-blue`),
   * from the tokens in UI_GUIDELINES §6. `ModuleIcon` derives the tint and the
   * icon's colour from it. A module of this repository must name one.
   */
  color?: string;
  /** Sort order on launcher. Lower = first. Default: 100. */
  order?: number;
  /** If true, tile always shows and module cannot be deactivated. */
  required?: boolean;
  /** No tile on the launcher, for infrastructure modules like 'spaces' or 'printing'. */
  hidden?: boolean;
  /**
   * Where the tile leads, for modules whose routes are handled externally
   * (e.g. Settings).
   * Priority: linkTo > moduleNav.basePath > routes[0].path > "/".
   */
  linkTo?: string;
}

export interface ModuleNavItem {
  /** Absolute path (e.g. '/inventory/items'). */
  path: string;
  /** Lucide icon for nav item. */
  icon: LucideIcon;
  /** i18n key for label. */
  labelKey: string;
  /**
   * i18n key for the mobile bottom-nav label, when `labelKey` is too long for
   * a tab at 390px (e.g. pl "Do akceptacji" → "Akceptacje"). Falls back to
   * `labelKey`, which the desktop nav always uses.
   */
  mobileLabelKey?: string;
  /** i18n key for the page title (h1). Falls back to labelKey if not set. */
  titleKey?: string;
  /** i18n key for the page subtitle (below h1). Optional. */
  subtitleKey?: string;
  /** A phone leaves the subtitle out unless this is set. Set it where the
   *  subtitle carries a fact the screen says nowhere else. */
  subtitleOnPhone?: boolean;
  /** Show on mobile bottom nav? Default: true. */
  showOnMobile?: boolean;
  /** Show on desktop horizontal nav? Default: true. */
  showOnDesktop?: boolean;
  /**
   * Show directly in the mobile bottom bar (max ~2 items); the other items go
   * into the "More" panel. When no item sets it, all of them are in the bar.
   */
  mobileBar?: boolean;
  /** Sort order. Lower = first. Default: 100. */
  order?: number;
  /**
   * Extra route patterns whose screens belong to this tab although their
   * address sits outside `path`: an asset's card is `/equipment/:id` while
   * the list is `/equipment/assets`. A path under another tab's own prefix
   * wins, so a pattern cannot take a deeper section's screens.
   */
  matchPaths?: string[];
  /** Position on the phone (bar and More panel) when it differs from `order`. */
  mobileOrder?: number;
  /**
   * Badge beside the label (e.g. a pending-approval count), in the desktop
   * submenu and the mobile bottom nav. The component fetches its own data.
   */
  Badge?: ComponentType;
  /**
   * Roles that may see this entry; omitted means everyone in the module.
   *
   * For screens whose API is role-gated: opening one would only show a refusal
   * that reads like a failure. Superusers pass every gate. A hidden entry is
   * not access control, so the screen must still handle the refusal.
   */
  roles?: string[];
  /**
   * Permission key that opens this entry, e.g. `sales:margin`, for a screen
   * gated by a permission that can be given to or taken from a role, which
   * `roles` cannot follow. Hides the entry only, like `roles`.
   */
  permission?: string;
  /**
   * Any one of these modules being enabled is enough to offer the entry;
   * omitted means always.
   *
   * For a screen that only fills up when another module is on: the movement
   * ledger would stay empty for an organization whose modules record no
   * movements. Like `roles`, this hides the entry and is not access control:
   * the screen stays reachable by URL and has to answer for an empty state.
   */
  requiresModules?: string[];
}

export interface ModuleNavConfig {
  /** Items shown in the module's context navigation bar. */
  items: ModuleNavItem[];
  /** Base path prefix for this module (e.g. '/inventory'). Used by ModuleShell. */
  basePath: string;
}

export interface ActionItem {
  /** Unique key. */
  id: string;
  /** i18n key for action text (e.g. 'inventory:launcher.lowStockAlert'). */
  labelKey: string;
  /** Interpolation values for the label (e.g. `{ count: 3 }`). */
  labelValues?: Record<string, unknown>;
  /** Lucide icon. */
  icon: LucideIcon;
  /** Severity affects visual style. */
  severity: "info" | "warning" | "error";
  /** Route to navigate to on click. */
  linkTo: string;
  /** Dynamic count (e.g. number of alerts). */
  count?: number;
}

export interface NavOverride {
  /** Core nav item path to override (e.g. "/inventory/locations") */
  targetPath: string;
  /** Replacement icon */
  icon?: LucideIcon;
  /** Replacement i18n label key */
  labelKey?: string;
  /** When true, removes this item from navigation entirely */
  hidden?: boolean;
}

/**
 * A core section a standalone module must either adopt under its own banner or
 * explicitly renounce. Dropped silently, it would break a promise the module
 * made: a printed equipment label has to keep scanning.
 */
export type AdoptableCoreSection =
  "labels" | "scan" | "stats" | "stock_takes" | "archive";

/** A core navigation section a standalone module may keep visible in single-module mode. */
export type CoreNavSection =
  "items" | "storages" | "categories" | "stock" | "moves";

export interface BackgroundFeatureDeclaration {
  provider: string;
  feature: string;
  labelKey: string;
}

/**
 * A module's declaration that it can stand alone as the single focus module.
 *
 * This, not any organization setting, makes the module a candidate for
 * single-module mode: only its author knows what it needs to stand. The
 * reachability gate checks the declaration.
 */
export interface StandaloneDeclaration {
  /** Features opened over the focused module, without going to the provider's routes. */
  backgroundFeatures?: BackgroundFeatureDeclaration[];
  /**
   * The decision for every core section. The gate requires the full set: a
   * section left out would break a printed label's scan once the core
   * navigation is hidden.
   */
  coreSections: Record<AdoptableCoreSection, "adopt" | "renounce">;
  /**
   * Core navigation sections that stay visible in single-module mode (recipes
   * keeps the pantry, maker the warehouse). Empty for a module that stands
   * entirely alone.
   */
  keepCoreNav?: CoreNavSection[];
  /**
   * Screens of other modules that the focused workflow needs. The listed
   * entries join its tabs, and every route below the provider's `basePath`
   * renders under its banner.
   */
  keepModuleNav?: KeptModuleNav[];
}

/** One tab borrowed from another module's navigation. */
export interface KeptModuleNav {
  module: string;
  /** The `path` of the provider's `moduleNav` item. */
  path: string;
  /** Its place among the focused module's tabs. */
  order: number;
  /** Further addresses the tab claims while borrowed. */
  matchPaths?: string[];
}

export interface LabelPurposeConfig {
  /**
   * The ``context_tag`` stamped on every label generated for this purpose. A
   * scan of an unassigned label reads it to open that module's add form (see
   * ScanPage). Must match the tag the module's categories carry.
   */
  contextTag: string;
  /** Lucide icon shown next to the purpose in the generate form and the pool list. */
  icon: LucideIcon;
  /** i18n key for the purpose name (e.g. 'equipment:labels.purpose'). */
  labelKey: string;
  /**
   * Short-code prefix suggested when this purpose is picked (e.g. 'EQP'). It
   * makes a printed sheet recognisable by eye; the tag is invisible on paper.
   */
  defaultPrefix: string;
}

/** A module's section in SettingsShell's sidebar, rendered as a child route under /settings/. */
export interface SettingsSection {
  /** i18n key for the section title in the sidebar (e.g. 'webhooks:navigation.webhooks'). */
  title: string;
  /** Route suffix under /settings/ (e.g. 'webhooks' → /settings/webhooks). */
  path: string;
  /** Lucide icon shown in the sidebar. */
  icon?: LucideIcon;
  /** Page component to render. */
  component: ComponentType;
  /**
   * The permission that opens the section, when it is not `admin:access`: the
   * key the section's own API asks for. Without it, a custom role holding that
   * key could not open the section (see `components/settingsAccess.ts`).
   */
  permission?: string;
  /**
   * i18n key naming `permission` in the refusal, for a key of the module's own
   * (e.g. 'maker:permissions.manage'). A core key needs none.
   */
  permissionLabel?: string;
}

export interface BulkAction {
  id: string;
  labelKey: string;
  icon: LucideIcon;
  handler: (itemIds: string[]) => Promise<void>;
  /** If provided, action is only shown when this returns true. */
  condition?: (items: { id: string }[]) => boolean;
  variant?: "default" | "danger";
  moduleName: string;
}

/**
 * Core forms a module may contribute validation to.
 *
 * A closed union, so a typo is a type error and not a rule that silently
 * matches no form. A form listed here has to run the rules
 * (`useModuleValidation`); otherwise a module's rule for it is accepted and
 * never runs.
 */
export type CoreFormName = "item_create" | "item_edit";

/**
 * A validation rule a module contributes to a core form.
 *
 * Rules run on submit, after the form's own validation, and core errors win: a
 * rule only adds a message where the form found nothing wrong with the field.
 *
 * Returning a message blocks the save. A rule that throws is logged and
 * skipped, so a module's bug cannot wedge a core form shut.
 */
export interface ValidationRule {
  /** Core form this rule applies to. */
  form: CoreFormName;
  /**
   * Field name to validate, or '*' for cross-field validation: the rule then
   * receives `undefined` as its value and the whole form as its second
   * argument, and its message goes to the form-level error key.
   */
  field: string;
  /** Returns an error message string, or null if the value is valid. */
  validator: (
    value: unknown,
    formData: Record<string, unknown>,
  ) => string | null;
  priority?: number;
}

/**
 * A filter chip a module adds to a Core list.
 *
 * The module answers with a set of template ids and Core narrows to it, so
 * Core never filters by a module's own attribute ("has a formula" belongs to
 * maker). Not a per-row predicate: the table is virtualised and the page only
 * holds the rows on screen.
 */
export interface ListFilterContributor {
  /** Unique key for the chip. */
  key: string;
  /** i18n key (with namespace) for the chip label. */
  label: string;
  /** The module that must be enabled for this chip to appear. */
  requiredModule: string;
  /** Cache key for the id set (see `queryKeys`). */
  queryKey: readonly unknown[];
  /**
   * Fetches the product template ids the chip narrows to.
   *
   * A plain function, not a hook: the consumer runs these through
   * `useQueries`, so the number of chips may change as modules are switched
   * without breaking the rules of hooks.
   */
  fetchTemplateIds: () => Promise<string[]>;
}

export interface ColumnContributor {
  /** Unique key for this column (e.g. 'warranty_expires'). */
  key: string;
  /**
   * i18n key (with namespace, e.g. 'mymodule:column.warranty') for the header
   * label; shown as is when no translation exists.
   */
  label: string;
  /** Renders the cell content for a given item. */
  render: (item: Item) => React.ReactNode;
  /** The module that must be enabled for this column to appear. */
  requiredModule: string;
  /** Where to insert the column relative to existing columns. */
  position?: "before-actions" | "after-name";
  /** CSS width value, e.g. '1fr', '120px'. Defaults to '1fr'. */
  width?: string;
  /**
   * Whether this item would put anything in the column. Tables hide the
   * column when no row on the page answers `true`.
   */
  hasValue?: (item: Item) => boolean;
  /**
   * The same question when the answer is not on the row but behind a query
   * ("does this product have a formula?").
   *
   * A React hook, called once per table with the rows on the page. Return
   * `undefined` while loading; the column stays out until the answer is known.
   * Takes precedence over `hasValue`.
   */
  useHasValues?: (items: Item[]) => boolean | undefined;
}

/**
 * A warehouse document as a module's column, filter or action sees it.
 * Deliberately small: only what a module needs to read back the fields it
 * keeps on a document. The working shape belongs to the warehouse module.
 */
export interface DocumentView {
  id: string;
  /** `IN`, `OUT`, `INT`, … — the document's canonical type. */
  type: string;
  number: string;
  /** `DRAFT`, `CONFIRMED`, `PENDING_APPROVAL`, `COMPLETED`, `CANCELLED`. */
  status: string;
  /** What modules keep on the document, each under its own name. */
  metaData: DocumentMetaData;
  /**
   * The document's lines. In a column's `render` and `hasValue` (the documents
   * list) only the lines that carry a module's fields are here; in an action
   * (the document's own screen) every line is.
   */
  lines: {
    id: string;
    batchNumber: string | null;
    /** What modules keep on the line, each under its own name. */
    metaData: DocumentMetaData;
  }[];
}

/**
 * A column a module adds to the documents list (History), like
 * {@link ColumnContributor} on the product list. Shown while the module is
 * enabled.
 */
export interface DocumentColumnContributor {
  /** Unique key for this column within the module. */
  key: string;
  /**
   * i18n key (with namespace) naming the column. Printed above each value: the
   * list has no header row.
   */
  label: string;
  /** Renders the cell for one document. */
  render: (doc: DocumentView) => React.ReactNode;
  /**
   * Whether this document would put anything in the column. The list hides
   * the column when no row on the page answers `true`; omitted, the column is
   * always shown.
   */
  hasValue?: (doc: DocumentView) => boolean;
}

/**
 * A filter chip a module adds to the documents list. The server narrows,
 * since it counts and pages: the module registers a provider under the same
 * name with `warehouse_api.register_document_filter`, and the list asks for
 * `<module>:<key>` while the chip is on.
 */
export interface DocumentFilterContributor {
  /** The name the module's backend registered the filter under. */
  key: string;
  /** i18n key (with namespace) for the chip label. */
  label: string;
}

/**
 * A button a module adds to a document's action row. Offered to a reader who
 * may write documents, while the module is enabled. The page reads the
 * document again once `run` resolves.
 */
export interface DocumentActionContributor {
  /** Unique key for this action within the module. */
  key: string;
  /** i18n key (with namespace) for the button label. */
  label: string;
  icon?: LucideIcon;
  /** Whether the action belongs on this document; left out otherwise. */
  isAvailable?: (doc: DocumentView) => boolean;
  /**
   * Resolve with an i18n key (with namespace) to show its sentence as the
   * outcome, or with nothing. A rejection shows its message: throw a
   * `ReadableError` (from `@/module-sdk`) with a sentence for the reader; a
   * request refused by the module's own API shows its 4xx message as is.
   */
  run: (doc: DocumentView) => Promise<string | void>;
}

export interface SearchResult {
  id: string;
  title: string;
  subtitle?: string;
  path: string;
  module: string;
}

export type SearchProvider = (query: string) => Promise<SearchResult[]>;

/**
 * A kind of write whose effect crosses modules. `stock`: quantities, places or
 * assets changed, by a document, a hand-out, a count or an edit of a product.
 * `purchaseOrders`: what is on order changed.
 */
export type DataChange = "stock" | "purchaseOrders";

export interface FrontendModule {
  name: string;
  routes: ModuleRoute[];
  /**
   * The permission keys that open the module's screens (`["equipment:read"]`);
   * any one is enough. A role holding none gets a refusal naming the first key
   * instead of the page. Omitted, every page answers for itself. A route may
   * name its own ({@link ModuleRoute.readPermission}).
   */
  readPermission?: string[];
  slots?: SlotContribution[];
  /** Bulk actions contributed to the Items list selection bar. */
  bulkActions?: Omit<BulkAction, "moduleName">[];
  /** Validation rules contributed to core forms; see {@link ValidationRule}. */
  validationRules?: ValidationRule[];
  // No `permissions` here: modules declare them in the backend manifest.json,
  // and the roles UI reads GET /roles/permission-catalog. See MODULES_GUIDE.
  /**
   * Hide, relabel or re-icon any core or module nav item while this module is
   * enabled in the active organization.
   */
  navOverrides?: NavOverride[];
  /**
   * Its presence makes the module a candidate for single-module mode; see
   * {@link StandaloneDeclaration}.
   */
  standalone?: StandaloneDeclaration;
  /** Embedded, route-free surfaces offered to focused modules. */
  backgroundFeatures?: Record<string, ComponentType>;
  /**
   * Translations injected while this module is enabled in the active
   * organization, to rename core concepts (e.g. "Products" → "Assets").
   * Shape: { [lang]: { [i18nKey]: translatedString } } where the key carries
   * its namespace — "inventory:nav.items"; no prefix means "common". The key
   * must be one a reader actually passes to t(): the i18nOverridesGate test
   * rejects keys missing from the shipped bundles or read by nobody.
   *
   * A key outside the module's own namespace (named after the module) is
   * ignored unless {@link FrontendModule.adoptedI18nKeys} lists it.
   */
  i18nOverrides?: Record<string, Record<string, string>>;
  /**
   * The keys of `i18nOverrides` from other namespaces that this module means
   * to rename, written exactly as there ("inventory:nav.items"). Listing them
   * keeps a module from rewriting shared vocabulary by accident.
   */
  adoptedI18nKeys?: string[];
  /**
   * CSS variables set on <html> while this module is enabled, to re-skin the
   * brand colors: { '--color-primary-500': '139 69 19', ... }. Applied on top
   * of the active dark/light theme.
   */
  theme?: {
    cssVariables: Record<string, string>;
  };
  /**
   * Label purpose contributed by this module, offered in the generate form.
   *
   * It stamps the module's ``context_tag`` on the label, so a scan of a blank
   * one opens this module's form; an untyped blank opens the product form.
   */
  labelPurpose?: LabelPurposeConfig;

  /**
   * Settings sections contributed by this module, at /settings/{path}. Each
   * opens to `admin:access`, or to its own `permission` when it names one.
   */
  settingsSections?: SettingsSection[];

  /**
   * Launcher tile configuration. Without it the module has no tile; `hidden:
   * true` says so on purpose for infrastructure modules (printing, spaces).
   */
  launcher?: LauncherConfig;

  /** Columns this module adds to the ItemTable. */
  columnContributors?: ColumnContributor[];

  /** Filter chips this module adds to the Core product list. */
  listFilterContributors?: ListFilterContributor[];

  /** Columns this module adds to the documents list (History). */
  documentColumnContributors?: DocumentColumnContributor[];

  /** Filter chips this module adds to the documents list (History). */
  documentFilterContributors?: DocumentFilterContributor[];

  /** Buttons this module adds to a document's action row. */
  documentActionContributors?: DocumentActionContributor[];

  /** The module's own navigation: the desktop bar and mobile bottom bar in ModuleShell. */
  moduleNav?: ModuleNavConfig;

  /**
   * React hook returning action items for the launcher feed ("Things to do").
   * Return an empty array while loading or on error. Called for every enabled
   * module whatever the role may read: ask the endpoint only when the role
   * holds the read it guards (`useHasPermission`), and return an empty array
   * otherwise.
   */
  useActionItems?: () => ActionItem[];

  /**
   * React hook returning a status badge for the launcher tile. Return null
   * while loading or when there is nothing to show, and `failed: true` when
   * the read failed (the tile says it could not be read). Nothing times it
   * out: the tile shows no badge until the hook answers.
   *
   * `labelKey` is a full i18n key (`"inventory:statusBadge.alerts"`), which the
   * tile translates with `{ count }`.
   */
  useStatusBadge?: () => {
    count: number;
    labelKey: string;
    failed?: boolean;
  } | null;

  /**
   * The read the badge's endpoint asks for (`"equipment:read"`). The launcher
   * shows every enabled module's tile whatever the role may read, and calls
   * `useStatusBadge` only for a role holding this key; for another the tile
   * would say its status could not be read. Omitted, every role is asked.
   */
  statusBadgePermission?: string;

  /** Search provider for the command palette, called only while this module is enabled. */
  searchProvider?: SearchProvider;

  /**
   * The module's queries that a write made elsewhere leaves out of date, by
   * kind of write. They are marked stale after every such write, so an open
   * screen reads them again at once and the others when they are next opened.
   */
  staleAfter?: Partial<Record<DataChange, readonly QueryKey[]>>;
}
