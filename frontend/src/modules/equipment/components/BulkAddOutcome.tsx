import { useTranslation } from "react-i18next";
import { AlertCircle, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import type { BulkEquipmentError } from "@/modules/equipment/api/equipment";

interface BulkAddOutcomeProps {
  created: number;
  failed: number;
  errors: BulkEquipmentError[];
  /** Created assets that asked for a QR label and got none. */
  labelsMissing: string[];
  /** Labels assigned in this run that the reader can still download. */
  labelCount: number;
  onDownloadLabels?: () => void;
  isDownloadingLabels?: boolean;
  /** Where to go when there is nothing left to correct; absent otherwise. */
  onDone?: () => void;
}

/**
 * What a batch that did not finish cleanly tells the reader.
 *
 * A count alone cannot be acted on: the reader has to know which numbered
 * row the server refused and why, find that row again in the form, and learn
 * whether the assets that were created carry the labels they asked for.
 */
export function BulkAddOutcome({
  created,
  failed,
  errors,
  labelsMissing,
  labelCount,
  onDownloadLabels,
  isDownloadingLabels = false,
  onDone,
}: BulkAddOutcomeProps) {
  const { t } = useTranslation("equipment");

  const title =
    created === 0
      ? t("bulk.nothingCreated", "No assets were created")
      : failed > 0
        ? t("bulk.partialTitle", "Some assets were not created")
        : t(
            "bulk.labelAssignFailed",
            "Assets created, but QR labels could not be assigned",
          );

  return (
    <Card className="border-red-200 bg-red-50 p-4">
      <div className="flex items-start gap-3">
        <AlertCircle size={20} className="mt-0.5 shrink-0 text-on-danger" />
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <p className="text-sm font-medium text-on-danger">{title}</p>
            <p className="text-xs text-on-muted">
              {t("bulk.partial", "Created {{created}}, failed {{failed}}", {
                created,
                failed,
              })}
            </p>
          </div>

          {errors.length > 0 ? (
            <ul className="space-y-1">
              {errors.map((error) => (
                <li
                  key={`${error.index}-${error.serial_number}`}
                  className="break-words text-xs text-on-danger"
                >
                  <span className="font-mono">{error.serial_number}</span>
                  {" — "}
                  {error.error}
                </li>
              ))}
            </ul>
          ) : null}

          {failed > 0 ? (
            <p className="text-xs text-on-muted">
              {t(
                "bulk.failedRowsKept",
                "The failed rows stay below: correct them and create them again.",
              )}
            </p>
          ) : null}

          {labelsMissing.length > 0 ? (
            <p className="break-words text-xs text-on-warning">
              {t(
                "bulk.labelsMissing",
                "Created without a QR label: {{serials}}",
                { serials: labelsMissing.join(", ") },
              )}
            </p>
          ) : null}

          {labelCount > 0 && onDownloadLabels ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-xs text-on-muted">
                {t(
                  "bulk.labelsReady",
                  "QR labels for the created assets are ready to download.",
                )}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onDownloadLabels}
                disabled={isDownloadingLabels}
                leftIcon={
                  isDownloadingLabels ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Download size={16} />
                  )
                }
              >
                {t("bulk.downloadLabels", "Download labels (PNG)")}
              </Button>
            </div>
          ) : null}

          {onDone ? (
            <Button type="button" variant="outline" size="sm" onClick={onDone}>
              {t("bulk.done", "Done")}
            </Button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
