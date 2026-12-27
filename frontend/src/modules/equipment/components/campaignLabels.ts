import type { TFunction } from "i18next";

/** Statuses arrive as codes; static keys, so the unused-key gate sees them. */
const CAMPAIGN_STATUS_KEYS: Record<string, string> = {
  DRAFT: "attestation.status.DRAFT",
  ACTIVE: "attestation.status.ACTIVE",
  COMPLETED: "attestation.status.COMPLETED",
  CANCELLED: "attestation.status.CANCELLED",
};

const RESPONSE_STATUS_KEYS: Record<string, string> = {
  PENDING: "attestation.responseStatus.PENDING",
  CONFIRMED: "attestation.responseStatus.CONFIRMED",
  DISPUTED: "attestation.responseStatus.DISPUTED",
  EXPIRED: "attestation.responseStatus.EXPIRED",
  RETURNED: "attestation.responseStatus.RETURNED",
};

const SCOPE_KEYS: Record<string, string> = {
  ALL: "attestation.scope.all",
  STORAGE: "attestation.scope.storage",
  CATEGORY: "attestation.scope.category",
};

/** Campaign status in the reader's language; the code itself if unknown. */
export function campaignStatusLabel(t: TFunction, status: string): string {
  const key = CAMPAIGN_STATUS_KEYS[status];
  return key ? t(key) : status;
}

/** Response status in the reader's language; the code itself if unknown. */
export function responseStatusLabel(t: TFunction, status: string): string {
  const key = RESPONSE_STATUS_KEYS[status];
  return key ? t(key) : status;
}

/** Scope type in the reader's language; the code itself if unknown. */
export function campaignScopeLabel(t: TFunction, scopeType: string): string {
  const key = SCOPE_KEYS[scopeType];
  return key ? t(key) : scopeType;
}

/**
 * An unanswered response whose assets all came back is not awaiting anybody.
 * The server decides what counts as back: on a closed campaign, only returns
 * made before the close.
 */
export function responseDisplayStatus(response: {
  status: string;
  assets_returned?: boolean;
}): string {
  return response.status === "PENDING" && response.assets_returned
    ? "RETURNED"
    : response.status;
}

/** Four written calls, not a key table, so the unused-key gate sees each key. */
export function disputeTypeLabel(t: TFunction, disputeType: string): string {
  switch (disputeType) {
    case "MISSING":
      return t("equipment:attestation.disputeType.MISSING");
    case "DAMAGED":
      return t("equipment:attestation.disputeType.DAMAGED");
    case "WRONG_ITEM":
      return t("equipment:attestation.disputeType.WRONG_ITEM");
    case "OTHER":
      return t("equipment:attestation.disputeType.OTHER");
    default:
      return disputeType;
  }
}

/** Closing refuses every answer still out, so the question gives their number when known. */
export function completeMessage(
  t: TFunction,
  responses: { status: string; assets_returned?: boolean }[] | null,
): string {
  const unanswered = (responses ?? []).filter(
    (r) => responseDisplayStatus(r) === "PENDING",
  ).length;
  return unanswered > 0
    ? t("equipment:attestation.confirm.completeMessageUnanswered", {
        count: unanswered,
      })
    : t("equipment:attestation.confirm.completeMessage");
}
