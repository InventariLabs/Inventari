import { lazy } from "react";
import { Package } from "lucide-react";
import { moduleRegistry } from "@/module-sdk";

const IndexPage = lazy(() => import("./pages/IndexPage"));

// Everything this module adds to the app is declared here or in a file it
// reaches: routes and nav below, a settings page as `settingsSections`, query
// keys in a queryKeys.ts beside the hooks (never in Core's keys.ts), and
// a slot of its own through a `declare module` in a slots.d.ts (which
// starts with `export {};`, or it replaces the slot map instead of merging). Core's
// App.tsx, keys.ts and slotProps.ts are not edited — docs/FRONTEND_MODULE_GUIDE.md.
moduleRegistry.register({
  name: "sales",
  routes: [
    {
      path: "/sales",
      component: IndexPage,
    },
  ],
  // The launcher lists only modules that declare a tile: without it the module
  // is switched on and then reachable only by its address.
  launcher: {
    displayName: "sales:navigation.title",
    description: "sales:description",
    icon: Package,
    category: "business",
  },
  moduleNav: {
    basePath: "/sales",
    items: [
      {
        // Absolute: the shell links a nav item exactly as written.
        path: "/sales",
        icon: Package,
        labelKey: "sales:navigation.title",
      },
    ],
  },
});
