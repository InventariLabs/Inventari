/**
 * The zero-login confirm/dispute page at /public/attestation/:token. `?lang=`
 * pins the language for email links, else the i18next detector.
 */

import { useState, useEffect } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { StaleRecordNotice } from "@/components/ui/QueryResult";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { XCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import LoadingSpinner from "@/components/LoadingSpinner";
import { SUPPORTED_LANGUAGES, type Language } from "@/i18n/languages";
import { StatusDisplay } from "@/modules/equipment/components/attestation/StatusDisplay";
import { AnswerButtons } from "@/modules/equipment/components/attestation/AnswerButtons";
import { DisputeForm } from "@/modules/equipment/components/attestation/DisputeForm";
import { queryKeys } from "@/hooks/queries/keys";
import {
  apiErrorStatus,
  extractApiError,
  PoweredByInventari,
  publicApi,
  useAppMutation,
} from "@/module-public-sdk";
import type { AuditResponseRecord } from "@/modules/equipment/api/equipment_campaigns";
import { formatDate } from "@/utils/helpers";
import { setOrganizationCountry } from "@/utils/formatters";

const API = "/public/equipment/attestation";

async function getAttestationResponse(
  token: string,
): Promise<AuditResponseRecord> {
  const r = await publicApi.get<AuditResponseRecord>(`${API}/${token}`);
  return r.data;
}

async function confirmAttestation(token: string): Promise<AuditResponseRecord> {
  const r = await publicApi.post<AuditResponseRecord>(
    `${API}/${token}/confirm`,
  );
  return r.data;
}

async function disputeAttestation(
  token: string,
  disputeType: string,
  reason: string,
  assignmentId?: string,
): Promise<AuditResponseRecord> {
  const r = await publicApi.post<AuditResponseRecord>(
    `${API}/${token}/dispute`,
    {
      dispute_type: disputeType,
      reason,
      assignment_id: assignmentId,
    },
  );
  return r.data;
}

/** The request failed but the link may be fine: offer a retry, do not call it dead. */
function LoadFailedCard({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useTranslation("equipment");
  const loadFailedDesc = t("attestation.public.loadFailedDesc");
  // A 429 pauses this visitor; the server's sentence, in the page's language,
  // says so.
  const description =
    apiErrorStatus(error) === 429
      ? extractApiError(error, loadFailedDesc)
      : loadFailedDesc;
  return (
    <div className="min-h-dvh flex items-center justify-center p-4">
      <Card className="w-full max-w-md p-8 text-center">
        <XCircle size={48} className="mx-auto mb-4 text-on-muted" />
        {/* eslint-disable-next-line no-restricted-syntax -- standalone public page outside ModuleShell: <h1> is the document title of the attestation link, not a shell page heading */}
        <h1 className="text-lg md:text-xl font-semibold text-on mb-2">
          {t("attestation.public.loadFailed")}
        </h1>
        <p className="text-on-secondary mb-4">{description}</p>
        <Button onClick={onRetry}>{t("common:actions.retry")}</Button>
      </Card>
    </div>
  );
}

/** One asset's state: already back (nothing to confirm) or answered earlier. */
function ItemState({ item }: { item: AuditResponseRecord["items"][number] }) {
  const { t } = useTranslation("equipment");
  let state: string | null = null;
  if (item.returned) state = t("attestation.public.itemReturned");
  else if (item.status === "DISPUTED")
    state = t("attestation.public.itemReported");
  else if (item.status === "CONFIRMED")
    state = t("attestation.public.itemConfirmed");
  if (!state) return null;
  return <span className="text-sm text-on-secondary"> — {state}</span>;
}

/** Still to be answered: out with the person and not yet confirmed or reported. */
function isOpen(item: AuditResponseRecord["items"][number]): boolean {
  return !item.returned && item.status === "PENDING";
}

/** After a report on one asset, says the others remain. */
function Instructions({ items }: { items: AuditResponseRecord["items"] }) {
  const { t } = useTranslation("equipment");
  return (
    <p className="text-sm text-on-secondary mb-4 md:mb-6">
      {items.some((item) => item.status === "DISPUTED")
        ? t("attestation.public.reportedStillOpen")
        : t("attestation.public.instructions", {
            count: Math.max(1, items.filter(isOpen).length),
          })}
    </p>
  );
}

/** The page's title, who is asking and — while it is still open — by which day. */
function PageTitle({
  organization,
  deadlineDay,
}: {
  organization?: string | null;
  deadlineDay?: string | null;
}) {
  const { t } = useTranslation("equipment");
  return (
    <div className="text-center mb-4 md:mb-6">
      {/* eslint-disable-next-line no-restricted-syntax -- standalone public page outside ModuleShell: <h1> is the document title of the attestation link, not a shell page heading */}
      <h1 className="text-lg md:text-xl font-semibold text-on">
        {t("attestation.public.pageTitle")}
      </h1>
      <p className="text-on-muted text-sm mt-1">
        {organization
          ? t("attestation.public.requestedBy", { organization })
          : t("attestation.public.brand")}
      </p>
      {deadlineDay && (
        <p className="text-on-muted text-sm">
          {t("attestation.public.answerBy", { date: formatDate(deadlineDay) })}
        </p>
      )}
    </div>
  );
}

/** What the author wrote to the people asked, while the link takes answers. */
function CampaignDescription({
  shown,
  text,
}: {
  shown: boolean;
  text: string | null | undefined;
}) {
  if (!shown || !text) return null;
  return (
    <p className="mb-4 whitespace-pre-line break-words text-sm text-on">
      {text}
    </p>
  );
}

export default function AttestationPublicPage() {
  const { t, i18n } = useTranslation("equipment");
  const { token } = useParams<{ token: string }>();
  const [searchParams] = useSearchParams();
  const [showDispute, setShowDispute] = useState(false);
  const [currentResponse, setCurrentResponse] =
    useState<AuditResponseRecord | null>(null);

  // `?lang=` overrides the browser default; a no-op if missing or unsupported.
  const langParam = searchParams.get("lang");
  useEffect(() => {
    if (!langParam) return;
    const normalised = langParam.toLowerCase().split("-")[0];
    if (SUPPORTED_LANGUAGES.includes(normalised as Language)) {
      if (i18n.language !== normalised) {
        void i18n.changeLanguage(normalised);
      }
    }
  }, [langParam, i18n]);

  const {
    data: response,
    isLoading,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.attestation.response(token),
    queryFn: () => getAttestationResponse(token ?? ""),
    enabled: Boolean(token),
    retry: false,
  });

  // Nothing to invalidate: the answer is held in local state. useAppMutation
  // makes a failed confirm show on this public page.
  const confirmMutation = useAppMutation(
    () => confirmAttestation(token ?? ""),
    () => {},
    { errorFallback: t("attestation.public.actionFailed") },
  );

  const disputeMutation = useAppMutation(
    ({
      disputeType,
      reason,
      assignmentId,
    }: {
      disputeType: string;
      reason: string;
      assignmentId?: string;
    }) => disputeAttestation(token ?? "", disputeType, reason, assignmentId),
    () => {},
    { errorFallback: t("attestation.public.actionFailed") },
  );

  const displayResponse = currentResponse ?? response;

  if (isLoading) {
    return (
      <div className="min-h-dvh flex items-center justify-center">
        <LoadingSpinner />
      </div>
    );
  }

  const failureStatus = error ? apiErrorStatus(error) : null;
  // A 429 is the server pausing this visitor, not a verdict on the token.
  const rateLimited = failureStatus === 429;
  const linkIsDead =
    failureStatus !== null &&
    failureStatus >= 400 &&
    failureStatus < 500 &&
    !rateLimited;
  if (error && !linkIsDead && !displayResponse) {
    return <LoadFailedCard error={error} onRetry={() => void refetch()} />;
  }

  if (!displayResponse) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-4">
        <Card className="w-full max-w-md p-8 text-center">
          <XCircle size={48} className="mx-auto mb-4 text-on-muted" />
          {/* eslint-disable-next-line no-restricted-syntax -- standalone public page outside ModuleShell: <h1> is the document title of the attestation link, not a shell page heading */}
          <h1 className="text-lg md:text-xl font-semibold text-on mb-2">
            {t("attestation.public.linkNotFound")}
          </h1>
          <p className="text-on-secondary">
            {t("attestation.public.linkNotFoundDesc")}
          </p>
          {/* The reader has no account here, so say who to ask. */}
          <p className="mt-3 text-sm text-on-muted">
            {t("attestation.public.linkNotFoundNext")}
          </p>
        </Card>
      </div>
    );
  }

  const isResolved =
    displayResponse.status === "CONFIRMED" ||
    displayResponse.status === "DISPUTED" ||
    displayResponse.status === "EXPIRED";

  // A closed link (returned, campaign closed, token expired) says so instead of
  // offering buttons that would be refused; a given answer still wins.
  const closedReason = displayResponse.closed_reason ?? null;
  const answering = !isResolved && !closedReason;
  // No session, so the organization's country comes from here: dates read as on
  // its screens.
  setOrganizationCountry(displayResponse.organization_country);

  return (
    <div className="min-h-dvh bg-surface flex items-center justify-center p-4">
      {/* From `sm` wide enough for a 40-character serial on one line. */}
      <Card className="w-full max-w-md p-8 sm:max-w-lg">
        <StaleRecordNotice
          className="mb-4"
          error={error}
          onRetry={() => void refetch()}
        />
        <PageTitle
          organization={displayResponse.organization_name}
          deadlineDay={answering ? displayResponse.deadline_day : null}
        />

        <CampaignDescription
          shown={answering}
          text={displayResponse.campaign_description}
        />

        {!answering && (
          <StatusDisplay
            status={displayResponse.status}
            closedReason={closedReason}
            confirmedCount={
              displayResponse.items.filter((i) => i.status === "CONFIRMED")
                .length
            }
          />
        )}

        {answering && (
          <>
            {/* Asset section so the attester knows what they are confirming. */}
            <div className="bg-surface-raised rounded-lg p-4 mb-3 space-y-2">
              <p className="text-sm text-on-muted">
                {displayResponse.items.length > 1
                  ? t("attestation.public.itemsSection")
                  : t("attestation.public.assetSection")}
              </p>
              {displayResponse.items.length > 0 ? (
                <ul className="space-y-1.5">
                  {displayResponse.items.map((item) => (
                    <li key={item.id} className="text-on">
                      <span className="font-semibold break-words">
                        {item.item_name || "—"}
                      </span>
                      {item.serial_number && (
                        // The serial wraps whole, splitting only if wider than the card. The space is
                        // outside the inline block, where a leading one would collapse.
                        <>
                          {" "}
                          <span className="inline-block max-w-full break-words text-sm text-on-secondary">
                            ({item.serial_number})
                          </span>
                        </>
                      )}
                      <ItemState item={item} />
                    </li>
                  ))}
                </ul>
              ) : (
                <>
                  <p className="font-semibold text-on break-words">
                    {displayResponse.item_name || "—"}
                  </p>
                  {displayResponse.serial_number && (
                    <p className="text-sm text-on-secondary">
                      {t("attestation.public.serialNumber")}:{" "}
                      <span className="inline-block max-w-full break-words">
                        {displayResponse.serial_number}
                      </span>
                    </p>
                  )}
                </>
              )}
            </div>

            <div className="bg-surface-raised rounded-lg p-4 mb-4 md:mb-6 space-y-1">
              <p className="text-sm text-on-muted">
                {t("attestation.public.assignedTo")}
              </p>
              <p className="font-semibold text-on">
                {displayResponse.assignee_name}
              </p>
              <p className="text-sm text-on-secondary">
                {displayResponse.assignee_email}
              </p>
            </div>

            <Instructions items={displayResponse.items} />

            {!showDispute && (
              <AnswerButtons
                onConfirm={() =>
                  confirmMutation.mutate(undefined, {
                    onSuccess: (data) => setCurrentResponse(data),
                  })
                }
                onReport={() => setShowDispute(true)}
                isPending={confirmMutation.isPending}
                count={Math.max(1, displayResponse.items.filter(isOpen).length)}
              />
            )}

            {showDispute && (
              <DisputeForm
                items={displayResponse.items.filter(isOpen)}
                onSubmit={(type, reason, assignmentId) =>
                  disputeMutation.mutate(
                    {
                      disputeType: type,
                      reason,
                      assignmentId,
                    },
                    {
                      onSuccess: (data) => {
                        setCurrentResponse(data);
                        setShowDispute(false);
                      },
                    },
                  )
                }
                onCancel={() => setShowDispute(false)}
                isPending={disputeMutation.isPending}
              />
            )}
          </>
        )}

        <div className="flex flex-col gap-1 text-xs text-on-muted text-center mt-4 md:mt-6">
          <p className="m-0">{t("attestation.public.footer")}</p>
          <PoweredByInventari />
        </div>
      </Card>
    </div>
  );
}
