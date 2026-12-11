import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Card, CardLink, QueryFailure } from "@/module-sdk";
import { cn } from "@/lib/utils";
import { getCategoryLabel } from "@/modules/equipment/components/assetUtils";
import type { FleetCategoryRow } from "@/modules/equipment/hooks/useFleetComposition";

/** Categories shown as chips; the asset list, filtered, holds the rest. */
const MAX_CATEGORIES = 12;

const CHIP =
  "inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-surface-card px-4 text-sm text-on";

interface FleetCategoriesProps {
  rows: readonly FleetCategoryRow[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  /** Assets on record that are retired, so out of the fleet. With rows empty
   *  and some retired, the empty line says so instead of "no assets yet". */
  retiredCount?: number;
}

/**
 * The fleet by category, one chip each: the name and how many assets, the
 * name opening the asset list filtered to it. A fleet that has nothing in it
 * says so in a card of its own.
 */
export function FleetCategories({
  rows,
  isLoading,
  error,
  onRetry,
  retiredCount = 0,
}: FleetCategoriesProps) {
  const { t } = useTranslation("equipment");
  const shown = (rows ?? []).slice(0, MAX_CATEGORIES);

  if (error) {
    return (
      <Card className="p-4 sm:p-5">
        <QueryFailure error={error} onRetry={onRetry} />
      </Card>
    );
  }
  if (isLoading) {
    return (
      <div aria-busy="true" className="flex flex-wrap gap-2">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-11 w-36 animate-pulse rounded-full bg-surface-inset"
          />
        ))}
      </div>
    );
  }
  if (shown.length === 0) {
    return (
      <Card className="p-4 sm:p-5">
        <p className="text-sm text-on-secondary">
          {retiredCount > 0
            ? t("dashboard.fleet.allRetired")
            : t("dashboard.fleet.empty")}
        </p>
      </Card>
    );
  }

  return (
    <section aria-label={t("dashboard.fleet.title")}>
      <h2 className="mb-2 text-xs font-medium text-on-muted">
        {t("dashboard.fleet.title")}
      </h2>
      <ul className="flex flex-wrap items-center gap-2">
        {shown.map((row) => {
          const name = row.category
            ? getCategoryLabel(t, row.category)
            : t("dashboard.fleet.uncategorised");
          const body = (
            <>
              <span>{name}</span>
              <span className="font-semibold tabular-nums">{row.count}</span>
            </>
          );
          return (
            <li key={row.key}>
              {row.category ? (
                <Link
                  to={`/equipment/assets?category=${row.category.id}&hide_retired=1`}
                  className={cn(
                    CHIP,
                    "transition-colors hover:bg-surface-raised",
                  )}
                >
                  {body}
                </Link>
              ) : (
                <span className={CHIP}>{body}</span>
              )}
            </li>
          );
        })}
        {(rows ?? []).length > shown.length && (
          <li>
            <CardLink to="/equipment/assets" arrow className="text-xs">
              {t("dashboard.fleet.link")}
            </CardLink>
          </li>
        )}
      </ul>
    </section>
  );
}
