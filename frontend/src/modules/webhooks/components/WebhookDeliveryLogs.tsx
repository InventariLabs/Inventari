import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useWebhookDeliveries } from "@/modules/webhooks/hooks/useWebhooks";
import {
  CheckCircle,
  XCircle,
  Clock,
  MinusCircle,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { QueryError } from "@/components/ui/QueryResult";
import type { WebhookDelivery } from "@/modules/webhooks/types/webhooks";
import { formatDateTime, formatDateTimePrecise } from "@/utils/helpers";
import { formatQuantityLocale } from "@/module-sdk";
import { cn } from "@/lib/utils";

/**
 * A target that answers with a full HTML page puts the whole document in the
 * delivery row. Enough of it to recognise the answer, not enough to bury the
 * log under someone else's page template.
 */
const MAX_BODY_CHARS = 600;

function shorten(text: string): string {
  return text.length > MAX_BODY_CHARS
    ? `${text.slice(0, MAX_BODY_CHARS)}…`
    : text;
}

interface Props {
  webhookId: string;
  /** Whether the endpoint is on; an off one skips events without a row. */
  isActive?: boolean;
}

function StatusBadge({
  status,
}: {
  status: WebhookDelivery["delivery_status"];
}) {
  const { t } = useTranslation("webhooks");
  if (status === "success") {
    return (
      <Badge variant="success">
        <CheckCircle className="w-3 h-3 mr-1 inline" />
        {t("delivery.success")}
      </Badge>
    );
  }
  if (status === "pending") {
    return (
      <Badge variant="info">
        <Clock className="w-3 h-3 mr-1 inline" />
        {t("delivery.pending")}
      </Badge>
    );
  }
  // "retrying" is a retry in flight: still a delivery being retried.
  if (status === "pending_retry" || status === "retrying") {
    return (
      <Badge variant="warning">
        <Clock className="w-3 h-3 mr-1 inline" />
        {t("delivery.pendingRetry")}
      </Badge>
    );
  }
  if (status === "missed") {
    return (
      <Badge variant="secondary">
        <MinusCircle className="w-3 h-3 mr-1 inline" />
        {t("delivery.missed")}
      </Badge>
    );
  }
  return (
    <Badge variant="danger">
      <XCircle className="w-3 h-3 mr-1 inline" />
      {t("delivery.failed")}
    </Badge>
  );
}

// The row dates the attempt that produced its status, not the enqueue: a
// retry answering after minutes of backoff wears its own attempt's time, so it
// never reads as a result that arrived before the event it describes. Seconds stay,
// because telling two attempts apart is still what this log is read for.
// Rows written before attempts were dated fall back to the enqueue time.

function abandonReasonText(t: (key: string) => string, reason: string): string {
  // Inline keys, not a composed one: the i18n gates read the literals here.
  switch (reason) {
    case "circuit_breaker":
      return t("delivery.abandon.circuitBreaker");
    case "webhook_disabled":
      return t("delivery.abandon.webhookDisabled");
    case "webhook_deleted":
      return t("delivery.abandon.webhookDeleted");
    case "module_disabled":
      return t("delivery.abandon.moduleDisabled");
    default:
      return reason;
  }
}

/**
 * The reason a delivery got no answer, in the reader's language. The stored
 * sentence is English; the API names its cause as a code. A code this build
 * does not know leaves the stored sentence on screen. *values* carry what the
 * stored sentence named (the host, the address it resolved to) for the
 * sentences that show it.
 */
export function causeText(
  t: (key: string, values?: Record<string, string>) => string,
  cause: string | null | undefined,
  values?: Record<string, string> | null,
): string | undefined {
  const slots = values ?? {};
  // Inline keys, not a composed one: the i18n gates read the literals here.
  switch (cause) {
    case "signing_unreadable":
      return t("delivery.cause.signingUnreadable");
    case "timeout":
      return t("delivery.cause.timeout");
    case "connect_failed":
      return t("delivery.cause.connectFailed");
    case "tls_refused":
      return t("delivery.cause.tlsRefused");
    case "connection_broken":
      return t("delivery.cause.connectionBroken");
    case "url_loopback":
      return t("delivery.cause.urlLoopback", slots);
    case "url_private":
      return t("delivery.cause.urlPrivate", slots);
    case "url_unresolved":
      return t("delivery.cause.urlUnresolved", slots);
    case "url_rebinding":
      return t("delivery.cause.urlRebinding", slots);
    case "url_malformed":
      return t("delivery.cause.urlMalformed");
    case "url_scheme":
      return t("delivery.cause.urlScheme");
    case "url_no_hostname":
      return t("delivery.cause.urlNoHostname");
    default:
      return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function isAmount(value: unknown): value is number | string {
  return typeof value === "number" || typeof value === "string";
}

/**
 * What tells one row of an event type from the next: the record its payload
 * names, for a stock change the number, and which try it is on. Empty for an
 * event never tried whose payload names nothing.
 */
function rowDetail(
  t: (key: string, values?: Record<string, string>) => string,
  delivery: WebhookDelivery,
): string {
  const data = asRecord(delivery.payload_json.data);
  const changes = asRecord(data.changes);
  const name = [
    asRecord(data.item).name,
    data.item_name,
    data.document_number,
  ].find((value) => typeof value === "string" && value !== "");

  let change: string | undefined;
  if (isAmount(data.quantity)) {
    const quantity = formatQuantityLocale(data.quantity);
    // On these two the number is what was taken, not what the record holds.
    change =
      delivery.event_type === "item.used" ||
      delivery.event_type === "item.disposed"
        ? t("delivery.change.removed", { quantity })
        : t("delivery.change.amount", { quantity });
  } else if (isAmount(changes.quantity)) {
    change = t("delivery.change.quantityNow", {
      quantity: formatQuantityLocale(changes.quantity),
    });
  } else if (delivery.event_type === "item.updated") {
    const fields = Object.keys(changes).join(", ");
    if (fields) change = t("delivery.change.fields", { fields });
  }

  const attempt =
    delivery.attempt_number > 0 &&
    t("delivery.attempt", { number: String(delivery.attempt_number) });

  return [name, change, attempt].filter(Boolean).join(" · ");
}

/** Why Inventari itself never sent this delivery, or stopped trying. */
function NotSentByApp({ delivery }: { delivery: WebhookDelivery }) {
  const { t } = useTranslation("webhooks");
  if (delivery.delivery_status === "missed") {
    return (
      <p className="text-xs text-on-secondary">{t("delivery.missedReason")}</p>
    );
  }
  if (!delivery.abandon_reason) return null;
  return (
    <div>
      {/* An abandonment is Inventari's own stop and says so with a
          translated reason. What the target answered to the last attempt
          stays on the row (status badge, "Response from the target" below);
          "never answered" is only true when no attempt got a status code. */}
      <p className="text-xs font-medium text-red-600 dark:text-red-400 mb-1">
        {delivery.status_code
          ? t("delivery.abandonedByAppAnswered")
          : t("delivery.abandonedByApp")}
      </p>
      <pre className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/20 rounded p-2 overflow-x-auto whitespace-pre-wrap">
        {abandonReasonText(t, delivery.abandon_reason)}
      </pre>
    </div>
  );
}

function DeliveryRow({ delivery }: { delivery: WebhookDelivery }) {
  const { t } = useTranslation("webhooks");
  const [expanded, setExpanded] = useState(false);
  // What the expanded row says about a failure: our own cause in the reader's
  // language, else what the target sent back, else — a refusal whose body was
  // empty — the fact that it gave no reason, so the row is never silent.
  const translatedCause = causeText(
    t,
    delivery.error_cause,
    delivery.error_cause_values,
  );
  const answeredEmpty =
    delivery.status_code != null &&
    (delivery.status_code < 200 || delivery.status_code >= 300) &&
    !delivery.error_message;
  const reason =
    translatedCause ??
    (delivery.error_message
      ? shorten(delivery.error_message)
      : answeredEmpty
        ? t("delivery.cause.emptyAnswer", { status: delivery.status_code })
        : undefined);

  const ts = formatDateTimePrecise(
    delivery.last_attempt_at ?? delivery.created_at,
  );
  const detail = rowDetail(t, delivery);

  return (
    <div className="border border-border rounded-lg overflow-hidden">
      <Button
        size="content"
        variant="ghost"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full max-w-full flex-wrap justify-start gap-x-3 gap-y-1 py-3 px-4"
      >
        <span className="row-name font-mono text-xs text-on-secondary dark:text-on-muted">
          {delivery.event_type}
        </span>
        <span className="shrink-0">
          <StatusBadge status={delivery.delivery_status} />
        </span>
        {delivery.status_code && (
          <span className="shrink-0 text-xs text-on-secondary dark:text-on-muted">
            HTTP {delivery.status_code}
          </span>
        )}
        <span className="ml-auto shrink-0 text-xs text-on-muted dark:text-on-secondary">
          {ts}
        </span>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-on-muted shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-on-muted shrink-0" />
        )}
        {/* A line of its own under the status and the time. */}
        {detail && (
          <span className="w-full whitespace-normal text-left text-xs text-on-secondary [overflow-wrap:anywhere]">
            {detail}
          </span>
        )}
      </Button>

      {expanded && (
        <div className="border-t border-border px-4 py-3 space-y-3 bg-surface">
          <NotSentByApp delivery={delivery} />
          {delivery.delivery_id && (
            <p className="text-xs text-on-secondary dark:text-on-muted break-all">
              <span className="font-medium">{t("delivery.deliveryId")}: </span>
              <span className="font-mono">{delivery.delivery_id}</span>
            </p>
          )}
          {reason && (
            <div>
              {/* A status code means the target answered — what follows is its
                  reply, not our failure. Labelling a 405 page "Error" sent the
                  reader looking for the cause inside someone else's HTML. */}
              <p
                className={cn(
                  "text-xs font-medium mb-1",
                  delivery.status_code
                    ? "text-on-secondary dark:text-on-muted"
                    : "text-red-600 dark:text-red-400",
                )}
              >
                {delivery.status_code
                  ? t("delivery.targetResponse")
                  : t("delivery.error")}
              </p>
              <pre
                className={cn(
                  "text-xs rounded p-2 overflow-x-auto whitespace-pre-wrap",
                  delivery.status_code
                    ? "text-on-secondary bg-surface-card border border-border"
                    : "text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/20",
                )}
              >
                {reason}
              </pre>
              {!translatedCause &&
                (delivery.error_message?.length ?? 0) > MAX_BODY_CHARS && (
                  <p className="text-[10px] text-on-muted mt-1">
                    {t("delivery.truncated")}
                  </p>
                )}
            </div>
          )}
          {delivery.next_retry_at &&
            delivery.delivery_status === "pending_retry" && (
              <p className="text-xs text-on-secondary dark:text-on-muted">
                {t("delivery.nextRetry")}:{" "}
                {formatDateTime(delivery.next_retry_at)}
              </p>
            )}
          <div>
            <p className="text-xs font-medium text-on-secondary dark:text-on-muted mb-1">
              {t("delivery.payload")}
            </p>
            <pre className="text-xs text-on-secondary bg-surface-card border border-border rounded p-2 overflow-x-auto max-h-40">
              {JSON.stringify(delivery.payload_json, null, 2)}
            </pre>
          </div>
          {delivery.response_body && (
            <div>
              <p className="text-xs font-medium text-on-secondary dark:text-on-muted mb-1">
                {t("delivery.response")}
              </p>
              <pre className="text-xs text-on-secondary bg-surface-card border border-border rounded p-2 overflow-x-auto max-h-40">
                {shorten(delivery.response_body)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const PAGE_SIZE = 20;

export default function WebhookDeliveryLogs({
  webhookId,
  isActive = true,
}: Props) {
  const { t } = useTranslation("webhooks");
  const [cursor, setCursor] = useState<string | null>(null);
  const [cursorHistory, setCursorHistory] = useState<(string | null)[]>([null]);

  const { data, isLoading, isError, error, refetch } = useWebhookDeliveries(
    webhookId,
    cursor,
    PAGE_SIZE,
  );

  const items = data?.items ?? [];
  const hasMore = data?.has_more ?? false;
  const nextCursor = data?.next_cursor ?? null;
  const pageIndex = cursorHistory.indexOf(cursor);

  const goNext = () => {
    if (nextCursor) {
      const newHistory = [...cursorHistory];
      if (!newHistory.includes(nextCursor)) {
        newHistory.push(nextCursor);
      }
      setCursorHistory(newHistory);
      setCursor(nextCursor);
    }
  };

  const goPrev = () => {
    if (pageIndex > 0) {
      setCursor(cursorHistory[pageIndex - 1]);
    }
  };

  return (
    <div className="space-y-3">
      {!isActive && (
        <p className="text-xs text-on-secondary">{t("eventsWhileOff")}</p>
      )}
      {isLoading && (
        <div className="flex items-center justify-center py-8">
          <div className="w-5 h-5 border border-primary-500 border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {isError && <QueryError error={error} onRetry={() => void refetch()} />}

      {!isLoading && !isError && items.length === 0 && (
        <p className="text-sm text-on-secondary dark:text-on-muted py-4 text-center">
          {t("delivery.empty")}
        </p>
      )}

      {items.map((d: WebhookDelivery) => (
        <DeliveryRow key={d.id} delivery={d} />
      ))}

      {(pageIndex > 0 || hasMore) && (
        <div className="flex items-center justify-between pt-2">
          <p className="text-xs text-on-secondary dark:text-on-muted">
            {t("delivery.page", { page: pageIndex + 1 })}
          </p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={pageIndex === 0}
              onClick={goPrev}
            >
              {t("pagination.prev")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!hasMore}
              onClick={goNext}
            >
              {t("pagination.next")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
