#!/usr/bin/env node
/**
 * check-i18n-keys.mjs
 *
 * Cross-checks translation keys used in code against the locale catalogs: a key
 * missing from every language passes catalog parity and renders raw.
 *
 * Checks:
 *   1. t() calls in src/**​/*.{ts,tsx} (tests excluded), namespace taken from
 *      useTranslation(...), aliased hooks, a "ns:key" prefix or { ns }, else
 *      defaultNS "common" (src/i18n/config.ts).
 *   2. Catalogs: src/i18n/locales/<lang>/<ns>.json and
 *      src/modules/<mod>/i18n/<lang>.json (namespace = module dir name, as
 *      registered in config.ts).
 *   3. A key is satisfied by its leaf or any plural variant. t(key, { count })
 *      also fails unless Polish has `_one` and `_few`.
 *   4. Every `{{count}}` value and every plural family, in every shipped
 *      language, carries that language's CLDR forms; hand-rolled "line(s)" is
 *      flagged.
 *   5. Dynamic keys are reported separately and never fail.
 *   6. A plural family where only some forms changed since
 *      scripts/i18n-plural-snapshot.json fails.
 *   7. A Polish value may not name a unit noun ("sztuk", "szt.") its English
 *      source does not ("piece/unit/pcs/each").
 *   8. A screen name (`*.title` / `*.subtitle` / `*.heading`) identical to
 *      English in pl.json fails when de, fr, es and pt all translated it.
 *   9. Every key in en exists in pl, de, fr, es and pt (plurals compare by
 *      family); a missing catalogue or a key en lacks is a finding.
 *  10. A key fills in the same `{{name}}` set in pl, de, fr, es and pt as in en
 *      (a plural family counts as one key).
 *
 * Modes:
 *   node check-i18n-keys.mjs                 # full report, exit 1 on violations
 *   node check-i18n-keys.mjs --baseline      # only NEW violations vs baseline fail
 *   node check-i18n-keys.mjs --unused        # full report, exit 1 on orphan keys
 *   node check-i18n-keys.mjs --unused --baseline  # only NEW orphans fail
 *   node check-i18n-keys.mjs --write-baseline# snapshot current state as baseline (keys only)
 *   node check-i18n-keys.mjs --write-plural-snapshot # refresh the plural-form content snapshot
 *   node check-i18n-keys.mjs --plural-report # how many pl families carry two vocabularies (informational)
 *   node check-i18n-keys.mjs --quiet         # summary only
 *   node check-i18n-keys.mjs --sync-backend  # refresh the backend-key snapshot
 *
 * --unused reports leaf keys defined in the catalogs that the scanner never
 * resolves; a real plural family (>=2 forms) matches its base key. Exempt
 * dynamically consumed keys in DYNAMIC_ALLOWLIST.
 *
 * Baseline: frontend/scripts/i18n-keys-baseline.json. Keep it empty: fix
 * findings instead of baselining them.
 *
 * Keys that backend module manifests declare (`title_key`, `description_key`,
 * `label_key`) have no frontend call site and are mirrored into
 * scripts/i18n-backend-keys.json; see loadBackendKeys().
 */
