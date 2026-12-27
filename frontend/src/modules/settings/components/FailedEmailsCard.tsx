import { useTranslation } from "react-i18next";
import { MailWarning } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryFailure } from "@/components/ui/QueryResult";
import { formatDateMedium } from "@/utils/formatters";
import {
  useFailedEmails,
  useOrganization,
} from "@/modules/settings/hooks/useOrganization";
import type { FailedEmail } from "@/lib/api/organizations";

/**
 * Mail this organization sent that never arrived.
 *
 * The queue retries for about seven and a half minutes and then marks the
 * row failed. Nothing read that row: an invitation nobody received and a
 * password-reset link that locked its user out both ended as one line in a
 * container log, while the invitation list went on showing a code that
 * looked like it was merely waiting to be opened.
 *
 * It sits under the SMTP form because that is where the cause usually is —
 * the reason on each row names it, and the form above is what fixes it.
 */
export default function FailedEmailsCard() {
  const { t } = useTranslation("common");
  const { data: failures = [], isError, error, refetch } = useFailedEmails();
  // "Nothing was lost" is only a finding when mail can leave at all. Without
  // a mail server the queue is empty because nothing is ever queued, and the
  // badge above it says "Not configured". Unknown is not "cannot send": the
  // organization still loading keeps the usual wording.
  const { data: organization } = useOrganization();
  const cannotSend = organization?.can_send_email === false;

  return (
    <Card className="p-6 space-y-4">
      <div className="flex items-center gap-4">
        <div className="w-10 h-10 bg-red-500/10 dark:bg-red-500/20 text-on-danger rounded-xl flex items-center justify-center shrink-0">
          <MailWarning size={20} strokeWidth={2.5} />
        </div>
        <div>
          <h2 className="text-sm md:text-lg font-semibold text-on leading-tight md:leading-tight">
            {t("settings.failedEmails.title")}
          </h2>
          <p className="text-[10px] font-medium text-on-muted uppercase tracking-widest mt-0.5">
            {t("settings.failedEmails.subtitle")}
          </p>
        </div>
      </div>

      {isError ? (
        <QueryFailure
          error={error}
          message={t("settings.failedEmails.loadFailed")}
          onRetry={() => refetch()}
        />
      ) : failures.length === 0 ? (
        <EmptyState
          variant="compact"
          icon={MailWarning}
          title={
            cannotSend
              ? t("settings.failedEmails.noneUnsent")
              : t("settings.failedEmails.none")
          }
          description={
            cannotSend
              ? t("settings.failedEmails.noneUnsentHint")
              : t("settings.failedEmails.noneHint")
          }
        />
      ) : (
        <ul data-testid="failed-emails" className="flex flex-col gap-2">
          {failures.map((failure) => (
            <FailedEmailRow key={failure.id} failure={failure} />
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * The failures this screen can word in the reader's language. The first three
 * are written by the mail queue and the SMTP configuration themselves
 * (`SmtpConfig.problem` in `email_service.py` and `_UNREPORTED_FAILURE` in
 * `email_jobs.py`); the rest are what `CONNECTION_FAILURES` recognises.
 */
const REASONS: Record<string, string> = {
  "SMTP is not configured": "settings.failedEmails.reasons.notConfigured",
  "SMTP username and password must both be set, or both left empty for a relay that does not ask for a login":
    "settings.failedEmails.reasons.halfLogin",
  "SMTP send failed without a reported reason":
    "settings.failedEmails.reasons.unreported",
  timedOut: "settings.failedEmails.reasons.timedOut",
  refused: "settings.failedEmails.reasons.refused",
  hostNotFound: "settings.failedEmails.reasons.hostNotFound",
  unreachable: "settings.failedEmails.reasons.unreachable",
  closed: "settings.failedEmails.reasons.closed",
  loginRefused: "settings.failedEmails.reasons.loginRefused",
};

/**
 * Failures of the connection itself, worded by the socket and the mail
 * library. Matched by their words: the error number in front of them differs
 * from one operating system to the next.
 */
const CONNECTION_FAILURES: [RegExp, string][] = [
  [/timed out/i, "timedOut"],
  [/connection refused/i, "refused"],
  [
    /name or service not known|name resolution|nodename nor servname|no address associated/i,
    "hostNotFound",
  ],
  [/no route to host|network is unreachable/i, "unreachable"],
  [/connection unexpectedly closed|connection reset/i, "closed"],
  [/^\(535,/, "loginRefused"],
];

/**
 * The `REASONS` entry a stored failure falls under. What has none is the
 * relay's own reply, which nobody here can translate and an administrator can
 * search for as it stands.
 */
function reasonName(lastError: string): string | undefined {
  if (lastError in REASONS) return lastError;
  return CONNECTION_FAILURES.find(([words]) => words.test(lastError))?.[1];
}

/**
 * One lost message: who it was for, what it was, and what the relay said.
 *
 * The reason comes last and in full. "It failed" leaves an administrator
 * guessing between a wrong password, a closed port and a host that never
 * answered — and those are three different afternoons.
 */
function FailedEmailRow({ failure }: { failure: FailedEmail }) {
  const { t } = useTranslation("common");
  const name = failure.last_error ? reasonName(failure.last_error) : undefined;
  return (
    <li
      data-testid="failed-email-row"
      className="rounded-lg border border-border p-3 space-y-1"
    >
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <span className="text-sm font-semibold text-on truncate">
          {failure.to_email}
        </span>
        <span className="text-xs text-on-muted tabular-nums">
          {t("settings.failedEmails.attempts", {
            n: failure.attempts,
            max: failure.max_attempts,
          })}
          {" · "}
          {formatDateMedium(failure.created_at)}
        </span>
      </div>
      <p className="text-xs text-on-secondary truncate">{failure.subject}</p>
      {failure.last_error && (
        <p className="text-xs text-on-danger break-words">
          {t("settings.failedEmails.reason", {
            reason: name ? t(REASONS[name]) : failure.last_error,
          })}
        </p>
      )}
    </li>
  );
}
