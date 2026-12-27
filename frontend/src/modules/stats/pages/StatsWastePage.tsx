import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import LoadingSpinner from "@/components/LoadingSpinner";
import { NativeSelect } from "@/module-sdk";
import { QueryError } from "@/components/ui/QueryResult";
import StatsTabs from "../components/StatsTabs";
import WasteReport from "../components/WasteReport";
import { useConsumption, useStatsConfig } from "../hooks/useStats";

/** The periods the report offers, in days. */
const PERIODS = [7, 30, 90, 365];

export default function StatsWastePage() {
  const { t } = useTranslation(["stats", "common"]);
  const { setHeader } = useModulePageHeader();
  useEffect(() => {
    setHeader({ title: t("stats:title"), subtitle: t("stats:subtitle") });
  }, [setHeader, t]);
  const [days, setDays] = useState(30);
  const { data: statsConfig } = useStatsConfig();
  const { data, isLoading, error, refetch } = useConsumption(days);

  return (
    <div className="space-y-4 md:space-y-6">
      <StatsTabs analyticsEnabled={statsConfig?.enable_analytics ?? true} />
      <NativeSelect
        label={t("stats:waste.period")}
        wrapperClassName="max-w-xs"
        value={days}
        onChange={(event) => setDays(Number(event.target.value))}
      >
        {PERIODS.map((period) => (
          <option key={period} value={period}>
            {t("stats:waste.days", { count: period })}
          </option>
        ))}
      </NativeSelect>
      {isLoading && (
        <div className="flex justify-center py-16">
          <LoadingSpinner />
        </div>
      )}
      {error && (
        <QueryError
          error={error}
          message={t("stats:errors.failedToLoadWaste")}
          onRetry={() => refetch()}
        />
      )}
      {data && <WasteReport report={data.waste} />}
    </div>
  );
}
