import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ChevronLeft } from "lucide-react";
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
  parent,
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
      {parent && (
        <Link
          to={parent.to}
          onClick={(event) => {
            event.preventDefault();
            guardNavigate(parent.onSelect);
          }}
          className="-ml-1.5 inline-flex min-h-touch max-w-full items-center gap-1 pr-2 text-sm font-medium text-on-primary hover:underline"
        >
          <ChevronLeft size={18} aria-hidden="true" className="shrink-0" />
          <span className="sr-only">{t("actions.back")}: </span>
          <span className="min-w-0 break-words">{parent.label}</span>
        </Link>
      )}
      {/* The action bar never shrinks, so a wide set of actions would squeeze
          the title into a column of words. Let the row wrap instead: the title
          asks for the width it takes on one line, and at least 20rem, and the
          actions drop to a line of their own when they no longer fit beside
          it. On a phone a page that lists its actions (`PageActions`) has
          one row whatever it offers. */}
      <div
        data-page-header
        className="group/header flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 sm:gap-4 max-md:has-[[data-page-actions=row]]:flex-row max-md:has-[[data-page-actions=row]]:flex-nowrap max-md:has-[[data-page-actions=row]]:items-center max-md:has-[[data-page-actions=row]]:gap-2"
      >
        <div className="flex items-center gap-2 min-w-0 sm:flex-1 sm:basis-auto sm:min-w-80 max-md:group-has-[[data-page-actions=row]]/header:min-w-0 max-md:group-has-[[data-page-actions=row]]/header:grow">
          {backTo && (
            <button
              type="button"
              onClick={handleBack}
              // on mobile the AppShell bar already renders the back
              // button — showing a second identical arrow here doubles the
              // control. Desktop keeps this one (shell back is mobile-only).
              className="hidden sm:inline-flex p-1.5 -ml-1.5 rounded-lg text-on-muted hover:text-on hover:bg-surface-raised transition-colors shrink-0 touch:-my-[7px] touch:-ml-[13px] touch:-mr-[7px] touch:min-h-touch touch:min-w-touch touch:items-center touch:justify-center"
              aria-label={t("actions.back")}
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <div className="min-w-0 grow">
            {/* In sentence case a status leaves a document number the room it
                needs beside it on a 320px screen. */}
            <div className="flex items-center gap-2 max-md:[&_[data-slot=badge]]:normal-case max-md:[&_[data-slot=badge]]:tracking-normal">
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
          <div
            data-page-header-actions
            className="flex items-center gap-2 shrink-0 max-w-full w-full sm:w-auto flex-wrap [&>*]:shrink [&>*]:flex-wrap max-md:has-[[data-page-actions=row]]:w-auto"
          >
            {actions}
          </div>
        )}
      </div>

      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
