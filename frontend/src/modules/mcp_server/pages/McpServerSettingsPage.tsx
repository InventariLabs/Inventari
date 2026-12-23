import ModuleSettingsPage from "@/modules/settings/pages/ModuleSettingsPage";

/** The MCP Server's allowed hosts and origins, reachable from the settings sidebar. */
export default function McpServerSettingsPage() {
  return <ModuleSettingsPage moduleName="mcp_server" />;
}
