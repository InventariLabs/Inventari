// The hook lives in the settings layer, which module screens import directly:
// through the module SDK the launcher would download the whole shared barrel.
// This is the door for Core components, which import from no module.
export {
  useOrderEntry,
  type OrderEntry,
} from "@/modules/settings/hooks/useOrderEntry";
