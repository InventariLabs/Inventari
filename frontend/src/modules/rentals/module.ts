import { lazy } from "react";
import { CalendarClock } from "lucide-react";
import { moduleRegistry, slotComponent } from "@/module-sdk";

import { AssetRentalHistory } from "./components/AssetRentalHistory";
import { PartnerRentalHistory } from "./components/PartnerRentalHistory";
import { RENTALS_VIEWS } from "./lib/views";

const TodayPage = lazy(() => import("./pages/TodayPage"));
const CalendarPage = lazy(() => import("./pages/CalendarPage"));
const BookingsPage = lazy(() => import("./pages/BookingsPage"));
const NewBookingPage = lazy(() => import("./pages/NewBookingPage"));
const BookingDetailPage = lazy(() => import("./pages/BookingDetailPage"));
const PickupPage = lazy(() => import("./pages/PickupPage"));
const BlocksPage = lazy(() => import("./pages/BlocksPage"));
const KitsPage = lazy(() => import("./pages/KitsPage"));
const RentalsSettingsPage = lazy(() => import("./pages/RentalsSettingsPage"));
const GuidePage = lazy(() => import("./pages/GuidePage"));

moduleRegistry.register({
  name: "rentals",
  launcher: {
    displayName: "rentals:navigation.title",
    description: "rentals:description",
    icon: CalendarClock,
    category: "business",
    order: 30,
  },
  moduleNav: {
    basePath: "/rentals",
    // The phone's bottom bar keeps the module's one entry; the other views are
    // reached there through the row the pages draw (`RentalsTabs`).
    items: RENTALS_VIEWS.map((view, index) => ({
      path: view.to,
      icon: view.icon,
      labelKey: `rentals:${view.key}`,
      titleKey: "rentals:title",
      order: (index + 1) * 10,
      mobileBar: index === 0,
      showOnMobile: index === 0,
    })),
  },
  routes: [
    { path: "/rentals", component: TodayPage },
    { path: "/rentals/calendar", component: CalendarPage },
    { path: "/rentals/bookings", component: BookingsPage },
    { path: "/rentals/bookings/new", component: NewBookingPage },
    { path: "/rentals/bookings/:id", component: BookingDetailPage },
    { path: "/rentals/bookings/:id/pickup", component: PickupPage },
    { path: "/rentals/kits", component: KitsPage },
    { path: "/rentals/blocks", component: BlocksPage },
    { path: "/rentals/settings", component: RentalsSettingsPage },
    { path: "/rentals/guide", component: GuidePage },
  ],
  slots: [
    {
      slot: "partner_tab",
      component: slotComponent(PartnerRentalHistory),
      priority: 40,
      tab: {
        key: "rentals",
        label: "rentals:navigation.title",
        icon: CalendarClock,
        permission: "rentals:read",
      },
    },
    {
      slot: "asset_detail_extra",
      component: slotComponent(AssetRentalHistory),
    },
  ],
});
