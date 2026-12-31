import { lazy } from "react";
import { Receipt } from "lucide-react";
import { moduleRegistry, signedInHolds, slotComponent } from "@/module-sdk";

import { salesApi } from "./api/sales";
import { PartnerSales } from "./components/PartnerSales";
import { SALES_VIEWS } from "./lib/views";
import { queryKeys } from "./queryKeys";

const StartPage = lazy(() => import("./pages/StartPage"));
const OrdersPage = lazy(() => import("./pages/OrdersPage"));
const NewOrderPage = lazy(() => import("./pages/NewOrderPage"));
const OrderDetailPage = lazy(() => import("./pages/OrderDetailPage"));
const PricesPage = lazy(() => import("./pages/PricesPage"));
const ReportPage = lazy(() => import("./pages/ReportPage"));
const ImportPage = lazy(() => import("./pages/ImportPage"));
const GuidePage = lazy(() => import("./pages/GuidePage"));

moduleRegistry.register({
  name: "sales",
  // An order, the Start screen and a line's supply count the shelf and what is
  // on its way to it.
  staleAfter: {
    stock: [queryKeys.sales.all],
    purchaseOrders: [queryKeys.sales.all],
  },
  launcher: {
    displayName: "sales:navigation.title",
    description: "sales:description",
    icon: Receipt,
    color: "bg-module-blue",
    category: "business",
    order: 20,
  },
  moduleNav: {
    basePath: "/sales",
    // A phone's bottom bar takes the first three; the rest open from its More sheet.
    items: SALES_VIEWS.map((view, index) => ({
      path: view.to,
      icon: view.icon,
      labelKey: `sales:${view.key}`,
      titleKey: "sales:title",
      order: (index + 1) * 10,
      mobileBar: index < 3,
      permission: "permission" in view ? view.permission : undefined,
    })),
  },
  readPermission: ["sales:read"],
  routes: [
    { path: "/sales", component: StartPage },
    { path: "/sales/orders", component: OrdersPage },
    { path: "/sales/orders/new", component: NewOrderPage },
    { path: "/sales/orders/:id", component: OrderDetailPage },
    { path: "/sales/prices", component: PricesPage },
    {
      path: "/sales/report",
      component: ReportPage,
      readPermission: ["sales:margin"],
    },
    // The import asks for the write alone; a reader is told so by the page.
    {
      path: "/sales/import",
      component: ImportPage,
      readPermission: ["sales:write", "sales:read"],
    },
    { path: "/sales/guide", component: GuidePage },
  ],
  slots: [
    {
      slot: "partner_tab",
      component: slotComponent(PartnerSales),
      priority: 30,
      tab: {
        key: "sales",
        label: "sales:navigation.title",
        icon: Receipt,
        permission: "sales:read",
      },
    },
  ],
  searchProvider: async (query) => {
    if (!signedInHolds("sales:read")) return [];
    const { items } = await salesApi.orders({ search: query, limit: 5 });
    return items.map((order) => ({
      id: `sales-order-${order.id}`,
      title: order.number,
      subtitle: order.partner_name ?? undefined,
      path: `/sales/orders/${order.id}`,
      module: "sales",
    }));
  },
});
