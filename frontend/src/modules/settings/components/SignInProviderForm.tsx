import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle, Copy, PlugZap } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { DateInput } from "@/components/ui/DateInput";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import type { SignInProvider, SignInProviderDraft } from "@/lib/api/admin";
import { copyTextOrExplain } from "@/lib/clipboard";
import {
  extractApiError,
  extractApiErrorField,
  extractFieldValidationError,
  ReadableError,
} from "@/lib/errors";
import { MICROSOFT_SIGN_IN_GUIDE_URL } from "@/lib/userGuide";
import { Switch, usePageSavePart } from "@/module-sdk";
import {
  useSaveSignInProvider,
  useTestSignInProvider,
} from "../hooks/useSignInProvider";
import { OutLink } from "./OutLink";

/** The page's own copy: the domains as one line of text, the secret as typed. */
interface Form {
  name: string;
  issuer: string;
  client_id: string;
  client_secret: string;
  /** The date as picked, "" once taken away; `null` while nobody has touched it. */
  client_secret_expires_on: string | null;
  is_enabled: boolean;
  passwords_enabled: boolean;
  creates_members: boolean;
  member_role: string;
  member_domains: string;
}

const CONNECTION = ["issuer", "client_id", "client_secret"] as const;
type Field = "name" | (typeof CONNECTION)[number] | "member_domains";
type Errors = Partial<Record<Field, string>>;

const fieldId = (field: Field) => `sign-in-${field.replace("_", "-")}`;

const formOf = (saved: SignInProvider): Form => ({
  name: saved.name,
  issuer: saved.issuer,
  client_id: saved.client_id,
  client_secret: "",
  client_secret_expires_on: null,
  is_enabled: saved.is_enabled,
  passwords_enabled: saved.passwords_enabled,
  creates_members: saved.creates_members,
  member_role: saved.member_role,
  member_domains: saved.member_domains.join(", "),
});

/** The stored date belongs to the stored secret, so a new one starts without it. */
const untouchedExpiry = (saved: SignInProvider, form: Form) =>
  form.client_secret.trim() ? "" : (saved.client_secret_expires_on ?? "");

/** The hosts the server takes for Microsoft's (`oidc_client`). */
const MICROSOFT_HOSTS = [
  "login.microsoftonline.com",
  "login.microsoftonline.us",
  "login.partner.microsoftonline.cn",
];

function isMicrosoft(issuer: string): boolean {
  try {
    return MICROSOFT_HOSTS.includes(new URL(issuer.trim()).hostname);
  } catch {
    return false; // not an address yet
  }
}

/** The refusals the server ties to one field, whichever shape they arrive in. */
function refusedFields(error: unknown): Errors {
  const errors: Errors = {};
  for (const field of ["name", ...CONNECTION, "member_domains"] as const) {
    const message =
      extractApiErrorField(error, "field") === field
        ? extractApiError(error, "")
        : extractFieldValidationError(error, field);
    if (message) errors[field] = message;
  }
  return errors;
}

interface PartProps {
  saved: SignInProvider;
  form: Form;
  errors: Errors;
  set: (change: Partial<Form>) => void;
}

function RedirectAddress({ address }: { address: string }) {
  const { t } = useTranslation("common");
  const copy = async () => {
    if (await copyTextOrExplain(address, t("copy.failed"))) {
      toast.success(t("settings.signIn.redirectCopied"));
    }
  };
  return (
    <div>
      <p className="text-sm font-medium text-on">
        {t("settings.signIn.redirect")}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 basis-64 break-all rounded-lg bg-surface-raised px-3 py-2 text-sm text-on">
          {address}
        </code>
        <Button
          variant="secondary"
          leftIcon={<Copy size={16} />}
          onClick={copy}
        >
          {t("settings.signIn.redirectCopy")}
        </Button>
      </div>
    </div>
  );
}

/** The issuer address, and for Microsoft what else it takes. */
function IssuerField({
  form,
  field,
}: {
  form: Form;
  field: React.ComponentProps<typeof Input>;
}) {
  const { t } = useTranslation("common");
  const microsoft = isMicrosoft(form.issuer);
  const hintId = `${fieldId("issuer")}-microsoft`;
  return (
    <div className="space-y-1.5">
      <Input
        {...field}
        type="url"
        label={t("settings.signIn.issuer")}
        description={t("settings.signIn.issuerHint")}
        placeholder="https://accounts.google.com"
        autoComplete="off"
        aria-describedby={microsoft ? hintId : undefined}
      />
      {microsoft && (
        <div data-field-note className="space-y-1">
          <p id={hintId} className="text-xs text-on-warning">
            {t("settings.signIn.microsoftHint")}
          </p>
          <OutLink href={MICROSOFT_SIGN_IN_GUIDE_URL}>
            {t("settings.signIn.microsoftGuide")}
          </OutLink>
        </div>
      )}
    </div>
  );
}

