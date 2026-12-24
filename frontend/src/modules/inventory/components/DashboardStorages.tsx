import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link } from "react-router-dom";
import type { StorageLocationNode } from "@/types";
import { Card, CardTitle } from "@/components/ui/Card";
import { CardLink } from "@/components/ui/CardLink";
import {
  COMPOSITION_TONE_CLASS,
  CompositionLegend,
  type CompositionTone,
} from "@/components/ui/CompositionBar";
import { QueryError } from "@/components/ui/QueryResult";
import { StorageRequired } from "@/modules/shared/components/StorageRequired";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import { cn } from "@/lib/utils";
import type { StorageComposition } from "@/modules/inventory/hooks/useDashboardAttention";

/** Zones on the card; the storages list holds the rest. */
const MAX_ZONES = 6;

interface DashboardStoragesProps {
  storageZones: readonly StorageLocationNode[];
  composition: readonly StorageComposition[];
  /** The tree never arrived: say so rather than offer "add your first storage". */
  loadFailed?: boolean;
  /** The tree has not answered yet: an empty list says nothing about it. */
  loading?: boolean;
  loadError?: unknown;
  onRetry?: () => void;
}

type Segments = StorageComposition["segments"];

const MARKERS: ReadonlyArray<{
  key: "bad" | "warn" | "low";
  tone: CompositionTone;
}> = [
  { key: "bad", tone: "danger" },
  { key: "warn", tone: "warning" },
  { key: "low", tone: "info" },
];

/** The counts behind the legend: only the causes, never the neutral mass. */
function markerSegments(s: Segments) {
  return MARKERS.map(({ key }) => ({ key, count: s[key] }));
}

/** The markers in words: "1 expiring, 2 low stock". */
function markersLabel(t: TFunction, s: Segments) {
  return [
    s.bad > 0 && t("common:dashboard.composition.expired", { count: s.bad }),
    s.warn > 0 && t("common:dashboard.composition.expiring", { count: s.warn }),
    s.low > 0 && t("common:dashboard.composition.low", { count: s.low }),
  ]
    .filter(Boolean)
    .join(", ");
}

export default function DashboardStorages({
  storageZones,
  composition,
  loadFailed = false,
  loading = false,
  loadError,
  onRetry,
}: DashboardStoragesProps) {
  const { t } = useTranslation(["common", "items"]);
  const byZone = new Map(composition.map((c) => [c.zoneId, c]));

  const zones = storageZones.slice(0, MAX_ZONES);
  const rows = zones.map((zone) => {
    const c = byZone.get(zone.id);
    return {
      zone,
      count: c?.count ?? zone.subtree_items_count,
      segments: c?.segments ?? { bad: 0, warn: 0, low: 0, ok: 0 },
      // A zone with no composition yet (its reads are still on their way, or
      // one failed) is not a place with nothing to report: it draws no
      // "In order" claim until every read behind the tiles has answered.
      ready: c !== undefined,
    };
  });
  // Two warehouses each have a "Rack R-1": a name the card holds twice is
  // told apart by the path above it.
  const names = storageZones.map((zone) => zone.name);
  const placeName = useStorageLocationLabels(
    rows
      .map((r) => r.zone)
      .filter(
        (zone) => names.indexOf(zone.name) !== names.lastIndexOf(zone.name),
      )
      .map((zone) => zone.id),
  );

  return (
    <section>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-3">
        <CardTitle className="mr-auto">
          {t("common:dashboard.myStorages")}
        </CardTitle>
        {!loadFailed && !loading && rows.length > 0 && (
          <CompositionLegend
            ariaLabel={t("common:dashboard.legend.label")}
            entries={[
              {
                key: "bad",
                tone: "danger",
                label: t("common:dashboard.legend.bad"),
              },
              {
                key: "warn",
                tone: "warning",
                label: t("common:dashboard.legend.warn"),
              },
              {
                key: "low",
                tone: "info",
                label: t("common:dashboard.legend.low"),
              },
            ]}
            bars={rows.map((r) => markerSegments(r.segments))}
          />
        )}
        <CardLink to="/inventory/locations" arrow className="text-xs">
          {t("common:dashboard.viewAll")}
        </CardLink>
      </div>

      {loadFailed ? (
        <QueryError error={loadError} onRetry={onRetry} />
      ) : loading ? (
        <div aria-busy="true" className="space-y-3 py-2.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-8 animate-pulse rounded bg-surface-inset"
            />
          ))}
        </div>
      ) : rows.length === 0 ? (
        // The call to action must not land on the storage list, where the
        // reader would have to find "add" a second time.
        <StorageRequired />
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {rows.map(({ zone, count, segments, ready }) => {
            const label = placeName(zone.id, zone.name) ?? zone.name;
            const marks = MARKERS.filter(({ key }) => segments[key] > 0);
            return (
              <li key={zone.id} className="min-w-0">
                <Link
                  to={`/inventory/locations/${zone.id}`}
                  className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                  <Card hoverable className="flex h-full flex-col gap-1 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 break-words text-sm font-semibold text-on">
                        {label}
                      </span>
                      {/* The markers below are parts of this count, so the
                          tile says what it counts. */}
                      <span className="max-w-[60%] text-right text-xs text-on-muted">
                        <span className="text-xl font-medium tabular-nums text-on">
                          {count}
                        </span>{" "}
                        {t("common:dashboard.recordCount", { count })}
                      </span>
                    </div>
                    <div className="flex items-end justify-between gap-3">
                      <span className="text-xs text-on-muted">
                        {t("common:dashboard.locationCount", {
                          count: zone.children_count ?? 0,
                        })}
                      </span>
                      {marks.length > 0 ? (
                        <span
                          role="img"
                          aria-label={markersLabel(t, segments)}
                          className="flex shrink-0 items-center gap-3 text-xs tabular-nums text-on-secondary"
                        >
                          {marks.map(({ key, tone }) => (
                            <span
                              key={key}
                              data-segment={key}
                              className="inline-flex items-center gap-1"
                            >
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "h-2 w-2 shrink-0 rounded-sm",
                                  COMPOSITION_TONE_CLASS[tone],
                                )}
                              />
                              {segments[key]}
                            </span>
                          ))}
                        </span>
                      ) : ready && count > 0 ? (
                        <span className="shrink-0 text-xs text-on-muted">
                          {t("common:dashboard.legend.ok")}
                        </span>
                      ) : ready ? (
                        // Nothing stands here, so nothing is in order either.
                        <span className="shrink-0 text-xs text-on-muted">
                          {t("items:empty.title")}
                        </span>
                      ) : null}
                    </div>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
