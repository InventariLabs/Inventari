import { lazy } from "react";
import {
  CalendarCheck,
  Columns3,
  FileCheck,
  FileScan,
  FileText,
  Gauge,
  HandHelping,
  History,
  LayoutDashboard,
  Package,
  ReceiptText,
  Settings2,
  Tags,
} from "lucide-react";
import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";
import { ApprovalsQueueBadge } from "./components/ApprovalsQueueBadge";
import { useDocumentsStatusBadge } from "./hooks/useDocumentsStatusBadge";
import { searchDocumentsByNumber } from "./lib/searchDocuments";

const CostVariancesPage = lazy(() => import("./pages/CostVariancesPage"));
const DocumentsPage = lazy(() => import("./pages/DocumentsPage"));
const DocumentDetailPage = lazy(() => import("./pages/DocumentDetailPage"));
const WarehouseStartPage = lazy(() => import("./pages/WarehouseStartPage"));
const RequestsPage = lazy(() => import("./pages/RequestsPage"));
const DocumentApprovalsPage = lazy(
  () => import("./pages/DocumentApprovalsPage"),
);
const DocumentHistoryPage = lazy(() => import("./pages/DocumentHistoryPage"));
const DocumentRegisterPage = lazy(() => import("./pages/DocumentRegisterPage"));
const DocumentProfileSettingsPage = lazy(
  () => import("./pages/DocumentProfileSettingsPage"),
);
const DocumentsLegacyRedirect = lazy(
  () => import("./pages/DocumentsLegacyRedirect"),
);
const DocumentsBoardPage = lazy(() => import("./pages/DocumentsBoardPage"));
const DocumentScanPage = lazy(() => import("./pages/DocumentScanPage"));
const ReceiveGoodsPage = lazy(() => import("./pages/ReceiveGoodsPage"));
const IssueGoodsPage = lazy(() => import("./pages/IssueGoodsPage"));
const MoveGoodsPage = lazy(() => import("./pages/MoveGoodsPage"));
const DocumentsTemplatesPage = lazy(
  () => import("./pages/DocumentsTemplatesPage"),
);
const InventoryPeriodPanel = lazy(
  () => import("./components/InventoryPeriodPanel"),
);
const PutawayRulesPage = lazy(() => import("./pages/PutawayRulesPage"));
const DocumentsLocationsPage = lazy(
  () => import("./pages/DocumentsLocationsPage"),
);
const OccupancyPage = lazy(() => import("./pages/OccupancyPage"));
const StorageTreeOccupancySlot = lazy(
  () => import("./components/slots/StorageTreeOccupancySlot"),
);
const PutawayCapacityOnItemSlot = lazy(
  () => import("./components/slots/PutawayCapacityOnItemSlot"),
);
const ProductTaxRateSlot = lazy(
  () => import("./components/slots/ProductTaxRateSlot"),
);
const PartnerSettlementSlot = lazy(
  () => import("./components/slots/PartnerSettlementSlot"),
);
const StorageWarehouseStripSlot = lazy(
  () => import("./components/slots/StorageWarehouseStripSlot"),
);
const PartnerDocumentsTab = lazy(
  () => import("./components/slots/PartnerDocumentsTab"),
);

