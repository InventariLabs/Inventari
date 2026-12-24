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
   * The exact key to ask about, when the screen is not guarded by its own
   * module's `:write`.
   *
   * Some are not: the API keys list is guarded by
   * `org:settings:write`, because issuing a key that can act as the
   * organization is an organization setting rather than something the module
   * owns; the approval workflows are guarded by `approvals:configure`, which
   * that module declares alongside a `:write` meaning something else
   * entirely. Naming the key here is what keeps the notice and the endpoint
   * asking the same question — `module` still says whose screen it is.
   *
   * A screen that other modules' read keys open as well (the categories, a
   * product's card) names its `:write` key here too: whoever is looking at it
   * can read it, with or without `module`'s own read.
   */
  permission?: string;
  /**
   * Which right the hidden actions needed.
   *
   * `write` is the ordinary case: this account may not change the records.
   * `manage` is the narrower one — it may change the records but not how the
   * module behaves — and only modules declaring a `:manage` key have it.
   * With an explicit `permission` the boundary is that key's, not the
   * module's manage right, so the notice does not send the reader to
   * whoever manages the module.
   */
  right?: "write" | "manage";
  /**
   * For a screen that is only a form. With nothing on it to look at, "you can
   * view this" would be false: the notice says the account cannot do this and
   * links to the screen it can view.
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
 * One line saying why this screen has no buttons on it.
 *
 * Hiding the write actions from an account that may not write is only half an
 * answer. A list that loses its "Add", "Import" and eight bulk actions and
 * carries none reads as a broken page, not as a boundary — the reader has
 * no way to tell "you may not" from "it failed to load". So a module page that
 * hides its actions says this instead, in the same words the module settings
 * screen already uses for the same situation.
 *
 * An account that lacks the module's read permission gets a different
 * sentence: it cannot see the records at all, which "you can view this" would
 * contradict.
 *
 * Renders nothing for an account that holds the right, which is what lets a
 * page place it unconditionally. One that may write and not read is served by
 * a form or an import, and a list it cannot read answers with its own refusal.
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
  // "Your account can read this module" is only true of an account that holds
  // the read key. A screen guarded by an explicit key (API keys, approval
  // workflows) is not a module read screen, so the question is not asked there.
  const canRead = useHasPermission(`${module}:read`);
  const cannotRead = !permission && !canRead;

  const granted = permission
    ? holdsExplicit
    : right === "manage"
      ? canManage
      : canWrite;
  if (granted) return null;

  // "You can use this, not reconfigure it" is false for an account that
  // cannot write in the module either — a viewer may open the screen and
  // nothing more. The manage sentence is for someone with the records but
  // not the settings.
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
