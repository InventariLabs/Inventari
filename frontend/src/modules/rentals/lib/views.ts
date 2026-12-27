import {
  Boxes,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  Settings,
  Wrench,
} from "lucide-react";

/**
 * The module's views, in the order they are read: the shell's module bar on a
 * desktop, and its bottom bar and More sheet on a phone. `shortKey` names a view in the bar
 * where the full word is wider than a tab.
 */
export const RENTALS_VIEWS = [
  {
    to: "/rentals",
    key: "tabs.today",
    shortKey: "tabs.todayShort",
    icon: CalendarClock,
  },
  { to: "/rentals/calendar", key: "tabs.calendar", icon: CalendarDays },
  {
    to: "/rentals/bookings",
    key: "tabs.bookings",
    shortKey: "tabs.bookingsShort",
    icon: ClipboardList,
  },
  { to: "/rentals/kits", key: "tabs.kits", icon: Boxes },
  { to: "/rentals/blocks", key: "tabs.blocks", icon: Wrench },
  { to: "/rentals/settings", key: "tabs.settings", icon: Settings },
] as const;
