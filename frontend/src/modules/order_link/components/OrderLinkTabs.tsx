import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { useHasPermission } from "@/module-sdk";

import { VIEWS } from "../lib/views";

/** The two views as a row of links, where the shell draws no module bar. */
export function OrderLinkTabs() {
  const { t } = useTranslation("order_link");
  // Both views ask for the one key: without it neither link leads anywhere.
  const canManage = useHasPermission("order_link:manage");
  if (!canManage) return null;
  return (
    <nav aria-label={t("navigation.views")} className="md:hidden">
      <ul className="m-0 flex list-none flex-wrap gap-1 border-b border-border p-0">
        {VIEWS.map((view) => (
          <li key={view.to}>
            <NavLink
              to={view.to}
              end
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