import {
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { resolve, relative, join, basename } from "node:path";

import { shorthandPermissionKeys } from "./manifest-permission-keys.mjs";
import {
  maintainedLanguages,
  shippedLanguages,
} from "./maintained-languages.mjs";

const ROOT = resolve(import.meta.dirname, ".."); // frontend/
const SRC = resolve(ROOT, "src");
/**
 * A second `src/`-shaped tree scanned beside the real one, for the gate's own
 * tests: fixtures written into `src/` race the other scanners in the same
 * vitest pass.
 */
const EXTRA_SRC = process.env.I18N_EXTRA_SRC
  ? resolve(process.env.I18N_EXTRA_SRC)
  : null;
const SOURCE_ROOTS = EXTRA_SRC ? [SRC, EXTRA_SRC] : [SRC];
/** The env overrides let the test point the gate at files of its own. */
const BASELINE_PATH = resolve(
  ROOT,
  process.env.I18N_KEYS_BASELINE ?? "scripts/i18n-keys-baseline.json",
);
/**
 * Machine-managed content reference for plural families. The env override lets
 * the test point the gate at its own snapshot.
 */
const PLURAL_SNAPSHOT_PATH = resolve(
  ROOT,
  process.env.I18N_PLURAL_SNAPSHOT ?? "scripts/i18n-plural-snapshot.json",
);
const LANGUAGES = maintainedLanguages(ROOT);
/**
 * Every shipped language, community ones included: plural forms belong to the
 * language however much is translated.
 */
const DECLARED_LANGUAGES = shippedLanguages(ROOT);
const DEFAULT_NS = "common";
const PLURAL_SUFFIXES = ["_zero", "_one", "_two", "_few", "_many", "_other"];
const SKIP_PATH_PARTS = [
  "__tests__",
  "__mocks__",
  "/test/",
  "/tests/",
  ".test.",
  ".spec.",
  "/i18n/",
];

// ---------------------------------------------------------------------------
// Dynamic consumption allowlist (used by the --unused mode)
// ---------------------------------------------------------------------------

/**
 * Keys consumed only through makeTDynamic, template literals or the module
 * registry:
 *   - common:statuses.* (src/lib/i18nHelpers.ts), common:profiles.*
 *   - <any>:navigation.* (labelKey in AppShell / module.ts)
 *   - <mod>:displayName, <mod>:description (ModuleTile, settings)
 * `ns: "*"` matches every namespace. A prefix matches the exact key or a
 * dot-descendant; `raw: true` matches any string prefix, for concatenations
 * (`workflows.targetType_document`, `filterActive`).
 */
const DYNAMIC_ALLOWLIST = [
  { ns: "common", prefix: "statuses" },
  // StockMovesPage: direction tabs from a list, and source.${reference_type}.
  { ns: "inventory", prefix: "moves.direction" },
  { ns: "inventory", prefix: "moves.source" },
  // StockLotPage: t(`...lot.status.${lot.status}`) — one label per state a
  // batch can be in (LotStatus in the core contracts).
  { ns: "inventory", prefix: "lot.status" },
  // rentals: tabs, guide steps and borrower-kind chips come from lists; state,
  // block source, return condition and legend read one label per value.
  { ns: "rentals", prefix: "tabs" },
  { ns: "rentals", prefix: "status" },
  { ns: "rentals", prefix: "form.whoKinds" },
  { ns: "rentals", prefix: "blocks.source" },
  { ns: "rentals", prefix: "detail.condition" },
  { ns: "rentals", prefix: "calendar.legend" },
  { ns: "rentals", prefix: "guide.steps" },
  // sales: tabs, states, payments, filters, work kinds, document, price-source
  // and reserve labels, guide and sheet columns: one label per value.
  { ns: "sales", prefix: "tabs" },
  { ns: "sales", prefix: "state" },
  { ns: "sales", prefix: "payment" },
  { ns: "sales", prefix: "todo" },
  { ns: "sales", prefix: "todoBadge" },
  { ns: "sales", prefix: "start.filters" },
  { ns: "sales", prefix: "orders.statuses" },
  { ns: "sales", prefix: "orders.origin" },
  { ns: "sales", prefix: "documents" },
  { ns: "sales", prefix: "lines.source" },
  { ns: "sales", prefix: "lines.reserve" },
  { ns: "sales", prefix: "detail.endedBy" },
  { ns: "sales", prefix: "end" },
  { ns: "sales", prefix: "import.fields" },
  { ns: "sales", prefix: "guide.steps" },
  { ns: "sales", prefix: "guide.rules" },
  { ns: "sales", prefix: "guide.csvColumns" },
  // StockLotsPage: t(`...lots.setTo.${status}`) — one menu entry per state a
  // batch can be moved into.
  { ns: "inventory", prefix: "lots.setTo" },
  // DocumentExtraCostsSection: extraCosts.kind.${kind}, .method.${method}.
  // ImportModal (products): labelMatch.modes.${mode} and .notes.${mode}.
  { ns: "items", prefix: "import.labelMatch.modes" },
  { ns: "items", prefix: "import.labelMatch.notes" },
  // ImportRowsList: one heading per outcome of a row, one sentence per way it
  // was matched and per reason a matched row was added all the same.
  { ns: "items", prefix: "import.rows.outcome" },
  { ns: "items", prefix: "import.rows.matchedBy" },
  { ns: "items", prefix: "import.rows.because" },
  // DocumentHistoryPage: history.chips.${chip} and history.sentence.${type},
  // with a "Partner" form for receipts and issues.
  { ns: "warehouse", prefix: "history.chips" },
  { ns: "warehouse", prefix: "history.sentence" },
  { ns: "warehouse", prefix: "extraCosts.kind" },
  { ns: "warehouse", prefix: "extraCosts.method" },
  // PlannedPutawayLine: ruleMatchKeys.${key} and plannedRuleWarning.${warning}.
  { ns: "warehouse", prefix: "detail.ruleMatchKeys" },
  { ns: "warehouse", prefix: "detail.plannedRuleWarning" },
  // auditChanges.formatAuditValue: settings.audit.values.${text} for codes the
  // backend writes into snapshots. The set is open: an unknown code is shown
  // as it arrived.
  { ns: "common", prefix: "settings.audit.values" },
  // auditChanges.subjectWord: t(`...subjects.${plain}`) — one name per kind
  // of configuration a module's journal row can be about.
  { ns: "common", prefix: "settings.audit.subjects" },
  // LabelSettingsSidebar: the preset table carries the catalogue key as data;
  // the dimensions beside the word are not translated.
  { ns: "labels", prefix: "previewModal.preset" },
  // OrganizationMembers: t(`...memberRoleAccess.${access}`) — one summary per
  // access level a built-in role maps to (memberRoleAccess.ts).
  { ns: "common", prefix: "settings.organization.memberRoleAccess" },
  { ns: "common", prefix: "profiles" },
  // AppStore: t(CATEGORY_LABEL_KEY[category]) — one key per store taxonomy
  // bucket, rendered only when a module is in it.
  { ns: "common", prefix: "appStore.category", raw: true },
  // AppStore: t(OFF_HAS_CONSEQUENCES[moduleName]). Its own prefix, so the
  // `appStore.deactivate` labels stay checked.
  { ns: "common", prefix: "appStore.offConsequences", raw: true },
  { ns: "*", prefix: "navigation" },
  { ns: "*", prefix: "displayName" },
  { ns: "*", prefix: "description" },
  // FieldRenderers/helpers: items:fields.${field.key}; the keys arrive as
  // category data. SelectField resolves option words through `tDyn`
  // (`options_i18n` or seeded options). Listed one by one, not by prefix, so
  // an unconsumed catalog key still surfaces as an orphan.
  { ns: "items", prefix: "fieldOptions.none" },
  { ns: "items", prefix: "fieldOptions.unknownValue" },
  { ns: "items", prefix: "fieldOptions.lactose_free.No" },
  { ns: "items", prefix: "fieldOptions.lactose_free.Yes" },
  { ns: "items", prefix: "fields.asset_tag" },
  { ns: "items", prefix: "fields.manufacturer" },
  { ns: "items", prefix: "fields.model" },
  { ns: "items", prefix: "fields.ram_gb" },
  { ns: "items", prefix: "fields.storage_gb" },
  { ns: "items", prefix: "fields.os" },
  { ns: "items", prefix: "fields.group_tag" },
  { ns: "items", prefix: "fields.purchase_date" },
  { ns: "items", prefix: "fields.warranty_until" },
  { ns: "items", prefix: "fields.equipment_status" },
  { ns: "items", prefix: "fields.useful_life_years" },
  { ns: "items", prefix: "fields.size_inches" },
  { ns: "items", prefix: "fields.resolution" },
  { ns: "items", prefix: "fields.imei" },
  { ns: "items", prefix: "fields.phone_number" },
  { ns: "items", prefix: "fields.ip_address" },
  { ns: "items", prefix: "fields.mac_address" },
  { ns: "items", prefix: "fields.rack_position" },
  { ns: "items", prefix: "fields.cpu" },
  { ns: "items", prefix: "fields.cut_type" },
  { ns: "items", prefix: "fields.freeze_date" },
  { ns: "items", prefix: "fields.lactose_free" },
  { ns: "items", prefix: "fields.abv" },
  // Verified dynamic-consumption families (template literals / t(var) maps):
  { ns: "api_keys", prefix: "table" }, // ApiKeysPage: t(`table.${col}`)
  // ApiKeyCapabilitiesCard: t(`capabilities.permissions.${key}`) — one label
  // per permission /api-keys/capabilities can report.
  { ns: "api_keys", prefix: "capabilities.permissions" },
  // RolePermissionsSheet: t(permission.label_key) from GET
  // /roles/permission-catalog; a label and description per SystemPermission.
  { ns: "permissions", prefix: "system" },
  // WebhookForm: t(`events.${ev.event_type}`) — one key per event the
  // backend catalogue can return.
  { ns: "webhooks", prefix: "events" },
  { ns: "approvals", prefix: "dashboard.docTypes" }, // ApprovalsDashboard
  { ns: "approvals", prefix: "dashboard.tabs" }, // t(tab.key)
  { ns: "approvals", prefix: "dashboard.targetTypes" }, // t(TARGET_TYPE_LABELS[x])
  { ns: "approvals", prefix: "workflows.targetType_", raw: true },
  // AnnouncementBanner: t(`types.${a.type}`) — one label per announcement
  // type the backend accepts.
  { ns: "announcements", prefix: "types" },
  // roleLabels.ts: t(`workflows.roles.${role}`) for known RBAC roles.
  { ns: "approvals", prefix: "workflows.roles" },
  // PasswordRules / ResetPasswordPage: passwordPolicy.rules.${rule} and
  // .errors.${rule}.
  { ns: "auth", prefix: "passwordPolicy.rules" },
  { ns: "auth", prefix: "passwordPolicy.errors" },
  // CategoryFormModal: t(`modal.namePlaceholderProfiles.${profile}`) — one
  // example per product profile, picked from the organization's own.
  { ns: "categories", prefix: "modal.namePlaceholderProfiles" },
  // ColorSwatchPicker: modal.colors.${key}; the component's own test checks
  // completeness.
  { ns: "categories", prefix: "modal.colors" },
  // LoginPage: t(loginFailureKey(error)) — one sentence per cause a failed
  // sign-in can have (loginFailure.ts).
  { ns: "auth", prefix: "login.networkError", raw: true },
  { ns: "auth", prefix: "login.tooManyAttempts", raw: true },
  { ns: "auth", prefix: "login.serverError", raw: true },
  { ns: "auth", prefix: "login.failed", raw: true },
  { ns: "auth", prefix: "invalidCredentials", raw: true },
  // useScanResolver: t(ELSEWHERE_KEY[subject.kind]), for a valid code scanned
  // on the wrong screen.
  { ns: "scan", prefix: "elsewhere" },
  // LabelScanPage: tDynamic(data.message_key): the server sends the status line
  // as a key (app/core/scan_providers.py and the module providers).
  { ns: "scan", prefix: "result" },
  // LabelSettingsSidebar: mediaOption.${key} and its hint, per media profile
  // (GET /labels/media).
  { ns: "labels", prefix: "previewModal.mediaOption" },
  { ns: "labels", prefix: "previewModal.mediaHint" },
  { ns: "categories", prefix: "codes" }, // CategoriesPage / CategoryField
  { ns: "categories", prefix: "groups" }, // CategoriesPage: t(`groups.${group}`)
  // AiConnectionFields / ProviderTileGrid: t(providerDescriptionKey(id)) —
  // one line per provider the picker offers.
  { ns: "modules", prefix: "config.providerDescription" },
  // WidgetsPage: t(`colors.${color}`) — one name per colour the module's
  // schema accepts.
  { ns: "example_widgets", prefix: "colors" },
  // ReasonCodeField: reasons.<list>.codes.${code} via the caller's `labelFor`
  // (backend enums own the lists).
  { ns: "warehouse", prefix: "reasons.correction" },
  { ns: "warehouse", prefix: "reasons.return" },
  { ns: "warehouse", prefix: "reasons.scrap" },
  { ns: "stock_takes", prefix: "reasons.discrepancy" },
  { ns: "warehouse", prefix: "profile.presets" }, // ProfilePresetSelector: t(`...${slug}`)
  { ns: "stats", prefix: "analytics.forecast.trends" }, // ExpenseForecastChart: t(`...${data.trend}`)
  { ns: "common", prefix: "units" }, // DefaultInputField: t(`common:units.${u}`)
  { ns: "common", prefix: "datePresets" }, // DateInput: t(`datePresets.${preset}`)
  { ns: "common", prefix: "settings.organization.memberRoles" }, // OrganizationSettings: t(`...${role}`)
  // BackupsOverview: one label per count, failing part and retention period.
  { ns: "common", prefix: "settings.backups.count" },
  { ns: "common", prefix: "settings.backups.failed" },
  { ns: "common", prefix: "settings.backups.period" },
  { ns: "common", prefix: "settings.audit.actions" }, // AuditLogPage (ns=common)
  // AuditLogPage's sales act table: the row's own `act` picks one word.
  { ns: "common", prefix: "settings.audit.salesActions" },
  // AuditLogPage's order link act table: the link's event picks one word.
  { ns: "common", prefix: "settings.audit.orderLinkActions" },
  { ns: "common", prefix: "settings.audit.reasons" },
  // AuditLogPage names a changed field through its path segment.
  { ns: "common", prefix: "settings.audit.fields" },
  { ns: "common", prefix: "settings.audit.targetTypes" },
  { ns: "common", prefix: "settings.theme_", raw: true }, // ThemeToggle
  { ns: "warehouse", prefix: "actions" }, // DocumentsPage: t(`actions.${a}`)
  // DocumentsPage and DocumentDetailPage build `confirmDialog.${action}Title` /
  // `Message`. The reachable keys are named one by one, so any other key under
  // `confirmDialog` is still a finding.
  { ns: "warehouse", prefix: "confirmDialog.confirmTitle" },
  { ns: "warehouse", prefix: "confirmDialog.confirmMessage" },
  { ns: "warehouse", prefix: "confirmDialog.cancelTitle" },
  { ns: "warehouse", prefix: "confirmDialog.cancelMessage" },
  { ns: "warehouse", prefix: "confirmDialog.deleteTitle" },
  { ns: "warehouse", prefix: "confirmDialog.deleteMessage" },
  { ns: "warehouse", prefix: "detail.discrepancyCodes" },
  { ns: "warehouse", prefix: "detail.lineStatuses" },
  { ns: "warehouse", prefix: "errors" }, // t(errors.x) / t(msg) / t(firstKey)
  { ns: "warehouse", prefix: "picker" }, // DocumentFormHeader
  { ns: "warehouse", prefix: "picking.status" },
  { ns: "warehouse", prefix: "receiving.line" }, // WmsReceiveLineRow status map
  { ns: "warehouse", prefix: "register.groupBy_", raw: true },
  { ns: "warehouse", prefix: "status" }, // DocumentStatusTimeline
  { ns: "warehouse", prefix: "templates.layouts" }, // DocumentsTemplatesPage
  { ns: "warehouse", prefix: "types" }, // DocumentDetailPage
  { ns: "warehouse", prefix: "typesShort" }, // DocumentRegisterPage: t(`typesShort.${code}`)
  { ns: "warehouse", prefix: "units" }, // unitLabels.ts
  { ns: "warehouse", prefix: "statusBadge" }, // t(badge.labelKey)
  { ns: "equipment", prefix: "approvals.status_", raw: true },
  { ns: "equipment", prefix: "assignments.condition_", raw: true },
  { ns: "equipment", prefix: "attachments.type_", raw: true },
  { ns: "equipment", prefix: "maintenance.type_", raw: true },
  { ns: "equipment", prefix: "status" }, // DynamicFieldsCard: STATUS_LABEL_KEYS map
  { ns: "equipment", prefix: "statusBadge" }, // t(badge.labelKey)
  { ns: "equipment", prefix: "timeline.type_", raw: true },
  // assetUtils.getCategoryLabel: static key map consumed by data-driven lookup
  { ns: "equipment", prefix: "categories.codes" },
  // campaignLabels.ts: same shape — status codes looked up in a static map
  { ns: "equipment", prefix: "attestation.status" },
  { ns: "equipment", prefix: "attestation.responseStatus" },
  // assetUtils.getLocationLabel: seeded location codes, same static-map shape
  { ns: "equipment", prefix: "locations.seeded" },
  // DynamicFieldsCard: t(`form.fields.${camelCase(field.key)}`, field.label)
  { ns: "equipment", prefix: "form.fields" },
  { ns: "inventory", prefix: "statusBadge" }, // t(badge.labelKey)
  { ns: "items", prefix: "history.actions" }, // ItemHistoryTimeline labelKey
  // ArchivedItemSheet / ArchivedItemsPage: deletionReasons.${row} comes from
  // the database, where old rows still say CONSUMED/DISCARDED.
  { ns: "items", prefix: "deletionReasons" },
  { ns: "items", prefix: "quantityHints" },
  { ns: "items", prefix: "placeholders" }, // helpers.ts: tDyn(`items:placeholders.${field.key}`)
  { ns: "items", prefix: "untitledField" }, // helpers.ts getLabel fallback (tDyn param)
  { ns: "items", prefix: "itemWeight" }, // computeFieldDefinitions: unit-dependent label
  { ns: "items", prefix: "uomNames" },
  { ns: "items", prefix: "uomSymbols" },
  { ns: "launcher", prefix: "sections" },
  { ns: "maker", prefix: "productionList.status" },
  { ns: "maker", prefix: "detail.cost.kind" }, // CostLinesEditor: t(`detail.cost.kind.${kind}`)
  { ns: "maker", prefix: "settings.strategy", raw: true }, // MakerSettingsPanel: t(`settings.strategy${s}`)
  { ns: "modules", prefix: "modules" }, // AppStore: t(`modules.${m}.name`)
  { ns: "nutrition", prefix: "levels" }, // FoodAndHealthExtra
  { ns: "partners", prefix: "filter", raw: true }, // filterActive/Inactive/All
  { ns: "partners", prefix: "types" }, // PartnerDetailSheet: t(`types.${type}`)
  { ns: "purchase_orders", prefix: "status" }, // POActionBar/ListItem: t(`status.${po.status}`)
  { ns: "recipes", prefix: "allergens" },
  { ns: "recipes", prefix: "availability" },
  { ns: "recipes", prefix: "ingredient_defaults.nutrient_", raw: true }, // NutritionAddForm: t(`…nutrient_${field}`)
  { ns: "recipes", prefix: "meal_planner.slots" },
  { ns: "recipes", prefix: "picking.status" }, // PickingItemRow
  // PickingItemRow: t(`picking.not_taken.${refusal}`) — the standing line
  // on a row whose scan the server refused, one key per refusal status.
  { ns: "recipes", prefix: "picking.not_taken" },
  { ns: "recipes", prefix: "unit_conversions.category_", raw: true }, // ConversionAddForm
  { ns: "modules", prefix: "config.capability" }, // AiConnectionCard/PurposeBindingSelect (ns=modules)
  { ns: "stats", prefix: "analytics.alerts.types" },
  { ns: "stock_takes", prefix: "report" }, // StockTakeReportPage: tDyn(`report.${card.key}`)
  { ns: "stock_takes", prefix: "statuses" }, // StockTakesPage: tDyn(`statuses.${status}`)
  { ns: "locations", prefix: "fieldLabels" },
  { ns: "locations", prefix: "wizard.fields" },
  { ns: "locations", prefix: "suggestions" }, // StorageWizard: t(`suggestions.${kind}`) + profiles.<profile>.<kind>
  { ns: "locations", prefix: "usage" }, // STORAGE_USAGE_OPTIONS: t(`usage.${value}`)
  { ns: "*", prefix: "gettingStarted" }, // GettingStarted: t(`${mod}:gettingStarted.*`)
  // Module-registry labelKeys / displayName consumed via tDyn (module.ts):
  { ns: "*", prefix: "launcher" }, // displayName/description: "<mod>:launcher.*"
  { ns: "*", prefix: "nav" }, // nav item labelKey: "<mod>:nav.*"
  { ns: "*", prefix: "scanMode" }, // scanMode labelKey: "<mod>:scanMode.*"
  // FloorWorkSection: t(entry.label_key, { defaultValue: entry.name }), from
  // GET /documents/profile/pick-order-strategies. The set is open: each
  // module's strategies are `<mod>:pickOrderStrategies.<name>`.
  { ns: "*", prefix: "pickOrderStrategies" },
  // ApprovalBadge STATUS_LABEL_KEYS map: t(STATUS_LABEL_KEYS[status])
  { ns: "approvals", prefix: "request.pending" },
  { ns: "approvals", prefix: "request.inProgress" },
  { ns: "approvals", prefix: "request.approved" },
  { ns: "approvals", prefix: "request.rejected" },
  { ns: "approvals", prefix: "request.cancelled" },
];

// ---------------------------------------------------------------------------
// Key literals carried as data (not passed to t() at the definition site)
// ---------------------------------------------------------------------------

/**
 * Props that carry an i18n key as data for a generic renderer. The t() scanner
 * misses them: without this pass they look unused, and a typo goes unverified.
 */
const KEY_LITERAL_PROPS = [
  "label",
  "labelKey",
  "placeholder",
  "placeholderKey",
  "titleKey",
  "title_key",
  "descriptionKey",
  "description_key",
  "nameKey",
  "tooltipKey",
  "helpKey",
  "i18nKey",
];

/**
 * Files whose key literals are translated elsewhere, so no local
 * useTranslation() names the namespace. Keep the list short.
 */
const KEY_LITERAL_NAMESPACES = [
  {
    // Item-form vocabulary; rendered by UnifiedFieldRenderer, which calls
    // useTranslation(["items", "common", "categories"]).
    file: "src/config/systemFields.ts",
    namespaces: ["items", "common", "categories"],
  },
  {
    // AI provider group headers; rendered by ProviderTileGrid, which calls
    // useTranslation("modules").
    file: "src/modules/settings/components/ai/providers.ts",
    namespaces: ["modules"],
  },
  {
    // Emoji picker headings; EmojiPicker calls useTranslation("categories")
    // and resolves each category's labelKey through tDyn.
    file: "src/lib/emojiCategories.ts",
    namespaces: ["categories"],
  },
];

/**
 * True when a literal is an i18n key rather than a label: custom fields carry
 * free text, system fields carry keys. Keep in sync with looksLikeKey() in
 * FieldRenderers/helpers.ts.
 */
function looksLikeI18nKey(value) {
  if (!/^[A-Za-z][\w.:-]*$/.test(value)) return false;
  return value.includes(".") || value.includes(":") || /[a-z][A-Z]/.test(value);
}

function isDynamicallyConsumed(ns, key) {
  return DYNAMIC_ALLOWLIST.some(({ ns: nsPat, prefix, raw }) => {
    if (nsPat !== "*" && nsPat !== ns) return false;
    if (raw) return key.startsWith(prefix);
    return key === prefix || key.startsWith(`${prefix}.`);
  });
}

// ---------------------------------------------------------------------------
// Keys declared in backend module manifests
// ---------------------------------------------------------------------------

// The two paths are overridable so the gate's own test can point them at a
// fixture tree and snapshot instead of the installation's.
const BACKEND_KEYS_PATH = resolve(
  ROOT,
  process.env.I18N_BACKEND_KEYS ?? "scripts/i18n-backend-keys.json",
);
const BACKEND_MODULES = resolve(
  ROOT,
  process.env.I18N_BACKEND_MODULES ?? "../backend/app/modules",
);
// Two shapes: a dict entry in a settings schema (`'title_key': '...'`) and a
// keyword argument (`label_key='...'`).
const BACKEND_KEY_RE =
  /['"]?\b\w*(?:_key|Key)['"]?\s*[:=]\s*['"]([A-Za-z0-9_]+:[A-Za-z0-9_.]+)['"]/g;
const BACKEND_DECL_FILES = [
  "module.py",
  "manifest.json",
  "_module_declarations.py",
];

function collectJsonKeys(node, out) {
  if (Array.isArray(node)) {
    for (const v of node) collectJsonKeys(v, out);
  } else if (node && typeof node === "object") {
    if (Array.isArray(node.permissions) && typeof node.name === "string") {
      for (const key of shorthandPermissionKeys(node.permissions, node.name)) {
        out.add(key);
      }
    }
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === "string" && /(?:_key|Key)$/.test(k) && v.includes(":")) {
        out.add(v);
      } else {
        collectJsonKeys(v, out);
      }
    }
  }
}

