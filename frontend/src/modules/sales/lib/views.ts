import { ClipboardList, Home, Tag, Upload } from "lucide-react";

/**
 * The module's views, in the order they are read.
 *
 * One list for both navigations: the shell's module bar on a desktop, and the
 * row `SalesTabs` draws on a phone, where the shell has no module bar.
 */
export const SALES_VIEWS = [
  { to: "/sales", key: "tabs.start", icon: Home },
  { to: "/sales/orders", key: "tabs.orders", icon: ClipboardList },
  { to: "/sales/prices", key: "tabs.prices", icon: Tag },
  { to: "/sales/import", key: "tabs.import", icon: Upload },
] as const;
