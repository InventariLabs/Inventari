import { useTranslation } from "react-i18next";
import { Ban, CheckCheck, Rocket, Trash2 } from "lucide-react";
import { ActionMenu, PhoneListRow, type ActionMenuAction } from "@/module-sdk";
import type { Campaign } from "@/modules/equipment/api/equipment_campaigns";
import { useFormatOrgDay } from "@/hooks/useOrganizationTimezone";
import { formatDate } from "@/utils/helpers";

interface CampaignPhoneRowProps {
  campaign: Campaign;
  statusBadge: React.ReactNode;
  canWrite: boolean;
  isLaunching: boolean;
  isDeletePending: boolean;
  isCompletePending: boolean;
  isCancelPending: boolean;
  onLaunch: () => void;
  onDelete: () => void;
  onComplete: () => void;
  onCallOff: () => void;
}

/**
 * An attestation in a phone's list. Its description and the people a draft
 * will ask are on its own page.
 */
export function CampaignPhoneRow({
  campaign,
  statusBadge,
  canWrite,
  isLaunching,
  isDeletePending,
  isCompletePending,
  isCancelPending,
  onLaunch,
  onDelete,
  onComplete,
  onCallOff,
}: CampaignPhoneRowProps) {
  const { t } = useTranslation(["equipment", "common"]);
  const formatOrgDay = useFormatOrgDay();

  const byStatus: Record<string, ActionMenuAction[]> = {
    DRAFT: [
      {
        id: "launch",
        label: isLaunching
          ? t("attestation.launching", "Launching...")
          : t("attestation.launch", "Launch"),
        icon: <Rocket size={16} />,
        disabled: isLaunching,
        onSelect: onLaunch,
      },
      {
        id: "delete",
        label: t("common:actions.delete"),
        icon: <Trash2 size={16} />,
        destructive: true,
        disabled: isDeletePending,
        onSelect: onDelete,
      },
    ],
    ACTIVE: [
      {
        id: "complete",
        label: t("attestation.complete", "Complete"),
        icon: <CheckCheck size={16} />,
        disabled: isCompletePending,
        onSelect: onComplete,
      },
      {
        id: "call-off",
        label: t("attestation.cancel"),
        icon: <Ban size={16} />,
        destructive: true,
        disabled: isCancelPending,
        onSelect: onCallOff,
      },
    ],
  };
  const actions = canWrite ? byStatus[campaign.status] : undefined;

  return (
    <PhoneListRow
      title={campaign.name}
      to={`/equipment/campaigns/${campaign.id}`}
      value={statusBadge}
      action={
        actions && (
          <ActionMenu
            label={t("common:a11y.actionsNamed", { name: campaign.name })}
            actions={actions}
          />
        )
      }
    >
      <p className="mt-0.5 text-xs text-on-muted">
        {t("attestation.deadline", "Deadline")}:{" "}
        {formatOrgDay(campaign.deadline)}
        {campaign.launched_at &&
          ` · ${t("attestation.launched", "Launched")}: ${formatDate(campaign.launched_at)}`}
      </p>
    </PhoneListRow>
  );
}