/**
 * Category codes a module seeds. categoryLabel (src/lib/i18nHelpers.ts)
 * resolves a code as `categories:codes.<code>`, in the module's own spelling
 * (core lowercase, equipment uppercase), so each seeded code must be
 * translated in every shipped language.
 */
function categoryCodesIn(text) {
  const codes = [];
  const opener = /\bCategoryDeclaration\s*\(/g;
  let match;
  while ((match = opener.exec(text)) !== null) {
    let depth = 1;
    let i = opener.lastIndex;
    for (; i < text.length && depth > 0; i++) {
      const char = text[i];
      if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
    }
    const call = text.slice(opener.lastIndex, i - 1);
    const code = /\bcode\s*=\s*['"]([^'"]+)['"]/.exec(call);
    if (code) codes.push(code[1]);
  }
  return codes;
}

/** Frontend i18n keys declared in backend module manifests, or null when the
 *  backend tree is not mounted where `BACKEND_MODULES` points. */
function extractBackendKeys() {
  if (!existsSync(BACKEND_MODULES)) return null;
  const found = new Set();
  for (const entry of readdirSync(BACKEND_MODULES, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const name of BACKEND_DECL_FILES) {
      const file = join(BACKEND_MODULES, entry.name, name);
      if (!existsSync(file)) continue;
      const text = readFileSync(file, "utf8");
      if (name.endsWith(".json")) {
        collectJsonKeys(JSON.parse(text), found);
      } else {
        for (const m of text.matchAll(BACKEND_KEY_RE)) found.add(m[1]);
        for (const code of categoryCodesIn(text)) {
          found.add(`categories:codes.${code}`);
        }
      }
    }
  }
  return [...found].sort();
}

/**
 * The snapshot keeps the check deterministic where `BACKEND_MODULES` is not
 * mounted; where it is (the frontend container, CI), the snapshot is verified
 * against the tree.
 */
function loadBackendKeys() {
  const snapshot = existsSync(BACKEND_KEYS_PATH)
    ? JSON.parse(readFileSync(BACKEND_KEYS_PATH, "utf8"))
    : [];
  const actual = extractBackendKeys();

  if (process.argv.includes("--sync-backend")) {
    if (actual === null) {
      console.error(
        `✗ --sync-backend needs the backend tree at ${relative(ROOT, BACKEND_MODULES)}`,
      );
      process.exit(1);
    }
    writeFileSync(BACKEND_KEYS_PATH, `${JSON.stringify(actual, null, 2)}\n`);
    console.log(`✓ backend key snapshot refreshed (${actual.length} keys)`);
    process.exit(0);
  }

  if (actual !== null) {
    const added = actual.filter((k) => !snapshot.includes(k));
    const removed = snapshot.filter((k) => !actual.includes(k));
    if (added.length > 0 || removed.length > 0) {
      for (const k of added) console.error(`BACKEND-KEY ADDED   ${k}`);
      for (const k of removed) console.error(`BACKEND-KEY REMOVED ${k}`);
      console.error(
        "✗ backend key snapshot is stale — run: npm run check:i18n:sync-backend",
      );
      process.exit(1);
    }
  }
  return snapshot;
}

// ---------------------------------------------------------------------------
// Catalog loading
// ---------------------------------------------------------------------------

/** ns -> lang -> Set of flat keys */
const catalogs = new Map();
/** ns -> Set of flat keys that are object/array nodes in some language:
 * structural, so --unused never reports them. */
const nodeKeys = new Map();

function flatKeys(node, prefix = [], out = [], nodes = [], values = []) {
  if (node == null) return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(prefix.join("."));
    values.push([prefix.join("."), String(node)]);
    return out;
  }
  if (Array.isArray(node)) {
    if (prefix.length > 0) {
      out.push(prefix.join(".")); // node key (returnObjects)
      nodes.push(prefix.join("."));
    }
    node.forEach((v, i) =>
      flatKeys(v, [...prefix, String(i)], out, nodes, values),
    );
    return out;
  }
  if (typeof node === "object") {
    if (prefix.length > 0) {
      out.push(prefix.join(".")); // node key (returnObjects)
      nodes.push(prefix.join("."));
    }
    for (const [k, v] of Object.entries(node))
      flatKeys(v, [...prefix, k], out, nodes, values);
  }
  return out;
}

/** ns -> lang -> Map of leaf key -> string value (`{{count}}` lives there). */
const catalogValues = new Map();
/** `${ns}|${lang}` -> the catalogue file, so a finding names a path a reader
 *  can open rather than a name rebuilt from the namespace. */
