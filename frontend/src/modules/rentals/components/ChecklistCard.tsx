import type { ComponentProps, ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";

import {
  ActionBar,
  Button,
  PHONE_QUERY,
  buttonVariants,
  cn,
  useMediaQuery,
} from "@/module-sdk";

type BarButton = ComponentProps<typeof ActionBar>["next"];

/** What the booking's current stage takes, outlined while something is due. */
export function ChecklistCard({
  title,
  aside,
  tone = "due",
  testId = "booking-checklist",
  children,
}: {
  title: string;
  aside?: ReactNode;
  tone?: "due" | "late" | "quiet";
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section
      data-testid={testId}
      className={cn(
        "min-w-0 overflow-hidden rounded-xl bg-surface-card",
        tone === "due" && "ring-2 ring-primary-700",
        tone === "late" && "ring-2 ring-destructive",
        tone === "quiet" && "border border-border",
      )}
    >
      <div
        className={cn(
          "flex min-h-record-row flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-4 py-3 md:px-5",
          tone === "due" && "bg-primary-50",
          tone === "late" && "bg-red-50",
        )}
      >
        <h2 className="m-0 min-w-0 text-lg font-semibold [overflow-wrap:anywhere] md:text-xl">
          {title}
        </h2>
        {aside}
      </div>
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

/**
 * One thing the stage takes. The mark repeats what the booking holds, so it is a
 * picture and not a control.
 */
export function CheckRow({
  done,
  title,
  note,
  actions,
  children,
  testId,
}: {
  done: boolean;
  title: string;
  note?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  testId?: string;
}) {
  const { t } = useTranslation("rentals");
  return (
    <div data-testid={testId} className="flex gap-3 px-4 py-4 md:gap-4 md:px-5">
      <span
        role="img"
        aria-label={done ? t("checklist.done") : t("checklist.open")}
        className={cn(
          "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md",
          done
            ? "bg-primary-700 text-primary-foreground"
            : "bg-surface-card ring-2 ring-inset ring-gray-400",
        )}
      >
        {done ? <Check size={16} aria-hidden="true" /> : null}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="min-w-0 self-start max-md:basis-full md:flex-1 md:basis-60">
            <h3 className="m-0 text-sm font-semibold tabular-nums [overflow-wrap:anywhere]">
              {title}
            </h3>
            {note ? (
              <div className="text-xs text-on-muted tabular-nums [overflow-wrap:anywhere]">
                {note}
              </div>
            ) : null}
          </div>
          {actions ? (
            <div className="flex flex-wrap gap-2 empty:hidden max-md:w-full max-md:[&>button]:flex-auto">
              {actions}
            </div>
          ) : null}
        </div>
        {children}
      </div>
    </div>
  );
}

/** The stage's one main step: under the list, and docked on a phone. */
export function ChecklistFooter({
  next,
  second,
}: {
  next: BarButton & { to?: string };
  /** A phone's other button; wider screens have it in the header. */
  second?: BarButton;
}) {
  const { to, ...button } = next;
  if (useMediaQuery(PHONE_QUERY)) {
    return <ActionBar next={button} second={second} />;
  }
  return (
    <div className="flex justify-end bg-surface-raised px-5 py-4">
      {to ? (
        <Link
          to={to}
          className={cn(buttonVariants({ variant: "primary" }), "min-w-60")}
        >
          {button.label}
        </Link>
      ) : (
        <Button
          type="button"
          variant="primary"
          className="min-w-60"
          disabled={button.disabled}
          isLoading={button.isLoading}
          saves={button.saves ?? true}
          onClick={button.onClick}
        >
          {button.label}
        </Button>
      )}
    </div>
  );
}
