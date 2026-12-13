import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { useHasPermission } from "@/module-sdk";

import { SALES_VIEWS } from "../lib/views";

/**
 * The module's views as a row of links, below the width at which the shell
 * draws them in its module bar.
 *
 * Each view is a page of its own, so these are navigation, not tabs over
 * panels: the link to the page on screen carries `aria-current="page"`.
 */
export function SalesTabs() {
  const { t } = useTranslation("sales");
  const withMargin = useHasPermission("sales:margin");
  return (
    <nav aria-label={t("tabs.label")} className="md:hidden">
      <ul className="m-0 flex list-none flex-wrap gap-1 border-b border-border p-0">
        {SALES_VIEWS.filter(
          (view) => !("permission" in view) || withMargin,
        ).map((view) => (
          <li key={view.to}>
            <NavLink
              to={view.to}
              end={view.to === "/sales"}
              className={({ isActive }) =>
                `flex min-h-11 items-center border-b-2 px-3 py-2.5 text-sm ${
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
    </nav>
  );
}
