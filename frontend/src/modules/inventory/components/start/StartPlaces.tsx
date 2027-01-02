import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { InlineQueryError, QueryError } from "@/components/ui/QueryResult";
import {
  ListHead,
  PhoneList,
  PhoneListRow,
  useIsHomeProfile,
} from "@/module-sdk";
import { PlaceMarkers } from "@/modules/inventory/components/PlaceMarkers";
import {
  useDashboardAttention,
  type StorageComposition,
} from "@/modules/inventory/hooks/useDashboardAttention";
import { useZoneNames } from "@/modules/inventory/hooks/useZoneNames";
import { computeZones } from "@/modules/inventory/lib/storageZones";
import { StorageRequired } from "@/modules/shared/components/StorageRequired";
import { useStoragesTree } from "@/modules/shared/hooks/useStorages";
import type { StorageLocationNode } from "@/types";
import { RowsSkeleton } from "./RowsSkeleton";

const UNMARKED: StorageComposition["segments"] = {
  bad: 0,
  warn: 0,
  low: 0,
  ok: 0,
};

/**
 * The places, a row each: what asks for attention and how much stands there, counted as
 * the product list counts it — products in a home, records elsewhere.
 */
export function StartPlaces({
  excludeModuleContexts,
}: {
  excludeModuleContexts: boolean;
}) {
  const { t } = useTranslation(["inventory", "common"]);
  const perProduct = useIsHomeProfile();
  const tree = useStoragesTree(undefined, {
    excludeModuleContexts,
    // The places directly under each top level, as on the overview.
    depth: 2,
    products: perProduct,
  });
  const zones = useMemo(
    () => (tree.data ? computeZones(tree.data) : []),
    [tree.data],
  );

  if (tree.isError) {
    return (
      <QueryError error={tree.error} onRetry={() => void tree.refetch()} />
    );
  }
  if (!tree.data) return <RowsSkeleton />;
  // Straight to adding, not to the list of places where "add" must be found again.
  if (zones.length === 0) return <StorageRequired />;
  return (
    <section className="space-y-2">
      <ListHead
        title={t("common:dashboard.placeCount", { count: zones.length })}
        linkLabel={t("inventory:home.allPlaces")}
        linkHref="/inventory/locations"
      />
      <PlaceRows
        zones={zones}
        excludeModuleContexts={excludeModuleContexts}
        perProduct={perProduct}
      />
    </section>
  );
}

function PlaceRows({
  zones,
  excludeModuleContexts,
  perProduct,
}: {
  zones: readonly StorageLocationNode[];
  excludeModuleContexts: boolean;
  perProduct: boolean;
}) {
  const { t } = useTranslation(["inventory", "common", "items"]);
  const attention = useDashboardAttention({
    excludeModuleContexts,
    zones,
    perProduct,
  });
  const segmentsOf = new Map(
    attention.composition.map(({ zoneId, segments }) => [zoneId, segments]),
  );
  const nameOf = useZoneNames(zones, zones);
  return (
    <>
      {attention.isError && (
        // The rows still open their places; only the markers are missing.
        <InlineQueryError
          error={attention.error}
          message={t("common:dashboard.attention.unavailable")}
          onRetry={attention.refetch}
        />
      )}
      <PhoneList>
        {zones.map((zone) => {
          const held = perProduct
            ? (zone.subtree_products_count ?? 0)
            : zone.subtree_items_count;
          return (
            <PhoneListRow
              key={zone.id}
              oneLine
              title={nameOf(zone)}
              titleAs="h3"
              to={`/inventory/locations/${zone.id}`}
              aside={
                <span className="flex items-center gap-2">
                  <PlaceMarkers
                    segments={segmentsOf.get(zone.id) ?? UNMARKED}
                    className="gap-2"
                  />
                  {held === 0
                    ? t("inventory:home.emptyPlace")
                    : perProduct
                      ? t("common:dashboard.productCount", { count: held })
                      : t("items:totals.positions", { count: held })}
                </span>
              }
            />
          );
        })}
      </PhoneList>
    </>
  );
}
