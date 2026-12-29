import { lazy } from "react";
import {
  Monitor,
  ClipboardList,
  LayoutDashboard,
  MapPin,
  Tag,
  FileText,
  User,
  Settings,
  CalendarClock,
} from "lucide-react";
import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";
import type { SearchResult } from "@/lib/moduleRegistry";
import { equipmentApi } from "@/modules/equipment/api/equipment";
import { useEquipmentStatusBadge } from "./hooks/useEquipmentStatusBadge";

const EquipmentDashboardPage = lazy(
  () => import("./pages/EquipmentDashboardPage"),
);

const AddEquipmentPage = lazy(() => import("./pages/AddEquipmentPage"));
const EquipmentSettingsPage = lazy(
  () => import("./pages/EquipmentSettingsPage"),
);
const AssetListPage = lazy(() => import("./pages/AssetListPage"));
const AssetDetailPage = lazy(() => import("./pages/AssetDetailPage"));
const EquipmentCategoriesPage = lazy(
  () => import("./pages/EquipmentCategoriesPage"),
);
const TemplatesPage = lazy(() => import("./pages/TemplatesPage"));
const EquipmentLocationsPage = lazy(
  () => import("./pages/EquipmentLocationsPage"),
);

// The core screen of archived locations, under this module's navigation.
const ArchivedLocationsPage = lazy(() =>
  import("@/modules/spaces/moduleApi").then((m) => ({
    default: m.ArchivedStoragesPage,
  })),
);

const AuditCampaignsPage = lazy(() => import("./pages/AuditCampaignsPage"));
const CampaignDetailPage = lazy(() => import("./pages/CampaignDetailPage"));
const MyAssetsPage = lazy(() => import("./pages/MyAssetsPage"));
const InspectionsPage = lazy(() => import("./pages/InspectionsPage"));
const ItemHolderNotice = lazy(() => import("./components/ItemHolderNotice"));

