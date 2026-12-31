import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Focus } from "lucide-react";
import { useModules } from "@/contexts/ModulesContext";
import { useHasPermission } from "@/hooks/useHasPermission";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { makeTDynamic } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";

/**
 * Header marker naming the one shown module. A member's own choice is left right
 * here; the organization's links admins to Settings → Workspace mode. Nothing
 * when not focused or unknown.
 */
export function FocusModeMarker() {
  const { t } = useTranslation("common");
  const {
    focusModule,
    focusIsPersonal,
    focusStatus = "ready",
    personal,
  } = useModules();
  const isAdmin = useHasPermission("admin:access");

  if (!focusModule || focusStatus !== "ready") return null;
  const displayName =
    moduleRegistry.getModule(focusModule)?.launcher?.displayName;
  if (!displayName) return null;

  const moduleName = makeTDynamic(t)(displayName);
  const className =
    "flex items-center gap-1.5 min-w-0 rounded-lg px-1.5 py-1 text-xs text-on-muted";
  // The module comes first and the sentence second, so a narrow header
  // truncates the sentence and never the one thing the marker names.
  // The space between them is drawn nowhere; it keeps the two apart as text.
  const body = (note: string, noteClassName?: string) => (
    <>
      <Focus
        size={14}
        className="hidden sm:block shrink-0"
        aria-hidden="true"
      />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="line-clamp-2 font-medium text-on">{moduleName}</span>{" "}
        <span className={cn("truncate", noteClassName)}>{note}</span>
      </span>
    </>
  );

  // An action is named by the words on it, so a voice command reaches it.
  const actionLabel = (note: string) => `${moduleName}. ${note}`;
  const actionClassName = `${className} min-h-touch md:min-h-0 hover:bg-surface-raised hover:text-on transition-colors`;

  if (focusIsPersonal) {
    return (
      <button
        type="button"
        onClick={() => personal?.choose(null)}
        disabled={personal?.saving}
        aria-label={actionLabel(t("focusMarker.showAll"))}
        title={t("focusLock.showAll")}
        className={`${actionClassName} text-left`}
      >
        {body(t("focusMarker.showAll"), "text-on-primary")}
      </button>
    );
  }

  if (isAdmin) {
    return (
      <Link
        to="/settings/my-modules"
        aria-label={actionLabel(t("focusMarker.mode"))}
        title={t("focusLock.exit")}
        className={actionClassName}
      >
        {body(t("focusMarker.mode"))}
      </Link>
    );
  }

  return (
    <span
      className={className}
      title={t("focusMarker.memberLabel", { module: moduleName })}
    >
      {body(t("focusMarker.memberMode"))}
    </span>
  );
}