const catalogFiles = new Map();

function addCatalog(ns, lang, keys, nodes, values, file) {
  if (!catalogs.has(ns)) catalogs.set(ns, new Map());
  const byLang = catalogs.get(ns);
  if (!byLang.has(lang)) byLang.set(lang, new Set());
  const set = byLang.get(lang);
  for (const k of keys) set.add(k);
  if (!nodeKeys.has(ns)) nodeKeys.set(ns, new Set());
  const nodeSet = nodeKeys.get(ns);
  for (const n of nodes) nodeSet.add(n);

  if (!catalogValues.has(ns)) catalogValues.set(ns, new Map());
  const valuesByLang = catalogValues.get(ns);
  if (!valuesByLang.has(lang)) valuesByLang.set(lang, new Map());
  const valueMap = valuesByLang.get(lang);
  for (const [k, v] of values) valueMap.set(k, v);

  catalogFiles.set(`${ns}|${lang}`, relative(ROOT, file));
}

function loadCatalogs() {
  // Core: <root>/i18n/locales/<lang>/<ns>.json. The directory is read, not a
  // language list, so an undeclared catalogue is swept too.
  for (const root of SOURCE_ROOTS) {
    const localesDir = resolve(root, "i18n/locales");
    if (!existsSync(localesDir)) continue;
    for (const entry of readdirSync(localesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const lang = entry.name;
      const langDir = join(localesDir, lang);
      for (const file of readdirSync(langDir)) {
        if (!file.endsWith(".json")) continue;
        const ns = basename(file, ".json");
        const path = join(langDir, file);
        const data = JSON.parse(readFileSync(path, "utf8"));
        const keys = [];
        const nodes = [];
        const values = [];
        flatKeys(data, [], keys, nodes, values);
        addCatalog(ns, lang, keys, nodes, values, path);
      }
    }
  }
  // Modules: src/modules/<mod>/i18n/<lang>.json  → namespace <mod>
  for (const root of SOURCE_ROOTS) {
    const modulesDir = resolve(root, "modules");
    if (!existsSync(modulesDir)) continue;
    for (const mod of readdirSync(modulesDir)) {
      const i18nDir = join(modulesDir, mod, "i18n");
      if (!existsSync(i18nDir)) continue;
      for (const file of readdirSync(i18nDir)) {
        const m = file.match(/^([a-z]{2,3})\.json$/);
        if (!m) continue;
        const path = join(i18nDir, file);
        const data = JSON.parse(readFileSync(path, "utf8"));
        const keys = [];
        const nodes = [];
        const values = [];
        flatKeys(data, [], keys, nodes, values);
        addCatalog(mod, m[1], keys, nodes, values, path);
      }
    }
  }
}

const knownNamespaces = () => new Set(catalogs.keys());

/**
 * ns -> Map of plural-family base -> suffixes present. A family needs at least
 * two distinct forms, so a lone `attachments.type_other` is not one.
 */
function collectPluralFamilies() {
  const out = new Map();
  for (const [ns, byLang] of catalogs) {
    const formsByBase = new Map();
    for (const keys of byLang.values()) {
      for (const key of keys) {
        for (const s of PLURAL_SUFFIXES) {
          if (key.endsWith(s)) {
            const base = key.slice(0, -s.length);
            if (!formsByBase.has(base)) formsByBase.set(base, new Set());
            formsByBase.get(base).add(s);
            break;
          }
        }
      }
    }
    for (const [base, forms] of formsByBase) {
      if (forms.size < 2) formsByBase.delete(base);
    }
    out.set(ns, formsByBase);
  }
  return out;
}

/** Collapse a leaf key onto its plural-family base, or return it unchanged. */
function collapseToPluralBase(families, key) {
  for (const s of PLURAL_SUFFIXES) {
    if (key.endsWith(s)) {
      const base = key.slice(0, -s.length);
      if (families.has(base)) return base;
      break;
    }
  }
  return key;
}

function catalogHas(ns, lang, key) {
  const set = catalogs.get(ns)?.get(lang);
  if (!set) return false;
  if (set.has(key)) return true;
  return PLURAL_SUFFIXES.some((s) => set.has(key + s));
}

function pluralFormsPresent(ns, lang, key) {
  const set = catalogs.get(ns)?.get(lang);
  if (!set) return [];
  return PLURAL_SUFFIXES.filter((s) => set.has(key + s)).map((s) => s.slice(1));
}

// ---------------------------------------------------------------------------
// Code scanning
// ---------------------------------------------------------------------------

/**
 * Extract per-file translation hooks and t() call sites.
 * Returns { calls: [{ns, key, line, hasCount, raw}], dynamic: [{line, raw}] }
 */
function stripComments(text) {
  // Remove comments, keeping line count. A state machine, because comment-like
  // text inside strings (`accept="image/*"`) must not open a comment.
  let out = "";
  let i = 0;
  const n = text.length;
  let state = "code"; // code | line | block | sq | dq | tpl
  let tplBraceDepth = 0;
  const tplStack = [];
  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (state === "line") {
      if (c === "\n") {
        out += c;
        state = "code";
      } else {
        out += " ";
      }
      i++;
    } else if (state === "block") {
      if (c === "*" && next === "/") {
        out += "  ";
        i += 2;
        state = "code";
      } else {
        out += c === "\n" ? "\n" : " ";
        i++;
      }
    } else if (state === "sq" || state === "dq") {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i += 2;
      } else {
        if ((state === "sq" && c === "'") || (state === "dq" && c === '"'))
          state = "code";
        i++;
      }
    } else if (state === "tpl") {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i += 2;
      } else if (c === "`") {
        state = "code";
        i++;
      } else if (c === "$" && next === "{") {
        out += "{";
        tplStack.push(tplBraceDepth);
        tplBraceDepth = 1;
        state = "code";
        i += 2;
      } else {
        i++;
      }
    } else {
      // code
      if (c === "/" && next === "/") {
        out += "  ";
        i += 2;
        state = "line";
      } else if (c === "/" && next === "*") {
        out += "  ";
        i += 2;
        state = "block";
      } else if (c === "'") {
        out += c;
        i++;
        state = "sq";
      } else if (c === '"') {
        out += c;
        i++;
        state = "dq";
      } else if (c === "`") {
        out += c;
        i++;
        state = "tpl";
      } else if (c === "{") {
        out += c;
        tplBraceDepth++;
        i++;
      } else if (c === "}" && tplBraceDepth > 0) {
        out += c;
        tplBraceDepth--;
        if (tplBraceDepth === 0 && tplStack.length > 0) {
          tplBraceDepth = tplStack.pop();
          state = "tpl";
        }
        i++;
      } else {
        out += c;
        i++;
      }
    }
  }
  return out;
}

/**
 * A call's arguments, from just past the key's comma to the closing
 * parenthesis, or null if the file ends first. No regex: `[^)]*` stops inside
 * a nested call; a `)` in a string closes nothing.
 */
function callArguments(text, start) {
  let depth = 1;
  let quote = null;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) return text.slice(start, i);
    }
  }
  return null;
}

/**
 * The arguments after a leading string or template literal, or null when the
 * text does not start with one. `t(key, defaultValue, options)` is legitimate,
 * so a literal second argument is a defect only when nothing follows it.
 */
function pastLiteral(text) {
  const body = text.replace(/^\s+/, "");
  const quote = body[0];
  if (quote !== '"' && quote !== "'" && quote !== "`") return null;
  let depth = 0;
  for (let i = 1; i < body.length; i++) {
    const ch = body[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    // `${...}` inside a template literal may itself hold quotes and braces.
    if (quote === "`" && ch === "$" && body[i + 1] === "{") {
      depth++;
      i++;
      continue;
    }
    if (depth > 0) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      continue;
    }
    if (ch === quote) return body.slice(i + 1);
  }
  return null;
}

