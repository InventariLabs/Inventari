import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/Card";
import { StatStrip } from "@/module-sdk";
import { fleetSize } from "@/modules/equipment/components/assetUtils";
import { useEquipmentDashboard } from "@/modules/equipment/hooks/useEquipment";

/** The fleet's totals on the equipment overview, as one strip of figures. */
export function EquipmentDashboardWidget() {
  const { t } = useTranslation("equipment");
  const { data, isLoading } = useEquipmentDashboard();

  if (isLoading) {
    return (
      <Card className="p-4 animate-pulse">
        <div className="mb-3 flex items-center gap-2">
          <div className="h-4 w-4 rounded bg-surface-inset" />
          <div className="h-4 w-24 rounded bg-surface-inset" />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="px-2 py-1">
              <div className="h-3 w-14 rounded bg-surface-inset" />
              <div className="mt-2 h-6 w-8 rounded bg-surface-inset" />
            </div>
          ))}
        </div>
      </Card>
    );
  }

  if (!data) return null;

  // The warranty and maintenance notes live in the attention card above, one
  // row per asset; repeating them here as banners said the same thing twice.
  return (
    <StatStrip
      items={[
        {
          key: "total",
          label: t("dashboard.total_assets"),
          value: fleetSize(data),
        },
        {
          key: "out",
          label: t("dashboard.active_assignments"),
          value: data.active_assignments,
          tone: "info",
        },
        {
          key: "service",
          label: t("dashboard.in_maintenance"),
          value: data.in_maintenance,
          tone: "warning",
        },
        {
          key: "retired",
          label: t("dashboard.retired"),
          value: data.retired,
          tone: "muted",
        },
      ]}
    />
  );
}
