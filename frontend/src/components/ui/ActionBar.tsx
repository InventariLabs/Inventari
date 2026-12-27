import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Button, type ButtonProps } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { useActionBarClaim } from "@/store/actionBarStore";

/** Below `md`, where the bar is the bottom of the screen. */
export const PHONE_QUERY = "(max-width: 767px)";

export interface ActionBarButton {
  /** Names a button that changes places in a phone's bar, so that it stays
   *  the same element and can be given the focus back. */
  id?: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  isLoading?: boolean;
  /** Shown from `md` up; a phone's bar holds words alone. */
  icon?: ReactNode;
  /** The look from `md` up. On a phone the bar decides: the step that is due
   *  is filled, the other one is an outline. */
  variant?: ButtonProps["variant"];
  testId?: string;
}

interface BarContent {
  /** The step that is due: the one filled button, on the right. */
  next: ActionBarButton;
  /** At most one more, an outline button on the left. */
  second?: ActionBarButton;
  /** What stands over the buttons: a count, why the last press failed. */
  children?: ReactNode;
  /** Names the bar as a landmark when it holds more than a page's actions. */
  label?: string;
}

/** Keeps a root variable at the height of the box while it is on screen. */
function usePublishedHeight(
  box: RefObject<HTMLElement | null>,
  variable: string,
  gap: number,
  enabled = true,
) {
  useLayoutEffect(() => {
    const bar = box.current;
    if (!enabled || !bar || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const publish = () => {
      root.style.setProperty(
        variable,
        `${Math.ceil(bar.getBoundingClientRect().height) + gap}px`,
      );
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty(variable);
    };
  }, [box, variable, gap, enabled]);
}

/**
 * The bar itself, fixed to the bottom of a phone's screen in the place of the
 * module's navigation. It takes over that navigation's height variable, so
 * the page's bottom padding, the scroll padding and everything stacked on the
 * navigation clear the bar without knowing about it.
 *
 * Drawn outside the page: an ancestor with a transform would otherwise become
 * the box it is fixed to.
 */
export function PhoneActionBar({ next, second, children, label }: BarContent) {
  const { t } = useTranslation("common");
  const row = useRef<HTMLDivElement>(null);
  usePublishedHeight(row, "--mobile-nav-height", 0);
  return createPortal(
    <div
      role="region"
      aria-label={label ?? t("actions.title")}
      data-testid="action-bar"
      className="fixed inset-x-0 bottom-0 z-[var(--z-module-nav)] border-t border-border bg-surface-card pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] print:hidden"
    >
      <div ref={row} className="space-y-2 px-3 py-2">
        {children}
        <div className="flex gap-2">
          {second && (
            <BarButton key={second.id} button={second} variant="outline" />
          )}
          <BarButton key={next.id} button={next} variant="default" />
        </div>
      </div>
    </div>,
    document.body,
  );
}

function BarButton({
  button,
  variant,
}: {
  button: ActionBarButton;
  variant: "default" | "outline";
}) {
  return (
    <Button
      type="button"
      variant={variant}
      size="content"
      // One height whatever the words: two lines of a long label fit in it.
      className="hit-y h-control-lg min-w-0 flex-1 px-2 leading-tight"
      disabled={button.disabled}
      isLoading={button.isLoading}
      onClick={button.onClick}
      data-testid={button.testId}
    >
      {button.label}
    </Button>
  );
}

interface ActionBarProps extends BarContent {
  /** Off while the bar would cover what the reader has to do first: a phone
   *  then finds the buttons at the end of the page. */
  pinnedOnPhone?: boolean;
  /** From `md` up the buttons stand at the end of their form instead of
   *  floating over the page. */
  inline?: boolean;
  className?: string;
}

/**
 * The buttons a page ends in: the step that is due, and at most one beside
 * it. On a phone they are the bar at the bottom of the screen; from `md` up,
 * a card that stays in reach under a long page.
 */
export function ActionBar({
  next,
  second,
  children,
  label,
  pinnedOnPhone = true,
  inline = false,
  className,
}: ActionBarProps) {
  const isPhone = useMediaQuery(PHONE_QUERY);
  const pinned = useActionBarClaim("page", isPhone && pinnedOnPhone);
  const card = useRef<HTMLDivElement>(null);
  const floats = !isPhone && !inline;
  // The card floats over the page, so a field the browser scrolls into view
  // would land beneath it: the shell's scroll padding reads this height plus
  // the half-rem gap under the card.
  usePublishedHeight(card, "--sticky-action-clearance", 8, floats);

  if (pinned) {
    return (
      <PhoneActionBar next={next} second={second} label={label}>
        {children}
      </PhoneActionBar>
    );
  }

  const buttons = (
    <>
      {second && <FlowButton button={second} fallback="outline" />}
      <FlowButton button={next} fallback="default" />
    </>
  );
  if (inline) {
    return (
      <div
        data-testid="action-bar"
        className={cn(
          "flex gap-2 max-md:[&>button]:flex-1 md:justify-end",
          className,
        )}
      >
        {buttons}
      </div>
    );
  }
  return (
    <Card
      ref={card}
      data-testid="action-bar"
      role={label ? "region" : undefined}
      aria-label={label}
      className={cn(
        "flex flex-wrap items-center gap-3 p-4 shadow-lg",
        floats && "sticky bottom-2 z-[var(--z-sticky)]",
        className,
      )}
    >
      {children}
      <div className="flex gap-3 max-md:w-full max-md:[&>button]:flex-1 md:ml-auto">
        {buttons}
      </div>
    </Card>
  );
}

function FlowButton({
  button,
  fallback,
}: {
  button: ActionBarButton;
  fallback: ButtonProps["variant"];
}) {
  return (
    <Button
      type="button"
      variant={button.variant ?? fallback}
      leftIcon={button.icon}
      disabled={button.disabled}
      isLoading={button.isLoading}
      onClick={button.onClick}
      data-testid={button.testId}
    >
      {button.label}
    </Button>
  );
}