function scanFile(file) {
  const text = stripComments(readFileSync(file, "utf8"));
  const lines = text.split(/\r?\n/);
  const calls = [];
  const dynamic = [];
  /**
   * Calls whose namespace had to be guessed. A file receiving `t` as a prop
   * states none, and the `common` fallback can satisfy the gate while i18next
   * looks in the caller's namespace, so each such key must name its own.
   */
  const unqualified = [];

  // 1. Find useTranslation aliases and their namespaces.
  //    Maps local t-function name -> namespaces array.
  const fnNamespaces = new Map(); // e.g. "t" -> ["common"], "tScan" -> ["scan"]

  // const { t } = useTranslation("ns")  |  const { t: tX } = useTranslation(["a","b"])
  const hookRe =
    /(?:const\s*\{\s*t(?:\s*:\s*(\w+))?\s*\}\s*=\s*)?useTranslation\(\s*(?:\[([^\]]*)\]|"([^"]+)")?\s*\)/g;
  let m;
  let defaultHookSeen = false;
  let anyHookSeen = false;
  while ((m = hookRe.exec(text)) !== null) {
    anyHookSeen = true;
    const alias = m[1] || "t";
    let namespaces;
    if (m[2] !== undefined) {
      namespaces = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    } else if (m[3] !== undefined) {
      namespaces = [m[3]];
    } else {
      namespaces = [DEFAULT_NS];
    }
    fnNamespaces.set(alias, namespaces);
    if (alias === "t") defaultHookSeen = true;
  }
  if (!defaultHookSeen && !fnNamespaces.has("t"))
    fnNamespaces.set("t", [DEFAULT_NS]);

  // makeTDynamic(t) only relaxes the key type and keeps t's namespaces.
  // Without this its keys read as unused.
  const wrapRe = /\b(?:const|let)\s+(\w+)\s*=\s*makeTDynamic\(\s*(\w+)\s*\)/g;
  while ((m = wrapRe.exec(text)) !== null) {
    const source = fnNamespaces.get(m[2]);
    if (source) fnNamespaces.set(m[1], source);
  }

  // 2. Find t()/tAlias() call sites with static string keys.
  const fnNames = [...fnNamespaces.keys()];
  if (fnNames.length === 0) return { calls, dynamic, unqualified };
  //    The pattern stops at the key; `callArguments` reads the rest, and the
  //    scan resumes inside the parentheses so a nested t() is found too.
  const callRe = new RegExp(
    `\\b(${fnNames.join("|")})\\(\\s*(\`[^\`]*\`|"([^"]{1,200})"|'([^']{1,200})')\\s*(,|\\))`,
    "g",
  );

  while ((m = callRe.exec(text)) !== null) {
    const fn = m[1];
    const rawKeyExpr = m[2];
    const opts =
      m[5] === "," ? (callArguments(text, callRe.lastIndex) ?? "") : "";
    const line = text.slice(0, m.index).split("\n").length;
    // Resume inside the call, so a nested t() in the arguments is scanned.
    callRe.lastIndex = m.index + fn.length + 1;

    if (rawKeyExpr.startsWith("`")) {
      dynamic.push({ line, raw: rawKeyExpr.slice(0, 60) });
      continue;
    }
    let key = m[3] ?? m[4];
    if (!key) continue;

    // Namespace resolution.
    let namespaces = fnNamespaces.get(fn) || [DEFAULT_NS];
    const nsOpt = opts.match(/\bns\s*:\s*"([^"]+)"/);
    let stated = false;
    if (nsOpt) {
      namespaces = [nsOpt[1]];
      stated = true;
    } else if (key.includes(":")) {
      const [prefix, rest] = key.split(/:(.+)/);
      if (knownNamespaces().has(prefix)) {
        namespaces = [prefix];
        key = rest;
        stated = true;
      }
    }

    if (!anyHookSeen && !stated) {
      unqualified.push({ line, key: m[3] ?? m[4], fn });
    }

    calls.push({
      ns: namespaces[0],
      fallbacks: namespaces.slice(1),
      key,
      line,
      hasCount: /\bcount\s*(:|\})/.test(opts),
      returnObjects: /\breturnObjects\s*:\s*true/.test(opts),
      // i18next reads a string second argument as a default value, not
      // interpolation, so placeholders stay unfilled. recordCall() decides.
      literalDefault: (() => {
        // The trailing comma is prettier's, not an argument.
        const rest = pastLiteral(opts);
        return rest !== null && rest.trim().replace(/,$/, "").trim() === "";
      })(),
    });
  }

  // 2b. `t(cond ? "a" : "b")`: two static keys, which the call regex misses.
  //     The condition excludes brackets but not quotes, so
  //     `groupBy === "location"` matches. The trailing comma is prettier's, on
  //     multi-line calls.
  const ternaryRe = new RegExp(
    `\\b(${fnNames.join("|")})\\(\\s*[^?()]{1,160}\\?\\s*"([^"]{1,200})"\\s*:\\s*"([^"]{1,200})"\\s*,?\\s*\\)`,
    "g",
  );
  while ((m = ternaryRe.exec(text)) !== null) {
    const fn = m[1];
    const line = text.slice(0, m.index).split("\n").length;
    const namespaces = fnNamespaces.get(fn) || [DEFAULT_NS];
    for (const branch of [m[2], m[3]]) {
      let key = branch;
      let ns = namespaces[0];
      let rest = namespaces.slice(1);
      if (key.includes(":")) {
        const [prefix, tail] = key.split(/:(.+)/);
        if (knownNamespaces().has(prefix)) {
          ns = prefix;
          key = tail;
          rest = [];
        }
      }
      calls.push({
        ns,
        fallbacks: rest,
        key,
        line,
        hasCount: false,
        returnObjects: false,
      });
    }
  }

  // 2c. `t(TABLE[expr])`: the keys are a constant map, usually in the same
  //     file. A table that is not found counts as dynamic.
  const tableRe = new RegExp(
    `\\b(${fnNames.join("|")})\\(\\s*([A-Z][A-Z0-9_]*)\\s*\\[`,
    "g",
  );
  while ((m = tableRe.exec(text)) !== null) {
    const fn = m[1];
    const table = m[2];
    const line = text.slice(0, m.index).split("\n").length;
    const args = callArguments(text, m.index + fn.length + 1) ?? "";
    const nsOpt = args.match(/\bns\s*:\s*"([^"]+)"/);

    const decl = new RegExp(
      `\\b(?:const|let)\\s+${table}\\b[^=]*=\\s*\\{`,
    ).exec(text);
    if (!decl) {
      dynamic.push({ line, raw: `${table}[…]` });
      continue;
    }
    const body = callArguments(text, decl.index + decl[0].length);
    if (body === null) {
      dynamic.push({ line, raw: `${table}[…]` });
      continue;
    }

    const valueRe = /:\s*"([^"\n]{1,200})"/g;
    let v;
    while ((v = valueRe.exec(body)) !== null) {
      let key = v[1];
      let ns = nsOpt ? nsOpt[1] : (fnNamespaces.get(fn) || [DEFAULT_NS])[0];
      let fallbacks = nsOpt
        ? []
        : (fnNamespaces.get(fn) || [DEFAULT_NS]).slice(1);
      if (key.includes(":")) {
        const [prefix, rest] = key.split(/:(.+)/);
        if (knownNamespaces().has(prefix)) {
          ns = prefix;
          key = rest;
          fallbacks = [];
        }
      }
      calls.push({
        ns,
        fallbacks,
        key,
        line,
        hasCount: false,
        returnObjects: false,
        literalDefault: false,
      });
    }
  }

  // 3. Key literals carried as data (label:/labelKey:/placeholder:/…). These
  //    never appear at a t() call site — a generic renderer translates them
  //    later — so they need their own pass, otherwise they read as orphans.
  const rel = relative(ROOT, file);
  const literalNs = KEY_LITERAL_NAMESPACES.find((e) => e.file === rel);
  //    Only object properties (`label: "…"`) and field assignments
  //    (`fieldDef.label = "…"`) count. A JSX attribute (`placeholder="…"`) is
  //    literal text shown to the user, not a key to look up.
  const props = KEY_LITERAL_PROPS.join("|");
  const literalRe = new RegExp(
    `(?:\\b(?:${props}):|\\.(?:${props})\\s+=)\\s*"([^"\\n]{1,120})"`,
    "g",
  );
  while ((m = literalRe.exec(text)) !== null) {
    let key = m[1];
    if (!looksLikeI18nKey(key)) continue;

    let namespaces;
    if (key.includes(":")) {
      const [prefix, rest] = key.split(/:(.+)/);
      if (!knownNamespaces().has(prefix)) continue;
      namespaces = [prefix];
      key = rest;
    } else if (literalNs) {
      namespaces = literalNs.namespaces;
    } else if (anyHookSeen) {
      namespaces = fnNamespaces.get("t");
    } else {
      // No namespace: guessing would invent violations.
      continue;
    }

    calls.push({
      ns: namespaces[0],
      fallbacks: namespaces.slice(1),
      key,
      line: text.slice(0, m.index).split("\n").length,
      hasCount: false,
      returnObjects: false,
    });
  }

  return { calls, dynamic, unqualified };
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
      if (SKIP_PATH_PARTS.some((p) => full.includes(p))) continue;
      out.push(full);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

loadCatalogs();
const backendKeys = loadBackendKeys();

const violations = []; // {file, line, ns, key, missingIn[]}
const parityFindings = []; // {ns, key, lang, kind, file} — catalogue against en
const pluralWarnings = []; // {file, line, ns, key, present[]}
/** Languages with catalogues or a declaration but no REQUIRED_PLURAL_FORMS
 *  entry; the sweep cannot measure them, so the gate fails. */
const pluralLanguageFindings = []; // {file, lang}
const unqualifiedCalls = []; // {file, line, key} — namespace left to a guess
const placeholderDefaults = []; // {file, line, ns, key} — {{…}} with nothing to fill it

/**
 * Keys whose placeholder the receiving component fills, not the t() call. Each
 * entry names who fills it.
 */
const PLACEHOLDER_FILLED_DOWNSTREAM = new Map([
  [
    "approvals:workflows.useCustomRole",
    "SearchableCombobox substitutes {{query}} with the typed text",
  ],
]);
const dynamicKeys = [];
const usedKeys = new Set(); // "ns:key" resolved from static t() calls
/** ns -> [keys] consumed via t(key, { returnObjects: true }) — the call
 * resolves the whole subtree, so every leaf under it counts as used. */
const returnObjectsKeys = new Map();
let scannedCalls = 0;

for (const file of SOURCE_ROOTS.flatMap((root) => walk(root))) {
  const rel = relative(ROOT, file);
  const { calls, dynamic, unqualified } = scanFile(file);
  dynamicKeys.push(...dynamic.map((d) => ({ file: rel, ...d })));
  unqualifiedCalls.push(...unqualified.map((u) => ({ file: rel, ...u })));

  // Module manifests declare nav and page-header keys as literals, consumed
  // by the shell, never at a t() call.
  if (/^src\/modules\/[^/]+\/module\.ts$/.test(rel)) {
    const manifestRe = /\b\w*[Kk]ey\s*:\s*"([A-Za-z0-9_]+):([A-Za-z0-9_.]+)"/g;
    const text = stripComments(readFileSync(file, "utf8"));
    let mm;
    while ((mm = manifestRe.exec(text)) !== null) {
      usedKeys.add(`${mm[1]}:${mm[2]}`);
    }
  }

  for (const call of calls) {
    scannedCalls++;
    recordCall(rel, call);
  }
}

// Backend module manifests declare frontend keys for the module settings form
// and the RBAC matrix — real references the frontend scanner cannot see.
for (const declared of backendKeys) {
  const [ns, key] = declared.split(/:(.+)/);
  recordCall(relative(ROOT, BACKEND_KEYS_PATH), {
    ns,
    fallbacks: [],
    key,
    line: 0,
    hasCount: false,
    returnObjects: false,
  });
}

