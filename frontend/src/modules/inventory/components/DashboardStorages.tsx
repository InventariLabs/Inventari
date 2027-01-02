import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { StorageLocationNode } from "@/types";
import { Card, CardTitle } from "@/components/ui/Card";
import { CardLink } from "@/components/ui/CardLink";
import { CompositionLegend } from "@/components/ui/CompositionBar";
import { QueryError } from "@/components/ui/QueryResult";
import { StorageRequired } from "@/modules/shared/components/StorageRequired";
import { PlaceMarkers } from "@/modules/inventory/components/PlaceMarkers";
import { useZoneNames } from "@/modules/inventory/hooks/useZoneNames";
import { hasMarkers, MARKERS } from "@/modules/inventory/lib/placeMarkers";
import type { StorageComposition } from "@/modules/inventory/hooks/useDashboardAttention";
import { StatFigure } from "@/module-sdk";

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

/** The counts behind the legend: only the causes, never the neutral mass. */
function markerSegments(s: StorageComposition["segments"]) {
  return MARKERS.map(({ key }) => ({ key, count: s[key] }));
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
      // A zone whose reads are pending or failed draws no "In order" claim.
      ready: c !== undefined,
    };
  });
  const nameOf = useZoneNames(zones, storageZones);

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
        // Straight to adding, not to the storage list where "add" must be found again.
        <StorageRequired />
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {rows.map(({ zone, count, segments, ready }) => {
            return (
              <li key={zone.id} className="min-w-0">
                <Link
                  to={`/inventory/locations/${zone.id}`}
                  className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Card hoverable className="flex h-full flex-col gap-1 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 break-words text-sm font-semibold text-on">
                        {nameOf(zone)}
                      </span>
                      {/* The markers below are parts of this count, so say what it
                          counts. */}
                      <span className="max-w-[60%] text-right text-xs text-on-muted">
                        <StatFigure className="leading-7">{count}</StatFigure>{" "}
                        {t("common:dashboard.recordCount", { count })}
                      </span>
                    </div>
                    <div className="flex items-end justify-between gap-3">
                      <span className="text-xs text-on-muted">
                        {t("common:dashboard.locationCount", {
                          count: zone.children_count ?? 0,
                        })}
                      </span>
                      {hasMarkers(segments) ? (
                        <PlaceMarkers segments={segments} className="gap-3" />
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
