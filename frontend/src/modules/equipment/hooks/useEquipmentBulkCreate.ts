import { extractApiError } from "@/lib/errors";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { labelsApi } from "@/lib/api/labels";
import { equipmentApi } from "@/modules/equipment/api/equipment";
import { queryKeys } from "@/hooks/queries/keys";
import { invalidation } from "@/lib/api/invalidation";
import { downloadBlob } from "@/utils/helpers";
import type {
  BulkEquipmentEntry,
  BulkEquipmentError,
} from "@/modules/equipment/api/equipment";
import type { EquipmentFormData } from "@/modules/equipment/pages/AddEquipmentPage";

/**
 * Category-declared inventory number. One number names one unit, so a batch
 * may not share a value typed once — it takes each unit's own, or none.
 */
export const ASSET_TAG_KEY = "asset_tag";

/** Labels a batch registered, ready for the combined PNG download. */
export interface BulkLabelDownload {
  labelIds: string[];
  count: number;
  qrOnly: boolean;
}

/**
 * What a batch that did not finish cleanly leaves on the screen: the rows to
 * correct, each refused serial with its reason, the labels that did get
 * assigned, and the created assets that asked for one and got none.
 */
export interface BulkCreateFailure {
  created: number;
  failed: number;
  errors: BulkEquipmentError[];
  retryEntries: BulkEquipmentEntry[];
  labelsMissing: string[];
  labels: BulkLabelDownload | null;
}

/**
 * Batch-create flow: creates N assets from serial-number entries, optionally
 * registers one QR label per created asset, and offers a combined PNG download
 * of the generated labels before navigating away.
 */
export function useEquipmentBulkCreate(
  form: EquipmentFormData,
  buildMeta: () => Record<string, unknown>,
  /** Marks and names the missing required fields; false refuses the submit. */
  validate: () => boolean,
) {
  const { t } = useTranslation("equipment");
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [isBulkSubmitting, setIsBulkSubmitting] = useState(false);
  // After a batch is created with QR labels, holds the generated label IDs so
  // the UI can offer a combined PNG download before navigating away.
  const [bulkLabelResult, setBulkLabelResult] =
    useState<BulkLabelDownload | null>(null);
  const [bulkFailure, setBulkFailure] = useState<BulkCreateFailure | null>(
    null,
  );
  const [isDownloadingLabels, setIsDownloadingLabels] = useState(false);

  const handleBulkSubmit = async (
    entries: BulkEquipmentEntry[],
    options?: { assignLabels?: boolean; qrOnly?: boolean },
  ) => {
    if (!validate()) return;

    const equipmentMeta = buildMeta();
    // The shared form cannot name one unit's inventory number: a value left
    // from the single tab would land on every unit of the batch. Each unit's
    // own number comes from its entries.
    delete equipmentMeta[ASSET_TAG_KEY];
    const assetName = form.name.trim() || t("bulk.defaultName", "Asset");

    // A new attempt must not show the previous attempt's outcome while it is
    // in flight.
    setBulkFailure(null);
    setBulkLabelResult(null);
    setIsBulkSubmitting(true);
    try {
      const result = await equipmentApi.bulkCreateItems({
        name: assetName,
        category_id: form.category_id || undefined,
        location_id: form.location_id,
        brand: undefined,
        purchase_price: form.purchase_price
          ? Number(form.purchase_price)
          : undefined,
        metadata:
          Object.keys(equipmentMeta).length > 0
            ? { equipment: equipmentMeta }
            : undefined,
        entries,
      });

      // Whatever was created, the list, the overview counts and the category
      // chart owe the new assets — with or without labels.
      invalidation.equipment(queryClient);

      // The response names each refusal by its index in the request, and
      // items holds the created ids in creation order. That is enough to
      // keep the refused rows and to pair a label with the asset it names.
      const failedIndexes = new Set(result.errors.map((error) => error.index));
      const createdEntries = entries.filter(
        (_, index) => !failedIndexes.has(index),
      );
      const retryEntries = entries.filter((_, index) =>
        failedIndexes.has(index),
      );

      let labelsMissing: string[] = [];
      let assignedLabels: BulkLabelDownload | null = null;
      if (options?.assignLabels && result.items.length > 0) {
        const createdSerials = createdEntries
          .map((entry) => entry.serial_number.trim())
          .filter(Boolean);

        if (createdSerials.length > 0) {
          try {
            const labels = await labelsApi.createFromCodes({
              codes: createdSerials.map((shortCode) => ({
                short_code: shortCode,
                description: options.qrOnly ? undefined : assetName,
              })),
              label_type: "EQUIPMENT",
            });
            const itemIdBySerial = new Map(
              createdEntries.map((entry, index) => [
                entry.serial_number.trim(),
                result.items[index],
              ]),
            );
            const assigned: typeof labels = [];
            for (const label of labels) {
              const itemId = itemIdBySerial.get(label.short_code);
              if (!itemId) continue;
              try {
                await labelsApi.assignToExistingItem(label.short_code, itemId);
                assigned.push(label);
              } catch {
                // One refused assignment leaves the rest of the labels
                // usable; its serial is named below.
              }
            }
            const assignedSerials = new Set(
              assigned.map((label) => label.short_code),
            );
            labelsMissing = createdSerials.filter(
              (serial) => !assignedSerials.has(serial),
            );
            if (assigned.length > 0) {
              assignedLabels = {
                labelIds: assigned.map((label) => label.id),
                count: assigned.length,
                qrOnly: Boolean(options.qrOnly),
              };
              queryClient.invalidateQueries({ queryKey: queryKeys.labels.all });
            }
          } catch {
            labelsMissing = createdSerials;
          }
        }
      }

      if (result.failed > 0 || labelsMissing.length > 0) {
        setBulkFailure({
          created: result.created,
          failed: result.failed,
          errors: result.errors,
          retryEntries,
          labelsMissing,
          labels: assignedLabels,
        });
        return;
      }

      if (assignedLabels) {
        setBulkLabelResult(assignedLabels);
        return;
      }

      toast.success(
        t("bulk.success", "Created {{count}} items", {
          count: result.created,
        }),
      );
      navigate("/equipment/assets", { replace: true });
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t("form.errors.saveFailed", "Failed to create items"),
        ),
      );
    } finally {
      setIsBulkSubmitting(false);
    }
  };

  const downloadLabels = async (labels: BulkLabelDownload) => {
    setIsDownloadingLabels(true);
    try {
      const blob = await labelsApi.exportPng({
        count: labels.count,
        labelIds: labels.labelIds,
        width: 50,
        height: 24,
        qrOnly: labels.qrOnly || undefined,
      });
      downloadBlob(blob, `equipment_labels_${labels.count}pcs.png`);
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t("qr.downloadFailed", "Failed to download QR labels"),
        ),
      );
    } finally {
      setIsDownloadingLabels(false);
    }
  };

  const downloadBulkLabels = () => {
    if (!bulkLabelResult) return;
    return downloadLabels(bulkLabelResult);
  };

  const clearBulkLabelResult = () => setBulkLabelResult(null);

  return {
    handleBulkSubmit,
    downloadBulkLabels,
    downloadLabels,
    clearBulkLabelResult,
    isBulkSubmitting,
    isDownloadingLabels,
    bulkLabelResult,
    bulkFailure,
  };
}
