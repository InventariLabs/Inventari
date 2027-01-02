/**
 * The frontend module SDK: the one door through which a module, in this tree or
 * distributed on its own, reaches Core. Anything under `@/` that is not
 * re-exported here is Core's own business.
 *
 * `check-module-boundaries.mjs` reports a module importing `@/…` outside this
 * file. Older imports are baselined by module and path, and that list cannot
 * grow.
 *
 * Adding a name is not a breaking change; removing or renaming one is, because
 * a module using it stops compiling.
 */

// The registry and every type a `FrontendModule` declaration may mention.
export * from "@/lib/moduleRegistry";
export type * from "@/lib/moduleRegistry/moduleInterfaces";
// Where each module's screens live, for a page that leads on to one.
export { MODULE_PATHS } from "@/lib/moduleRegistry/modulePaths";
// Where a screen offers a place other modules fill, typed by `SlotDataMap`;
// a page that lays the contributions out itself (one tab each) reads them and
// renders each with `SlotContent`.
export {
  SlotContent,
  TypedSlot,
  useSlotContributions,
} from "@/components/Slot";

// The pre-configured client, with base URL, auth header and refresh handling,
// and the reader that follows a paged list to its end.
export { api, getEveryPage } from "@/lib/api/client";
export type { Page } from "@/lib/api/client";
// The client gives a request up after a while; a route that is long by nature
// passes this as its `timeout`. Files get it without asking.
export { LONG_REQUEST_TIMEOUT_MS } from "@/lib/api/timeouts";
// A write that a lost answer must not apply twice: a scan, a count.
export { writeOnce } from "@/lib/api/idempotency";
// A key for a draft line or a press, on a page served over plain http too.
export { newUuid } from "@/lib/uuid";
// What lies where: the stock list, paged and searchable by product or batch.
export { stockQuantsApi } from "@/lib/api/stockQuants";
export type { StockQuantRow } from "@/lib/api/stockQuants";
// The same summed per product, for a few products a screen has just found.
export { useOnHandOfProducts } from "@/hooks/queries/useOnHandOfProducts";
// The QR label pool: generating, assigning, freeing and exporting labels.
export { labelsApi } from "@/lib/api/labels";
// Products as definitions: searching, reading and creating them, and editing
// one that has no records yet. `clampProductSearch` cuts search text to what
// the endpoint accepts.
export {
  clampProductSearch,
  productTemplatesApi,
} from "@/lib/api/productTemplates";
export type { ProductTemplate } from "@/lib/api/productTemplates";

// Helpers a module screen needs: class names, dynamic translation keys, and a
// copy action that explains itself when the browser refuses.
export { cn } from "@/lib/utils";
export { makeTDynamic } from "@/lib/i18nHelpers";
export { copyTextOrExplain } from "@/lib/clipboard";
// A value a screen remembers in the browser between visits, read and written
// as JSON, with a fallback when it is missing or unreadable. The session pair
// keeps it for this tab only, until the tab closes.
export {
  readJson,
  readSessionJson,
  writeJson,
  writeSessionJson,
} from "@/lib/localStorage";
// The same remembered value as state a screen renders: `useState` kept in step
// with the stored copy.
export { useLocalStorage } from "@/hooks/useLocalStorage";
export { useQueuedSearchParams } from "@/hooks/useQueuedSearchParams";
// The sentence to show for a failed request: the server's own message, in the
// reader's language, or the fallback the caller passes when there is none.
export { extractApiError } from "@/lib/errors";
// A 422's message for one named body field, or null: a form can put it under
// the input the server objected to.
export { extractFieldValidationError } from "@/lib/errors";
// A refusal's machine-readable parts: its `code`, and a list of rows it names
// (the conflicts a booking ran into), or null when the server sent neither.
export { extractApiErrorCode, extractApiErrorRows } from "@/lib/errors";
// Whether a failure means "you may not" rather than "it broke": a screen can
// say so instead of offering a retry the server will refuse again.
export { isForbiddenError } from "@/lib/errors";
// A refusal's status, or its whole `detail` for a body with fields of its own:
// the response is read here and nowhere in a module.
export { apiErrorStatus, extractApiErrorDetail } from "@/lib/errors";
// For a download, whose refusal arrives in the form asked for: put it in the
// request's `catch`, so the readers above see the server's JSON.
export { unwrapBlobError, unwrapTextError } from "@/lib/api/fileRefusal";
// The error a callback throws to put its own sentence on the screen that asked.
export { ReadableError } from "@/lib/errors";
// What a file picker for an attachment offers: the types the server's
// attachment uploads accept, and no others.
export { ATTACHMENT_FILE_ACCEPT } from "@/utils/fileValidation";
// A location on one line, its own name before the path, as every location
// picker names it.
export { storageLeafLabel } from "@/utils/storageLeafOption";
export { storageModuleName } from "@/utils/storageModuleBadge";
export { effectiveExpiry } from "@/utils/effectiveExpiry";
// A picked picture made ready to upload: refused by the same sentence on every
// screen when the server cannot read its format, shrunk in the browser when it can.
export { prepareImageUpload } from "@/lib/imageUtils";
// Handing a generated or downloaded file to the browser as a named download.
export { downloadBlob } from "@/utils/helpers";

