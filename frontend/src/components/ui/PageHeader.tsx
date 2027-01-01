import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronLeft } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { cn } from "@/lib/utils";
import { useNavLeaveGuard } from "@/hooks/useNavLeaveGuard";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useBackToScreen } from "@/hooks/useShellBack";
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

/** The link over the title to the level above; "Back" where it has no name. */
function LevelAbove({
  label,
  to,
  onPhone,
  onLeave,
}: {
  label?: string;
  to: string;
  onPhone: boolean;
  onLeave: () => void;
}) {
  const { t } = useTranslation("common");
  return (
    <Link
      data-level-above=""
      to={to}
      onClick={(event) => {
        // A new tab leaves this page, and what is typed on it, as it is.
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        onLeave();
      }}
      className={cn(
        "-ml-1.5 inline-flex min-h-touch max-w-full items-center gap-1 pr-2 text-sm font-medium text-on-primary hover:underline sm:mb-0.5 sm:flex sm:min-h-7 sm:w-fit touch:min-h-touch",
        // The row stays 28px under a finger; the press area reaches 8px over the
        // empty space above it and over the title, which is not pressed. No
        // wider than the title's own minimum, it never meets the actions.
        "sm:touch:-my-2 sm:touch:max-w-80 sm:touch:py-2",
        // On a phone the app bar's arrow goes back; only a page that names its
        // level itself adds the link there.
        !onPhone && "max-sm:hidden",
      )}
    >
      <ChevronLeft size={18} aria-hidden="true" className="shrink-0" />
      {label && <span className="sr-only">{t("actions.back")}: </span>}
      <span className="min-w-0 break-words">{label || t("actions.back")}</span>
    </Link>
  );
}

/** The line under the title. */
function Subtitle({
  children,
  onPhone,
  underLink,
}: {
  children: string;
  onPhone: boolean;
  underLink: boolean;
}) {
  return (
    // Fills the title block, and asks for no width of its own.
    <p
      className={cn(
        "text-sm text-on-muted mt-0.5 w-0 min-w-full break-words",
        !onPhone && "hidden sm:block",
        // A phone held sideways has no height for both: there the link takes
        // the subtitle's line.
        !onPhone && underLink && "[@media(max-height:500px)]:hidden",
      )}
    >
      {children}
    </p>
  );
}

export function PageHeader({
  title,
  subtitle,
  subtitleOnPhone = false,
  actions,
  backTo,
  backLabel,
  parent,
  statusBadge,
  steps,
  className = "",
  titleElsewhere = false,
}: PageHeaderProps) {
  // The link navigates by hand, so it asks a dirty form itself.
  const { guardNavigate, confirmDialogProps } = useNavLeaveGuard();
  const goToBackTo = useBackToScreen(backTo ?? "/");
  const above =
    parent ??
    (backTo && { label: backLabel, to: backTo, onSelect: goToBackTo });

  // The heading is the page's name; the tab, bookmark and history say it too.
  useDocumentTitle(typeof title === "string" ? title : null);

  if (!title && !actions && !above) return null;

  return (
    <div className={className}>
      {above && (
        <LevelAbove
          label={above.label}
          to={above.to}
          onPhone={!!parent}
          onLeave={() => guardNavigate(above.onSelect)}
        />
      )}
      {/* The row wraps so wide actions do not squeeze the title (at least
          20rem). On a phone a `PageActions` page stays one row. */}
      <div
        data-page-header
        className="group/header flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 sm:gap-4 max-md:has-[[data-page-actions=row]]:flex-row max-md:has-[[data-page-actions=row]]:flex-nowrap max-md:has-[[data-page-actions=row]]:items-center max-md:has-[[data-page-actions=row]]:gap-2"
      >
        <div className="flex items-center gap-2 min-w-0 sm:flex-1 sm:basis-auto sm:min-w-80 max-md:group-has-[[data-page-actions=row]]/header:min-w-0 max-md:group-has-[[data-page-actions=row]]/header:grow">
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
              <Subtitle onPhone={subtitleOnPhone} underLink={!!above}>
                {subtitle}
              </Subtitle>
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
