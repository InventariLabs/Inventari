import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, Inbox } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { CardLink } from "@/components/ui/CardLink";
import { cn } from "@/lib/utils";

/** Most urgent first; this is the card's reading order. */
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
  /** A built-in kind, or any other name for a chip that brings its `label`. */
  key: AttentionStripChipKey | (string & {});
  /** The counted words of a kind the card has none of its own for. */
  label?: string;
  /** The colour of the chip's square, for a kind of the caller's own. */
  severity?: AttentionSeverity;
  /**
   * The count behind the chip; missing or non-numeric leaves the chip out rather
   * than show a false zero.
   */
  count?: number | null;
  href: string;
}

const CHIP_SEVERITY: Partial<Record<string, AttentionSeverity>> = {
  expired: "expired",
  expiring: "expiring",
  low: "low",
};

interface AttentionQuiet {
  okText: string;
  /** Where the line leads; the compact card draws no link, its list follows. */
  linkLabel?: string;
  linkHref?: string;
  /** Nothing is held yet: no green check, and `okText` says what is missing. */
  neutral?: boolean;
}

interface AttentionCardProps {
  /**
   * "rows" lists each record with its place; "strip" is a heading and count chips
   * that open the filtered list; "compact" is the strip for a phone page whose own
   * list follows: the link at the end of the heading, then the counts above zero in
   * short words.
   */
  variant?: "rows" | "strip" | "compact";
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
   * Chips in display order: the total ("all"), then "expired", "expiring", "low".
   * A chip without a number is left out.
   */
  chips?: readonly AttentionStripChip[];
  /** The one line shown when there is nothing to report. */
  quiet: AttentionQuiet;
  /**
   * The request behind the rows failed, wholly or partly; the card says so
   * instead of "nothing to report".
   */
  unavailable?: {
    message: string;
    retryLabel: string;
    onRetry: () => void;
    /** Every failed request was refused (403): say so and offer no retry. */
    forbidden?: boolean;
    /** Heading without a number: a count built from a failed source is not one. */
    partialLabel?: string;
  };
  /** A request is still out: no quiet line and no count, since rows that arrived are only part. */
  loading?: boolean;
  /** An action on the whole set, placed beside the link. */
  actions?: ReactNode;
  /** Rows shown before the rest is left to the link. */
  maxItems?: number;
  /** For a card whose link does not open the counted rows: a button that shows the rest here. */
  showAllLabel?: string;
  /** The number the heading counts; if the card holds fewer rows, it says so. */
  totalCount?: number;
}

/** The top of an overview: what needs doing, most urgent first, or one quiet line. */
export function AttentionCard(props: AttentionCardProps) {
  const { variant = "rows", loading = false, unavailable, quiet } = props;
  if (variant === "compact") return <AttentionCompact {...props} />;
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
  const known = knownChips(chips);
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
          {quiet.linkLabel && quiet.linkHref && (
            <CardLink to={quiet.linkHref} arrow className="text-xs">
              {quiet.linkLabel}
            </CardLink>
          )}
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
            {known.map((chip) => (
              <StripChip key={chip.key} chip={chip}>
                <StripChipLabel t={t} chip={chip} />
              </StripChip>
            ))}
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

type KnownChip = AttentionStripChip & { count: number };

function knownChips(chips: readonly AttentionStripChip[]): KnownChip[] {
  return chips.filter(
    (chip): chip is KnownChip =>
      typeof chip.count === "number" && Number.isFinite(chip.count),
  );
}

function StripChip({
  chip,
  children,
}: {
  chip: AttentionStripChip;
  children: ReactNode;
}) {
  const severity = chip.severity ?? CHIP_SEVERITY[chip.key];
  return (
    <Link
      to={chip.href}
      className="inline-flex min-h-control-sm md:min-h-8 items-center gap-1.5 rounded-full border border-border bg-surface-card px-3 text-xs font-medium text-on hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {severity && (
        <span
          aria-hidden="true"
          data-severity={severity}
          className={cn("h-2 w-2 shrink-0 rounded-sm", SEVERITY_DOT[severity])}
        />
      )}
      {children}
    </Link>
  );
}

function AttentionCompact({
  heading,
  chips = [],
  linkLabel,
  linkHref,
  quiet,
  unavailable,
  loading,
}: AttentionCardProps) {
  const { t } = useTranslation("common");
  const counted = knownChips(chips).filter((chip) => chip.count > 0);
  if (unavailable) {
    return (
      <Card className="p-3">
        <UnavailableNotice unavailable={unavailable} />
      </Card>
    );
  }
  if (loading) {
    // As high as the card with counts, which the list under it then starts at.
    return (
      <Card className="space-y-2 p-3" aria-busy="true">
        <div className="h-5 w-40 animate-pulse rounded bg-surface-inset" />
        <div className="h-control-sm w-56 max-w-full animate-pulse rounded-full bg-surface-inset" />
      </Card>
    );
  }
  if (counted.length === 0) {
    return (
      <Card className="flex items-center gap-2 p-3">
        <QuietIcon neutral={quiet.neutral} />
        <h2 className="min-w-0 text-sm text-on-secondary">{quiet.okText}</h2>
      </Card>
    );
  }
  return (
    <Card className="p-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-on">
          <AlertTriangle
            size={18}
            className="shrink-0 text-on-warning"
            aria-hidden="true"
          />
          {heading}
        </h2>
        {linkHref && linkLabel && (
          // A finger's target, in a line as high as its words.
          <CardLink to={linkHref} arrow className="-my-3 text-xs">
            {linkLabel}
          </CardLink>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {counted.map((chip) => (
          <StripChip key={chip.key} chip={chip}>
            {chip.label ?? <CompactChipLabel t={t} chip={chip} />}
          </StripChip>
        ))}
      </div>
    </Card>
  );
}

/** The counts in the fewest words, as the card's heading says what they are. */
function CompactChipLabel({
  t,
  chip,
}: {
  t: (key: string, options?: Record<string, unknown>) => string;
  chip: KnownChip;
}) {
  const { count } = chip;
  switch (chip.key) {
    case "expired":
      return <>{t("dashboard.attention.short.expired", { count })}</>;
    case "expiring":
      return <>{t("dashboard.attention.short.expiring", { count })}</>;
    case "low":
      return <>{t("dashboard.attention.short.low", { count })}</>;
  }
  return null;
}

/**
 * The strip's right-end action. Both groups wrap at their own width, and a slot's
 * status sentence may shrink instead of overflowing the card.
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
  if (chip.label) return <>{chip.label}</>;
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
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={unavailable.onRetry}
          >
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
  /** Drawn only whole: words and an address. */
  link: { label?: string; href?: string };
  actions?: ReactNode;
}) {
  // Wraps rather than squeezing the heading on a phone; with actions the heading
  // keeps at least 12rem and they drop under it.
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
      {link.label && link.href && (
        <CardLink to={link.href} arrow className="text-xs">
          {link.label}
        </CardLink>
      )}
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
      {/* Below `sm` the reason and place drop under the name; above it they
          sit beside it. */}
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
