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
import { toAttentionChips } from "@/modules/equipment/components/dashboard/fleetAttention";
import {
  fleetSize,
  getEquipmentMeta,
} from "@/modules/equipment/components/assetUtils";
import { useEquipmentDashboard } from "@/modules/equipment/hooks/useEquipment";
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

  // Before the first asset there is nothing "under control".
  const noAssetsYet = d != null && fleetSize(d) === 0;

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="equipment" />
      {!noAssetsYet && (
        <AttentionCard
          variant="strip"
          heading={t("common:dashboard.attention.partial")}
          chips={toAttentionChips(d?.attention, t)}
          summary={summary}
          quiet={{
            okText: t("dashboard.attention.quiet"),
            linkLabel: t("dashboard.fleet.link"),
            linkHref: "/equipment/assets",
          }}
          // isPending, not isLoading: a query held for the module list is unanswered.
          loading={dashboard.isPending}
          unavailable={
            dashboard.isError
              ? {
                  message: t("dashboard.attention.unavailable"),
                  retryLabel: t("common:actions.retry"),
                  forbidden: allForbidden([dashboard.error]),
                  onRetry: () => void dashboard.refetch(),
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
