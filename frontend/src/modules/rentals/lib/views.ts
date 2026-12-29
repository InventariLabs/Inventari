import {
  Boxes,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  Inbox,
  Settings,
  Wrench,
} from "lucide-react";

/**
 * The module's views in display order: the module bar on a desktop, the bottom bar and
 * More sheet on a phone. `shortKey` names a view in the bar where the full word is
 * wider than a tab.
 */
export const RENTALS_VIEWS = [
  {
    to: "/rentals",
    key: "tabs.today",
    shortKey: "tabs.todayShort",
    icon: CalendarClock,
  },
  { to: "/rentals/requests", key: "tabs.requests", icon: Inbox },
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
