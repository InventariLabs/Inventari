import { lazy } from "react";
import { moduleRegistry, slotComponent } from "@/module-sdk";
import { MODULE } from "./curing";

// Translations need no registration: the module's `i18n/<lang>.json` is
// picked up as the `cured_meats` namespace.
moduleRegistry.register({
  name: MODULE,
  // No screen of its own: everything this module shows is on production's
  // recipe and batch pages, through the two slots below.
  routes: [],
  slots: [
    {
      slot: "maker_recipe_extra",
      component: slotComponent(
        lazy(() => import("./components/CuringCalculator")),
      ),
    },
    {
      slot: "maker_batch_extra",
      component: slotComponent(lazy(() => import("./components/CuringLog"))),
    },
  ],
});
