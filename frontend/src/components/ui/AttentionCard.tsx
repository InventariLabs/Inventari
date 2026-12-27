import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, Inbox } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { CardLink } from "@/components/ui/CardLink";
import { cn } from "@/lib/utils";

/**
 * How urgent a row is, most urgent first. The order is the card's reading
 * order: something already past its date outranks something about to be,
 * which outranks a shortfall, which outranks a note.
 */
export type AttentionSeverity = "expired" | "expiring" | "low" | "info";

const SEVERITY_RANK: Record<AttentionSeverity, number> = {
  expired: 0,
  expiring: 1,
  low: 2,
  info: 3,
};

const SEVERITY_DOT: Record<AttentionSeverity, string> = {
  expired: "bg-red-500",
  expiring: "bg-amber-500",
  low: "bg-blue-600",
  info: "bg-gray-500",
};

// Coloured row text uses the `text-on-*` half of each pair (UI_GUIDELINES
// §1.1) and needs no `dark:` override.
const SEVERITY_TEXT: Record<AttentionSeverity, string> = {
  expired: "text-on-danger",
  expiring: "text-on-warning",
  low: "text-on-info",
  info: "text-on-secondary",
};

export interface AttentionItem {
  id: string;
  severity: AttentionSeverity;
  /** The record's name — the row's link. */
  title: string;
  /** Why it is here: "expired yesterday", "low stock · 1 pc". */
  reason: string;
  /** Where it is. Wraps to a second line on a phone rather than vanishing. */
  where?: string;
  href: string;
}

/** Most urgent first; the caller's order holds within one severity. */
export function sortBySeverity(items: readonly AttentionItem[]) {
  return items
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.item.severity] - SEVERITY_RANK[b.item.severity] ||
        a.index - b.index,
    )
    .map(({ item }) => item);
}

/** The kinds of count a compact attention strip can carry. */
export type AttentionStripChipKey = "all" | "expired" | "expiring" | "low";

export interface AttentionStripChip {
  key: AttentionStripChipKey;
  /**
   * The count behind the chip. A missing or non-numeric count leaves the chip
   * out rather than drawing a zero the answer never gave.
   */
  count?: number | null;
  href: string;
}

const CHIP_SEVERITY: Partial<Record<AttentionStripChipKey, AttentionSeverity>> =
  {
    expired: "expired",
    expiring: "expiring",
    low: "low",
  };

interface AttentionQuiet {
  okText: string;
  linkLabel: string;
  linkHref: string;
  /**
   * Nothing is held yet, so there is nothing to be well: the line is drawn
   * without the green check, and `okText` says what is missing.
   */
  neutral?: boolean;
}

interface AttentionCardProps {
  /**
   * "rows" lists each record with its place; "strip" condenses the overview
   * to one heading and a row of count chips, each opening the filtered list.
   */
  variant?: "rows" | "strip";
  items?: readonly AttentionItem[];
  /** The busy heading, already counted: "3 items need attention". */
  attentionLabel?: string;
  /** What the workspace holds, in both states: "84 products in 6 places". */
  summary?: string;
  linkLabel?: string;
  linkHref?: string;
  /** Strip heading when there is something to report: "Needs attention". */
  heading?: string;
  /**
   * Strip counts in display order: the total, then each cause. The total is
   * "all"; causes are "expired", "expiring" and "low". A chip without a
   * number is left out.
   */
  chips?: readonly AttentionStripChip[];
  /** The one line shown when there is nothing to report. */
  quiet: AttentionQuiet;
  /**
   * The request behind the rows failed, or part of it did. The card then says
   * so instead of reading the missing answer as "nothing to report" — on the
   * one screen whose job is to answer exactly that.
   */
  unavailable?: {
    message: string;
    retryLabel: string;
    onRetry: () => void;
    /**
     * Every request that failed was refused (403): the card then says the
     * account may not read this, and offers no retry, because a refusal
     * repeats itself.
     */
    forbidden?: boolean;
    /** Heading without a number: a count built from a failed source is not one. */
    partialLabel?: string;
  };
  /**
   * Some request behind the rows has not answered yet. The rows are empty
   * until it does, and an empty list is what the quiet line is drawn from —
   * so the card holds its tongue instead of announcing a quiet day. The same
   * goes for the heading's number: rows that arrived first are only part of
   * what it adds up, so a card that is still loading shows no count at all.
   */
  loading?: boolean;
  /** An action on the whole set, placed beside the link. */
  actions?: ReactNode;
  /** Rows shown before the rest is left to the link. */
  maxItems?: number;
  /**
   * For a card whose link does not open the rows it counts: a button that
   * shows the rest here. Without it the rest is the link's to show.
   */
  showAllLabel?: string;
  /**
   * How many records the heading counts. A capped list, or a product whose
   * records fell outside it, can leave the card holding fewer rows than the
   * heading names; the card then says so instead of leaving the number to
   * speak for rows that are not under it.
   */
  totalCount?: number;
}

