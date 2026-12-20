import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Badge,
  Card,
  Checkbox,
  ChoiceGroup,
  extractApiError,
  extractFieldValidationError,
  Input,
  NativeSelect,
  PageSaveProvider,
  QueryResult,
  ReadableError,
  ReadOnlyNotice,
  SettingsSaveBar,
  useFormGuard,
  useHasPermission,
  useModulePageHeader,
  usePageSavePart,
} from "@/module-sdk";

import type { OrderLinkSettings, OrderLinkSettingsOut } from "../api/orderLink";
import { OrderLinkTabs } from "../components/OrderLinkTabs";
import {
  useOrderLinkSettings,
  useSaveOrderLinkSettings,
} from "../hooks/useOrderLink";
import { formatDay, weekdayName } from "../lib/format";

const WEEK = [0, 1, 2, 3, 4, 5, 6];
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const EMAIL_FIELDS = ["contact_email", "seller_email"] as const;
type EmailField = (typeof EMAIL_FIELDS)[number];
const EMAIL_IDS: Record<EmailField, string> = {
  contact_email: "order-link-contact-email",
  seller_email: "order-link-seller-email",
};
const LEAD_DAYS_ID = "order-link-lead-days";

/** The fields the page edits, out of what the server answers with. */
function editable(settings: OrderLinkSettingsOut): OrderLinkSettings {
  return {
    lead_days: settings.lead_days,
    cutoff_hour: settings.cutoff_hour,
    delivery_days: [...(settings.delivery_days ?? WEEK)].sort(),
    availability: settings.availability,
    seller_email: settings.seller_email ?? null,
    seller_email_language: settings.seller_email_language,
    contact_phone: settings.contact_phone ?? null,
    contact_email: settings.contact_email ?? null,
  };
}

export default function SettingsPage() {
  const { t } = useTranslation("order_link");
  const { setHeader } = useModulePageHeader();
  const settings = useOrderLinkSettings();
  const canManage = useHasPermission("order_link:manage");

  useEffect(() => {
    setHeader({
      title: t("settings.title"),
      subtitle: t("settings.subtitle"),
    });
  }, [setHeader, t]);

  return (
    <PageSaveProvider>
      <div className="space-y-6">
        <OrderLinkTabs />
        <ReadOnlyNotice module="order_link" right="manage" />
        {/* Reading the settings takes the same key as saving them: without it
            the notice above is the whole page. */}
        {canManage ? (
          <>
            <QueryResult query={settings}>
              {(saved) => <Form saved={saved} />}
            </QueryResult>
            <SettingsSaveBar
              guardLabel={t("settings.title")}
              failureMessage={t("settings.saveFailed")}
              successMessage={t("settings.saved")}
            />
          </>
        ) : null}
      </div>
    </PageSaveProvider>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div>
        <h2 className="m-0 text-base font-semibold">{title}</h2>
        {hint ? <p className="m-0 mt-1 text-sm text-on-muted">{hint}</p> : null}
      </div>
      {children}
    </Card>
  );
}