// What the signed-in user may do, and the page header ModuleShell renders.
export { useCanAddEquipment, useCanWrite } from "@/hooks/useCanWrite";
// Whether the screen is a phone or a desktop, for a list that lays its rows out
// differently at the two sizes.
export { useMediaQuery } from "@/hooks/useMediaQuery";
export { useRecordOnPhone } from "@/hooks/useRecordOnPhone";
// The first field of a sheet takes the focus, not the header's Close.
export { useFocusOnMount } from "@/hooks/useFocusOnMount";
// A textarea as tall as its text.
export { useGrowWithText } from "@/hooks/useGrowWithText";
// A single permission key, for a right another module's manifest declares (an
// approval screen asks `approvals:approve`). `signedInHolds` answers the same
// outside a component, so a `searchProvider` can skip a request the API would
// refuse.
export { signedInHolds, useHasPermission } from "@/hooks/useHasPermission";
export { useHasRole } from "@/hooks/useHasRole";
// A module's name and description in the reader's language.
export { useModuleLabels } from "@/hooks/useModuleLabels";
// What else has to be switched on with a module, from the `requires` of each.
export { missingRequirements } from "@/lib/moduleRequirements";
// Whether archived records may be deleted for good: the organization's policy
// and the account's `items:purge` right, which a screen offering the button
// asks together.
export {
  resolveAllowPermanentDelete,
  useAllowPermanentDelete,
  useCanPurge,
} from "@/hooks/usePermanentDelete";
// Whether the signed-in user is the person a record names by e-mail address.
export { useIsSignedInAs } from "@/hooks/useIsSignedInAs";
export {
  PageHeaderContext,
  useModulePageHeader,
} from "@/hooks/useModulePageHeader";
// The shared layout of a page a visitor reaches without the app shell: its
// branding, language switcher and footer, for a module's public-flow screen.
export { AuthLayout } from "@/pages/AuthLayout";
// A page that draws its own heading names the tab after it: `<page> · Inventari`.
export { useDocumentTitle } from "@/hooks/useDocumentTitle";
// A record page puts its record into "Recently visited".
export { useRecordVisit } from "@/hooks/useRecordVisit";
export type { VisitedRecord } from "@/hooks/useRecordVisit";
// Whether the history holds an earlier screen of the app to go back to, for a
// dialog that closes by going back to the link that opened it.
export { hasHistoryToPop, useBackToScreen } from "@/hooks/useShellBack";
// Where a screen entered from another module leads back to: the linking page
// passes `state={{ backTo }}`.
export { useReturnTarget } from "@/hooks/useReturnTarget";
// Which of a category's stored definitions are fields: what a screen lists and
// counts, without the visibility flags stored beside them.
export { listedFields } from "@/components/ui/fieldTypes";
// A hardware scanner: the page listens for it, the mark of a field that gives
// its scan to the screen's listener, and whether a dialog lies over the page.
export {
  SCANNER_KEEP_ATTRIBUTE,
  useScannerInput,
} from "@/hooks/useScannerInput";
export { foldHyphens, scannedCode } from "@/lib/scan/scannedCode";
export {
  hasAlertDialogOpen,
  hasListboxOpen,
  hasModalLayerOpen,
} from "@/components/ui/overlayStack";
export { placeListPanel, type ListPanelPlace } from "@/lib/listPanelPlacement";
// Arrow Down past a list's last row, onto the control that adds below it.
export { focusPanelAction } from "@/components/ui/focusPanelAction";
// The product profile the organization runs, for wording that follows it.
export {
  useActiveProfile,
  useActiveProfilePending,
} from "@/hooks/useActiveProfile";
export { useIsWarehouseWorkspace } from "@/hooks/useIsWarehouseWorkspace";
export { useIsHomeProfile } from "@/hooks/useIsHomeProfile";
// A form holding typed work asks before a tab, the palette or a screen's own
// link leaves it.
export { useFormGuard } from "@/hooks/useFormGuard";
// `lazy()` for a part inside a screen (a sheet, a panel): if its code cannot be
// fetched, the screen and what was typed into it stay.
export { lazyPart } from "@/lib/staleChunk";
export { useNavLeaveGuard } from "@/hooks/useNavLeaveGuard";
// A sheet or dialog with typed work in it asks before Escape, a tap beside it
// or its close button throws that away; the dialog renders the question.
export { useDiscardGuard } from "@/hooks/useDiscardGuard";
export { DiscardDraftDialog } from "@/components/ui/DiscardDraftDialog";
// For a sheet or dialog that puts a question of its own before it closes, so
// the back button does not ask a second one.
export { useAsksBeforeClosing } from "@/hooks/useAsksBeforeClosing";
// A list read that stays quiet while its module is switched off, or while the
// organization's module set is still loading.
export { useModuleQuery } from "@/hooks/queries/useModuleQuery";
export { invalidateAfterWrite } from "@/lib/api/invalidation";
// The organization's enabled modules, for guarding a call into another
// module's API with `enabledModules.includes(...)`.
export { useModules } from "@/contexts/ModulesContext";
// Every write: the mutation hook that tells the reader when it fails
// (frontend/AGENTS.md, "Every failure has an addressee").
export { useAppMutation } from "@/lib/api/mutationFactory";
// An edit that names the copy it was made on (`If-Match`), and a form's answer
// when somebody else saved first: the 409 shown as a notice that refreshes.
export { ifMatch } from "@/lib/api/editVersion";
export { useEditConflict } from "@/hooks/useEditConflict";
export type { EditConflict } from "@/hooks/useEditConflict";