/** Mark one reference as used and check that every language can serve it. */
function recordCall(rel, call) {
  usedKeys.add(`${call.ns}:${call.key}`);
  // A key may live only in a fallback namespace of useTranslation([...]):
  // mark it used there, or --unused deletes it.
  for (const fb of call.fallbacks) usedKeys.add(`${fb}:${call.key}`);
  if (call.returnObjects) {
    if (!returnObjectsKeys.has(call.ns)) returnObjectsKeys.set(call.ns, []);
    returnObjectsKeys.get(call.ns).push(call.key);
  }
  // A bare key resolves only against the FIRST namespace of
  // useTranslation([...]): `fallbackNS` is not configured.
  // A literal as the only other argument is a default value, so a `{{name}}` in
  // the catalogue value is never filled and shows verbatim.
  const englishValue = catalogValues.get(call.ns)?.get("en")?.get(call.key);
  if (
    call.literalDefault &&
    englishValue &&
    /\{\{/.test(englishValue) &&
    !PLACEHOLDER_FILLED_DOWNSTREAM.has(`${call.ns}:${call.key}`)
  ) {
    placeholderDefaults.push({
      file: rel,
      line: call.line,
      ns: call.ns,
      key: call.key,
      value: englishValue,
    });
  }

  const missingIn = LANGUAGES.filter(
    (lang) => !catalogHas(call.ns, lang, call.key),
  );
  if (missingIn.length > 0) {
    violations.push({
      file: rel,
      line: call.line,
      ns: call.ns,
      key: call.key,
      missingIn,
    });
  } else if (call.hasCount) {
    // PL needs at least `_one` and `_few`; a plain string has no forms at all.
    const forms = pluralFormsPresent(call.ns, "pl", call.key);
    if (!(forms.includes("one") && forms.includes("few"))) {
      pluralWarnings.push({
        file: rel,
        line: call.line,
        lang: "pl",
        ns: call.ns,
        key: call.key,
        missing: ["_one", "_few", "_many", "_other"]
          .filter((suffix) => !forms.includes(suffix.slice(1)))
          .join(","),
      });
    }
  }
}

/**
 * CLDR forms a language must carry for a `{{count}}` value; the bare key stays
 * only as the fallback for callers without `count`.
 */
const REQUIRED_PLURAL_FORMS = {
  en: ["_one", "_other"],
  de: ["_one", "_other"],
  fr: ["_one", "_other"],
  es: ["_one", "_other"],
  pt: ["_one", "_other"],
  pl: ["_one", "_few", "_many", "_other"],
  ru: ["_one", "_few", "_many", "_other"],
};

/**
 * Every `{{count}}` leaf in every catalog and language. The call-site check
 * above covers only Polish and static t() calls.
 */
function sweepCatalogPlurals() {
  for (const [ns, byLang] of catalogValues) {
    for (const [lang, values] of byLang) {
      const required = REQUIRED_PLURAL_FORMS[lang];
      if (!required) continue;
      const present = catalogs.get(ns)?.get(lang) ?? new Set();

      for (const [key, value] of values) {
        if (!value.includes("{{count}}")) continue;
        if (PLURAL_SUFFIXES.some((suffix) => key.endsWith(suffix))) continue;

        // "1 line(s)" is a hand-spelled plural, seen whenever `count` is
        // forgotten.
        const shorthand = /\([a-z]{1,2}\)/i.test(value);
        const missing = required.filter((suffix) => !present.has(key + suffix));
        if (missing.length === 0 && !shorthand) continue;

        pluralWarnings.push({
          file: catalogFiles.get(`${ns}|${lang}`) ?? `${lang}/${ns}.json`,
          line: 0,
          lang,
          ns,
          key,
          missing: missing.length
            ? missing.join(",")
            : `variants instead of "(s)"`,
        });
      }
    }
  }
}

sweepCatalogPlurals();

/**
 * A family with only some of its language's forms. The sweep above reads bare
 * `{{count}}` keys, not families stored only as forms; for a missing
 * `_few`/`_many` i18next takes the bare key, then English. A single suffixed
 * leaf is not a family.
 */
function sweepPluralFamilyForms() {
  for (const [ns, byLang] of catalogs) {
    for (const [lang, keys] of byLang) {
      const required = REQUIRED_PLURAL_FORMS[lang];
      if (!required) continue;
      const formsByBase = new Map();
      for (const key of keys) {
        for (const suffix of PLURAL_SUFFIXES) {
          if (!key.endsWith(suffix)) continue;
          const base = key.slice(0, -suffix.length);
          if (!formsByBase.has(base)) formsByBase.set(base, new Set());
          formsByBase.get(base).add(suffix);
          break;
        }
      }
      for (const [base, forms] of formsByBase) {
        if (forms.size < 2) continue;
        const missing = required.filter((suffix) => !forms.has(suffix));
        if (missing.length === 0) continue;
        pluralWarnings.push({
          file: catalogFiles.get(`${ns}|${lang}`) ?? `${lang}/${ns}.json`,
          line: 0,
          lang,
          ns,
          key: base,
          missing: missing.join(","),
        });
      }
    }
  }
}

/**
 * A language missing from REQUIRED_PLURAL_FORMS would skip
 * `sweepPluralFamilyForms` silently. Deliberately not baselined.
 */
function sweepPluralLanguages() {
  const named = new Set(Object.keys(REQUIRED_PLURAL_FORMS));
  const found = new Map(); // lang -> the file that introduced it
  for (const language of DECLARED_LANGUAGES) {
    if (!found.has(language.code)) {
      found.set(language.code, "src/i18n/languages.ts");
    }
  }
  for (const [ns, byLang] of catalogs) {
    for (const lang of byLang.keys()) {
      if (!found.has(lang)) {
        found.set(
          lang,
          catalogFiles.get(`${ns}|${lang}`) ?? `${lang}/${ns}.json`,
        );
      }
    }
  }
  for (const [lang, file] of [...found].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (named.has(lang)) continue;
    pluralLanguageFindings.push({ file, lang });
  }
}

sweepPluralFamilyForms();
sweepPluralLanguages();

// The names a sentence fills in: `{{name}}`, `{{- name}}`, `{{name, format}}`.
const PLACEHOLDER_NAME = /\{\{-?\s*([^},\s]+)[^}]*\}\}/g;

/** Plural base -> the names filled in by any of its forms. */
function placeholdersByBase(values, baseOf) {
  const out = new Map();
  for (const [key, value] of values ?? []) {
    const base = baseOf(key);
    const names = out.get(base) ?? new Set();
    for (const [, name] of String(value).matchAll(PLACEHOLDER_NAME))
      names.add(name);
    out.set(base, names);
  }
  return out;
}

/**
 * Every English key exists in every maintained language, which also covers
 * keys reached dynamically or not named by any code yet. Plurals compare by
 * family. A key without English is reported too, except a plural form whose
 * base English holds. A translation fills in the names English does: a dropped
 * one loses the value, an unknown one renders raw.
 */
function sweepCatalogParity() {
  const familiesByNs = collectPluralFamilies();
  for (const [ns, byLang] of catalogs) {
    const enKeys = byLang.get("en");
    if (!enKeys) continue;
    const families = familiesByNs.get(ns) ?? new Map();
    const baseOf = (key) => collapseToPluralBase(families, key);
    const enBases = new Set([...enKeys].map(baseOf));
    const source = placeholdersByBase(catalogValues.get(ns)?.get("en"), baseOf);

    for (const lang of LANGUAGES) {
      if (lang === "en") continue;
      const file = `${lang}/${ns}.json`;
      const keys = byLang.get(lang);
      if (!keys) {
        parityFindings.push({ ns, key: "", lang, kind: "catalogue", file });
        continue;
      }
      const bases = new Set([...keys].map(baseOf));
      for (const base of enBases) {
        if (!bases.has(base))
          parityFindings.push({ ns, key: base, lang, kind: "missing", file });
      }
      for (const base of bases) {
        if (!enBases.has(base))
          parityFindings.push({ ns, key: base, lang, kind: "extra", file });
      }
      const own = placeholdersByBase(catalogValues.get(ns)?.get(lang), baseOf);
      for (const [base, names] of source) {
        const filled = own.get(base);
        if (!filled) continue;
        const lost = [...names].filter((name) => !filled.has(name));
        const unknown = [...filled].filter((name) => !names.has(name));
        if (lost.length === 0 && unknown.length === 0) continue;
        const kind = "placeholder";
        parityFindings.push({ ns, key: base, lang, kind, file, lost, unknown });
      }
    }
  }
  parityFindings.sort((a, b) =>
    `${a.ns}:${a.key}:${a.lang}`.localeCompare(`${b.ns}:${b.key}:${b.lang}`),
  );
}

sweepCatalogParity();

/**
 * A count-like `{{name}}` followed by a word: i18next inflects only on
 * `count`, so the word cannot agree. `number` and `qty` are left out as they
 * are usually a document number or carry a unit.
 */
const COUNT_LIKE_BEFORE_WORD = new RegExp(
  "\\{\\{\\s*(" +
    [
      "count",
      "done",
      "errors",
      "failed",
      "succeeded",
      "skipped",
      "created",
      "updated",
      "copied",
      "imported",
    ].join("|") +
    ")\\s*\\}\\}\\s+\\p{L}",
  "gu",
);

function sweepCountLikeInterpolations() {
  for (const [ns, byLang] of catalogValues) {
    for (const [lang, values] of byLang) {
      if (!REQUIRED_PLURAL_FORMS[lang]) continue;
      for (const [key, value] of values) {
        const found = [...value.matchAll(COUNT_LIKE_BEFORE_WORD)].map(
          (m) => m[1],
        );
        if (found.length === 0) continue;
        const inert = found.filter((name) => name !== "count");
        if (inert.length === 0 && found.length < 2) continue;

        pluralWarnings.push({
          file: `${lang}/${ns}.json`,
          line: 0,
          lang,
          ns,
          key,
          missing:
            found.length > 1
              ? `two numbers in one sentence (${found.join(", ")}) — split them into separate keys`
              : `number "${found[0]}" does not inflect the word after it — name it count`,
        });
      }
    }
  }
}

sweepCountLikeInterpolations();

// One finding per key and language, whichever mechanism raised it first.
{
  const seen = new Set();
  for (let i = pluralWarnings.length - 1; i >= 0; i--) {
    const w = pluralWarnings[i];
    const id = `${w.lang}:${w.ns}:${w.key}`;
    if (seen.has(id)) pluralWarnings.splice(i, 1);
    else seen.add(id);
  }
  pluralWarnings.sort((a, b) =>
    `${a.ns}:${a.key}:${a.lang}`.localeCompare(`${b.ns}:${b.key}:${b.lang}`),
  );
}

// ---------------------------------------------------------------------------
// A Polish key naming a unit the English source does not
// ---------------------------------------------------------------------------
//
// The unit arrives with the row's data ({{uom}}), so a translation that names
// one can contradict it. Only Polish is checked, and only "szt" / "sztuk-"
// (a bare `\bszt\w*` would match "sztuczny"); English "piece/unit/pcs/each"
// licenses the noun. Widening it needs its own measurements.
const PL_UNIT_NOUN = /\bszt\.?(?=\s|$)|\bsztuk\w*/iu;
const EN_UNIT_WORD = /\b(?:piece|pieces|unit|units|pcs|pc|each)\b/iu;

const unitNounFindings = []; // {ns, key}

function sweepUnitNounFidelity() {
  for (const [ns, byLang] of catalogValues) {
    const en = byLang.get("en");
    const pl = byLang.get("pl");
    if (!en || !pl) continue;
    for (const [key, value] of pl) {
      if (!PL_UNIT_NOUN.test(value)) continue;
      const source = en.get(key);
      if (source === undefined || EN_UNIT_WORD.test(source)) continue;
      unitNounFindings.push({ ns, key });
    }
  }
  unitNounFindings.sort((a, b) =>
    `${a.ns}:${a.key}`.localeCompare(`${b.ns}:${b.key}`),
  );
}

sweepUnitNounFidelity();

// ---------------------------------------------------------------------------
// A name left in English: the pair, not the value
// ---------------------------------------------------------------------------
//
// An untranslated screen title passes every check above. The finding is a pl
// value identical to English while the sibling catalogs differ. Only names are
// checked: Polish borrows field labels (Model, VAT, Email) as they are.
// ---------------------------------------------------------------------------
// Three dots where the catalogue has one character
// ---------------------------------------------------------------------------
//
// Use U+2026: three periods wrap and truncate as three, and some screen
// readers read them out. Catalogues only; a `...` in code is a spread or an
// example (UI_GUIDELINES.md §14.5).
const THREE_DOTS = /\.\.\./;

function sweepThreeDots() {
  const findings = []; // {ns, lang, key, value}
  for (const [ns, byLang] of catalogValues) {
    for (const [lang, values] of byLang) {
      for (const [key, value] of values) {
        if (THREE_DOTS.test(value)) findings.push({ ns, lang, key, value });
      }
    }
  }
  return findings;
}

const threeDots = sweepThreeDots();

const TITLE_SUFFIXES = ["title", "subtitle", "heading"];
// The maintained languages other than the two a title is written in first.
const SIBLING_LANGS = LANGUAGES.filter((l) => l !== "en" && l !== "pl");

// `summary_title` and `modalTitle` name a heading too. The suffix must start a
// word (after `_` or a camelCase hump), so `subtitle` and `untitled` do not.
const TITLE_KEY_SUFFIX = new RegExp(
  `(^|_)(${TITLE_SUFFIXES.join("|")})$|[a-z](${TITLE_SUFFIXES.map(
    (s) => s[0].toUpperCase() + s.slice(1),
  ).join("|")})$`,
);

