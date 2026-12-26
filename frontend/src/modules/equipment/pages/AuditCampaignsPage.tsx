import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Plus, Rocket, Eye, CheckCheck, Trash2, Ban } from "lucide-react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useConfirm } from "@/hooks/useConfirm";
import { useCampaignLaunch } from "@/modules/equipment/hooks/useCampaignLaunch";
import {
  campaignStatusLabel,
  completeMessage,
} from "@/modules/equipment/components/campaignLabels";
import { equipmentApi } from "@/modules/equipment/api/equipment";
import { useCampaignEnding } from "@/modules/equipment/hooks/useCampaignEnding";
import { CampaignPhoneRow } from "@/modules/equipment/components/CampaignPhoneRow";
import { DraftAudience } from "@/modules/equipment/components/DraftAudience";
import { usePagination } from "@/hooks/usePagination";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Button, buttonVariants } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { ListControlBar } from "@/components/ui/ListControlBar";
import {
  PHONE_QUERY,
  Pagination,
  PageActions,
  PhoneList,
  PhoneListTop,
  useMediaQuery,
} from "@/module-sdk";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError } from "@/components/ui/QueryResult";
import { formatDate } from "@/utils/helpers";
import { useFormatOrgDay } from "@/hooks/useOrganizationTimezone";
import {
  useCampaigns,
  useCompleteCampaign,
} from "@/modules/equipment/hooks/useEquipment";
import { CreateCampaignModal } from "@/modules/equipment/components/CreateCampaignModal";

// ---------------------------------------------------------------------------
// Status badge helper
// ---------------------------------------------------------------------------

const STATUS_VARIANT: Record<
  string,
  "default" | "secondary" | "danger" | "outline"
> = {
  DRAFT: "outline",
  ACTIVE: "default",
  COMPLETED: "secondary",
  CANCELLED: "danger",
};

// Campaign cards are compact — bound the rendered DOM at 10 per page.
const CAMPAIGNS_PAGE_SIZE = 10;

function StatusBadge({ status }: { status: string }) {
  const { t } = useTranslation("equipment");
  return (
    <Badge variant={STATUS_VARIANT[status] ?? "outline"}>
      {campaignStatusLabel(t, status)}
    </Badge>
  );
}

// ---------------------------------------------------------------------------
// Main Page — Launch/Complete confirmations
// ---------------------------------------------------------------------------

