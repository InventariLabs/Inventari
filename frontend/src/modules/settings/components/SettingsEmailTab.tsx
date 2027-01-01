import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Mail,
  Save,
  Info,
  ChevronDown,
  AlertTriangle,
  Inbox,
} from "lucide-react";
import { toast } from "sonner";
import {
  extractApiError,
  extractApiErrorField,
  extractFieldValidationError,
} from "@/lib/errors";
import { QueryFailure } from "@/components/ui/QueryResult";
import { cn } from "@/lib/utils";
import { useRecordForm } from "@/modules/shared/hooks/useRecordForm";
import { useInitStatus } from "@/hooks/useInitStatus";

import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import {
  useOrganization,
  useUpdateOrganization,
  useTestEmail,
} from "@/modules/settings/hooks/useOrganization";
import type { Organization } from "@/types";
import { changedSince } from "@/modules/shared/hooks/useRecordFields";

type SmtpEncryption = "none" | "starttls" | "ssl";

interface SMTPSettings {
  host: string;
  /** As typed, so it can be emptied; `toPayload` makes it a number. */
  port: string;
  /**
   * Explicit rather than derived from the port: the port alone does not say
   * whether the server speaks TLS from the first byte (465) or upgrades with
   * STARTTLS (587), and a wrong guess would send the login and the message in
   * the clear.
   */
  encryption: SmtpEncryption;
  user: string;
  password: string;
  from_email: string;
  from_name: string;
}

/** What the backend infers for a configuration saved before the field existed. */
const encryptionImpliedByPort = (port: number): SmtpEncryption => {
  if (port === 465) return "ssl";
  if (port === 587) return "starttls";
  return "none";
};

/** The stored mail server as the form holds it, blank where none is stored. */
function readSmtp(organization: Organization | undefined): SMTPSettings {
  const smtp = (organization?.settings?.smtp ?? {}) as Record<string, unknown>;
  const port = (smtp.port as number) || 587;
  return {
    host: (smtp.host as string) || "",
    port: String(port),
    encryption:
      (smtp.encryption as SmtpEncryption) ?? encryptionImpliedByPort(port),
    user: (smtp.user as string) || "",
    password: (smtp.password as string) || "",
    from_email: (smtp.from_email as string) || "",
    from_name: (smtp.from_name as string) || "",
  };
}

const toPayload = (settings: SMTPSettings) => ({
  ...settings,
  port: Number(settings.port),
});

/** What is wrong with the form, field by field; empty when it can be saved. */
function validateSmtp(
  settings: SMTPSettings,
  t: TFunction<"common">,
): Partial<Record<keyof SMTPSettings, string>> {
  const next: Partial<Record<keyof SMTPSettings, string>> = {};
  if (!settings.host.trim()) {
    next.host = t("settings.smtp.errorHostRequired");
  }
  const port = Number(settings.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    next.port = t("settings.smtp.errorPortRange");
  }
  // Neither is required: a relay that asks for no login is valid. Half a login
  // is not, and the card would read "Not configured" without saying why.
  if (settings.user && !settings.password) {
    next.password = t("settings.smtp.errorUserWithoutPassword");
  } else if (settings.password && !settings.user) {
    next.user = t("settings.smtp.errorPasswordWithoutUser");
  }
  // from_email is optional and checked only by the backend's SmtpConfig
  // (EmailStr), so two checks cannot drift apart.
  return next;
}

/** Fields that show an error under them; a refusal of any other is a toast. */
const FIELDS_WITH_ERROR = [
  "host",
  "port",
  "user",
  "password",
  "from_email",
] as const;

/** The server's refusal under the field it is about, or null when it names none. */
function refusedField(
  error: unknown,
): Partial<Record<keyof SMTPSettings, string>> | null {
  // A save names the field beside its sentence; a test is a 422 entry per field.
  const named = extractApiErrorField(error, "field");
  for (const field of FIELDS_WITH_ERROR) {
    const message =
      named === field
        ? extractApiError(error, "")
        : extractFieldValidationError(error, field);
    if (message) return { [field]: message };
  }
  return null;
}