function ConnectionCard({
  saved,
  form,
  errors,
  set,
  onTest,
  isTesting,
}: PartProps & { onTest: () => void; isTesting: boolean }) {
  const { t } = useTranslation("common");
  const text = (field: "name" | (typeof CONNECTION)[number]) => ({
    id: fieldId(field),
    "aria-required": true,
    value: form[field],
    error: errors[field],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      set({ [field]: event.target.value }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings.signIn.connection")}</CardTitle>
        <CardDescription>{t("settings.signIn.connectionHint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <RedirectAddress address={saved.redirect_uri} />
        <div className="field-row grid grid-cols-1 gap-4 md:grid-cols-2">
          <Input
            {...text("name")}
            label={t("settings.signIn.name")}
            description={t("settings.signIn.nameHint")}
            autoComplete="off"
          />
          <IssuerField form={form} field={text("issuer")} />
          <Input
            {...text("client_id")}
            label={t("settings.signIn.clientId")}
            autoComplete="off"
          />
          <Input
            {...text("client_secret")}
            type="password"
            aria-required={!saved.has_client_secret}
            label={t("settings.signIn.clientSecret")}
            description={
              saved.has_client_secret
                ? t("settings.signIn.secretStored")
                : t("settings.signIn.secretHint")
            }
            autoComplete="new-password"
          />
          {/* Under the secret it belongs to. */}
          <DateInput
            wrapperClassName="md:col-start-2"
            label={t("settings.signIn.expiresOn")}
            description={t("settings.signIn.expiresOnHint")}
            value={
              form.client_secret_expires_on ?? untouchedExpiry(saved, form)
            }
            onChange={(date) =>
              set({
                client_secret_expires_on:
                  date === untouchedExpiry(saved, form) ? null : date,
              })
            }
          />
        </div>
        {/^http:/i.test(form.issuer.trim()) && (
          <p className="flex items-start gap-2 text-sm text-on-warning">
            <AlertTriangle
              size={16}
              className="mt-0.5 shrink-0"
              aria-hidden="true"
            />
            {t("settings.signIn.plainHttp")}
          </p>
        )}
        <div className="flex justify-end">
          <Button
            variant="secondary"
            leftIcon={<PlugZap size={16} />}
            isLoading={isTesting}
            onClick={onTest}
          >
            {t("settings.signIn.test")}
          </Button>
        </div>
        <div className="border-t border-border pt-3">
          <Switch
            label={t("settings.signIn.enable")}
            checked={form.is_enabled}
            onCheckedChange={(is_enabled) => set({ is_enabled })}
          />
        </div>
      </CardContent>
    </Card>
  );
}

function MembersCard({ saved, form, errors, set }: PartProps) {
  const { t } = useTranslation("common");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings.signIn.members")}</CardTitle>
        <CardDescription>{t("settings.signIn.membersHint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Switch
          label={t("settings.signIn.createMembers")}
          checked={form.creates_members}
          onCheckedChange={(creates_members) => set({ creates_members })}
        />
        {form.creates_members && (
          <>
            <div className="field-row grid grid-cols-1 gap-4 md:grid-cols-2">
              <Input
                id={fieldId("member_domains")}
                aria-required
                label={t("settings.signIn.domains")}
                description={t("settings.signIn.domainsHint")}
                placeholder="example.com"
                value={form.member_domains}
                error={errors.member_domains}
                onChange={(event) =>
                  set({ member_domains: event.target.value })
                }
              />
              <Select
                label={t("settings.signIn.role")}
                value={form.member_role}
                onChange={(member_role) => set({ member_role })}
                options={(["user", "viewer"] as const).map((role) => ({
                  id: role,
                  // i18n-keys: user | viewer
                  name: t(`settings.organization.memberRoles.${role}`),
                }))}
              />
            </div>
            {saved.organization_name && (
              <p className="text-sm text-on-secondary">
                {t("settings.signIn.joins", {
                  organization: saved.organization_name,
                })}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** The superuser's own sign-in through the provider, which turning passwords off asks for. */
function Trial({ saved }: { saved: SignInProvider }) {
  const { t } = useTranslation("common");
  if (saved.is_proved) {
    return (
      <p className="flex items-start gap-2 text-sm text-on-secondary">
        <CheckCircle
          size={16}
          className="mt-0.5 shrink-0 text-on-success"
          aria-hidden="true"
        />
        {t("settings.signIn.proved")}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-on-secondary">
        {t("settings.signIn.proofNeeded")}
      </p>
      {saved.is_enabled && (
        <a
          href={`${saved.start_url}?next=/settings/sign-in`}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("settings.signIn.trial", { name: saved.name })}
        </a>
      )}
    </div>
  );
}

function PasswordsCard({
  saved,
  form,
  set,
  mayTurnOff,
}: PartProps & { mayTurnOff: boolean }) {
  const { t } = useTranslation("common");
  const allowed = !mayTurnOff || form.passwords_enabled;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings.signIn.passwords")}</CardTitle>
        <CardDescription>{t("settings.signIn.passwordsHint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Trial saved={saved} />
        <Switch
          label={t("settings.signIn.allowPasswords")}
          checked={allowed}
          disabled={!mayTurnOff}
          onCheckedChange={(passwords_enabled) => set({ passwords_enabled })}
        />
        <p className="text-sm text-on-secondary">
          {t("settings.signIn.blocked")}
        </p>
        {!saved.passwords_enabled && !mayTurnOff && (
          <p role="status" className="text-sm text-on-warning">
            {t("settings.signIn.passwordsComeBack")}
          </p>
        )}
        {!allowed && (
          <div className="space-y-2 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-on-warning">
            {saved.people_not_connected > 0 && (
              <p>
                {t("settings.signIn.notConnected", {
                  number: saved.people_not_connected,
                })}
              </p>
            )}
            <p>{t("settings.signIn.wayBack")}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function SignInProviderForm({
  saved,
}: {
  saved: SignInProvider;
}) {
  const { t } = useTranslation("common");
  const stored = JSON.stringify(formOf(saved));
  const [form, setForm] = useState<Form>(() => formOf(saved));
  const [errors, setErrors] = useState<Errors>({});
  const save = useSaveSignInProvider();
  const test = useTestSignInProvider();

  // A refetch of the same values keeps what is being typed.
  useEffect(() => setForm(JSON.parse(stored) as Form), [stored]);

  const set = (change: Partial<Form>) => {
    setForm((current) => ({ ...current, ...change }));
    setErrors((current) => {
      const next = { ...current };
      for (const field of Object.keys(change)) delete next[field as Field];
      return next;
    });
  };

  // A new connection has not been tried by anybody, so the server turns
  // passwords back on with it.
  const mayTurnOff =
    saved.is_proved &&
    saved.is_enabled &&
    form.is_enabled &&
    form.issuer.trim() === saved.issuer &&
    form.client_id.trim() === saved.client_id &&
    !form.client_secret.trim();

  const connection = () => ({
    issuer: form.issuer.trim(),
    client_id: form.client_id.trim(),
    client_secret: form.client_secret.trim() || null,
  });

  const point = (found: Errors) => {
    setErrors(found);
    const first = Object.keys(found)[0] as Field | undefined;
    if (first) document.getElementById(fieldId(first))?.focus();
    return first !== undefined;
  };

  const missing = (fields: readonly Field[]): Errors =>
    Object.fromEntries(
      fields
        .filter((field) => !form[field].trim())
        .filter(
          (field) => field !== "client_secret" || !saved.has_client_secret,
        )
        .map((field) => [field, t("settings.signIn.required")]),
    );

  usePageSavePart("sign-in", JSON.stringify(form) !== stored, async () => {
    const needed: Field[] = ["name", ...CONNECTION];
    if (form.creates_members) needed.push("member_domains");
    if (point(missing(needed))) {
      throw new ReadableError(t("settings.signIn.incomplete"));
    }
    try {
      const expires = form.client_secret_expires_on;
      await save.mutateAsync({
        ...connection(),
        // Left out, the server keeps the date unless the secret is new.
        ...(expires !== null && {
          client_secret_expires_on: expires || null,
        }),
        name: form.name.trim(),
        is_enabled: form.is_enabled,
        passwords_enabled: !mayTurnOff || form.passwords_enabled,
        creates_members: form.creates_members,
        member_role: form.member_role as SignInProviderDraft["member_role"],
        member_domains: form.member_domains.split(/[\s,;]+/).filter(Boolean),
      });
      setForm((current) => ({
        ...current,
        client_secret: "",
        client_secret_expires_on: null,
      }));
    } catch (error) {
      point(refusedFields(error));
      throw error;
    }
  });

  const tryConnection = async () => {
    if (point(missing(CONNECTION))) return;
    try {
      await test.mutateAsync(connection());
      toast.success(t("settings.signIn.testPassed"));
    } catch (error) {
      point(refusedFields(error));
      toast.error(extractApiError(error, t("settings.signIn.testFailed")));
    }
  };

  const part = { saved, form, errors, set };
  return (
    <div className="space-y-6">
      <ConnectionCard
        {...part}
        onTest={() => void tryConnection()}
        isTesting={test.isPending}
      />
      <MembersCard {...part} />
      <PasswordsCard {...part} mayTurnOff={mayTurnOff} />
    </div>
  );
}