// The country list an address or a tax rule is asked from, and the browser
// locale's guess at one.
export {
  COUNTRY_CODES,
  countryFromLocale,
  countryLabel,
} from "@/lib/countries";

// The partner role sets, so a supplier field and the server's validation name
// the same partners.
export {
  CUSTOMER_ROLE_TYPES,
  PARTNER_TYPES,
  SUPPLIER_ROLE_TYPES,
} from "@/hooks/partnerRoles";
// The partner field of a form: a page of partners looked up as the reader types.
export { usePartnerPicker } from "@/hooks/usePartnerPicker";
// A quantity with its unit, or a unit symbol on its own, in the reader's
// language.
export { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
// What a part-used piece reads as in the measure its product is weighed in:
// "170 g" for 0.85 of a 200 g pack.
export { partialPackage } from "@/utils/partialPackage";

// The design system. A module builds with these, never with raw HTML controls
// or its own copy of a dialog.
export { Badge } from "@/components/ui/Badge";
export { StaleEditNotice } from "@/components/ui/StaleEditNotice";
// The top of a module's overview: what needs doing, most urgent first.
export { AttentionCard } from "@/components/ui/AttentionCard";
export type {
  AttentionItem,
  AttentionStripChip,
} from "@/components/ui/AttentionCard";
// The figures at the top of an overview: one ruled strip, label above number;
// `StatFigure` is the same figure standing alone.
export { StatFigure, StatStrip } from "@/components/ui/StatStrip";
export type { StatItem, StatTone } from "@/components/ui/StatStrip";
// A record's screen on a phone: frames, name and value rows, line rows.
export {
  AddRow,
  FieldRow,
  FieldRows,
  FoldRow,
  LineRow,
  LinkRow,
  RecordFrame,
} from "@/components/ui/RecordRows";
export type { RecordField } from "@/components/ui/RecordRows";
// An attached file's name as the link that opens it, marked when the browser
// can only download it.
export { AttachmentLink } from "@/components/ui/AttachmentLink";
export { BreakableEmail } from "@/components/ui/BreakableEmail";
export { Button, buttonVariants } from "@/components/ui/Button";
export { Checkbox } from "@/components/ui/Checkbox";
export { ChoiceGroup } from "@/components/ui/ChoiceGroup";
export { HelpField } from "@/components/ui/HelpField";
export { Input } from "@/components/ui/Input";
export { ModuleIcon } from "@/components/ui/ModuleIcon";
// The one look a field label has, for a control that places its own label.
export {
  FIELD_LABEL_CLASS,
  PHONE_FORM_SECTION_TITLE,
  RequiredStar,
} from "@/components/ui/fieldLabel";
export { NativeSelect } from "@/components/ui/NativeSelect";
// A record chosen from a page looked up as the reader types. The last row opens
// the form for a new one; a long chosen name wraps in the trigger instead of
// being clipped.
export { SearchableCombobox } from "@/components/ui/SearchableCombobox";
// The same for a product, by name, SKU or barcode, with its brand and codes beside it.
export {
  ProductCombobox,
  type ProductComboboxOption,
} from "@/components/ui/ProductCombobox";
export { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
export { CardLink } from "@/components/ui/CardLink";
export { CompositionBar } from "@/components/ui/CompositionBar";
export { Textarea } from "@/components/ui/Textarea";
// The dashed rule of a text written straight onto a page.
export { WRITING_LINE } from "@/components/ui/writingLine";
// A quantity field, and the step a unit's precision allows: the same floor the
// store rounds to, said before the server refuses it.
export { QuantityInput } from "@/components/ui/QuantityInput";
export {
  QUANTITY_STEP,
  quantityStepMessage,
  useUomPrecision,
} from "@/hooks/useUomPrecision";
export { ConfirmDialog } from "@/components/ui/ConfirmDialog";
export { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
// Tabs of a phone page as small tiles, and the quiet line over a framed list
// (UI_GUIDELINES §11.10).
export { TabTiles } from "@/components/ui/TabTiles";
export type { TabTile } from "@/components/ui/TabTiles";
export { ListHead } from "@/components/ui/ListHead";
export { AccessRefused } from "@/components/ui/AccessRefused";
export { EmptyState } from "@/components/ui/EmptyState";
export { QueryResult } from "@/components/ui/QueryResult";
export { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
// The one Save of a settings page: sections register their edit with the
// provider, and the bar writes them together (UI_GUIDELINES §11.9).
export { SettingsSaveBar } from "@/components/ui/SettingsSaveBar";
// A page's actions for `setHeader({ actions })`: the page names them and says
// which step is due, the shell gives each its place (UI_GUIDELINES §11.4).
export { PageActions } from "@/components/ui/PageActions";
export type { PageAction } from "@/components/ui/PageActions";
// A record's public link: address, QR code, replace and switch off. Its page is
// built from `@/module-public-sdk`.
export { PublicLinkCard } from "@/components/ui/PublicLinkCard";
// The three-dots menu of one record: what a list row offers beside its tap.
export { ActionMenu } from "@/components/ui/ActionMenu";
export type { ActionMenuAction } from "@/components/ui/ActionMenu";
// A record list below `md`: search with its one sheet, then framed rows
// (UI_GUIDELINES §14.7). A module's list renders them in place of its cards.
export {
  PhoneList,
  PhoneListRow,
  PhoneListTop,
} from "@/components/ui/PhoneList";
export type {
  PhoneListRowProps,
  PhoneListTopProps,
} from "@/components/ui/PhoneList";
export { Switch } from "@/components/ui/Switch";
// The buttons a long form or a step ends in, in the same bar on a phone, and
// the width that counts as one.
export { ActionBar, PHONE_QUERY } from "@/components/ui/ActionBar";
export {
  PageSaveProvider,
  usePageSave,
  usePageSavePart,
  useUnderPageSave,
} from "@/hooks/usePageSave";
export { SelectionToolbar } from "@/components/ui/SelectionToolbar";
// A record's card docked beside its list on a wide screen (UI_GUIDELINES §4.5).
export { DockedPanel } from "@/components/ui/DockedPanel";
// A panel a module opens itself over a dialog or a sheet: focus stays inside
// it, and the overlay stack knows it is open, so one Escape closes only the
// highest layer.
export { useFocusTrap } from "@/hooks/useFocusTrap";
export { registerOverlaySheet } from "@/components/ui/overlayStack";
export { ScanCameraPanel } from "@/components/ui/ScanCameraPanel";
// Whether an opened `ScanCameraPanel` covers the page, for a screen that says
// what a code came to in one place: over the camera, or beside the panel.
export { useCameraFillsScreen } from "@/hooks/useCameraTurn";
// The parts of the full-screen scanner, for a page that is itself the camera.
export {
  ManualCodeEntry,
  TypeCodeFromCamera,
} from "@/components/ui/ScanCodeEntry";
export {
  ScanCameraError,
  ScanTopControls,
  ScanViewfinder,
} from "@/components/ui/ScanViewfinder";
export {
  isCartonCodeRefusal,
  scanLookupError,
} from "@/lib/scan/toastScanError";
// What a GS1 code holds that a text field and a keyboard do not: the
// separators between its elements.
export {
  GS1_SEPARATOR,
  isSeparatorKey,
  withoutGs1Marks,
} from "@/lib/scan/separatorKey";
// Whether the running camera has a torch to switch, for a view that draws its
// own button. Asking does not load the reader libraries.
export { useTorchAvailable } from "@/hooks/useTorchAvailable";

// Where goods stand. A screen never loads all the organization's locations: it
// searches them (LocationCombobox), names the ones its rows stand in by id,
// asks what a scope offers from two rows, and opens a tree branch by branch.
export { LocationCombobox } from "@/components/LocationCombobox";
export { LocationSearchFailed } from "@/components/LocationSearchFailed";
export {
  useLocationOffer,
  useLocationPages,
  useLocationSearch,
  useLocationsById,
  useOfferedLocations,
} from "@/hooks/queries/useLocations";
export { locationScopeParams } from "@/hooks/queries/useLocations";
export type { LocationScope } from "@/hooks/queries/useLocations";
export {
  locationOption,
  useAtPartnerName,
  useLocationPicker,
} from "@/hooks/useLocationPicker";
export { useNewLocationSheet } from "@/hooks/useNewLocationSheet";
export { useStoragesTree } from "@/hooks/queries/useStoragesTree";
export type { LocationOption } from "@/hooks/useLocationPicker";
export { useDebounce, useDebouncedCallback } from "@/hooks/useDebounce";
export { default as Pagination } from "@/components/ui/Pagination";
export type { PagingProps } from "@/components/ui/Pagination";
// The page state of a list the server pages by the last row seen: the cursors
// of the pages visited, and the first page again when the question changes.
export { useKeysetPaging } from "@/hooks/useKeysetPaging";
// A list page's search, filters, order and page, held in the address so Back
// returns the list as it stood.
export { useFilteredList } from "@/hooks/useFilteredList";
// A list of records: the app's table, its headings (sortable ones included),
// and the switch between that table and a phone's cards.
export { Table, Th } from "@/components/ui/Table";
export type { SortOrder } from "@/components/ui/Table";
export { TableOrCards } from "@/components/ui/TableOrCards";
// The search and filters above such a list, in the one look every list has.
export { ListControlBar } from "@/components/ui/ListControlBar";

// What an import created beside its records, listed by name on the result.
export { ImportFoundedList } from "@/components/import/ImportFoundedList";
export { RefusedRows } from "@/components/import/RefusedRows";

// Generated wire types and the helper a create payload uses when a field may be
// left to the server's default.
export type { components } from "@/types/api-generated";
// The records the contract's own signatures hand a module: a column
// contributor renders an Item, a slot is given a StorageType or a scanned
// template.
export type { Item, ScannedTemplate, StorageType } from "@/types";
// What `useLocationsById` answers about each place.
export type { StorageLocationSummary } from "@/types";
export type { WithServerDefaults } from "@/types/request";

// --- Module additions from the first vertical modules (additive; see
// docs/FRONTEND_MODULE_GUIDE.md) ---------------------------------------------
// A side sheet and its parts, for a form a module opens over its own screen.
export {
  Sheet,
  SheetHeader,
  SheetBody,
  SheetFooter,
  SheetActions,
} from "@/components/ui/Sheet";
// The cancel-and-save row of a form in a sheet.
export { FormSheetFooter } from "@/components/ui/FormSheetFooter";
// The line beside a button that stays off, naming what is still empty.
export { MissingFieldsNote } from "@/components/ui/MissingFieldsNote";
// A date field (the value is `yyyy-MM-dd`), for a window a screen asks a day at
// a time and turns into an instant with the organization's clock.
export { DateInput } from "@/components/ui/DateInput";
// A row of chips or a wide grid that scrolls inside its own box on a phone.
export { ScrollRow } from "@/components/ui/ScrollRow";
export { useOrganizationTimezone } from "@/hooks/useOrganizationTimezone";
export { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
// The currencies a form offers, and each one's name in the reader's language.
export { CURRENCY_CODES, currencyLabel } from "@/lib/currencies";
// A category as the reader's language names it, keyed by its catalogue code.
export { categoryLabel } from "@/lib/i18nHelpers";
export { formatDateTime, formatDateInZone } from "@/utils/formatters";
// The locale a module hands to `Intl` for a date, in the order dates are read.
export { formatLocale } from "@/utils/formatters";
// A CSV a screen writes itself, in the columns the reader's spreadsheet expects.
export { csvDelimiter, toCsv } from "@/lib/csv";
// A record page tells a failed read from a record that is not there, and a
// failed read offers a retry; a missing one sends the reader back.
export { RecordNotFound } from "@/components/ui/RecordNotFound";
export {
  QueryError,
  InlineQueryError,
  StaleRecordNotice,
} from "@/components/ui/QueryResult";
export { isNotFoundError } from "@/lib/errors";
export { default as LoadingSpinner } from "@/components/LoadingSpinner";
// The organization's clock, for a form that asks a day and a time and must
// store the instant, and for a stored instant shown back on that clock.
export { zonedWallTimeToInstant, instantToZonedWall } from "@/utils/formatters";
export {
  currencySymbol,
  decimalForInput,
  formatQuantityLocale,
  moneyForInput,
  typedDecimal,
  typedNumber,
  typedNumberError,
} from "@/utils/formatters";
// A line's money, rounded the way the server rounds it. A rate times a quantity
// can land on half a grosz, where the float product falls a hair short (67.5 ×
// 0.018) and would round down.
export { roundHalfUp } from "@/utils/money";
// The date a product card's days give: a day plus how long the goods keep.
export { keepsUntil } from "@/utils/shelfLife";
