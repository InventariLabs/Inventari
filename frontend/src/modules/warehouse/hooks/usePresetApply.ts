import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { useConfirm } from "@/hooks/useConfirm";
import { extractApiError } from "@/lib/errors";
import {
  useApplyDocumentPreset,
  useUpdateDocumentProfile,
} from "@/modules/warehouse/hooks/useDocumentProfile";
import type {
  DocumentProfile,
  DocumentProfileUpdate,
  TaxHandling,
} from "@/modules/warehouse/types";

const toString = (v: string | number | null | undefined): string => {
  if (v === null || v === undefined) return "";
  return String(v);
};

/**
 * The saved profile as an update restoring every field: a preset writes some
 * the settings page holds no state for, so its draft cannot undo an apply.
 * `name` too, since `apply_preset` overwrites it.
 */
function snapshotProfile(row: DocumentProfile): DocumentProfileUpdate {
  return {
    name: row.name,
    value_tracking_enabled: row.value_tracking_enabled,
    tax_handling: row.tax_handling as TaxHandling,
    default_tax_rate: toString(row.default_tax_rate) || null,
    require_partner_tax_id: row.require_partner_tax_id,
    require_unit_price: row.require_unit_price,
    confirm_shelf_by_scan: row.confirm_shelf_by_scan,
    numbering_format: row.numbering_format,
    number_padding: row.number_padding,
    type_labels: row.type_labels,
    default_unit: row.default_unit,
    visible_line_fields: row.visible_line_fields ?? undefined,
    print_template: row.print_template,
    default_currency: row.default_currency ?? null,
    approval_threshold: toString(row.approval_threshold) || null,
    approval_required_for_types: row.approval_required_for_types ?? [],
  };
}

interface UsePresetApplyArgs {
  /** The profile the query holds — the row an undo puts back. */
  profile: DocumentProfile | undefined;
  /** The page's own sync, so an undo leaves the controls where the row is. */
  syncLocalState: (profile: DocumentProfile) => void;
  applyPresetMutation: ReturnType<typeof useApplyDocumentPreset>;
  updateMutation: ReturnType<typeof useUpdateDocumentProfile>;
}

/**
 * Choosing a preset writes about a dozen fields at once, so it asks first and
 * offers to undo to the row as it stood.
 */
export function usePresetApply({
  profile: row,
  syncLocalState,
  applyPresetMutation,
  updateMutation,
}: UsePresetApplyArgs) {
  const { t } = useTranslation("warehouse");
  const { t: ct } = useTranslation("common");
  const { confirm, confirmDialogProps } = useConfirm();

  const undoPreset = (before: DocumentProfileUpdate) => {
    updateMutation.mutate(before, {
      onSuccess: (saved) => {
        syncLocalState(saved);
        toast.success(t("profile.presetUndone"));
      },
      onError: (error: unknown) =>
        toast.error(extractApiError(error, t("profile.presetUndoFailed"))),
    });
  };

  const applyPreset = async (presetName: string) => {
    const restoredName = row?.name ?? "";
    if (!presetName) return { declined: false, restoredName };
    const agreed = await confirm({
      title: t("profile.applyPresetConfirmTitle"),
      message: t("profile.applyPresetConfirmMessage", { name: presetName }),
      confirmLabel: t("profile.applyPreset"),
      cancelLabel: ct("actions.cancel"),
      variant: "danger",
    });
    if (!agreed) {
      // The select already shows the new name, so a refusal restores the old.
      return { declined: true, restoredName };
    }
    const before = row ? snapshotProfile(row) : null;
    applyPresetMutation.mutate(presetName, {
      onSuccess: (saved) => {
        syncLocalState(saved);
        toast.success(t("profile.applyPresetSuccess"), {
          action: before
            ? {
                label: t("profile.undoPreset"),
                onClick: () => undoPreset(before),
              }
            : undefined,
        });
      },
      onError: (error: unknown) =>
        toast.error(extractApiError(error, t("profile.applyPresetFailed"))),
    });
    return { declined: false, restoredName };
  };

  return { applyPreset, confirmDialogProps };
}
