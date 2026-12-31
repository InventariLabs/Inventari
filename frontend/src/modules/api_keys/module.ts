import { lazy } from "react";
import { KeyRound } from "lucide-react";
import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";

const ApiKeysPage = lazy(() => import("./pages/ApiKeysPage"));
const AssistantsSection = lazy(() => import("./components/AssistantsSection"));

moduleRegistry.register({
  name: "api_keys",
  launcher: {
    displayName: "api_keys:title",
    icon: KeyRound,
    color: "bg-gray-500",
    category: "integrations",
    order: 210,
    hidden: true,
  },
  // Route handled through settingsSections (renders inside SettingsShell).
  routes: [],
  slots: [
    {
      slot: "organization_people",
      component: slotComponent(AssistantsSection),
      priority: 100,
    },
  ],
  settingsSections: [
    {
      title: "api_keys:title",
      path: "api-keys",
      icon: KeyRound,
      component: ApiKeysPage,
      // The router asks for it on every route, listing included.
      permission: "org:settings:write",
    },
  ],
});
