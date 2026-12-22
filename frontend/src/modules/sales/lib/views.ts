import { BarChart3, ClipboardList, Home, Tag, Upload } from "lucide-react";

/**
 * The module's views, in the order they are read: the shell's module bar on a
 * desktop, and its bottom bar and More sheet on a phone.
 * A view with a `permission` is listed only to who holds it.
 */
export const SALES_VIEWS = [
  { to: "/sales", key: "tabs.start", icon: Home },
  { to: "/sales/orders", key: "tabs.orders", icon: ClipboardList },
  { to: "/sales/prices", key: "tabs.prices", icon: Tag },
  {
    to: "/sales/report",
    key: "tabs.report",
    icon: BarChart3,
    permission: "sales:margin",
  },
  {
    to: "/sales/import",
    key: "tabs.import",
    icon: Upload,
    permission: "sales:write",
  },
] as const;
