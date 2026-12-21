import React, { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Copy, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { useWebhookAvailableEvents } from "@/modules/webhooks/hooks/useWebhooks";
import { Input } from "@/components/ui/Input";
import { Checkbox } from "@/components/ui/Checkbox";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import { FIELD_LABEL_CLASS, RequiredStar } from "@/components/ui/fieldLabel";
import {
  extractApiError,
  extractApiErrorField,
  extractFieldValidationError,
} from "@/lib/errors";
import { useModuleLabels } from "@/hooks/useModuleLabels";
import {
  copyTextOrExplain,
  DiscardDraftDialog,
  useDiscardGuard,
  MissingFieldsNote,
} from "@/module-sdk";
import { QueryFailure } from "@/components/ui/QueryResult";
import type {
  WebhookAvailableEvent,
  WebhookEndpoint,
  WebhookEndpointCreate,
  WebhookEndpointUpdate,
} from "@/modules/webhooks/types/webhooks";

const MASKED = "**********";

/**
 * The subscriptions the catalogue no longer lists, kept fixable.
 *
 * They still sit in `event_types` (those rows are not migrated), but the
 * list below renders the catalogue alone — so without this block the field
 * shows "1 selected" with nothing ticked, and every save answers 422 with
 * the name it refused. Rendering the name, ticked, is what lets the
 * administrator remove it.
 */
function WithdrawnEvents({
  events,
  onToggle,
}: {
  events: string[];
  onToggle: (value: string) => void;
}) {
  const { t } = useTranslation("webhooks");
  if (events.length === 0) return null;
  return (
    <div className="mb-1 space-y-1 border-b border-border pb-2">
      <p className="px-2 text-xs font-medium text-on-warning">
        {t("form.withdrawnEvents")}
      </p>
      <p className="px-2 text-xs text-on-muted">
        {t("form.withdrawnEventsHint")}
      </p>
      {events.map((value) => (
        <label
          key={value}
          className="flex min-h-11 items-center gap-2 cursor-pointer hover:bg-surface px-2 py-1 rounded md:min-h-0"
        >
          <Checkbox checked onChange={() => onToggle(value)} />
          <span className="text-xs font-mono text-on-warning">{value}</span>
        </label>
      ))}
    </div>
  );
}

/** One subscribable event: its translated sentence, its name, and whether it needs a module. */
function EventRow({
  event,
  checked,
  onToggle,
}: {
  event: WebhookAvailableEvent;
  checked: boolean;
  onToggle: (value: string) => void;
}) {
  const { t } = useTranslation("webhooks");
  const moduleLabels = useModuleLabels();
  return (
    <label className="flex min-h-11 items-start gap-2 cursor-pointer hover:bg-surface px-2 py-1 rounded md:min-h-0">
      <Checkbox
        className="mt-0.5 shrink-0"
        checked={checked}
        onChange={() => onToggle(event.event_type)}
      />
      <span className="min-w-0">
        {/* The sentence comes from the module that registered the event, in
            the language of the request. The name under it is what arrives in
            the payload. */}
        <span className="block text-sm text-on">{event.description}</span>
        <span className="block break-all text-xs font-mono text-on-muted">
          {event.event_type}
        </span>
        {!event.available && event.source_module && (
          <span className="inline-block text-[10px] text-on-muted border border-border rounded px-1.5 py-0.5">
            {t("form.eventNeedsModule", {
              module: moduleLabels({
                name: event.source_module,
                display_name: event.source_module,
                description: "",
              }).name,
            })}
          </span>
        )}
      </span>
    </label>
  );
}

/** The events of modules this organization has not enabled, apart from the ones that can fire. */
function NeedModuleEvents({ children }: { children: React.ReactNode[] }) {
  const { t } = useTranslation("webhooks");
  if (children.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={t("form.eventsNeedModulesGroup")}
      className="mt-2 space-y-1 border-t border-border pt-2"
    >
      <p className="px-2 text-xs font-medium text-on-muted">
        {t("form.eventsNeedModulesGroup")}
      </p>
      {children}
    </div>
  );
}

/** Events that can fire now, apart from those of modules the organization has not enabled. */
function splitByModule(events: WebhookAvailableEvent[]) {
  const needsModule = (ev: WebhookAvailableEvent) =>
    !ev.available && Boolean(ev.source_module);
  return {
    ready: events.filter((ev) => !needsModule(ev)),
    needModule: events.filter(needsModule),
  };
}

/**
 * The signing secret, typed or generated. A generated one is shown and can be
 * copied, because the receiver needs the same value and after the save the
 * server only says that a secret is set.
 */
function SecretField({
  value,
  onChange,
  isStored,
}: {
  value: string;
  onChange: (value: string) => void;
  /** The endpoint being edited already has a secret. */
  isStored: boolean;
}) {
  const { t } = useTranslation(["webhooks", "common"]);
  const [generated, setGenerated] = useState("");
  const showsGenerated = value !== "" && value === generated;

  const generate = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const secret = Array.from(bytes, (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    setGenerated(secret);
    onChange(secret);
  };

  const copy = async () => {
    if (await copyTextOrExplain(value, t("common:copy.failed"))) {
      toast.success(t("form.secretCopied"));
    }
  };

  return (
    <div className="space-y-1.5">
      <Input
        label={t("form.secret")}
        description={
          showsGenerated
            ? t("form.secretGenerated")
            : isStored && !value
              ? t("form.secretMasked")
              : undefined
        }
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={isStored ? MASKED : t("form.secretPlaceholder")}
        type={showsGenerated ? "text" : "password"}
        autoComplete="new-password"
      />
      {!value && !isStored && (
        <p className="text-xs text-on-warning flex items-start gap-1.5">
          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
          {t("form.noSecretWarning")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          leftIcon={<KeyRound size={14} />}
          onClick={generate}
        >
          {t("form.generateSecret")}
        </Button>
        {showsGenerated && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<Copy size={14} />}
            onClick={() => void copy()}
          >
            {t("form.copySecret")}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Whether the fields differ from what the form opened with. An edit starts
 * filled in from the endpoint, so "typed something" is not "not empty".
 */
function differsFromOpening(
  webhook: WebhookEndpoint | null | undefined,
  draft: {
    name: string;
    url: string;
    secret: string;
    httpMethod: string;
    selectedEvents: string[];
    maxRetries: number;
    timeoutSeconds: number;
    isActive: boolean;
  },
): boolean {
  return (
    draft.name !== (webhook?.name ?? "") ||
    draft.url !== (webhook?.url ?? "") ||
    draft.secret !== "" ||
    draft.httpMethod !== (webhook?.http_method ?? "POST") ||
    draft.selectedEvents.join("\n") !==
      (webhook?.event_types ?? []).join("\n") ||
    draft.maxRetries !== (webhook?.max_retries ?? 3) ||
    draft.timeoutSeconds !== (webhook?.timeout_seconds ?? 10) ||
    draft.isActive !== (webhook?.is_active ?? true)
  );
}

interface WebhookFormProps {
  webhook?: WebhookEndpoint | null;
  onSave: (
    data: WebhookEndpointCreate | WebhookEndpointUpdate,
  ) => Promise<void>;
  onCancel: () => void;
  isSaving?: boolean;
  /**
   * Told whether the fields differ from what the form opened with, so the
   * sheet around it can ask before it is dismissed over typed work.
   */
  onDirtyChange?: (dirty: boolean) => void;
}

/** The events a subscription may pick, with what the catalogue has to say. */
function EventTypesField({
  selectedCount,
  describedBy,
  catalogue,
  children,
}: {
  selectedCount: number;
  /** The note saying the choice is still missing, while it is. */
  describedBy?: string;
  catalogue: {
    failed: boolean;
    error: unknown;
    empty: boolean;
    onRetry: () => void;
  };
  children: React.ReactNode;
}) {
  const { t } = useTranslation("webhooks");
  const labelId = useId();
  return (
    <div className="space-y-1.5">
      <p id={labelId} className={FIELD_LABEL_CLASS}>
        {t("form.eventTypes")}
        <RequiredStar />
        {selectedCount > 0 && (
          <span className="ml-2 normal-case text-on-primary">
            {t("form.eventsSelected", { count: selectedCount })}
          </span>
        )}
      </p>
      <div
        role="group"
        aria-labelledby={labelId}
        aria-describedby={describedBy}
        className="border border-border rounded-lg p-3 space-y-1"
      >
        {/* "No event types" and "the list did not arrive" send the reader
            different places: the first to an administrator, the second back
            to this button. */}
        {catalogue.failed ? (
          <QueryFailure error={catalogue.error} onRetry={catalogue.onRetry} />
        ) : (
          catalogue.empty && (
            <p className="text-sm text-on-muted">
              {t("form.eventTypesPlaceholder")}
            </p>
          )
        )}
        {children}
      </div>
    </div>
  );
}

export default function WebhookForm({
  webhook,
  onSave,
  onCancel,
  isSaving = false,
  onDirtyChange,
}: WebhookFormProps) {
  const { t } = useTranslation(["webhooks", "common"]);

  const isEdit = !!webhook;
  const activeLabelId = useId();
  const missingId = useId();

  const [name, setName] = useState(webhook?.name ?? "");
  const [url, setUrl] = useState(webhook?.url ?? "");
  const [secret, setSecret] = useState("");
  const [httpMethod, setHttpMethod] = useState<"POST" | "PUT">(
    // The contract types the method as a plain string; the server only stores the two it accepts.
    (webhook?.http_method as "POST" | "PUT" | undefined) ?? "POST",
  );
  const [selectedEvents, setSelectedEvents] = useState<string[]>(
    webhook?.event_types ?? [],
  );
  const [maxRetries, setMaxRetries] = useState(webhook?.max_retries ?? 3);
  const [timeoutSeconds, setTimeoutSeconds] = useState(
    webhook?.timeout_seconds ?? 10,
  );
  const [isActive, setIsActive] = useState(webhook?.is_active ?? true);
  const dirty = differsFromOpening(webhook, {
    name,
    url,
    secret,
    httpMethod,
    selectedEvents,
    maxRetries,
    timeoutSeconds,
    isActive,
  });
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  /**
   * What the server said when it refused the save. `await onSave(...)` used
   * to run without a `catch`, so a 422 — naming the address it rejected and
   * the switch that would allow it — reached nobody, and the form sat there
   * looking saved.
   */
  const [saveError, setSaveError] = useState<{
    message: string;
    field: string | null;
  } | null>(null);
  const urlRejection = saveError?.field === "url" ? saveError.message : null;
  const formRejection = saveError && !urlRejection ? saveError.message : null;
  const urlInputRef = useRef<HTMLInputElement>(null);

  // A refusal that names the URL is rendered under that field. The Save
  // button sits in the footer, and on a phone the field is above the sheet's
  // scroll area, so without this the refusal is written off screen and the
  // tap looks like it did nothing. Bring the field and its message into view
  // and put the cursor there, ready to fix.
  useEffect(() => {
    if (saveError?.field !== "url") return;
    const input = urlInputRef.current;
    if (!input) return;
    input.scrollIntoView({ block: "center" });
    input.focus({ preventScroll: true });
  }, [saveError]);

  const {
    data: availableEvents = [],
    isPending: eventsLoading,
    isError: eventsFailed,
    error: eventsError,
    refetch: refetchEvents,
  } = useWebhookAvailableEvents();

  // A subscription the catalogue no longer lists still sits in `event_types`
  // (those rows are not migrated), but it has no checkbox of its own — the
  // list renders the catalogue alone — so the field could never be
  // unchecked: "1 selected" with nothing ticked, and Save answered 422 with
  // the name it refused. Rendering it here is what makes the field fixable.
  // Only once the catalogue has arrived: during the first fetch every
  // selection would look withdrawn.
  const withdrawnEvents =
    !eventsLoading && !eventsFailed
      ? selectedEvents.filter(
          (value) => !availableEvents.some((ev) => ev.event_type === value),
        )
      : [];

  const toggleEvent = (value: string) => {
    setSelectedEvents((prev) =>
      prev.includes(value) ? prev.filter((e) => e !== value) : [...prev, value],
    );
  };

  // Name and address are the browser's to refuse on submit; an empty choice of
  // events keeps the button off, so it is the one said beside it.
  const missing = selectedEvents.length === 0 ? [t("form.eventTypes")] : [];
  const missingDescribedBy = missing.length > 0 ? missingId : undefined;

  const { ready: readyEvents, needModule: needModuleEvents } =
    splitByModule(availableEvents);

  const eventRow = (ev: WebhookAvailableEvent) => (
    <EventRow
      key={ev.event_type}
      event={ev}
      checked={selectedEvents.includes(ev.event_type)}
      onToggle={toggleEvent}
    />
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const data: WebhookEndpointCreate | WebhookEndpointUpdate = {
      name,
      url,
      http_method: httpMethod,
      event_types: selectedEvents,
      max_retries: maxRetries,
      timeout_seconds: timeoutSeconds,
      is_active: isActive,
    };
    if (secret && secret !== MASKED) {
      data.secret = secret;
    }
    setSaveError(null);
    try {
      await onSave(data);
    } catch (error) {
      // The address is refused either by the request's shape (a 422 entry at
      // `url`) or by a rule that names its field; both belong under it.
      const badAddress = extractFieldValidationError(error, "url");
      setSaveError(
        badAddress
          ? { message: badAddress, field: "url" }
          : {
              message: extractApiError(error, t("common:messages.error"), {
                name: t("common:form.name"),
                secret: t("form.secret"),
              }),
              field: extractApiErrorField(error, "field"),
            },
      );
    }
  };

  return (
    // The fields scroll, the actions do not: with forty-two events on offer
    // the form is taller than a 900px window, and Save stays within the
    // bottom edge of the dialog.
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="space-y-5 p-5">
        {/* Name */}
        <Input
          label={t("common:form.name")}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("form.namePlaceholder")}
          required
          autoFocus
        />

        {/* URL */}
        <div className="space-y-1.5">
          <Input
            ref={urlInputRef}
            label={t("form.url")}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={t("form.urlPlaceholder")}
            required
            type="url"
            error={urlRejection ?? undefined}
          />
          <p className="text-xs text-on-muted">{t("form.urlHint")}</p>
          {url.startsWith("http://") && (
            <p className="text-xs text-on-warning flex items-start gap-1.5">
              <AlertTriangle size={13} className="shrink-0 mt-0.5" />
              {t("form.insecureUrlWarning")}
            </p>
          )}
        </div>

        <SecretField
          value={secret}
          onChange={setSecret}
          isStored={isEdit && Boolean(webhook?.has_secret)}
        />

        {/* HTTP method — a group of options has no single field to label, so
            it names itself. The hand-rolled radios also carried
            `accent-blue-600`, which is blue whatever palette the profile is
            painted in. */}
        <ChoiceGroup
          label={t("form.httpMethod")}
          options={[
            { id: "POST", label: "POST" },
            { id: "PUT", label: "PUT" },
          ]}
          value={httpMethod}
          onChange={(id) => setHttpMethod(id as "POST" | "PUT")}
        />

        <EventTypesField
          selectedCount={selectedEvents.length}
          describedBy={missingDescribedBy}
          catalogue={{
            failed: eventsFailed,
            error: eventsError,
            empty: availableEvents.length === 0,
            onRetry: () => refetchEvents(),
          }}
        >
          <WithdrawnEvents events={withdrawnEvents} onToggle={toggleEvent} />
          {readyEvents.map(eventRow)}
          {/* Events of modules this organization has not enabled would fire
              nothing; they stay subscribable, but apart from the ones that do. */}
          <NeedModuleEvents>{needModuleEvents.map(eventRow)}</NeedModuleEvents>
        </EventTypesField>

        {/* Retries + Timeout */}
        <div className="field-row grid grid-cols-2 gap-4">
          <Input
            label={t("form.maxRetries")}
            type="number"
            min={0}
            max={10}
            value={maxRetries}
            onChange={(e) => setMaxRetries(Number(e.target.value))}
          />
          <Input
            label={t("form.timeoutSeconds")}
            type="number"
            min={1}
            max={30}
            value={timeoutSeconds}
            onChange={(e) => setTimeoutSeconds(Number(e.target.value))}
          />
        </div>

        {/* Active toggle. The switch track keeps a transparent 2px border: that
            is the inset the knob travels within, not a visible frame, so the 1px
            rule of UI_GUIDELINES §2.10 does not apply to it.

            `aria-labelledby` is what gives it a name: wrapping a `<div>` in a
            `<label>` names nothing, because a label only names a form control. */}
        <div className="flex items-center gap-3">
          <div
            role="switch"
            aria-checked={isActive}
            aria-labelledby={activeLabelId}
            tabIndex={0}
            onClick={() => setIsActive((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === " " || e.key === "Enter") {
                e.preventDefault();
                setIsActive((v) => !v);
              }
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 ${
              isActive ? "bg-primary-600" : "bg-surface-inset"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-surface-card shadow ring-0 transition duration-200 ease-in-out ${
                isActive ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </div>
          <span id={activeLabelId} className="text-sm text-on-secondary">
            {t("form.isActive")}
          </span>
        </div>
      </SheetBody>

      {/* A refusal that is not about one field stays outside the scrolling
          body: under forty events it would be written off screen. */}
      {formRejection && (
        <p
          role="alert"
          className="mx-5 mb-2 text-sm text-on-danger bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-900/40 rounded-lg px-3 py-2"
        >
          {formRejection}
        </p>
      )}

      <SheetFooter>
        <MissingFieldsNote id={missingId} fields={missing} className="mb-2" />
        <SheetActions>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("common:form.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            isLoading={isSaving}
            aria-describedby={missingDescribedBy}
            disabled={missing.length > 0}
          >
            {t("common:form.save")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </form>
  );
}

interface WebhookFormSheetProps {
  title: string;
  /** The endpoint being edited; none for a new one. */
  webhook?: WebhookEndpoint | null;
  isSaving: boolean;
  onClose: () => void;
  onSave: (
    data: WebhookEndpointCreate | WebhookEndpointUpdate,
  ) => Promise<void>;
}

/**
 * The sheet a webhook is created or edited in.
 *
 * A name, an address, a secret and a list of events are minutes of work, so
 * Escape, a tap on the backdrop, the close button and Cancel ask before
 * dropping them. A saved form closes through `onSave`, which does not ask.
 */
export function WebhookFormSheet({
  title,
  webhook,
  isSaving,
  onClose,
  onSave,
}: WebhookFormSheetProps) {
  const [dirty, setDirty] = useState(false);
  const discard = useDiscardGuard(dirty, onClose, title);
  return (
    <Sheet open onClose={discard.requestClose} maxWidth="xl" aria-label={title}>
      <SheetHeader title={title} onClose={discard.requestClose} />
      <WebhookForm
        webhook={webhook}
        isSaving={isSaving}
        onCancel={discard.requestClose}
        onDirtyChange={setDirty}
        onSave={onSave}
      />
      <DiscardDraftDialog {...discard.dialogProps} />
    </Sheet>
  );
}
