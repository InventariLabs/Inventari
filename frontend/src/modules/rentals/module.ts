import { lazy } from "react";
import { CalendarClock } from "lucide-react";
import { moduleRegistry, slotComponent } from "@/module-sdk";

import { AssetRentalHistory } from "./components/AssetRentalHistory";
import { PartnerRentalHistory } from "./components/PartnerRentalHistory";
import { RequestsBadge } from "./components/RequestsBadge";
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
const RequestsPage = lazy(() => import("./pages/RequestsPage"));
const CustomerPagePage = lazy(() => import("./pages/CustomerPagePage"));
const GuidePage = lazy(() => import("./pages/GuidePage"));

moduleRegistry.register({
  name: "rentals",
  launcher: {
    displayName: "rentals:navigation.title",
    mobileDisplayName: "rentals:navigation.titleShort",
    description: "rentals:description",
    icon: CalendarClock,
    category: "business",
    order: 30,
  },
  moduleNav: {
    basePath: "/rentals",
    // A phone's bottom bar takes the first four; the rest open from its More sheet.
    items: RENTALS_VIEWS.map((view, index) => ({
      path: view.to,
      icon: view.icon,
      labelKey: `rentals:${view.key}`,
      mobileLabelKey:
        "shortKey" in view ? `rentals:${view.shortKey}` : undefined,
      titleKey: "rentals:title",
      order: (index + 1) * 10,
      mobileBar: index < 4,
      ...(view.to === "/rentals/requests" && {
        Badge: RequestsBadge,
        matchPaths: ["/rentals/customer-page"],
      }),
    })),
  },
  readPermission: ["rentals:read"],
  routes: [
    { path: "/rentals", component: TodayPage },
    { path: "/rentals/requests", component: RequestsPage },
    { path: "/rentals/customer-page", component: CustomerPagePage },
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
