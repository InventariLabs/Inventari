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
 * wider than a tab. The gaps in `order` hold the tabs single-module mode adds
 * between the views and the settings.
 */
export const RENTALS_VIEWS = [
  {
    to: "/rentals",
    key: "tabs.today",
    shortKey: "tabs.todayShort",
    icon: CalendarClock,
    order: 10,
  },
  { to: "/rentals/requests", key: "tabs.requests", icon: Inbox, order: 15 },
  {
    to: "/rentals/calendar",
    key: "tabs.calendar",
    icon: CalendarDays,
    order: 20,
  },
  {
    to: "/rentals/bookings",
    key: "tabs.bookings",
    shortKey: "tabs.bookingsShort",
    icon: ClipboardList,
    order: 30,
  },
  { to: "/rentals/kits", key: "tabs.kits", icon: Boxes, order: 32 },
  { to: "/rentals/blocks", key: "tabs.blocks", icon: Wrench, order: 34 },
  // Settings sit last in the module bar, always (UI_GUIDELINES §2.14).
  { to: "/rentals/settings", key: "tabs.settings", icon: Settings, order: 90 },
] as const;
