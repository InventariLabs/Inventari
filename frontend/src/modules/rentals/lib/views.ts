import {
  Boxes,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  Settings,
  Wrench,
} from "lucide-react";

/**
 * The module's views in display order: the module bar on a desktop, the bottom bar and
 * More sheet on a phone.
 */
export const RENTALS_VIEWS = [
  { to: "/rentals", key: "tabs.today", icon: CalendarClock },
  { to: "/rentals/calendar", key: "tabs.calendar", icon: CalendarDays },
  { to: "/rentals/bookings", key: "tabs.bookings", icon: ClipboardList },
  { to: "/rentals/kits", key: "tabs.kits", icon: Boxes },
  { to: "/rentals/blocks", key: "tabs.blocks", icon: Wrench },
  { to: "/rentals/settings", key: "tabs.settings", icon: Settings },
] as const;
