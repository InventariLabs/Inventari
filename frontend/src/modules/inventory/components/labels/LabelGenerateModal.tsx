import { Loader2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useMemo } from "react";
import type { Dispatch, SetStateAction } from "react";
import { useGenerateLabels } from "@/modules/shared/hooks/useLabels";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import { Button } from "@/components/ui/Button";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { Input } from "@/components/ui/Input";
import { Sheet, SheetActions, SheetFooter } from "@/components/ui/Sheet";

/** The purpose id used for plain product labels — the pool's own default. */
const PRODUCT_PURPOSE = "";

/** The most labels one batch may hold; the server refuses a larger count. */
const MAX_LABELS_PER_BATCH = 500;

export interface GenData {
  /** Empty while the reader is retyping; export falls back to one. */
  count: number | "";
  prefix: string;
  label_type: string;
  description: string;
  target_location_id: string;
  /** Stamped on every label in the batch; read back by the scan page. */
  context_tag: string;
}

interface LabelGenerateModalProps {
  open: boolean;
  onClose: () => void;
  /**
   * Called once the batch exists, before close, so a filtered list can bring the new
   * labels into view.
   */
  onGenerated?: () => void;
  genData: GenData;
  setGenData: Dispatch<SetStateAction<GenData>>;
  /** Prefix restored when the batch goes back to plain product labels. */
  defaultPrefix: string;
}

export function LabelGenerateModal({
  open,
  onClose,
  onGenerated,
  genData,
  setGenData,
  defaultPrefix,
}: LabelGenerateModalProps) {
  const { t } = useTranslation(["labels", "common"]);
  const generateMutation = useGenerateLabels();
  const enabledModules = useEnabledModulesOptional();

  // Purposes show only when a module contributes one.
  const purposes = useMemo(
    () => moduleRegistry.getLabelPurposes(enabledModules),
    [enabledModules],
  );

  if (!open) return null;

  const requestedCount =
    typeof genData.count === "number" && genData.count >= 1 ? genData.count : 1;
  const tooMany =
    typeof genData.count === "number" && genData.count > MAX_LABELS_PER_BATCH;
  const tooLow = typeof genData.count === "number" && genData.count < 1;

  const choosePurpose = (contextTag: string) => {
    const purpose = purposes.find((p) => p.contextTag === contextTag);
    setGenData((prev) => ({
      ...prev,
      context_tag: contextTag,
      // The prefix follows the purpose, to tell sheets apart, but stays editable.
      prefix: purpose?.defaultPrefix ?? defaultPrefix,
    }));
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      backdropOpacity={60}
      aria-label={t("generateModal.title")}
    >
      <div className="p-5 border-b flex items-center justify-between bg-primary-50/50 shrink-0">
        <h2 className="text-base sm:text-xl font-semibold text-on">
          {t("generateModal.title")}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("common:actions.close")}
        >
          <X size={20} />
        </Button>
      </div>

      <div className="p-5 space-y-3.5 md:space-y-5 overflow-y-auto flex-1">
        <Input
          id="label-generate-count"
          label={t("generateModal.count")}
          type="number"
          min="1"
          max={MAX_LABELS_PER_BATCH}
          autoFocus
          value={genData.count}
          onChange={(e) => {
            // Keep "" while retyping: restoring "1" turned typing "20" into "120".
            const next = e.target.value.trim();
            const parsed = parseInt(next, 10);
            setGenData({
              ...genData,
              count: next === "" || Number.isNaN(parsed) ? "" : parsed,
            });
          }}
          // An over-limit number is kept and said aloud, never changed.
          error={
            tooMany
              ? t("generateModal.countTooHigh", {
                  max: MAX_LABELS_PER_BATCH,
                })
              : tooLow
                ? t("generateModal.countTooLow")
                : undefined
          }
        />

        {purposes.length > 0 && (
          <ChoiceGroup
            label={t("generateModal.purpose")}
            hint={t("generateModal.purposeHelp")}
            value={genData.context_tag}
            onChange={choosePurpose}
            options={[
              {
                id: PRODUCT_PURPOSE,
                label: t("generateModal.purposeProduct"),
              },
              ...purposes.map((purpose) => ({
                id: purpose.contextTag,
                label: t(purpose.labelKey, purpose.contextTag),
              })),
            ]}
          />
        )}

        <div>
          <Input
            label={t("generateModal.prefix")}
            type="text"
            maxLength={5}
            value={genData.prefix}
            onChange={(e) =>
              setGenData({
                ...genData,
                prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""),
              })
            }
            placeholder={t("generateModal.prefixPlaceholder")}
            className="font-mono"
          />
          <p className="text-[10px] text-on-muted mt-1">
            {t("generateModal.prefixHelp")}
          </p>
        </div>

        <div>
          <Input
            label={t("generateModal.description")}
            type="text"
            value={genData.description}
            onChange={(e) =>
              setGenData({ ...genData, description: e.target.value })
            }
            placeholder={t("generateModal.descriptionPlaceholder")}
          />
        </div>
      </div>

      <SheetFooter>
        <SheetActions className="gap-3">
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            data-testid="export-labels-btn"
            onClick={() =>
              generateMutation.mutate(
                { ...genData, count: requestedCount },
                {
                  onSuccess: (data) => {
                    toast.success(
                      t("generatedSuccess", { count: data.length }),
                    );
                    onGenerated?.();
                    onClose();
                  },
                },
              )
            }
            // The field keeps [A-Z0-9] and length while typing; only an emptied prefix
            // would reach the server as a 422 with no field.
            disabled={
              generateMutation.isPending ||
              genData.prefix.trim() === "" ||
              tooMany ||
              tooLow
            }
          >
            {generateMutation.isPending ? (
              <Loader2 size={20} className="animate-spin" />
            ) : (
              t("actions.generateNow")
            )}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