export default function SettingsEmailTab() {
  const { t } = useTranslation(["common"]);
  // Null until the reader opens or closes the card, or the first answer says
  // whether this installation can send mail.
  const [isOpen, setIsOpen] = useState<boolean | null>(null);
  const { data: initStatus } = useInitStatus();
  const isDemo = initStatus?.is_demo === true;
  const demoInboxUrl = initStatus?.demo_inbox_url;

  const {
    data: organization,
    isLoading: isLoadingOrganization,
    isError: organizationFailed,
    error: organizationError,
    refetch: refetchOrganization,
  } = useOrganization();
  // The server's answer, not the organization's own SMTP block: an
  // installation-wide mail server also sends for organizations without their
  // own.
  const canSendEmail = organization?.can_send_email === true;
  // Closed over a working mail server, open where there is none, which the
  // links to this page are about. Decided once, so saving does not fold it
  // away.
  if (isOpen === null && organization) setIsOpen(!canSendEmail);
  const updateSettingsMutation = useUpdateOrganization();
  const testEmailMutation = useTestEmail();

  const {
    fields: smtpSettings,
    setField,
    markSaved,
  } = useRecordForm(
    {
      identity: organization?.id ?? null,
      record: organization,
      read: readSmtp,
    },
    t("settings.smtp.guardName"),
  );
  const [errors, setErrors] = useState<
    Partial<Record<keyof SMTPSettings, string>>
  >({});

  // Editing a field clears its error, which described the old value.
  const change = <K extends keyof SMTPSettings>(
    key: K,
    value: SMTPSettings[K],
  ) => {
    setField(key, value);
    setErrors((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  const validate = (): boolean => {
    const next = validateSmtp(smtpSettings, t);
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const showRefusal = (err: unknown, fallback: string) => {
    const field = refusedField(err);
    if (field) setErrors(field);
    else toast.error(extractApiError(err, fallback));
  };

  const handleSave = () => {
    if (!validate()) return;
    // Only what was edited: the server keeps the rest, which may be newer than
    // this form, a password this form has never seen included.
    const changes = changedSince(readSmtp(organization), smtpSettings);
    updateSettingsMutation.mutate(
      {
        settings: {
          smtp: {
            ...changes,
            ...(changes.port !== undefined && { port: Number(changes.port) }),
            // No sender address is the field removed: "" is not an address.
            ...(changes.from_email === "" && { from_email: null }),
          },
        },
      },
      {
        onSuccess: () => {
          markSaved(smtpSettings);
          toast.success(t("settings.smtp.saved"));
        },
        onError: (err: unknown) =>
          showRefusal(err, t("settings.smtp.saveFailed")),
      },
    );
  };

  const handleTestEmail = () => {
    if (!validate()) return;
    testEmailMutation.mutate(toPayload(smtpSettings), {
      onSuccess: () => toast.success(t("settings.smtp.testSuccess")),
      onError: (err: unknown) => showRefusal(err, t("settings.smtp.testError")),
    });
  };

  // A public demo refuses to save these settings and never uses stored ones, so
  // a notice replaces the form and points at where mail ends up. Before the
  // organization read, because it is about the instance.
  if (isDemo) {
    return (
      <Card className="p-6">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-10 h-10 bg-primary-50 text-primary-700 dark:bg-primary-500/10 dark:text-primary-500 rounded-xl flex items-center justify-center shrink-0">
            <Mail size={20} strokeWidth={2.5} />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm md:text-lg font-semibold text-on leading-tight md:leading-tight">
              {t("settings.smtp.title")}
            </h2>
            <p className="text-[10px] font-medium text-on-muted uppercase tracking-widest mt-0.5">
              {t("settings.smtp.subtitle")}
            </p>
          </div>
        </div>
        <div className="mt-4 md:mt-6 flex items-start gap-2.5 rounded-lg bg-blue-50 px-3 py-2.5 text-xs text-on-info">
          <Inbox size={16} className="mt-px shrink-0" aria-hidden="true" />
          <p>
            {t("settings.smtp.demoNotice")}{" "}
            {demoInboxUrl && (
              <a
                href={demoInboxUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium underline decoration-2 underline-offset-4"
              >
                {t("settings.smtp.demoInboxLink")}
              </a>
            )}
          </p>
        </div>
      </Card>
    );
  }

  // Without the organization the badge would say NOT CONFIGURED and the form
  // would be blank, inviting the reader to overwrite a working mail server.
  if (organizationFailed) {
    return (
      <Card className="p-6">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-10 h-10 bg-primary-50 text-primary-700 dark:bg-primary-500/10 dark:text-primary-500 rounded-xl flex items-center justify-center shrink-0">
            <Mail size={20} strokeWidth={2.5} />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm md:text-lg font-semibold text-on leading-tight md:leading-tight">
              {t("settings.smtp.title")}
            </h2>
            <p className="text-[10px] font-medium text-on-muted uppercase tracking-widest mt-0.5">
              {t("settings.smtp.subtitle")}
            </p>
          </div>
        </div>
        <div className="mt-4 md:mt-6">
          <QueryFailure
            error={organizationError}
            message={t("settings.smtp.loadFailed")}
            onRetry={() => refetchOrganization()}
          />
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-6">
      {" "}
      <Button
        size="content"
        variant="ghost"
        onClick={() => setIsOpen(!isOpen)}
        className="min-h-touch md:min-h-0 min-w-touch md:min-w-0 w-full px-0 justify-between gap-4 text-left"
      >
        {/* min-w-0: the text yields to the chevron, which must stay on a phone
            screen. */}
        <div className="flex items-center gap-4 min-w-0 flex-1">
          <div className="w-10 h-10 bg-primary-50 text-primary-700 dark:bg-primary-500/10 dark:text-primary-500 rounded-xl flex items-center justify-center shrink-0">
            <Mail size={20} strokeWidth={2.5} />
          </div>
          {/* On a phone the status stands under the title; beside it, it would
              squeeze the title into a narrow column. */}
          <div className="min-w-0 flex-1 space-y-2 sm:flex sm:items-center sm:justify-between sm:gap-3 sm:space-y-0">
            <div className="min-w-0">
              <h2 className="text-sm md:text-lg font-semibold text-on leading-tight md:leading-tight">
                {t("settings.smtp.title")}
              </h2>
              <p className="text-[10px] font-medium text-on-muted uppercase tracking-widest mt-0.5">
                {t("settings.smtp.subtitle")}
              </p>
            </div>
            {/* An installation-wide server leaves the organization's own fields
                below empty while mail goes out fine, so the badge says whether
                mail can be sent. */}
            <Badge
              variant={canSendEmail ? "success" : "secondary"}
              className="shrink-0"
            >
              {canSendEmail
                ? t("settings.smtp.statusConfigured")
                : t("settings.smtp.statusNotConfigured")}
            </Badge>
          </div>
        </div>
        <ChevronDown
          size={18}
          className={cn(
            "text-on-muted transition-transform duration-200 shrink-0",
            isOpen && "rotate-180",
          )}
        />
      </Button>
      {isOpen && (
        <div className="mt-4 md:mt-6 pt-6 border-t border-border space-y-3.5 md:space-y-5">
          <p className="text-xs text-on-muted flex items-start gap-2">
            <Info size={13} className="shrink-0 mt-0.5" />
            {t("settings.smtp.help")}
          </p>

          <div className="field-row grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 md:gap-5">
            <Input
              label={t("settings.smtp.host")}
              type="text"
              required
              value={smtpSettings.host}
              onChange={(e) => change("host", e.target.value)}
              placeholder="smtp.gmail.com"
              error={errors.host}
            />
            <Input
              label={t("settings.smtp.port")}
              type="number"
              min={1}
              max={65535}
              value={smtpSettings.port}
              onChange={(e) => change("port", e.target.value)}
              error={errors.port}
            />
            <Select
              label={t("settings.smtp.encryption")}
              value={smtpSettings.encryption}
              onChange={(value) =>
                change("encryption", value as SmtpEncryption)
              }
              options={[
                {
                  id: "starttls",
                  name: t("settings.smtp.encryptionStarttls"),
                },
                { id: "ssl", name: t("settings.smtp.encryptionSsl") },
                { id: "none", name: t("settings.smtp.encryptionNone") },
              ]}
            />
            <Input
              label={t("settings.smtp.user")}
              type="text"
              value={smtpSettings.user}
              onChange={(e) => change("user", e.target.value)}
              error={errors.user}
            />
            <Input
              label={t("settings.smtp.password")}
              type="password"
              value={smtpSettings.password}
              onChange={(e) => change("password", e.target.value)}
              error={errors.password}
            />
            <Input
              label={t("settings.smtp.fromEmail")}
              type="email"
              value={smtpSettings.from_email}
              onChange={(e) => change("from_email", e.target.value)}
              placeholder="no-reply@example.com"
              error={errors.from_email}
            />
            <Input
              label={t("settings.smtp.fromName")}
              type="text"
              value={smtpSettings.from_name}
              // Left blank, mail goes out under the organization's name.
              placeholder={organization?.name}
              onChange={(e) => change("from_name", e.target.value)}
            />
          </div>

          {smtpSettings.encryption === "none" && (
            <p className="text-xs font-medium text-on-warning flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" />
              {t("settings.smtp.encryptionHelp")}
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              onClick={handleTestEmail}
              disabled={testEmailMutation.isPending || !smtpSettings.host}
              isLoading={testEmailMutation.isPending}
              leftIcon={<Mail size={16} />}
              className="text-xs"
            >
              {t("settings.smtp.test")}
            </Button>
            <Button
              onClick={handleSave}
              disabled={
                updateSettingsMutation.isPending || isLoadingOrganization
              }
              isLoading={updateSettingsMutation.isPending}
              leftIcon={<Save size={16} />}
              className="text-xs"
            >
              {t("settings.smtp.save")}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
