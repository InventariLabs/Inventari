import { lazy } from "react";
import { Webhook } from "lucide-react";
import { moduleRegistry } from "@/lib/moduleRegistry";

const WebhooksPage = lazy(() => import("./pages/WebhooksPage"));

moduleRegistry.register({
  name: "webhooks",
  // Hidden: no tile, only the colour and the name the module store reads.
  launcher: {
    displayName: "modules:modules.webhooks.name",
    icon: Webhook,
    color: "bg-gray-500",
    hidden: true,
  },
  // No flat route: the screen lives in settings, whose shell provides the page
  // header it needs. `/webhooks` is a redirect in App.tsx.
  routes: [],
  settingsSections: [
    {
      title: "webhooks:navigation.webhooks",
      path: "webhooks",
      icon: Webhook,
      component: WebhooksPage,
    },
  ],
});
