import { createElement, lazy } from "react";
import {
  CalendarDays,
  Hammer,
  FlaskConical,
  SlidersHorizontal,
} from "lucide-react";
import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";
import { useBomSummaryForTemplates } from "@/modules/maker/hooks/useBom";
import { queryKeys } from "@/hooks/queries/keys";
import { bomApi } from "./api/bom";
import { HasBoMBadge } from "./components/HasBoMBadge";

const RecipeCatalogPage = lazy(() => import("./pages/RecipeCatalogPage"));
const RecipeDetailPage = lazy(() => import("./pages/RecipeDetailPage"));
const RecipeNewPage = lazy(() => import("./pages/RecipeNewPage"));
const ProductionListPage = lazy(() => import("./pages/ProductionListPage"));
const ProductionPlanPage = lazy(() => import("./pages/ProductionPlanPage"));
const ProductionStartPage = lazy(() => import("./pages/ProductionStartPage"));
const ProductionDetailPage = lazy(() => import("./pages/ProductionDetailPage"));
const BatchRecordPage = lazy(() => import("./pages/BatchRecordPage"));
const MakerSettingsPage = lazy(() => import("./pages/MakerSettingsPage"));
const CatalogRedirect = lazy(() => import("./pages/CatalogRedirect"));
const BoMEntrySlot = lazy(() => import("./components/BoMEntrySlot"));
const WhereUsedSlot = lazy(() => import("./components/WhereUsedSlot"));
const LabelFactsSlot = lazy(() => import("./components/LabelFactsSlot"));
const CookForStockSlot = lazy(() => import("./components/CookForStockModal"));

moduleRegistry.register({
  name: "maker",
  // Needs, availability and costs are all read off the shelf and the open
  // purchase orders.
  staleAfter: {
    stock: [queryKeys.maker.all],
    purchaseOrders: [queryKeys.maker.all],
  },
  // Production keeps the product catalogue, locations and stock journal it changes.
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
    displayName: "maker:launcher.title",
    mobileDisplayName: "maker:launcher.titleShort",
    description: "maker:launcher.description",
    icon: Hammer,
    color: "bg-amber-500",
    category: "business",
    order: 60,
  },
  moduleNav: {
    basePath: "/maker",
    items: [
      {
        path: "/maker",
        icon: FlaskConical,
        labelKey: "maker:navigation.catalog",
        titleKey: "maker:catalog.title",
        subtitleKey: "maker:catalog.subtitle",
        order: 10,
        mobileBar: true,
      },
      {
        path: "/maker/production",
        icon: Hammer,
        labelKey: "maker:navigation.production",
        titleKey: "maker:productionList.title",
        subtitleKey: "maker:productionList.subtitle",
        order: 20,
        // Without it a phone's module bar holds only the catalog, and a
        // production run has no way back to production but the browser's back.
        mobileBar: true,
      },
      {
        path: "/maker/production/plan",
        icon: CalendarDays,
        labelKey: "maker:navigation.plan",
        titleKey: "maker:planning.title",
        subtitleKey: "maker:planning.subtitle",
        order: 30,
      },
      {
        // Settings sit last in the module bar, always (UI_GUIDELINES §2.14).
        path: "/maker/settings",
        icon: SlidersHorizontal,
        labelKey: "maker:navigation.settings",
        titleKey: "maker:settings.title",
        subtitleKey: "maker:settings.subtitle",
        permission: "maker:manage",
        order: 90,
      },
    ],
  },
  readPermission: ["maker:read"],
  routes: [
    { path: "/maker", component: RecipeCatalogPage },
    // Saving a recipe asks for the rights to write and manage, not to read;
    // a reader is told so by the page.
    {
      path: "/maker/recipes/new",
      component: RecipeNewPage,
      readPermission: ["maker:manage", "maker:read"],
    },
    { path: "/maker/recipes/:recipeId", component: RecipeDetailPage },
    { path: "/maker/production", component: ProductionListPage },
    { path: "/maker/production/plan", component: ProductionPlanPage },
    { path: "/maker/production/new", component: ProductionStartPage },
    { path: "/maker/production/:orderId", component: ProductionDetailPage },
    {
      path: "/maker/production/:orderId/record",
      component: BatchRecordPage,
    },
    { path: "/maker/settings", component: MakerSettingsPage },
    // Addresses with no screen of their own: the list of recipes is the
    // catalog, and saved links still name `/maker/bom`.
    { path: "/maker/recipes", component: CatalogRedirect },
    { path: "/maker/bom", component: CatalogRedirect },
  ],
  slots: [
    {
      slot: "item_edit_extra",
      component: slotComponent(BoMEntrySlot),
      priority: 20,
    },
    {
      slot: "item_edit_extra",
      component: slotComponent(LabelFactsSlot),
      priority: 27,
    },
    {
      slot: "item_edit_extra",
      component: slotComponent(WhereUsedSlot),
      priority: 30,
    },
    {
      slot: "recipe_cook_for_stock",
      component: slotComponent(CookForStockSlot),
    },
  ],
  // "Has a formula" as a filter too: one flat list mixes finished goods,
  // sub-assemblies and raw materials.
  listFilterContributors: [
    {
      key: "maker-has-bom",
      label: "maker:bomEntry.filterLabel",
      requiredModule: "maker",
      queryKey: queryKeys.maker.bomTemplateIds(),
      fetchTemplateIds: async () =>
        (await bomApi.templateIdsWithBom()).template_ids,
    },
  ],
  columnContributors: [
    {
      key: "maker-has-bom",
      // The header names the property and the cell the value. The same word in
      // both would read as "this row is a formula" rather than "this product
      // has one".
      label: "maker:bomEntry.columnHeader",
      requiredModule: "maker",
      position: "after-name",
      width: "120px",
      // Not whether the products have a template (every one does), but whether
      // anything on this page has a formula.
      useHasValues: (items) => {
        const templateIds = [
          ...new Set(
            items
              .map((item) => item.template_id)
              .filter((id): id is string => Boolean(id)),
          ),
        ];
        const { data } = useBomSummaryForTemplates(templateIds);
        if (templateIds.length === 0) return false;
        return data ? data.items.length > 0 : undefined;
      },
      render: (item) =>
        item.template_id
          ? createElement(HasBoMBadge, { templateId: item.template_id })
          : null,
    },
  ],
  // The options live on the module's own settings page, beside the screens they
  // change. It is listed under "Module settings" too, where an owner looks
  // first.
  settingsSections: [
    {
      title: "maker:launcher.title",
      path: "modules/maker",
      icon: Hammer,
      component: MakerSettingsPage,
      permission: "maker:manage",
      permissionLabel: "maker:permissions.manage",
    },
  ],
});
