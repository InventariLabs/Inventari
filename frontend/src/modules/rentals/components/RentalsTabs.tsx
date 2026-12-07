import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { ScrollRow } from "@/module-sdk";

const TABS = [
  { to: "/rentals", key: "tabs.today", end: true },
  { to: "/rentals/calendar", key: "tabs.calendar", end: false },
  { to: "/rentals/bookings", key: "tabs.bookings", end: false },
  { to: "/rentals/kits", key: "tabs.kits", end: false },
  { to: "/rentals/blocks", key: "tabs.blocks", end: false },
] as const;

/**
 * The module's views as a row of links.
 *
 * Each view is a page of its own, so these are navigation, not tabs over
 * panels: the link to the page on screen carries `aria-current="page"`.
 */
export function RentalsTabs() {
  const { t } = useTranslation("rentals");
  return (
    <ScrollRow>
      <nav aria-label={t("tabs.label")}>
        <ul className="m-0 flex list-none gap-1 border-b border-border p-0">
          {TABS.map((tab) => (
            <li key={tab.to}>
              <NavLink
                to={tab.to}
                end={tab.end}
                className={({ isActive }) =>
                  `flex min-h-11 items-center border-b-2 px-3.5 py-2.5 text-sm ${
                    isActive
                      ? "border-primary-600 font-semibold text-on"
                      : "border-transparent text-on-muted hover:text-on"
                  }`
                }
              >
                {t(tab.key)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </ScrollRow>
  );
}