// i18next plural forms hang a category on the key (`title_one`, `summary_title_other`);
// the heading is still the word before it.
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

function sweepUntranslatedTitles() {
  const findings = []; // {ns, key, value, siblings}
  for (const [ns, byLang] of catalogs) {
    const enKeys = byLang.get("en");
    if (!enKeys) continue;
    for (const key of enKeys) {
      if (
        !TITLE_KEY_SUFFIX.test(
          (key.split(".").pop() ?? "").replace(PLURAL_SUFFIX, ""),
        )
      )
        continue;
      const value = catalogValues.get(ns)?.get("en")?.get(key);
      const pl = catalogValues.get(ns)?.get("pl")?.get(key);
      if (typeof value !== "string" || typeof pl !== "string") continue;
      if (!value.trim() || pl.trim() !== value.trim()) continue;
      const siblings = {};
      let translated = 0;
      let complete = true;
      for (const lang of SIBLING_LANGS) {
        const other = catalogValues.get(ns)?.get(lang)?.get(key);
        if (typeof other !== "string") {
          complete = false;
          break;
        }
        siblings[lang] = other;
        if (other.trim() !== value.trim()) translated += 1;
      }
      if (!complete || translated !== SIBLING_LANGS.length) continue;
      findings.push({ ns, key, value, siblings });
    }
  }
  findings.sort((a, b) => `${a.ns}:${a.key}`.localeCompare(`${b.ns}:${b.key}`));
  return findings;
}

const untranslatedTitles = sweepUntranslatedTitles();

// ---------------------------------------------------------------------------
// Plural families: what a change did to the sisters
// ---------------------------------------------------------------------------
//
// Forms can all exist and still disagree, e.g. `_one`/`_other` rewritten but
// `_few`/`_many` left. The reference is a committed hash of every form
// (scripts/i18n-plural-snapshot.json), refreshed only by
// --write-plural-snapshot, so refreshing the keys baseline cannot absolve it.
// A family with some forms moved and others not is a finding.

function formHashes(forms) {
  const out = {};
  for (const [form, value] of [...forms.entries()].sort()) {
    out[form] = createHash("sha256")
      .update(String(value))
      .digest("hex")
      .slice(0, 12);
  }
  return out;
}

/** ns -> lang -> Map(base -> Map(form -> value)), families only (>=2 forms). */
function collectPerLanguageFamilies() {
  const out = new Map();
  for (const [ns, byLang] of catalogs) {
    const nsOut = new Map();
    for (const [lang, keys] of byLang) {
      const formsByBase = new Map();
      for (const key of keys) {
        for (const s of PLURAL_SUFFIXES) {
          if (key.endsWith(s)) {
            const base = key.slice(0, -s.length);
            if (!formsByBase.has(base)) formsByBase.set(base, new Map());
            formsByBase
              .get(base)
              .set(
                s.slice(1),
                catalogValues.get(ns)?.get(lang)?.get(key) ?? "",
              );
            break;
          }
        }
      }
      for (const [base, forms] of formsByBase) {
        if (forms.size < 2) formsByBase.delete(base);
      }
      if (formsByBase.size > 0) nsOut.set(lang, formsByBase);
    }
    if (nsOut.size > 0) out.set(ns, nsOut);
  }
  return out;
}

/** The snapshot shape: "ns|lang|base" -> { form: hash }, sorted for a stable diff. */
function snapshotFor(perLangFamilies) {
  const out = {};
  const ids = [];
  for (const [ns, byLang] of perLangFamilies) {
    for (const [lang, formsByBase] of byLang) {
      for (const [base, forms] of formsByBase) {
        ids.push([`${ns}|${lang}|${base}`, forms]);
      }
    }
  }
  ids.sort(([a], [b]) => a.localeCompare(b));
  for (const [id, forms] of ids) out[id] = formHashes(forms);
  return out;
}

function loadPluralSnapshot() {
  if (!existsSync(PLURAL_SNAPSHOT_PATH)) return null;
  return JSON.parse(readFileSync(PLURAL_SNAPSHOT_PATH, "utf8"));
}

/**
 * Families where some forms moved since the snapshot and others did not. A
 * dropped or added form neither accuses nor pardons.
 */
function siblingFindings(perLangFamilies, snapshot) {
  const findings = []; // {ns, lang, base, changed, kept}
  for (const [ns, byLang] of perLangFamilies) {
    for (const [lang, formsByBase] of byLang) {
      for (const [base, forms] of formsByBase) {
        const snap = snapshot[`${ns}|${lang}|${base}`];
        if (!snap) continue;
        const now = formHashes(forms);
        const changed = [];
        const kept = [];
        for (const [form, hash] of Object.entries(now)) {
          if (snap[form] === undefined) continue;
          if (snap[form] === hash) kept.push(form);
          else changed.push(form);
        }
        if (changed.length > 0 && kept.length > 0) {
          findings.push({ ns, lang, base, changed, kept });
        }
      }
    }
  }
  findings.sort((a, b) =>
    `${a.ns}|${a.lang}|${a.base}`.localeCompare(`${b.ns}|${b.lang}|${b.base}`),
  );
  return findings;
}

const perLangFamilies = collectPerLanguageFamilies();
const pluralSnapshot = loadPluralSnapshot();
const siblings = pluralSnapshot
  ? siblingFindings(perLangFamilies, pluralSnapshot)
  : [];
if (!pluralSnapshot && !process.argv.includes("--quiet")) {
  console.log(
    "check-i18n-keys: no plural snapshot — run --write-plural-snapshot to start watching what a change does to a family's sisters",
  );
}

/**
 * Report only: families whose forms share no stem within one language. A stem
 * is four letters after folding diacritics, so suppletion (rok → lata) is
 * reported too.
 */
const stemOf = (word) =>
  word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().slice(0, 4);

function familyStems(forms) {
  const byForm = new Map();
  for (const [form, value] of forms) {
    // "{{count}}" is common to every form and would glue unrelated words
    // into one family.
    const text = String(value).replace(/\{\{[^}]*\}\}/g, " ");
    const stems = new Set(
      [...text.matchAll(/\p{L}{3,}/gu)].map((m) => stemOf(m[0])),
    );
    if (stems.size > 0) byForm.set(form, stems);
  }
  return byForm;
}

function driftFindings(perLangFamilies, lang) {
  const findings = []; // {ns, base, groups}
  for (const [ns, byLang] of perLangFamilies) {
    const formsByBase = byLang.get(lang);
    if (!formsByBase) continue;
    for (const [base, forms] of formsByBase) {
      const byForm = familyStems(forms);
      if (byForm.size < 2) continue;
      // Connected components over shared stems.
      const groups = [];
      for (const [form, stems] of byForm) {
        const touching = groups.filter((g) =>
          g.stems.some((s) => stems.has(s)),
        );
        if (touching.length === 0) {
          groups.push({ forms: [form], stems: [...stems] });
          continue;
        }
        const first = touching[0];
        first.forms.push(form);
        for (const g of touching.slice(1)) {
          first.forms.push(...g.forms);
          first.stems.push(...g.stems);
          groups.splice(groups.indexOf(g), 1);
        }
        for (const s of stems)
          if (!first.stems.includes(s)) first.stems.push(s);
      }
      if (groups.length > 1) {
        findings.push({
          ns,
          base,
          groups: groups.map((g) => g.forms.sort().join("/")),
        });
      }
    }
  }
  findings.sort((a, b) =>
    `${a.ns}:${a.base}`.localeCompare(`${b.ns}:${b.base}`),
  );
  return findings;
}

const drifts = driftFindings(perLangFamilies, "pl");

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const quiet = args.includes("--quiet");
const useBaseline = args.includes("--baseline");
const writeBaseline = args.includes("--write-baseline");
const unusedMode = args.includes("--unused");
const pluralReportMode = args.includes("--plural-report");

const violationId = (v) => `${v.ns}:${v.key}`;
const pluralId = (w) => `${w.lang}:${w.ns}:${w.key}`;
const unqualifiedId = (u) => `${u.file}:${u.key}`;

// Orphan keys, only in --unused mode or when writing the baseline. Leaf keys
// only: a leaf is used when it or its plural base is referenced, so dead
// families are listed form by form.
let orphans = []; // {ns, key}
if (unusedMode || writeBaseline) {
  const familiesByNs = collectPluralFamilies();
  for (const [ns, byLang] of catalogs) {
    const nodes = nodeKeys.get(ns) ?? new Set();
    const roKeys = returnObjectsKeys.get(ns) ?? [];
    const families = familiesByNs.get(ns) ?? new Map();
    const leafKeys = new Set();
    for (const keys of byLang.values()) {
      for (const key of keys) if (!nodes.has(key)) leafKeys.add(key);
    }
    const roConsumed = (k) =>
      roKeys.some((rk) => k === rk || k.startsWith(`${rk}.`));
    for (const key of leafKeys) {
      const base = collapseToPluralBase(families, key);
      if (
        usedKeys.has(`${ns}:${key}`) ||
        usedKeys.has(`${ns}:${base}`) ||
        isDynamicallyConsumed(ns, key) ||
        isDynamicallyConsumed(ns, base) ||
        roConsumed(key) ||
        roConsumed(base)
      )
        continue;
      orphans.push({ ns, key });
    }
  }
  orphans.sort((a, b) => `${a.ns}:${a.key}`.localeCompare(`${b.ns}:${b.key}`));
}

const baselineData =
  useBaseline && existsSync(BASELINE_PATH)
    ? JSON.parse(readFileSync(BASELINE_PATH, "utf8"))
    : { violations: [], unused: [], unqualified: [] };

// Separate doors: refreshing the keys baseline must not also absolve a
// plural-family drift.
const writePluralSnapshot = args.includes("--write-plural-snapshot");

