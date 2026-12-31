import { lazy } from "react";
import { BarChart3 } from "lucide-react";
import { moduleRegistry } from "@/lib/moduleRegistry";

const StatsModuleSettingsPage = lazy(
  () => import("./pages/StatsModuleSettingsPage"),
);
const StatsPage = lazy(() => import("./pages/StatsPage"));
const StatsWastePage = lazy(() => import("./pages/StatsWastePage"));

moduleRegistry.register({
  name: "stats",
  // Hidden: no tile, only the colour and the name the module store reads.
  launcher: {
    displayName: "modules:modules.stats.name",
    icon: BarChart3,
    color: "bg-module-indigo",
    hidden: true,
  },
  // The sidebar builds its entries from this list; without one the settings are
  // reachable only by address.
  settingsSections: [
    {
      title: "stats:navigation.settings",
      path: "modules/stats",
      icon: BarChart3,
      component: StatsModuleSettingsPage,
    },
  ],
  readPermission: ["stats:read"],
  routes: [
    { path: "/inventory/stats", component: StatsPage, shell: "inventory" },
    {
      path: "/inventory/stats/analytics",
      component: StatsPage,
      shell: "inventory",
    },
    {
      path: "/inventory/stats/waste",
      component: StatsWastePage,
      shell: "inventory",
    },
    {
      path: "/inventory/stats/reconciliation",
      component: StatsPage,
      shell: "inventory",
    },
  ],
});
