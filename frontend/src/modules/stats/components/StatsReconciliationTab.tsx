import { QueryError } from "@/components/ui/QueryResult";
import { useTranslation } from "react-i18next";
import StatsSpinner from "./StatsSpinner";
import type { useReconciliation } from "../hooks/useStats";
import StockReconciliationPanel from "./StockReconciliationPanel";

type Props = {
  reconciliation: ReturnType<typeof useReconciliation>;
};

export default function StatsReconciliationTab({ reconciliation }: Props) {
  const { data, dataUpdatedAt, isLoading, error, refetch } = reconciliation;
  const { t } = useTranslation(["stats", "common"]);

  return (
    <div className="animate-in fade-in duration-500">
      {isLoading && <StatsSpinner />}
      {error && (
        <QueryError
          error={error}
          message={t("errors.failedToLoadReconciliation")}
          onRetry={() => refetch()}
        />
      )}
      {data && (
        <StockReconciliationPanel data={data} checkedAt={dataUpdatedAt} />
      )}
    </div>
  );
}
