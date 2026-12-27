import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link } from "react-router-dom";
import { Eye, Lock } from "lucide-react";

import { useCanManage, useCanWrite } from "@/hooks/useCanWrite";
import { useHasPermission } from "@/hooks/useHasPermission";

interface ReadOnlyNoticeProps {
  /** Backend module name — the namespace its permission keys live under. */
  module: string;
  /**
   * The exact key to check when it is not the module's `:write` (API keys use
   * `org:settings:write`, approval workflows `approvals:configure`), so the
   * notice asks what the endpoint asks. A screen other modules' read keys also
   * open (categories, product card) names its `:write` here too, as its viewer
   * can read it without `module`'s read.
   */
  permission?: string;
  /**
   * The missing right: `write` (change records) or `manage` (change module
   * behaviour; only modules with a `:manage` key). With an explicit `permission`,
   * the notice does not send the reader to the module manager.
   */
  right?: "write" | "manage";
  /**
   * For a form-only screen, where "you can view this" would be false: says so and
   * links to the viewable screen.
   */
  instead?: { to: string; label: string };
}

function noticeText(
  t: TFunction<"common">,
  {
    cannotRead,
    formOnly,
    manageOnly,
  }: { cannotRead: boolean; formOnly: boolean; manageOnly: boolean },
): [title: string, hint: string] {
  if (cannotRead) {
    return [t("common:access.noRead"), t("common:access.noReadHint")];
  }
  if (formOnly) {
    return [t("common:access.cannotDo"), t("common:access.cannotDoHint")];
  }
  if (manageOnly) {
    return [t("common:access.manageOnly"), t("common:access.manageOnlyHint")];
  }
  return [t("common:access.readOnly"), t("common:access.readOnlyHint")];
}

/**
 * Says why a screen has no write buttons, so it does not look broken. Without the
 * module's read permission it says so instead. Renders nothing for an account
 * that holds the right, so place it unconditionally.
 */
export function ReadOnlyNotice({
  module,
  right = "write",
  permission,
  instead,
}: ReadOnlyNoticeProps) {
  const { t } = useTranslation("common");
  const canWrite = useCanWrite(module);
  const canManage = useCanManage(module);
  // Hooks cannot be called conditionally, so the explicit key is always
  // asked about and only consulted when one was given.
  const holdsExplicit = useHasPermission(permission ?? `${module}:write`);
  // "You can view" needs the read key; a screen guarded by an explicit key is not
  // a module read screen.
  const canRead = useHasPermission(`${module}:read`);
  const cannotRead = !permission && !canRead;

  const granted = permission
    ? holdsExplicit
    : right === "manage"
      ? canManage
      : canWrite;
  if (granted) return null;

  // The manage sentence only for someone who can write; a viewer can change
  // nothing.
  const manageOnly = right === "manage" && !permission && canWrite;
  const [title, hint] = noticeText(t, {
    cannotRead,
    formOnly: instead !== undefined,
    manageOnly,
  });

  const Icon = cannotRead ? Lock : Eye;

  return (
    <div
      className="flex items-start gap-2 rounded-xl bg-surface-inset px-4 py-3 text-on-secondary"
      role="note"
    >
      <Icon size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div>
        <p className="text-sm font-medium text-on">{title}</p>
        <p className="text-sm">{hint}</p>
        {instead && !cannotRead && (
          <Link
            to={instead.to}
            className="mt-1 inline-block text-sm font-medium text-on-primary underline underline-offset-2"
          >
            {instead.label}
          </Link>
        )}
      </div>
    </div>
  );
}
