import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ChevronLeft } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { cn } from "@/lib/utils";
import { useNavLeaveGuard } from "@/hooks/useNavLeaveGuard";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { hasHistoryToPop } from "@/hooks/useShellBack";
import type { PageHeaderData } from "@/hooks/useModulePageHeader";

/** Keeps a number and its metric unit on one line ("200 ml"). */
function keepAmounts(title: string) {
  return title.replace(
    /(\d) (?=(?:mg|g|kg|ml|l|mm|cm|m)(?!\p{L}))/gu,
    "$1\u00a0",
  );
}

interface PageHeaderProps extends PageHeaderData {
  className?: string;
  /** The title is already on the screen as its heading (a phone's bar): draw
   * none here, and still name the tab after it. */
  titleElsewhere?: boolean;
}

export function PageHeader({
  title,
  subtitle,
  subtitleOnPhone = false,
  actions,
  backTo,
  parent,
  statusBadge,
  steps,
  className = "",
  titleElsewhere = false,
}: PageHeaderProps) {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const location = useLocation();
  // The back arrow navigates by hand, so it asks a dirty form itself.
  const { guardNavigate, confirmDialogProps } = useNavLeaveGuard();

  // Pop when there is in-app history; else (deep link, redirected or sign-in
  // return entry) go to `backTo` with `replace`.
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
      {/* The row wraps so wide actions do not squeeze the title (at least
          20rem). On a phone a `PageActions` page stays one row. */}
      <div
        data-page-header
        className="group/header flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 sm:gap-4 max-md:has-[[data-page-actions=row]]:flex-row max-md:has-[[data-page-actions=row]]:flex-nowrap max-md:has-[[data-page-actions=row]]:items-center max-md:has-[[data-page-actions=row]]:gap-2"
      >
        <div className="flex items-center gap-2 min-w-0 sm:flex-1 sm:basis-auto sm:min-w-80 max-md:group-has-[[data-page-actions=row]]/header:min-w-0 max-md:group-has-[[data-page-actions=row]]/header:grow">
          {backTo && (
            <button
              type="button"
              onClick={handleBack}
              // Desktop only: on mobile the AppShell bar has the back button.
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
              {title && !titleElsewhere && (
                // `break-words`: a 200-character name with no space must not run
                // over the actions.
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
        {steps && (
          // Its own line until all three fit on one.
          <div className="order-last hidden basis-full pb-2 md:block 2xl:order-none 2xl:basis-auto 2xl:pb-0">
            {steps}
          </div>
        )}
        {actions && (
          // The wrapper lets each child shrink and wrap, so a caller's `shrink-0`
          // action group wider than a phone folds instead of being clipped by the
          // root's `overflow-x-hidden`.
          <div
            data-page-header-actions
            className={cn(
              "flex items-center gap-2 shrink-0 max-w-full w-full sm:w-auto flex-wrap [&>*]:shrink [&>*]:flex-wrap max-md:has-[[data-page-actions=row]]:w-auto",
              // Grows as the title does, which leaves the steps in the middle.
              steps && "2xl:grow 2xl:justify-end",
            )}
          >
            {actions}
          </div>
        )}
      </div>

      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