moduleRegistry.register({
  name: "equipment",
  launcher: {
    displayName: "equipment:launcher.title",
    mobileDisplayName: "equipment:launcher.titleShort",
    description: "equipment:launcher.description",
    icon: Monitor,
    category: "business",
    color: "bg-primary-500",
    order: 20,
  },
  moduleNav: {
    basePath: "/equipment",
    items: [
      {
        path: "/equipment",
        icon: LayoutDashboard,
        labelKey: "equipment:nav.overview",
        titleKey: "equipment:dashboard.title",
        order: 10,
        mobileBar: true,
      },
      {
        path: "/equipment/assets",
        icon: Monitor,
        labelKey: "equipment:nav.assets",
        mobileLabelKey: "equipment:nav.assetsShort",
        titleKey: "equipment:list.title",
        order: 20,
        mobileBar: true,
        // Module-level links from approvals, notifications and the palette name these,
        // so the bar underlines the assets screen, not the overview.
        matchPaths: ["/equipment/add", "/equipment/:id", "/equipment/:id/edit"],
      },
      {
        path: "/equipment/inspections",
        icon: CalendarClock,
        labelKey: "equipment:nav.inspections",
        titleKey: "equipment:inspections.title",
        order: 22,
      },
      {
        path: "/equipment/my",
        icon: User,
        labelKey: "equipment:nav.my_assets",
        mobileLabelKey: "equipment:nav.myAssetsShort",
        titleKey: "equipment:my_assets.title",
        order: 25,
        mobileBar: true,
      },
      {
        path: "/equipment/locations",
        icon: MapPin,
        labelKey: "equipment:nav.locations",
        mobileLabelKey: "equipment:nav.locationsShort",
        titleKey: "equipment:locationsPage.title",
        subtitleKey: "equipment:locationsPage.subtitle",
        order: 30,
        mobileBar: true,
      },
      {
        path: "/equipment/categories",
        icon: Tag,
        labelKey: "equipment:nav.categories",
        titleKey: "equipment:categories.title",
        subtitleKey: "equipment:categories.subtitle",
        order: 40,
      },
      {
        path: "/equipment/templates",
        icon: FileText,
        labelKey: "equipment:navigation.templates",
        titleKey: "equipment:templates.title",
        subtitleKey: "equipment:templates.subtitle",
        order: 45,
      },
      {
        path: "/equipment/campaigns",
        icon: ClipboardList,
        labelKey: "equipment:nav.campaigns",
        titleKey: "equipment:attestation.pageTitle",
        subtitleKey: "equipment:attestation.pageSubtitle",
        order: 50,
      },
      {
        path: "/equipment/settings",
        icon: Settings,
        labelKey: "equipment:nav.settings",
        titleKey: "equipment:settings.module_title",
        // Module settings are read and written by an admin-only endpoint.
        roles: ["admin"],
        // Settings sit last in the module bar, always (UI_GUIDELINES §2.14).
        order: 90,
      },
    ],
  },
  readPermission: ["equipment:read"],
  routes: [
    {
      path: "/equipment",
      component: EquipmentDashboardPage,
    },
    // The form asks for the write alone; a reader is told so by the page.
    {
      path: "/equipment/add",
      component: AddEquipmentPage,
      readPermission: ["equipment:write", "equipment:read"],
    },
    {
      path: "/equipment/assets",
      component: AssetListPage,
    },
    {
      path: "/equipment/my",
      component: MyAssetsPage,
    },
    {
      path: "/equipment/inspections",
      component: InspectionsPage,
    },
    // Core's own registers, opened by every key their endpoints accept.
    {
      path: "/equipment/categories",
      component: EquipmentCategoriesPage,
      readPermission: ["equipment:read", "categories:read", "warehouse:read"],
    },
    {
      path: "/equipment/templates",
      component: TemplatesPage,
    },
    {
      path: "/equipment/locations",
      component: EquipmentLocationsPage,
      readPermission: ["equipment:read", "locations:read", "warehouse:read"],
    },
    {
      path: "/equipment/locations/archived",
      component: ArchivedLocationsPage,
      readPermission: ["locations:read"],
    },
    {
      path: "/equipment/campaigns",
      component: AuditCampaignsPage,
    },
    {
      path: "/equipment/campaigns/:id",
      component: CampaignDetailPage,
    },
    {
      path: "/equipment/settings",
      component: EquipmentSettingsPage,
      readPermission: ["admin:access"],
    },
    // An asset is a product, read by either key.
    {
      path: "/equipment/:id",
      component: AssetDetailPage,
      readPermission: ["equipment:read", "items:read"],
    },
    {
      path: "/equipment/:id/edit",
      component: AddEquipmentPage,
      readPermission: ["equipment:write", "equipment:read"],
    },
  ],
  // Empty by rule: a module hides a core nav entry only if its screens cover the
  // entry's whole data, and these cover subsets. navOverridesCoverageGate.test.ts
  // holds it.
  navOverrides: [],
  // Equipment stands alone: its screens link only to /equipment. Focus mode shows
  // adopted core sections under its banner (getShellModule, coreSections.ts):
  // labels and scanner, so asset stickers keep scanning; pantry sections are
  // renounced. Every section it touches is listed here, so the org flips one
  // switch.
  standalone: {
    coreSections: {
      labels: "adopt",
      scan: "adopt",
      stats: "renounce",
      stock_takes: "renounce",
      archive: "renounce",
    },
    keepCoreNav: [],
  },
  // No i18nOverrides: renaming the core "items" and "storages" tabs would not
  // rename the pages they open, and "Assets" already means this module's list.
  // navLabelVocabulary.test.ts holds a renamed tab and page to one word.
  // The pool is shared, so the purpose says what a blank sticker is for (else it
  // opens the product form); the prefix tells asset sheets apart by eye.
  labelPurpose: {
    contextTag: "equipment",
    icon: Monitor,
    labelKey: "equipment:labels.purpose",
    defaultPrefix: "EQP",
  },
  useStatusBadge: useEquipmentStatusBadge,
  statusBadgePermission: "equipment:read",
  slots: [
    {
      slot: "item_detail_extra",
      component: slotComponent(ItemHolderNotice),
    },
  ],
  // A typed sticker number: core item search would lead to the product screen,
  // where assets are not shown.
  searchProvider: async (query: string): Promise<SearchResult[]> => {
    const { items } = await equipmentApi.listAssets({
      search: query,
      limit: 5,
    });
    return items.map((asset) => ({
      id: `equipment-${asset.id}`,
      title: asset.name,
      subtitle: asset.serial_number ?? undefined,
      path: `/equipment/${asset.id}`,
      module: "equipment",
    }));
  },
});
