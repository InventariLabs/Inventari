import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { formatModelDisplayName } from "@/modules/equipment/components/assetUtils";
import type { EquipmentModel } from "@/modules/equipment/api/equipment";

interface ModelSelectCardProps {
  models: EquipmentModel[];
  selectedModelId: string;
  onSelect: (models: EquipmentModel[], id: string) => void;
  /** The list never arrived: the model is optional, but an empty picker would say there are none. */
  error?: unknown;
  onRetry?: () => void;
}

/**
 * The card title labels the field for the eye only; a title element cannot
 * point at a select, so the control names itself.
 */
export function ModelSelectCard({
  models,
  selectedModelId,
  onSelect,
  error,
  onRetry,
}: ModelSelectCardProps) {
  const { t } = useTranslation("equipment");

  return (
    <Card>
      <CardHeader>
        {/* Beside the title, not inside it, or the heading's accessible name
        includes the link text. */}
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-sm">
            {t("models.select_model", "Select model (optional)")}
          </CardTitle>
          <Link
            to="/equipment/templates"
            className="flex min-h-6 shrink-0 items-center gap-1 text-xs text-primary-500 hover:text-primary-600 transition-colors"
          >
            <Plus size={12} />
            {t("models.create", "Create model")}
          </Link>
        </div>
      </CardHeader>
      <CardContent>
        {error ? (
          <InlineQueryError error={error} onRetry={onRetry} />
        ) : (
          <NativeSelect
            value={selectedModelId}
            onChange={(e) => onSelect(models, e.target.value)}
            aria-label={t("models.select_model", "Select model (optional)")}
          >
            <option value="">
              {t("models.no_model", "Create from scratch")}
            </option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {formatModelDisplayName(m)}
              </option>
            ))}
          </NativeSelect>
        )}
      </CardContent>
    </Card>
  );
}
