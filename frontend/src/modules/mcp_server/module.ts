import { lazy } from "react";
import { Server } from "lucide-react";
import { moduleRegistry } from "@/module-sdk";

const IndexPage = lazy(() => import("./pages/IndexPage"));
const McpServerSettingsPage = lazy(
  () => import("./pages/McpServerSettingsPage"),
);

moduleRegistry.register({
  name: "mcp_server",
  // How to connect a client, the same for every role.
  readPermission: [],
  routes: [
    {
      path: "/mcp-server",
      component: IndexPage,
    },
  ],
  // The launcher lists only modules that declare a tile: without it the module
  // is switched on and then reachable only by its address.
  launcher: {
    displayName: "mcp_server:navigation.title",
    description: "mcp_server:description",
    icon: Server,
    category: "business",
  },
  // The settings sidebar builds its entries from this list; the page's own link
  // to the settings lands on a screen the sidebar has to name.
  settingsSections: [
    {
      title: "mcp_server:navigation.title",
      path: "modules/mcp_server",
      icon: Server,
      component: McpServerSettingsPage,
    },
  ],
  moduleNav: {
    basePath: "/mcp-server",
    items: [
      {
        // Absolute: the shell links a nav item exactly as written.
        path: "/mcp-server",
        icon: Server,
        labelKey: "mcp_server:navigation.title",
      },
    ],
  },
});
