import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useConfirm } from "@/hooks/useConfirm";
import { useLaunchCampaign } from "@/modules/equipment/hooks/useEquipment";
import { equipmentApi } from "@/modules/equipment/api/equipment";
import type {
  ScopePreview,
  ScopeType,
} from "@/modules/equipment/api/equipment_campaigns";
import { useOrganization } from "@/modules/settings/hooks/useOrganization";
import { announceLaunch } from "@/modules/equipment/lib/campaignRuns";

/** The scope of the campaign a row asks to launch. */
export interface LaunchableCampaign {
  id: string;
  scope_type: ScopeType;
  scope_filter_id?: string | null;
}

/**
 * Launching e-mails every assignee and cannot be undone, so it asks first, with
 * the recipient count fetched before the dialog; an empty scope says where to
 * fill it. Shared by the list and the detail screen.
 */
export function useCampaignLaunch() {
  const { t } = useTranslation(["equipment", "common"]);
  const { confirm, confirmDialogProps } = useConfirm();
  // `mutate` is stable across renders (React Query v5); the result object is not,
  // and call sites use it in effect deps.
  const { mutate: launchCampaign } = useLaunchCampaign();
  const navigate = useNavigate();
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  // The question says when the organization sends no mail, as the create dialog
  // does.
  const { data: organization } = useOrganization();
  const canSendEmail = organization?.can_send_email === true;

  const launch = useCallback(
    async (campaign: LaunchableCampaign) => {
      const preview: ScopePreview | null = await equipmentApi
        .scopePreview(
          campaign.scope_type,
          campaign.scope_filter_id ?? undefined,
        )
        // A failed preview must not block a launch; refusing is the server's call.
        .catch(() => null);

      if (preview && preview.assets === 0) {
        const go = await confirm({
          title: t("attestation.confirm.nothingToAttestTitle"),
          message: t("attestation.confirm.nothingToAttestMessage"),
          confirmLabel: t("attestation.confirm.nothingToAttestAction"),
        });
        if (go) navigate("/equipment/assignments");
        return;
      }

      const message = [
        !canSendEmail
          ? t("attestation.noEmailWarning")
          : preview
            ? t("attestation.confirm.launchMessageCounted", {
                people: preview.people,
                assets: preview.assets,
              })
            : t("attestation.confirm.launchMessage"),
        preview && preview.without_email > 0
          ? t("attestation.confirm.withoutEmail", {
              count: preview.without_email,
            })
          : null,
      ]
        .filter(Boolean)
        .join(" ");
      const ok = await confirm({
        title: t("attestation.confirm.launchTitle"),
        message,
        confirmLabel: t("attestation.confirm.launchConfirm"),
      });
      if (!ok) return;
      setLaunchingId(campaign.id);
      launchCampaign(campaign.id, {
        onSuccess: (run) => announceLaunch(t, run),
        onSettled: () => setLaunchingId(null),
      });
    },
    [t, confirm, navigate, launchCampaign, canSendEmail],
  );

  return { launch, launchingId, confirmDialogProps };
}
