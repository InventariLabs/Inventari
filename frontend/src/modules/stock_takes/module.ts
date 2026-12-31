import { lazy } from "react";
import { ClipboardCheck } from "lucide-react";
import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";

const StockTakesPage = lazy(() => import("./pages/StockTakesPage"));
const CountLocationPage = lazy(() => import("./pages/CountLocationPage"));
const StockTakeCountingPage = lazy(
  () => import("./pages/StockTakeCountingPage"),
);
const StockTakeReportPage = lazy(() => import("./pages/StockTakeReportPage"));
const CountReasonOnLine = lazy(() => import("./components/CountReasonOnLine"));

moduleRegistry.register({
  name: "stock_takes",
  // The counting screens render in the inventory shell, only while this module is
  // on. Keep this scope at /stock-takes: a nested /inventory/stock-takes/* scope
  // would 404 them.
  launcher: {
    displayName: "modules:modules.stock_takes.name",
    icon: ClipboardCheck,
    color: "bg-module-cyan",
    hidden: true,
    linkTo: "/inventory/stock-takes",
  },
  moduleNav: { basePath: "/stock-takes", items: [] },
  slots: [
    {
      slot: "document_detail_line_extra",
      component: slotComponent(CountReasonOnLine),
    },
  ],
  readPermission: ["stock_takes:read"],
  routes: [
    {
      path: "/inventory/stock-takes",
      component: StockTakesPage,
      shell: "inventory",
    },
    {
      path: "/inventory/stock-takes/count",
      component: CountLocationPage,
      shell: "inventory",
    },
    {
      path: "/inventory/stock-takes/:id/counting",
      component: StockTakeCountingPage,
      shell: "inventory",
    },
    {
      path: "/inventory/stock-takes/:id/report",
      component: StockTakeReportPage,
      shell: "inventory",
    },
  ],
});
