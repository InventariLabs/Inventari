import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { ScrollRow, useHasPermission } from "@/module-sdk";

import { SALES_VIEWS } from "../lib/views";

/**
 * The module's views as a row of links, below the width at which the shell
 * draws them in its module bar.
 *
 * Each view is a page of its own, so these are navigation, not tabs over
 * panels: the link to the page on screen carries `aria-current="page"`. The
 * row scrolls sideways and keeps every label whole; `ScrollRow` brings the
 * active view into view.
 */
export function SalesTabs() {
  const { t } = useTranslation("sales");
  const held = {
    "sales:margin": useHasPermission("sales:margin"),
    "sales:write": useHasPermission("sales:write"),
  };
  return (
    <nav
      aria-label={t("tabs.label")}
      className="md:hidden -mx-3 border-b border-border px-3"
    >
      <ScrollRow className="flex items-center gap-1">
        <ul className="m-0 flex list-none items-center gap-1 p-0">
          {SALES_VIEWS.filter(
            (view) => !("permission" in view) || held[view.permission],
          ).map((view) => (
            <li key={view.to} className="shrink-0">
              <NavLink
                to={view.to}
                end={view.to === "/sales"}
                className={({ isActive }) =>
                  `flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 py-2.5 text-sm ${
                    isActive
                      ? "border-primary-600 font-semibold text-on"
                      : "border-transparent text-on-muted hover:text-on"
                  }`
                }
              >
                {t(view.key)}
              </NavLink>
            </li>
          ))}
        </ul>
      </ScrollRow>
    </nav>
  );
}