/**
 * The top of an overview: what needs doing, most urgent first — or, on a
 * quiet day, one line saying nothing does.
 */
export function AttentionCard(props: AttentionCardProps) {
  const { variant = "rows", loading = false, unavailable, quiet } = props;
  if (loading && !unavailable) return <AttentionSkeleton />;
  if (variant === "strip") {
    return (
      <AttentionStrip
        heading={props.heading ?? ""}
        chips={props.chips ?? []}
        summary={props.summary}
        quiet={quiet}
        unavailable={unavailable}
        actions={props.actions}
      />
    );
  }
  return <AttentionRows {...props} />;
}

function AttentionSkeleton() {
  return (
    <Card className="p-4 sm:px-5" aria-busy="true">
      <div className="flex items-center gap-3">
        <div className="h-5 w-5 shrink-0 animate-pulse rounded-full bg-surface-inset" />
        <div className="h-4 w-56 max-w-full animate-pulse rounded bg-surface-inset" />
      </div>
    </Card>
  );
}

function QuietIcon({ neutral = false }: { neutral?: boolean }) {
  const Icon = neutral ? Inbox : CheckCircle2;
  return (
    <Icon
      size={18}
      className={cn("shrink-0", neutral ? "text-on-muted" : "text-on-success")}
      aria-hidden="true"
    />
  );
}

function AttentionRows({
  items = [],
  attentionLabel = "",
  summary,
  linkLabel = "",
  linkHref = "",
  quiet,
  unavailable,
  actions,
  maxItems = 5,
  showAllLabel,
  totalCount,
}: AttentionCardProps) {
  const { t } = useTranslation("common");
  const [showAll, setShowAll] = useState(false);
  const sorted = sortBySeverity(items);
  const rows = showAll ? sorted : sorted.slice(0, maxItems);
  const busy = rows.length > 0;

  if (!busy && !unavailable) {
    return (
      <Card className="p-4 sm:px-5">
        <StatusLine
          icon={<QuietIcon neutral={quiet.neutral} />}
          heading={quiet.okText}
          headingClassName="text-on"
          summary={summary}
          link={{ label: quiet.linkLabel, href: quiet.linkHref }}
          actions={actions}
        />
      </Card>
    );
  }

  return (
    <Card className="p-4 sm:px-5">
      {busy && (
        <StatusLine
          icon={
            <AlertTriangle
              size={18}
              className="shrink-0 text-on-warning"
              aria-hidden="true"
            />
          }
          heading={unavailable?.partialLabel ?? attentionLabel}
          headingClassName="text-on"
          summary={summary}
          link={{ label: linkLabel, href: linkHref }}
          actions={actions}
        />
      )}
      {unavailable && (
        <UnavailableNotice
          unavailable={unavailable}
          className={cn(busy && "mt-3")}
        />
      )}
      {busy && (
        // Above `sm` the rows share their columns: the name takes the width
        // its longest one asks for, and reason and place line up beside it.
        <ul className="mt-3 divide-y divide-border border-t border-border sm:grid sm:grid-cols-[auto_fit-content(60%)_minmax(0,1fr)] sm:gap-x-3">
          {rows.map((item) => (
            <AttentionRow key={item.id} item={item} />
          ))}
        </ul>
      )}
      {showAllLabel && rows.length < sorted.length && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-1"
          onClick={() => setShowAll(true)}
        >
          {showAllLabel}
        </Button>
      )}
      {busy && totalCount != null && sorted.length < totalCount && (
        <p className="mt-1 text-xs text-on-secondary">
          {t("dashboard.attention.cardShown", {
            shown: sorted.length,
            count: totalCount,
          })}
        </p>
      )}
    </Card>
  );
}

