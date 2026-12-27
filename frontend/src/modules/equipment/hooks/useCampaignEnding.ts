import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { useConfirm } from "@/hooks/useConfirm";
import {
  useCancelCampaign,
  useDeleteCampaign,
} from "@/modules/equipment/hooks/useEquipment";

/**
 * Call off a campaign or delete a draft, with confirmation. Both callbacks are
 * stable, so a page header may hold them.
 */
export function useCampaignEnding(
  confirm: ReturnType<typeof useConfirm>["confirm"],
) {
  const { t } = useTranslation(["equipment", "common"]);
  const { mutate: cancelCampaign, isPending: isCancelPending } =
    useCancelCampaign();
  const { mutate: deleteCampaign, isPending: isDeletePending } =
    useDeleteCampaign();

  // Unlike completing: a called-off campaign did not finish, and its emailed
  // links stop working at once.
  const callOff = useCallback(
    async (campaignId: string) => {
      const ok = await confirm({
        title: t("attestation.confirm.cancelTitle"),
        message: t("attestation.confirm.cancelMessage"),
        confirmLabel: t("attestation.confirm.cancelConfirm"),
        variant: "danger",
      });
      if (ok) cancelCampaign(campaignId);
    },
    [confirm, t, cancelCampaign],
  );

  // Only a draft reaches this: nothing went out, so there is nothing to keep.
  const deleteDraft = useCallback(
    async (campaignId: string, onDeleted?: () => void) => {
      const ok = await confirm({
        title: t("attestation.confirm.deleteTitle"),
        message: t("attestation.confirm.deleteMessage"),
        confirmLabel: t("common:actions.delete"),
        variant: "danger",
      });
      if (ok) deleteCampaign(campaignId, { onSuccess: onDeleted });
    },
    [confirm, t, deleteCampaign],
  );

  return { callOff, deleteDraft, isCancelPending, isDeletePending };
}