export default function AuditCampaignsPage() {
  const { t } = useTranslation(["equipment", "common"]);
  const { setHeader } = useModulePageHeader();
  const canWrite = useCanWrite("equipment");
  const { confirm, confirmDialogProps } = useConfirm();
  // The deadline is pinned to the organization's clock on write, so it is
  // read through that same clock; `launched_at` stays a reader moment.
  const formatOrgDay = useFormatOrgDay();
  const {
    data: campaigns = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useCampaigns();
  const {
    launch,
    launchingId,
    confirmDialogProps: launchDialogProps,
  } = useCampaignLaunch();
  const completeMutation = useCompleteCampaign();
  const { callOff, deleteDraft, isCancelPending, isDeletePending } =
    useCampaignEnding(confirm);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const createLabel = isPhone
    ? t("common:actions.add")
    : t("attestation.newCampaign", "New attestation");
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState("");

  const filteredCampaigns = campaigns.filter(
    (c) => !search || c.name.toLowerCase().includes(search.toLowerCase()),
  );
  const pagination = usePagination(
    filteredCampaigns.length,
    CAMPAIGNS_PAGE_SIZE,
  );
  const visibleCampaigns = filteredCampaigns.slice(
    pagination.skip,
    pagination.skip + pagination.limit,
  );

  useEffect(() => {
    setHeader({
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "new",
              label: createLabel,
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: () => setShowCreate(true),
            },
          ]}
        />
      ) : undefined,
    });
  }, [setHeader, canWrite, createLabel]);

  // Completing closes the campaign — confirm first.
  const handleComplete = async (campaignId: string) => {
    // The list carries no answers, so the campaign is fetched to count the
    // ones still out; a failed fetch asks the plain question.
    const detail = await equipmentApi.getCampaign(campaignId).catch(() => null);
    const ok = await confirm({
      title: t("attestation.confirm.completeTitle"),
      message: completeMessage(t, detail?.responses ?? null),
      confirmLabel: t("attestation.confirm.completeConfirm"),
    });
    if (!ok) return;
    completeMutation.mutate(campaignId);
  };

  // Nothing is counted until the list is here.
  const counted =
    isError || isLoading || campaigns.length === 0
      ? undefined
      : filteredCampaigns.length;
  const searchField = {
    value: search,
    onChange: setSearch,
    placeholder: t("attestation.searchPlaceholder", "Search campaigns..."),
  };

  return (
    <div className="space-y-2 md:space-y-6">
      <ReadOnlyNotice module="equipment" />
      {showCreate && canWrite && (
        <CreateCampaignModal onClose={() => setShowCreate(false)} />
      )}

      {isPhone ? (
        <PhoneListTop
          search={searchField}
          summary={
            counted === undefined
              ? undefined
              : t("attestation.count", { count: counted })
          }
          sortLabel={campaigns.length > 0 ? t("list.sort.newest") : undefined}
        />
      ) : (
        <ListControlBar
          search={searchField}
          resultCount={
            search && !isError && !isLoading
              ? filteredCampaigns.length
              : undefined
          }
        />
      )}

      {isError && <QueryError error={error} onRetry={() => refetch()} />}

      {!isError && isLoading && <LoadingSpinner />}

      {!isError && !isLoading && campaigns.length === 0 && (
        <EmptyState
          icon={CheckCheck}
          title={t("attestation.empty", "No attestations yet.")}
          description={
            // The how-to names an action only a writer can see; a viewer
            // pointed at a missing button is the action-without-path shape.
            canWrite
              ? t("attestation.emptyDescription", { action: createLabel })
              : t("attestation.emptyDescriptionViewer")
          }
        />
      )}

      {isPhone && visibleCampaigns.length > 0 && (
        <PhoneList>
          {visibleCampaigns.map((campaign) => (
            <CampaignPhoneRow
              key={campaign.id}
              campaign={campaign}
              statusBadge={<StatusBadge status={campaign.status} />}
              canWrite={canWrite}
              isLaunching={launchingId === campaign.id}
              isDeletePending={isDeletePending}
              isCompletePending={completeMutation.isPending}
              isCancelPending={isCancelPending}
              onLaunch={() => void launch(campaign)}
              onDelete={() => void deleteDraft(campaign.id)}
              onComplete={() => void handleComplete(campaign.id)}
              onCallOff={() => void callOff(campaign.id)}
            />
          ))}
        </PhoneList>
      )}

      {!isPhone && (
        <div className="space-y-3">
          {visibleCampaigns.map((campaign) => (
            <Card key={campaign.id} className="p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Link
                      to={`/equipment/campaigns/${campaign.id}`}
                      className="font-semibold hover:underline"
                    >
                      {campaign.name}
                    </Link>
                    <StatusBadge status={campaign.status} />
                  </div>
                  <p className="text-sm text-muted-foreground mt-1">
                    {t("attestation.deadline", "Deadline")}:{" "}
                    {formatOrgDay(campaign.deadline)}
                    {campaign.launched_at &&
                      ` · ${t("attestation.launched", "Launched")}: ${formatDate(campaign.launched_at)}`}
                  </p>
                  {campaign.status === "DRAFT" && (
                    <DraftAudience
                      scopeType={campaign.scope_type}
                      scopeFilterId={campaign.scope_filter_id ?? null}
                    />
                  )}
                  {campaign.description && (
                    <p className="text-sm text-muted-foreground truncate">
                      {campaign.description}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 sm:shrink-0">
                  {campaign.status === "DRAFT" && canWrite && (
                    <>
                      <Button
                        size="sm"
                        onClick={() => launch(campaign)}
                        disabled={launchingId === campaign.id}
                      >
                        <Rocket size={14} className="mr-1" />
                        {launchingId === campaign.id
                          ? t("attestation.launching", "Launching...")
                          : t("attestation.launch", "Launch")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghostDanger"
                        onClick={() => deleteDraft(campaign.id)}
                        disabled={isDeletePending}
                        aria-label={t("common:actions.delete")}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </>
                  )}
                  {campaign.status === "ACTIVE" && (
                    <>
                      <Link
                        to={`/equipment/campaigns/${campaign.id}`}
                        className={buttonVariants({
                          size: "sm",
                          variant: "outline",
                        })}
                      >
                        <Eye size={14} className="mr-1" />
                        {t("attestation.viewDetail", "Details")}
                      </Link>
                      {canWrite && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleComplete(campaign.id)}
                            disabled={completeMutation.isPending}
                          >
                            <CheckCheck size={14} className="mr-1" />
                            {t("attestation.complete", "Complete")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghostDanger"
                            onClick={() => callOff(campaign.id)}
                            disabled={isCancelPending}
                            aria-label={t("attestation.cancel")}
                          >
                            <Ban size={14} />
                          </Button>
                        </>
                      )}
                    </>
                  )}
                  {/* Anything closed — completed or called off — is still there
                    to be read, which is the reason cancelling exists. */}
                  {(campaign.status === "COMPLETED" ||
                    campaign.status === "CANCELLED") && (
                    <Link
                      to={`/equipment/campaigns/${campaign.id}`}
                      className={buttonVariants({
                        size: "sm",
                        variant: "ghost",
                      })}
                    >
                      {t("attestation.viewDetail", "Details")}
                    </Link>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {filteredCampaigns.length > CAMPAIGNS_PAGE_SIZE && (
        <Pagination
          skip={pagination.skip}
          limit={pagination.limit}
          total={filteredCampaigns.length}
          onPrev={pagination.onPrev}
          onNext={pagination.onNext}
        />
      )}

      <ConfirmDialog {...confirmDialogProps} />
      <ConfirmDialog {...launchDialogProps} />
    </div>
  );
}
