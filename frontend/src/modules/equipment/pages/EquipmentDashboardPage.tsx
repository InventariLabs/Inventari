import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { AttentionCard, useHasRole, PageActions } from "@/module-sdk";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { cn } from "@/lib/utils";
import { allForbidden } from "@/lib/errors";
import { EquipmentDashboardWidget } from "@/modules/equipment/components/EquipmentDashboardWidget";
import { FleetValuationWidget } from "@/modules/equipment/components/FleetValuationWidget";
import { FleetCompositionCard } from "@/modules/equipment/components/dashboard/FleetCompositionCard";
import { RecentAssignments } from "@/modules/equipment/components/dashboard/RecentAssignments";
import { toFleetAttention } from "@/modules/equipment/components/dashboard/fleetAttention";
import {
  fleetSize,
  getEquipmentMeta,
  isGone,
} from "@/modules/equipment/components/assetUtils";
import {
  useEquipmentDashboard,
  useOverdueAssignments,
} from "@/modules/equipment/hooks/useEquipment";
import {
  bucketFleet,
  useFleetAssets,
} from "@/modules/equipment/hooks/useFleetComposition";
import { useFleetValuation } from "@/modules/equipment/hooks/useValuation";

/**
 * The overview at /equipment, shaped like the inventory overview. The
 * searchable assignment list is the asset list filtered to checked out.
 */
export default function EquipmentDashboardPage() {
  const { t } = useTranslation("equipment");
  useAddAssetHeader();

  const dashboard = useEquipmentDashboard();
  // Every late return: heading, rows and "Show all" count the same assets.
  const overdue = useOverdueAssignments();
  const fleet = useFleetAssets();
  // The widget's query, read here for layout: with nothing to value it draws
  // nothing and check-outs take the width. Fleet finances are shown only to
  // admins and managers.
  const canSeeValuation = useHasRole(["admin", "manager"]);
  const valuation = useFleetValuation(canSeeValuation).data;
  const hasValuation =
    canSeeValuation &&
    valuation != null &&
    (valuation.asset_count > 0 || valuation.excluded_count > 0);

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

  // Retired, unheld assets are out of the fleet: their warranty is not actionable.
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
      inService: idle("MAINTENANCE").filter((a) => !isGone(a)),
    },
    t,
  );

  // A count that did not arrive is left out, not shown as zero; retired are
  // excluded, as in the bars.
  const d = dashboard.data;
  const summary = d
    ? [
        t("dashboard.summary.assets", { count: fleetSize(d) }),
        t("dashboard.summary.issued", { count: d.active_assignments }),
        // "All assets (n)" counts retired too, so the sentence names them.
        d.retired > 0 && t("dashboard.summary.retired_total", { n: d.retired }),
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  const failed = dashboard.isError || overdue.isError || fleet.isError;
  // Before the first asset there is nothing "under control".
  const noAssetsYet = d != null && fleetSize(d) === 0 && !failed;

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="equipment" />
      {!noAssetsYet && (
        <AttentionCard
          items={attention}
          attentionLabel={t("dashboard.attention.heading", {
            count: attention.length,
          })}
          summary={summary}
          // The link opens the whole register, retired included, so it shows
          // total_assets.
          linkLabel={
            d
              ? t("dashboard.view_all", { n: d.total_assets })
              : t("dashboard.fleet.link")
          }
          linkHref="/equipment/assets"
          // Its link opens every asset, so rows past the first few are read only here.
          showAllLabel={t("common:dashboard.attention.showAll", {
            count: attention.length,
          })}
          quiet={{
            okText: t("dashboard.attention.quiet"),
            linkLabel: t("dashboard.fleet.link"),
            linkHref: "/equipment/assets",
          }}
          // isPending, not isLoading: a query held for the module list is unanswered.
          loading={dashboard.isPending || overdue.isPending || fleet.isPending}
          unavailable={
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
        />
      )}

      {/* Fleet totals stay off the inventory overview, where a stock reader
      would meet warranties. */}
      <EquipmentDashboardWidget />

      <FleetCompositionCard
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

      <div
        className={cn(
          // `minmax(0,1fr)`: a bare auto track would widen to the valuation table's
          // min-content and clip both cards on a phone.
          "grid grid-cols-[minmax(0,1fr)] gap-4 md:gap-6",
          hasValuation && "lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]",
        )}
      >
        <RecentAssignments />
        {canSeeValuation && <FleetValuationWidget />}
      </div>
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
        <PageActions
          size="default"
          actions={[
            {
              id: "new",
              label: t("dashboard.add_asset"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              to: "/equipment/add",
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, canWrite]);
}
