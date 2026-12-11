import { useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { buttonVariants } from "@/components/ui/Button";
import { allForbidden } from "@/lib/errors";
import { useHasRole } from "@/module-sdk";
import { FleetValuationWidget } from "@/modules/equipment/components/FleetValuationWidget";
import { FleetCategories } from "@/modules/equipment/components/dashboard/FleetCategories";
import { FleetFigures } from "@/modules/equipment/components/dashboard/FleetFigures";
import { toFleetAttention } from "@/modules/equipment/components/dashboard/fleetAttention";
import {
  fleetSize,
  getEquipmentMeta,
} from "@/modules/equipment/components/assetUtils";
import {
  useEquipmentDashboard,
  useOverdueAssignments,
} from "@/modules/equipment/hooks/useEquipment";
import {
  bucketFleet,
  useFleetAssets,
} from "@/modules/equipment/hooks/useFleetComposition";

/**
 * EquipmentDashboardPage — the overview at /equipment.
 *
 * One card of four figures (what needs attention, what is checked out, what
 * is in maintenance, the size of the fleet) with the list of the selected
 * figure under it, then the fleet by category and, for those who run the
 * organization, its valuation. The list of assignments with its search lives
 * on the asset list, filtered to what is checked out.
 */
export default function EquipmentDashboardPage() {
  const { t } = useTranslation("equipment");
  useAddAssetHeader();

  const dashboard = useEquipmentDashboard();
  // Every late return, not a first page: the figure, the rows and "Show
  // all" count the same assets only when the list holds all of them.
  const overdue = useOverdueAssignments();
  const fleet = useFleetAssets();
  // The fleet's purchase prices and book value are the organization's
  // finances, not what a member needs to hand out or return a laptop: only
  // administrators and managers see the roll-up (a member still sees the
  // value of one asset on its own page).
  const canSeeValuation = useHasRole(["admin", "manager"]);

  const warrantyEnding = dashboard.data?.warranty_alerts;
  const rows = useMemo(
    () =>
      fleet.data
        ? bucketFleet(
            fleet.data,
            new Set((warrantyEnding ?? []).map((w) => w.item_id)),
          )
        : undefined,
    [fleet.data, warrantyEnding],
  );

  // A retired asset nobody holds is out of the fleet: its warranty running
  // out is not something to act on, and an old fleet has many of them.
  const idle = (status: string) =>
    (fleet.data ?? []).filter(
      (a) => a.holder_name == null && getEquipmentMeta(a).status === status,
    );
  const retired = new Set(idle("RETIRED").map((a) => a.id));
  const inFleet = (w: { item_id: string }) => !retired.has(w.item_id);
  const attention = toFleetAttention(
    {
      overdue: overdue.data ?? [],
      warrantyEnding: (warrantyEnding ?? []).filter(inFleet),
      warrantyExpired: (dashboard.data?.expired_warranty_alerts ?? []).filter(
        inFleet,
      ),
      inService: idle("MAINTENANCE"),
    },
    t,
  );

  const d = dashboard.data;
  const failed = dashboard.isError || overdue.isError || fleet.isError;
  // "Under control" is a claim about assets. Before the first one is added
  // there is nothing to control, and the categories line says so itself.
  const noAssetsYet = d != null && fleetSize(d) === 0 && !failed;

  return (
    <div className="space-y-6">
      {!noAssetsYet && (
        <FleetFigures
          // A retired asset is out of the fleet, as it is out of the chips.
          totals={
            d
              ? {
                  inFleet: fleetSize(d),
                  checkedOut: d.active_assignments,
                  inMaintenance: d.in_maintenance,
                  retired: d.retired,
                }
              : undefined
          }
          attention={attention}
          // Pending, not loading: a query held back while the module list
          // loads is neither, yet has not answered.
          loading={dashboard.isPending || overdue.isPending || fleet.isPending}
          failure={
            failed
              ? {
                  message: t("dashboard.attention.unavailable"),
                  retryLabel: t("common:actions.retry"),
                  partialLabel: t("common:dashboard.attention.partial"),
                  forbidden: allForbidden(
                    [dashboard, overdue, fleet]
                      .filter((q) => q.isError)
                      .map((q) => q.error),
                  ),
                  onRetry: () => {
                    if (dashboard.isError) void dashboard.refetch();
                    if (overdue.isError) void overdue.refetch();
                    if (fleet.isError) void fleet.refetch();
                  },
                }
              : undefined
          }
          overdue={overdue.data ?? []}
        />
      )}

      <FleetCategories
        rows={rows}
        isLoading={fleet.isPending}
        error={fleet.error}
        onRetry={() => void fleet.refetch()}
        retiredCount={
          (fleet.data ?? []).filter(
            (a) =>
              a.holder_name == null && getEquipmentMeta(a).status === "RETIRED",
          ).length
        }
      />

      {canSeeValuation && <FleetValuationWidget />}
    </div>
  );
}

/** "Add asset" in the module header, for those who may write. */
function useAddAssetHeader() {
  const { t } = useTranslation("equipment");
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("equipment");
  useEffect(() => {
    setHeader({
      actions: canWrite ? (
        <div className="ml-auto">
          {/* The anchor itself wears the button's classes: a link around a
              <button> is two tab stops and two names for one action. */}
          <Link to="/equipment/add" className={buttonVariants()}>
            <Plus size={16} />
            {t("dashboard.add_asset")}
          </Link>
        </div>
      ) : undefined,
    });
  }, [t, setHeader, canWrite]);
}