moduleRegistry.register({
  name: "warehouse",
  // Warehouse documents keep the catalogue, locations and stock journal they change.
  standalone: {
    coreSections: {
      labels: "adopt",
      scan: "adopt",
      stats: "adopt",
      stock_takes: "renounce",
      archive: "adopt",
    },
    keepCoreNav: ["items", "storages", "categories", "stock", "moves"],
  },
  launcher: {
    displayName: "warehouse:launcher.title",
    description: "warehouse:launcher.description",
    icon: FileCheck,
    color: "bg-module-cyan",
    category: "business",
    order: 70,
    // Opens on the floor's work, not the office's register of documents.
    linkTo: "/warehouse/todo",
  },
  useStatusBadge: useDocumentsStatusBadge,
  statusBadgePermission: "warehouse:read",
  searchProvider: searchDocumentsByNumber,
  readPermission: ["warehouse:read"],
  routes: [
    // The former list's address redirects to History, query string included.
    {
      path: "/warehouse",
      component: DocumentsLegacyRedirect,
      // Back from a request leads here, and on to the requests.
      readPermission: ["warehouse:read", "warehouse:request"],
    },
    // The former document list, with the filters and opening-stock import.
    { path: "/warehouse/all", component: DocumentsPage },
    {
      path: "/warehouse/todo",
      component: WarehouseStartPage,
      // The launcher leads here; whoever may only ask is sent on to their own.
      readPermission: ["warehouse:read", "warehouse:request"],
    },
    {
      path: "/warehouse/requests",
      component: RequestsPage,
      readPermission: ["warehouse:request"],
    },
    { path: "/warehouse/board", component: DocumentsBoardPage },
    { path: "/warehouse/approvals", component: DocumentApprovalsPage },
    { path: "/warehouse/history", component: DocumentHistoryPage },
    { path: "/warehouse/register", component: DocumentRegisterPage },
    { path: "/warehouse/scan", component: DocumentScanPage },
    { path: "/warehouse/receive", component: ReceiveGoodsPage },
    { path: "/warehouse/issue", component: IssueGoodsPage },
    { path: "/warehouse/move", component: MoveGoodsPage },
    { path: "/warehouse/templates", component: DocumentsTemplatesPage },
    { path: "/warehouse/putaway-rules", component: PutawayRulesPage },
    { path: "/warehouse/location-settings", component: DocumentsLocationsPage },
    { path: "/warehouse/occupancy", component: OccupancyPage },
    // One location's level, where a phone goes through the warehouse.
    { path: "/warehouse/occupancy/:locationId", component: OccupancyPage },
    // The tab is renamed; the address stays for old bookmarks.
    { path: "/warehouse/settings", component: DocumentProfileSettingsPage },
    { path: "/warehouse/profile", component: DocumentsLegacyRedirect },
    { path: "/warehouse/periods", component: InventoryPeriodPanel },
    { path: "/warehouse/cost-variances", component: CostVariancesPage },
    { path: "/warehouse/documents/:id", component: DocumentDetailPage },
  ],
  settingsSections: [],
  moduleNav: {
    basePath: "/warehouse",
    items: [
      {
        path: "/warehouse/todo",
        permission: "warehouse:read",
        icon: LayoutDashboard,
        labelKey: "warehouse:navigation.start",
        titleKey: "warehouse:start.title",
        subtitleKey: "warehouse:start.subtitle",
        order: 10,
        mobileOrder: 10,
        mobileBar: true,
        showOnMobile: true,
        // Counts the decisions waiting, without a tab of their own.
        Badge: ApprovalsQueueBadge,
      },
      {
        path: "/warehouse/board",
        permission: "warehouse:read",
        icon: Columns3,
        labelKey: "warehouse:navigation.board",
        order: 20,
        // A desk view; a phone keeps Start, Scan and History.
        showOnMobile: false,
      },
      {
        path: "/warehouse/history",
        permission: "warehouse:read",
        icon: History,
        labelKey: "warehouse:navigation.history",
        titleKey: "warehouse:history.title",
        subtitleKey: "warehouse:history.subtitle",
        // The office panel on this screen leads to these, which have no tab.
        matchPaths: [
          "/warehouse/all",
          "/warehouse/periods",
          "/warehouse/cost-variances",
          "/warehouse/register",
        ],
        order: 30,
        mobileOrder: 30,
        mobileBar: true,
        showOnMobile: true,
      },
      {
        path: "/warehouse/scan",
        permission: "warehouse:read",
        // Not a camera: a one-module phone keeps the product scan beside it.
        icon: FileScan,
        labelKey: "warehouse:navigation.scan",
        mobileLabelKey: "warehouse:navigation.scanShort",
        order: 40,
        mobileOrder: 20,
        mobileBar: true,
        showOnMobile: true,
        // The middle tab of a phone; a desktop scans from the current action.
        showOnDesktop: false,
      },
      {
        path: "/warehouse/requests",
        permission: "warehouse:request",
        icon: HandHelping,
        labelKey: "warehouse:navigation.requests",
        titleKey: "warehouse:requests.title",
        subtitleKey: "warehouse:requests.subtitle",
        order: 35,
        mobileOrder: 35,
        showOnMobile: true,
      },
      {
        path: "/warehouse/settings",
        permission: "warehouse:read",
        icon: Settings2,
        labelKey: "warehouse:navigation.configuration",
        titleKey: "warehouse:settings.moduleTitle",
        subtitleKey: "warehouse:settings.moduleSubtitle",
        matchPaths: [
          "/warehouse/occupancy",
          "/warehouse/occupancy/:locationId",
        ],
        // Configuration sits last in the module bar (UI_GUIDELINES §2.14a).
        order: 90,
        mobileOrder: 90,
        // On a phone, one entry in the module menu.
        showOnMobile: true,
      },
      {
        // Not a tab: only names the page for the shell.
        path: "/warehouse/all",
        permission: "warehouse:read",
        icon: FileCheck,
        labelKey: "warehouse:navigation.documents",
        titleKey: "warehouse:title",
        subtitleKey: "warehouse:subtitle",
        order: 80,
        showOnDesktop: false,
        showOnMobile: false,
      },
      {
        // Warehouse-focused workspaces reach the places the pickers use. Same
        // path as `keepCoreNav` appends in focus mode, so the shell dedupes it.
        path: "/inventory/locations",
        permission: "warehouse:read",
        icon: Package,
        labelKey: "inventory:nav.storages",
        titleKey: "locations:title",
        subtitleKey: "locations:subtitle",
        requiresModules: ["spaces"],
        order: 45,
        mobileOrder: 45,
        showOnMobile: true,
      },
      {
        // Shelf codes and label printing are daily work, so it sits in the bar.
        path: "/warehouse/location-settings",
        permission: "warehouse:read",
        icon: Tags,
        labelKey: "warehouse:navigation.codesAndLabels",
        titleKey: "warehouse:putaway.locations.title",
        subtitleKey: "warehouse:putaway.locations.subtitle",
        order: 50,
        mobileOrder: 50,
        showOnMobile: true,
      },

      {
        // Not a tab: Configuration links here.
        path: "/warehouse/occupancy",
        permission: "warehouse:read",
        icon: Gauge,
        labelKey: "warehouse:occupancy.navLabel",
        titleKey: "warehouse:occupancy.title",
        subtitleKey: "warehouse:occupancy.subtitle",
        order: 83,
        showOnDesktop: false,
        showOnMobile: false,
      },
      {
        // The month close is reached from the office panel in History.
        path: "/warehouse/periods",
        permission: "warehouse:read",
        icon: CalendarCheck,
        labelKey: "warehouse:periods.title",
        titleKey: "warehouse:periods.title",
        subtitleKey: "warehouse:periods.subtitle",
        // What closing a month does, said before a padlock is pressed.
        subtitleOnPhone: true,
        order: 82,
        showOnDesktop: false,
        showOnMobile: false,
      },
      {
        // Reached from the office panel in History, beside the register.
        path: "/warehouse/cost-variances",
        permission: "warehouse:read",
        icon: ReceiptText,
        labelKey: "warehouse:costVariances.navLabel",
        titleKey: "warehouse:costVariances.title",
        subtitleKey: "warehouse:costVariances.subtitle",
        order: 84,
        showOnDesktop: false,
        showOnMobile: false,
      },
    ],
  },
  slots: [
    {
      slot: "item_detail_extra",
      component: slotComponent(PutawayCapacityOnItemSlot),
    },
    {
      slot: "item_edit_extra",
      component: slotComponent(ProductTaxRateSlot),
    },
    {
      slot: "storage_tree_row_extra",
      component: slotComponent(StorageTreeOccupancySlot),
    },
    {
      slot: "storage_warehouse_strip",
      component: slotComponent(StorageWarehouseStripSlot),
    },
    {
      slot: "partner_goods_extra",
      component: slotComponent(PartnerSettlementSlot),
    },
    {
      // After the purchases: a partner's orders lead to the documents.
      slot: "partner_tab",
      component: slotComponent(PartnerDocumentsTab),
      // Unique, or two tabs would stand in module load order.
      priority: 25,
      tab: {
        key: "documents",
        label: "warehouse:partnerTab.label",
        icon: FileText,
        // Without drafts, as the partners list counts them.
        count: (partner) => partner.document_count,
        permission: "warehouse:read",
      },
    },
  ],
});
