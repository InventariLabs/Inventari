import { lazy } from "react";
import { Link, Link2, Settings } from "lucide-react";
import { moduleRegistry, slotComponent } from "@/module-sdk";

import { PartnerOrderLink } from "./components/PartnerOrderLink";
import { VIEWS } from "./lib/views";

const LinksPage = lazy(() => import("./pages/LinksPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const GuidePage = lazy(() => import("./pages/GuidePage"));

moduleRegistry.register({
  name: "order_link",
  launcher: {
    displayName: "order_link:navigation.title",
    description: "order_link:description",
    icon: Link,
    category: "business",
    order: 25,
  },
  moduleNav: {
    basePath: "/order-link",
    items: [
      { ...VIEWS[0], icon: Link2, order: 10, mobileBar: true },
      // Settings come last, and on a phone are reached from the pages' row.
      { ...VIEWS[1], icon: Settings, order: 20, showOnMobile: false },
    ].map(({ to, key, ...item }) => ({
      ...item,
      path: to,
      labelKey: `order_link:${key}`,
      titleKey: "order_link:navigation.title",
      permission: "order_link:manage",
    })),
  },
  readPermission: ["order_link:manage"],
  routes: [
    { path: "/order-link", component: LinksPage },
    { path: "/order-link/settings", component: SettingsPage },
    { path: "/order-link/guide", component: GuidePage },
  ],
  slots: [
    {
      slot: "partner_tab",
      component: slotComponent(PartnerOrderLink),
      priority: 35,
      tab: {
        key: "order_link",
        label: "order_link:tab.title",
        icon: Link,
        permission: "order_link:manage",
      },
    },
  ],
});