function AttentionStrip({
  heading,
  chips,
  summary,
  quiet,
  unavailable,
  actions,
}: {
  heading: string;
  chips: readonly AttentionStripChip[];
  summary?: string;
  quiet: AttentionQuiet;
  unavailable?: AttentionCardProps["unavailable"];
  actions?: ReactNode;
}) {
  const { t } = useTranslation("common");
  const known = chips.filter(
    (chip): chip is AttentionStripChip & { count: number } =>
      typeof chip.count === "number" && Number.isFinite(chip.count),
  );
  const busy = known.some((chip) => chip.count > 0);

  if (!busy && !unavailable) {
    return (
      <Card className="p-4 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div
            className={cn(
              "flex min-w-0 grow items-center gap-3",
              actions && "basis-48",
            )}
          >
            <QuietIcon neutral={quiet.neutral} />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-on">{quiet.okText}</h2>
              {summary && (
                <p className="text-sm tabular-nums text-on-secondary">
                  {summary}
                </p>
              )}
            </div>
          </div>
          <CardLink to={quiet.linkHref} arrow className="text-xs">
            {quiet.linkLabel}
          </CardLink>
          {actions && <StripActions>{actions}</StripActions>}
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-4 sm:px-5">
      {busy && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex min-w-0 grow flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="flex items-center gap-2 text-sm md:text-base font-semibold text-on">
              <AlertTriangle
                size={18}
                className="shrink-0 text-on-warning"
                aria-hidden="true"
              />
              {unavailable?.partialLabel ?? heading}
            </h2>
            {known.map((chip) => {
              const severity = CHIP_SEVERITY[chip.key];
              return (
                <Link
                  key={chip.key}
                  to={chip.href}
                  className="inline-flex min-h-control-sm md:min-h-8 items-center gap-1.5 rounded-full border border-border bg-surface-card px-3 text-xs font-medium text-on hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  {severity && (
                    <span
                      aria-hidden="true"
                      data-severity={severity}
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-sm",
                        SEVERITY_DOT[severity],
                      )}
                    />
                  )}
                  <StripChipLabel t={t} chip={chip} />
                </Link>
              );
            })}
          </div>
          {actions && <StripActions>{actions}</StripActions>}
        </div>
      )}
      {unavailable && (
        <UnavailableNotice
          unavailable={unavailable}
          className={cn(busy && "mt-3")}
        />
      )}
    </Card>
  );
}

/**
 * The strip's action at its right end. Both groups wrap at their own width:
 * the heading and the chips keep one line and the action drops under them as
 * soon as it would squeeze them, and the slot's sentence states ("already on
 * the list", "no permission") may shrink and wrap on a line of their own
 * instead of running past the card.
 */
function StripActions({ children }: { children: ReactNode }) {
  return (
    <div className="ml-auto flex min-w-0 items-center gap-3">{children}</div>
  );
}