function Form({ saved }: { saved: OrderLinkSettingsOut }) {
  const { t, i18n } = useTranslation("order_link");
  const save = useSaveOrderLinkSettings();
  const stored = JSON.stringify(editable(saved));
  const [form, setForm] = useState<OrderLinkSettings>(() => editable(saved));
  const [leadDays, setLeadDays] = useState(String(saved.lead_days));
  const [emailErrors, setEmailErrors] = useState<
    Partial<Record<EmailField, string>>
  >({});
  // A refetch of the same values keeps what is being typed.
  useEffect(() => {
    const next = JSON.parse(stored) as OrderLinkSettings;
    setForm(next);
    setLeadDays(String(next.lead_days));
  }, [stored]);

  const dirty =
    JSON.stringify(form) !== stored || leadDays !== String(saved.lead_days);
  useFormGuard(dirty, t("settings.title"));
  // `save` is refused by the server for a value it does not take. A refusal
  // about an address names the field it belongs to, in its message and under
  // the input itself.
  // An emptied field is no number of days: `Number("")` would save it as 0.
  const leadDaysError =
    /^\d+$/.test(leadDays.trim()) && Number(leadDays) <= 365
      ? undefined
      : t("settings.leadDaysInvalid");
  usePageSavePart("order_link", dirty, async () => {
    setEmailErrors({});
    if (leadDaysError) {
      document.getElementById(LEAD_DAYS_ID)?.focus();
      throw new ReadableError(leadDaysError);
    }
    try {
      await save.mutateAsync({ ...form, lead_days: Number(leadDays) });
    } catch (error) {
      const next: Partial<Record<EmailField, string>> = {};
      for (const field of EMAIL_FIELDS) {
        const message = extractFieldValidationError(error, field);
        if (message) next[field] = message;
      }
      setEmailErrors(next);
      const first = EMAIL_FIELDS.find((field) => next[field]);
      if (first) document.getElementById(EMAIL_IDS[first])?.focus();
      throw new ReadableError(
        extractApiError(error, t("settings.saveFailed"), {
          contact_email: t("settings.contactEmail"),
          seller_email: t("settings.sellerEmail"),
        }),
      );
    }
  });
  const set = <K extends keyof OrderLinkSettings>(
    field: K,
    value: OrderLinkSettings[K],
  ) => setForm((current) => ({ ...current, [field]: value }));
  const clearEmailError = (field: EmailField) =>
    setEmailErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  const days = form.delivery_days ?? WEEK;
  const day = (value: string) => formatDay(value, i18n.language);

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Section
        title={t("settings.daySection")}
        hint={t("settings.dayHint", { timezone: saved.timezone })}
      >
        <div className="field-row grid grid-cols-1 gap-4 md:grid-cols-2">
          <Input
            id={LEAD_DAYS_ID}
            type="number"
            min={0}
            max={365}
            error={leadDaysError}
            label={t("settings.leadDays")}
            description={t("settings.leadHint")}
            value={leadDays}
            onChange={(event) => setLeadDays(event.target.value)}
          />
          <NativeSelect
            label={t("settings.cutoff")}
            description={t("settings.cutoffHint")}
            value={form.cutoff_hour ?? ""}
            onChange={(event) =>
              set(
                "cutoff_hour",
                event.target.value === "" ? null : Number(event.target.value),
              )
            }
          >
            <option value="">{t("settings.noCutoff")}</option>
            {HOURS.map((hour) => (
              <option key={hour} value={hour}>
                {`${String(hour).padStart(2, "0")}:00`}
              </option>
            ))}
          </NativeSelect>
        </div>
        <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-medium text-on">
            {t("settings.deliveryDays")}
          </legend>
          {WEEK.map((weekday) => (
            <div
              key={weekday}
              className={`rounded-lg border px-3 py-1 ${
                days.includes(weekday)
                  ? "border-primary-500 bg-primary-50 dark:bg-primary-900/30"
                  : "border-border"
              }`}
            >
              <Checkbox
                label={weekdayName(weekday, i18n.language)}
                checked={days.includes(weekday)}
                // At least one day stays: without one no order can be sent.
                disabled={days.length === 1 && days[0] === weekday}
                onChange={(event) =>
                  set(
                    "delivery_days",
                    event.target.checked
                      ? [...days, weekday].sort()
                      : days.filter((other) => other !== weekday),
                  )
                }
              />
            </div>
          ))}
        </fieldset>
        <div className="flex flex-col gap-1 rounded-lg bg-surface-raised p-3 text-sm text-on">
          {saved.cutoff_hour === null || !saved.earliest_after_cutoff ? (
            <p className="m-0">
              {t("settings.todayNoCutoff", {
                day: day(saved.today),
                before: day(saved.earliest_before_cutoff),
              })}
            </p>
          ) : (
            <>
              <p className="m-0">
                {t("settings.todayBefore", {
                  day: day(saved.today),
                  hour: saved.cutoff_hour,
                  before: day(saved.earliest_before_cutoff),
                })}
              </p>
              <p className="m-0">
                {t("settings.todayAfter", {
                  hour: saved.cutoff_hour,
                  after: day(saved.earliest_after_cutoff),
                })}
              </p>
            </>
          )}
          {dirty ? (
            <p className="m-0 text-on-muted">{t("settings.savedDays")}</p>
          ) : null}
        </div>
      </Section>

      <Section title={t("settings.seesSection")} hint={t("settings.seesHint")}>
        <ChoiceGroup
          label={t("settings.availability")}
          layout="grid2"
          value={form.availability ?? "words"}
          onChange={(value) => set("availability", value as "words" | "exact")}
          options={[
            {
              id: "words",
              label: t("settings.words"),
              description: t("settings.wordsHint"),
            },
            {
              id: "exact",
              label: t("settings.exact"),
              description: t("settings.exactHint"),
            },
          ]}
        />
        <div className="field-row grid grid-cols-1 gap-4 md:grid-cols-2">
          <Input
            type="tel"
            maxLength={50}
            label={t("settings.contactPhone")}
            description={t("settings.contactHint")}
            value={form.contact_phone ?? ""}
            onChange={(event) =>
              set("contact_phone", event.target.value || null)
            }
          />
          <Input
            id={EMAIL_IDS.contact_email}
            type="email"
            maxLength={320}
            label={t("settings.contactEmail")}
            error={emailErrors.contact_email}
            value={form.contact_email ?? ""}
            onChange={(event) => {
              set("contact_email", event.target.value || null);
              clearEmailError("contact_email");
            }}
          />
        </div>
      </Section>

      <Section
        title={t("settings.orderSection")}
        hint={t("settings.notifyHint")}
      >
        <Input
          id={EMAIL_IDS.seller_email}
          type="email"
          maxLength={320}
          label={t("settings.sellerEmail")}
          description={t("settings.sellerEmailHint")}
          error={emailErrors.seller_email}
          value={form.seller_email ?? ""}
          onChange={(event) => {
            set("seller_email", event.target.value || null);
            clearEmailError("seller_email");
          }}
        />
      </Section>

      <Section
        title={t("settings.addressSection")}
        hint={t("settings.addressHint")}
      >
        <p className="m-0 flex flex-wrap items-center gap-3 rounded-lg bg-surface-raised p-3 text-sm">
          <span className="break-all text-on">{saved.public_address}</span>
          <Badge variant={saved.private_address ? "warning" : "success"}>
            {saved.private_address
              ? t("settings.privateAddress")
              : t("settings.publicAddress")}
          </Badge>
        </p>
        {saved.private_address ? (
          <p
            role="alert"
            className="m-0 rounded-lg bg-amber-100 p-3 text-sm text-on-warning"
          >
            {t("settings.privateWarning")}
          </p>
        ) : null}
      </Section>
    </div>
  );
}
