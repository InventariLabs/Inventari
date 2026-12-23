import { lazy } from "react";
import { Users } from "lucide-react";
import { moduleRegistry } from "@/lib/moduleRegistry";

const PartnersPage = lazy(() => import("./pages/PartnersPage"));
const PartnerPage = lazy(() => import("./pages/PartnerPage"));

moduleRegistry.register({
  name: "partners",
  launcher: {
    displayName: "partners:title",
    description: "partners:launcher.description",
    icon: Users,
    color: "bg-rose-500",
    category: "business",
    order: 80,
  },
  readPermission: ["partners:read"],
  routes: [
    { path: "/partners", component: PartnersPage },
    { path: "/partners/:id", component: PartnerPage },
  ],
  moduleNav: {
    basePath: "/partners",
    items: [
      {
        path: "/partners",
        icon: Users,
        labelKey: "partners:title",
        titleKey: "partners:title",
        subtitleKey: "partners:subtitle",
        order: 10,
      },
    ],
  },
  slots: [],
});