function StripChipLabel({
  t,
  chip,
}: {
  t: (key: string, options?: Record<string, unknown>) => string;
  chip: AttentionStripChip & { count: number };
}) {
  switch (chip.key) {
    case "all":
      return (
        <>
          <span className="tabular-nums">{chip.count}</span>{" "}
          {t("dashboard.attention.all")}
        </>
      );
    case "expired":
      return <>{t("dashboard.composition.expired", { count: chip.count })}</>;
    case "expiring":
      return <>{t("dashboard.composition.expiring", { count: chip.count })}</>;
    case "low":
      // A low-stock threshold belongs to a product, so this count is of
      // products while the others are of records: the label names the unit.
      return <>{t("dashboard.attention.lowProducts", { count: chip.count })}</>;
  }
}

function UnavailableNotice({
  unavailable,
  className,
}: {
  unavailable: NonNullable<AttentionCardProps["unavailable"]>;
  className?: string;
}) {
  const { t } = useTranslation("common");
  return (
    <div
      role="alert"
      className={cn("flex items-center justify-between gap-3", className)}
    >
      {unavailable.forbidden ? (
        <p className="text-sm text-on-warning">
          <span className="font-medium">{t("access.denied")}.</span>{" "}
          {t("access.deniedHint")}
        </p>
      ) : (
        <>
          <p className="text-sm text-on-warning">{unavailable.message}</p>
          <Button variant="outline" size="sm" onClick={unavailable.onRetry}>
            {unavailable.retryLabel}
          </Button>
        </>
      )}
    </div>
  );
}

function StatusLine({
  icon,
  heading,
  headingClassName,
  summary,
  link,
  actions,
}: {
  icon: ReactNode;
  heading: string;
  headingClassName: string;
  summary?: string;
  link: { label: string; href: string };
  actions?: ReactNode;
}) {
  // The row wraps rather than squeeze the heading on a phone. With only the
  // link, it drops under as soon as heading and totals would not fit beside
  // it at their own width. With actions too, the heading keeps at least 12rem
  // and they fall under it, where they would otherwise leave it ~60px, one
  // word per line.
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div
        className={cn(
          "flex min-w-0 grow items-center gap-3",
          actions && "basis-48",
        )}
      >
        {icon}
        {/* Two lines at every width: side by side, "14 need attention 592
            records" read as one sentence about one number. */}
        <div className="min-w-0 flex-1">
          <h2 className={cn("text-sm font-semibold", headingClassName)}>
            {heading}
          </h2>
          {summary && (
            <p className="text-sm tabular-nums text-on-secondary">{summary}</p>
          )}
        </div>
      </div>
      {actions}
      <CardLink to={link.href} arrow className="text-xs">
        {link.label}
      </CardLink>
    </div>
  );
}

function AttentionRow({ item }: { item: AttentionItem }) {
  return (
    <li className="flex items-start gap-3 py-2.5 sm:col-span-3 sm:grid sm:grid-cols-subgrid sm:items-baseline">
      <span
        aria-hidden="true"
        className={cn(
          "mt-1.5 h-2 w-2 shrink-0 rounded-full sm:self-start",
          SEVERITY_DOT[item.severity],
        )}
      />
      {/* Below `sm` the reason and the place drop under the name; above it
          they sit in a column beside it. Nothing is hidden at either
          width. */}
      <div className="min-w-0 flex-1 sm:contents">
        <Link
          to={item.href}
          // A unit's title is its name and its serial, the part that tells two
          // of a kind apart: it wraps inside its column and is never cut.
          className="block min-w-0 break-words text-sm font-semibold text-on hover:underline py-3 md:py-1 touch:py-3"
        >
          {item.title}
        </Link>
        <p className="flex flex-wrap gap-x-3 text-xs">
          <span className={SEVERITY_TEXT[item.severity]}>{item.reason}</span>
          {item.where && (
            <span className="text-on-secondary">{item.where}</span>
          )}
        </p>
      </div>
    </li>
  );
}
