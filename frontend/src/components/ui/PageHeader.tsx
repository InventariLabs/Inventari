import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { cn } from "@/lib/utils";
import { useNavLeaveGuard } from "@/hooks/useNavLeaveGuard";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { hasHistoryToPop } from "@/hooks/useShellBack";
import type { PageHeaderData } from "@/hooks/useModulePageHeader";

/**
 * A number and the metric unit after it stay on one line: a name ending in
 * "200 ml" that breaks between the two reads as two things.
 */
function keepAmounts(title: string) {
  return title.replace(
    /(\d) (?=(?:mg|g|kg|ml|l|mm|cm|m)(?!\p{L}))/gu,
    "$1\u00a0",
  );
}

interface PageHeaderProps extends PageHeaderData {
  className?: string;
}

export function PageHeader({
  title,
  subtitle,
  subtitleOnPhone = false,
  actions,
  backTo,
  statusBadge,
  className = "",
}: PageHeaderProps) {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const location = useLocation();
  // The back arrow is one of the exits a dirty form must ask about
  // — and it navigates by hand (history pop), so a click-capture
  // guard on a link container does not reach it.
  const { guardNavigate, confirmDialogProps } = useNavLeaveGuard();

  // Use browser history (-1) when possible so the in-page back arrow behaves
  // like the browser back button. Fall back to the explicit `backTo` path
  // (with `replace`) when there is no in-app history to pop — a deep link, or
  // an entry a redirect or the sign-in return replaced.
  const handleBack = () => {
    guardNavigate(() => {
      if (hasHistoryToPop(location)) {
        navigate(-1);
      } else if (backTo) {
        navigate(backTo, { replace: true });
      }
    });
  };

  // The heading is the page's name; the tab, bookmark and history say it too.
  useDocumentTitle(typeof title === "string" ? title : null);

  if (!title && !actions && !backTo) return null;

  return (
    <div className={className}>
      {/* The action bar never shrinks, so a wide set of actions would squeeze
          the title into a column of words. Let the row wrap instead: the title
          asks for the width it takes on one line, and at least 20rem, and the
          actions drop to a line of their own when they no longer fit beside
          it. */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-center gap-2 min-w-0 sm:flex-1 sm:basis-auto sm:min-w-80">
          {backTo && (
            <button
              type="button"
              onClick={handleBack}
              // on mobile the AppShell bar already renders the back
              // button — showing a second identical arrow here doubles the
              // control. Desktop keeps this one (shell back is mobile-only).
              className="hidden sm:inline-flex p-1.5 -ml-1.5 rounded-lg text-on-muted hover:text-on hover:bg-surface-raised transition-colors shrink-0"
              aria-label={t("actions.back")}
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <div className="min-w-0 grow">
            <div className="flex items-center gap-2">
              {title && (
                // A name with no space in it (a recipe or a product takes
                // 200 characters) has nowhere to wrap: the heading and the
                // line under it break inside the word instead of running past
                // the edge over the actions.
                <h1 className="min-w-0 break-words text-lg md:text-xl font-semibold text-on text-balance">
                  {typeof title === "string" ? keepAmounts(title) : title}
                </h1>
              )}
              {statusBadge}
            </div>
            {subtitle && (
              // Fills the title block, and asks for no width of its own.
              <p
                className={cn(
                  "text-sm text-on-muted mt-0.5 w-0 min-w-full break-words",
                  !subtitleOnPhone && "hidden sm:block",
                )}
              >
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {actions && (
          // Callers build the action group as one `flex … shrink-0` div of
          // their own, and below `sm` this wrapper is full-width: a group
          // wider than a phone then ran past the root's overflow-x-hidden
          // and was cut off unreachable (measured on /recipes at 320px in
          // DE: the group was 331px in a 296px row). The wrapper lends every
          // direct child shrink and wrap, so a group that does not fit folds
          // its buttons instead of leaving the screen — the same class fix
          // the ListControlBar row got.
          <div className="flex items-center gap-2 shrink-0 max-w-full w-full sm:w-auto flex-wrap [&>*]:shrink [&>*]:flex-wrap">
            {actions}
          </div>
        )}
      </div>

      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
