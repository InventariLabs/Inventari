import { Plus, QrCode } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState";

interface LabelPoolEmptyStateProps {
  /** Whether the pool is genuinely empty, or only empty under the active filter. */
  filtered: boolean;
  onGenerate: () => void;
  /** Whether to offer generating one — it asks for `items:write`. */
  canWrite?: boolean;
  onShowAll: () => void;
}

/**
 * The label list with no rows: an empty pool wants codes generated, a filtered one the
 * filter cleared.
 */
export function LabelPoolEmptyState({
  filtered,
  onGenerate,
  canWrite = true,
  onShowAll,
}: LabelPoolEmptyStateProps) {
  const { t } = useTranslation(["labels", "common"]);
  // An account that may not generate labels is not told to.
  const emptyPool = canWrite
    ? t("status.noLabelsSubtitle")
    : t("status.noLabelsReadOnlySubtitle");

  return (
    <EmptyState
      icon={QrCode}
      title={filtered ? t("status.noLabelsFiltered") : t("status.noLabels")}
      description={filtered ? t("status.noLabelsFilteredSubtitle") : emptyPool}
      primaryAction={
        filtered ? (
          <EmptyStateAction
            // Outline: the header's generate already owns the primary slot.
            variant="outline"
            label={t("status.showAllLabels")}
            onClick={onShowAll}
          />
        ) : canWrite ? (
          <EmptyStateAction
            variant="outline"
            label={t("status.generateFirst")}
            onClick={onGenerate}
            leftIcon={Plus}
          />
        ) : undefined
      }
    />
  );
}