if (writeBaseline || writePluralSnapshot) {
  let snapshotSummary = "";
  if (writePluralSnapshot) {
    const snapshot = snapshotFor(perLangFamilies);
    if (pluralSnapshot) {
      const drift = siblingFindings(perLangFamilies, pluralSnapshot);
      for (const f of drift) {
        console.error(
          `SIBLINGS ${f.ns}:${f.base}  (${f.lang})  forms ${f.changed.join(",")} changed, ` +
            `${f.kept.join(",")} kept the old wording — the snapshot now takes the new state ` +
            `as the reference; say in the commit why the sisters stay as they are`,
        );
      }
    }
    writeFileSync(
      PLURAL_SNAPSHOT_PATH,
      `${JSON.stringify(snapshot, null, 2)}\n`,
    );
    snapshotSummary = `; plural snapshot: ${Object.keys(snapshot).length} family entries → ${relative(process.cwd(), PLURAL_SNAPSHOT_PATH)}`;
  }
  if (writeBaseline) {
    const ids = [...new Set(violations.map(violationId))].sort();
    const unusedIds = orphans.map((o) => `${o.ns}:${o.key}`);
    const pluralIds = [...new Set(pluralWarnings.map(pluralId))].sort();
    const unqualifiedIds = [
      ...new Set(unqualifiedCalls.map(unqualifiedId)),
    ].sort();
    const unitNounIds = unitNounFindings.map(violationId);
    writeFileSync(
      BASELINE_PATH,
      JSON.stringify(
        {
          violations: ids,
          plural: pluralIds,
          unused: unusedIds,
          unqualified: unqualifiedIds,
          unitNoun: unitNounIds,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      `baseline written: ${ids.length} violation(s) + ${pluralIds.length} plural gap(s) + ${unusedIds.length} unused key(s) + ${unqualifiedIds.length} unqualified call(s) + ${unitNounIds.length} unit-noun finding(s) → ${relative(process.cwd(), BASELINE_PATH)}` +
        snapshotSummary,
    );
  } else {
    console.log(
      `plural snapshot written${snapshotSummary.replace("; plural snapshot:", ":")}`,
    );
  }
  process.exit(0);
}

/**
 * --plural-report: how many Polish families carry two vocabularies. Never a
 * gate.
 */
if (pluralReportMode) {
  for (const d of drifts) {
    console.log(
      `PLURAL-DRIFT ${d.ns}:${d.base}  (pl)  ${d.groups.join(" | ")}`,
    );
  }
  console.log(
    `\nplural-drift: ${drifts.length} Polish plural famil${drifts.length === 1 ? "y" : "ies"} split into groups sharing no word stem ` +
      `(suppletion like rok→lata is a known false positive — read the hits, don't bulk-fix them)`,
  );
  process.exit(0);
}

let effectiveViolations = violations;
let grandfathered = 0;
if (useBaseline) {
  const baseline = new Set(baselineData.violations ?? []);
  grandfathered = violations.filter((v) => baseline.has(violationId(v))).length;
  effectiveViolations = violations.filter((v) => !baseline.has(violationId(v)));
}

// Older findings of this class sit in the baseline; the rule blocks new ones.
const baselinePlural = new Set(baselineData.plural ?? []);
const grandfatheredPlural = pluralWarnings.filter((w) =>
  baselinePlural.has(pluralId(w)),
).length;
const effectivePlurals = useBaseline
  ? pluralWarnings.filter((w) => !baselinePlural.has(pluralId(w)))
  : pluralWarnings;

const baselineUnqualified = new Set(baselineData.unqualified ?? []);
const grandfatheredUnqualified = unqualifiedCalls.filter((u) =>
  baselineUnqualified.has(unqualifiedId(u)),
).length;
const effectiveUnqualified = useBaseline
  ? unqualifiedCalls.filter((u) => !baselineUnqualified.has(unqualifiedId(u)))
  : unqualifiedCalls;

const baselineUnused = new Set(baselineData.unused ?? []);
const grandfatheredUnused = orphans.filter((o) =>
  baselineUnused.has(`${o.ns}:${o.key}`),
).length;
const effectiveOrphans = unusedMode
  ? orphans.filter((o) => !baselineUnused.has(`${o.ns}:${o.key}`))
  : [];

const baselineUnitNoun = new Set(baselineData.unitNoun ?? []);
const grandfatheredUnitNoun = unitNounFindings.filter((f) =>
  baselineUnitNoun.has(violationId(f)),
).length;
const effectiveUnitNouns = useBaseline
  ? unitNounFindings.filter((f) => !baselineUnitNoun.has(violationId(f)))
  : unitNounFindings;

if (!quiet) {
  for (const v of effectiveViolations) {
    console.error(
      `MISSING ${v.ns}:${v.key}  (${v.file}:${v.line})  missing in ${v.missingIn.join(",")}`,
    );
  }
  for (const w of effectivePlurals) {
    console.error(
      `PLURAL ${w.ns}:${w.key}  (${w.file})  ${w.lang} missing: ${w.missing}`,
    );
  }
  for (const f of pluralLanguageFindings) {
    console.error(
      `PLURAL-LANGUAGE ${f.lang}  (${f.file})  not named in REQUIRED_PLURAL_FORMS — ` +
        `add the CLDR forms its counts use (_one/_other, plus _few/_many where the language has them)`,
    );
  }
  for (const f of siblings) {
    console.error(
      `SIBLINGS ${f.ns}:${f.base}  (${f.lang})  forms ${f.changed.join(",")} changed, ` +
        `${f.kept.join(",")} kept the old wording`,
    );
  }
  for (const u of effectiveUnqualified) {
    console.error(
      `UNQUALIFIED ${u.key}  (${u.file}:${u.line})  — this file receives its ` +
        `t(); name the namespace ("ns:key" or { ns: "ns" })`,
    );
  }
  for (const p of placeholderDefaults) {
    console.error(
      `PLACEHOLDER ${p.ns}:${p.key}  (${p.file}:${p.line})  "${p.value}" — ` +
        `the second argument to t() is a default value, not an interpolation`,
    );
  }
  for (const t of untranslatedTitles) {
    console.error(
      `UNTRANSLATED ${t.ns}:${t.key}  (pl)  "${t.value}" — the same string as ` +
        `in en, while ${SIBLING_LANGS.map((l) => `${l}:"${t.siblings[l]}"`).join(", ")}`,
    );
  }
  for (const f of threeDots) {
    console.error(
      `ELLIPSIS ${f.lang}/${f.ns}.json  ${f.key}  "${f.value}" — three dots instead of …`,
    );
  }
  for (const o of effectiveOrphans) {
    console.error(`UNUSED ${o.ns}:${o.key}`);
  }
  for (const f of effectiveUnitNouns) {
    console.error(
      `UNIT-NOUN ${f.ns}:${f.key}  (pl)  — the pl string names a unit ` +
        `the English source does not; the unit comes from the item's data, not the catalogue`,
    );
  }
  for (const p of parityFindings) {
    if (p.kind === "catalogue") {
      console.error(
        `PARITY ${p.ns}  (${p.file})  no ${p.lang} catalogue — every maintained language carries one`,
      );
    } else if (p.kind === "placeholder") {
      const braced = (names) => names.map((name) => `{{${name}}}`).join(", ");
      const faults = [
        p.lost.length ? `drops ${braced(p.lost)}` : "",
        p.unknown.length ? `adds ${braced(p.unknown)}` : "",
      ].filter(Boolean);
      console.error(
        `PARITY ${p.ns}:${p.key}  (${p.file})  ${faults.join(" and ")} — fill in the names en does`,
      );
    } else if (p.kind === "extra") {
      console.error(
        `PARITY ${p.ns}:${p.key}  (${p.file})  not in en — remove it or add it to every catalogue`,
      );
    } else {
      console.error(
        `PARITY ${p.ns}:${p.key}  (${p.file})  missing from ${p.lang} — add the key to every language in the same change`,
      );
    }
  }
}

console.log(
  `\ncheck-i18n-keys: ${scannedCalls} t() calls | ` +
    `${violations.length} missing keys${useBaseline ? ` (${grandfathered} in baseline)` : ""} | ` +
    `${pluralWarnings.length} missing plural forms${useBaseline ? ` (${grandfatheredPlural} in baseline)` : ""} | ` +
    `${pluralLanguageFindings.length} languages without a plural requirement | ` +
    `${siblings.length} families with a partial form change | ` +
    `${untranslatedTitles.length} screen names left in English | ` +
    `${threeDots.length} strings with "..." instead of "…" | ` +
    `${dynamicKeys.length} dynamic keys (skipped) | ` +
    `${unqualifiedCalls.length} calls without a namespace${useBaseline ? ` (${grandfatheredUnqualified} in baseline)` : ""} | ` +
    `${orphans.length} orphaned keys${unusedMode ? ` (${grandfatheredUnused} in baseline)` : ""} | ` +
    `${unitNounFindings.length} pl unit nouns without a source${useBaseline ? ` (${grandfatheredUnitNoun} in baseline)` : ""} | ` +
    `${parityFindings.length} catalogue parity findings`,
);

if (effectiveViolations.length > 0) {
  console.error(
    `\n✗ ${effectiveViolations.length} new violations — add the keys to the catalogues (×6 languages) or fix the t() call.`,
  );
  process.exit(1);
}
if (pluralLanguageFindings.length > 0) {
  console.error(
    `\n✗ ${pluralLanguageFindings.length} language(s) have no entry in REQUIRED_PLURAL_FORMS — ` +
      `name the CLDR forms each count uses, otherwise its plural families are never measured.`,
  );
  process.exit(1);
}
if (effectivePlurals.length > 0) {
  console.error(
    `\n✗ ${effectivePlurals.length} new keys with {{count}} and no plural forms — add the CLDR variants (_one/_other, and _few/_many for pl and ru).`,
  );
  process.exit(1);
}
if (siblings.length > 0) {
  console.error(
    `\n✗ ${siblings.length} plural families changed some of their forms while the sisters kept the old wording — ` +
      `a sentence whose meaning changes changes across the whole family: add the remaining forms to the new wording ` +
      `(or refresh the snapshot with --write-plural-snapshot and say in the commit why the sisters stay).`,
  );
  process.exit(1);
}
if (effectiveUnitNouns.length > 0) {
  console.error(
    `\n✗ ${effectiveUnitNouns.length} pl keys name a unit the English source does not — ` +
      `the unit comes from the item's data ({{uom}}), not the catalogue: drop "sztuk/szt." from the translation ` +
      `or ask the source (en) for it if the sentence really needs it.`,
  );
  process.exit(1);
}
if (parityFindings.length > 0) {
  console.error(
    `\n✗ ${parityFindings.length} catalogue parity findings — a key added to en is added to ` +
      `pl, de, fr, es and pt in the same change, a key no language reads is removed from all of them, ` +
      `and a translation fills in the same {{names}} as en.`,
  );
  process.exit(1);
}
if (effectiveUnqualified.length > 0) {
  console.error(
    `\n✗ ${effectiveUnqualified.length} t() calls in files that receive t() from outside — ` +
      `pass the namespace ("ns:key" or { ns: "ns" }), otherwise the key is looked up in a foreign namespace ` +
      `and silently falls back to defaultValue.`,
  );
  process.exit(1);
}
if (placeholderDefaults.length > 0) {
  console.error(
    `\n✗ ${placeholderDefaults.length} t() calls with a placeholder nothing can fill — ` +
      `pass an interpolation object (t("key", { name })), because the string in the second argument is a default value.`,
  );
  process.exit(1);
}
if (untranslatedTitles.length > 0) {
  console.error(
    `\n✗ ${untranslatedTitles.length} screen names still in English in the pl catalogue, ` +
      `while de/fr/es each have a word of their own there — translate the name (or, if it is a proper name, ` +
      `say in the commit why it stays).`,
  );
  process.exit(1);
}
if (threeDots.length > 0) {
  console.error(
    `\n✗ ${threeDots.length} strings in the catalogues use three dots — \`…\` is a single character, while three dots wrap and clip as three (UI_GUIDELINES §14.5).`,
  );
  process.exit(1);
}
if (effectiveOrphans.length > 0) {
  console.error(
    `\n✗ ${effectiveOrphans.length} new orphaned keys — remove them from the catalogues or add them to DYNAMIC_ALLOWLIST (for dynamic consumption only).`,
  );
  process.exit(1);
}
console.log("✓ no new violations");
