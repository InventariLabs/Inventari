import React, { useEffect, useId, useState } from "react";
import { AlertTriangle, Copy, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetHeader,
} from "@/components/ui/Sheet";
import {
  copyTextOrExplain,
  DiscardDraftDialog,
  useDiscardGuard,
  MissingFieldsNote,
} from "@/module-sdk";
import { EventPicker } from "./EventPicker";
import { useSaveRefusal } from "../hooks/useSaveRefusal";
import type {
  WebhookEndpoint,
  WebhookEndpointCreate,
  WebhookEndpointUpdate,
} from "@/modules/webhooks/types/webhooks";

const MASKED = "**********";

/**
 * The signing secret, typed or generated. A generated one is shown and can be copied:
 * the receiver needs it, and after the save the server only says that one is set.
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

/** What the form opens with: the endpoint being edited, or a new one's defaults. */
function openingDraft(webhook: WebhookEndpoint | null | undefined) {
  return {
    name: webhook?.name ?? "",
    url: webhook?.url ?? "",
    secret: "",
    // The contract types the method as a plain string; the server only stores the
    // two it accepts.
    httpMethod: (webhook?.http_method as "POST" | "PUT" | undefined) ?? "POST",
    selectedEvents: webhook?.event_types ?? [],
    maxRetries: webhook?.max_retries ?? 3,
    timeoutSeconds: webhook?.timeout_seconds ?? 10,
    isActive: webhook?.is_active ?? true,
  };
}

/**
 * Whether the fields differ from what the form opened with; an edit starts filled in,
 * so "not empty" would not do.
 */
function differsFromOpening(
  opening: ReturnType<typeof openingDraft>,
  draft: ReturnType<typeof openingDraft>,
): boolean {
  return (
    draft.name !== opening.name ||
    draft.url !== opening.url ||
    draft.secret !== opening.secret ||
    draft.httpMethod !== opening.httpMethod ||
    draft.selectedEvents.join("\n") !== opening.selectedEvents.join("\n") ||
    draft.maxRetries !== opening.maxRetries ||
    draft.timeoutSeconds !== opening.timeoutSeconds ||
    draft.isActive !== opening.isActive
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
   * Told whether the fields differ from the opening ones, so the sheet can ask before
   * dropping typed work.
   */
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * An empty choice of events disables Save, so say it beside the button. The browser
 * refuses a missing name or address on submit.
 */
function useMissingEvents(selectedEvents: string[]) {
  const { t } = useTranslation("webhooks");
  const id = useId();
  const isMissing = selectedEvents.length === 0;
  return {
    id,
    fields: isMissing ? [t("form.eventTypes")] : [],
    describedBy: isMissing ? id : undefined,
  };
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

  const opening = openingDraft(webhook);
  const [name, setName] = useState(opening.name);
  const [url, setUrl] = useState(opening.url);
  const [secret, setSecret] = useState(opening.secret);
  const [httpMethod, setHttpMethod] = useState(opening.httpMethod);
  const [selectedEvents, setSelectedEvents] = useState(opening.selectedEvents);
  const missing = useMissingEvents(selectedEvents);
  const [maxRetries, setMaxRetries] = useState(opening.maxRetries);
  const [timeoutSeconds, setTimeoutSeconds] = useState(opening.timeoutSeconds);
  const [isActive, setIsActive] = useState(opening.isActive);
  const dirty = differsFromOpening(opening, {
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
  const refusal = useSaveRefusal();

  const toggleEvent = (value: string) => {
    setSelectedEvents((prev) =>
      prev.includes(value) ? prev.filter((e) => e !== value) : [...prev, value],
    );
  };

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
    refusal.clear();
    try {
      await onSave(data);
    } catch (error) {
      refusal.record(error);
    }
  };

  return (
    // Only the fields scroll: with every event on offer the form is taller than a 900px
    // window, and Save must stay in view.
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="space-y-3.5 md:space-y-5 p-5">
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
            ref={refusal.urlInputRef}
            label={t("form.url")}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={t("form.urlPlaceholder")}
            required
            type="url"
            error={refusal.underUrl ?? undefined}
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

        {/* A group of options has no single field to label, so it names itself. */}
        <ChoiceGroup
          label={t("form.httpMethod")}
          options={[
            { id: "POST", label: "POST" },
            { id: "PUT", label: "PUT" },
          ]}
          value={httpMethod}
          onChange={(id) => setHttpMethod(id as "POST" | "PUT")}
        />

        <EventPicker
          selected={selectedEvents}
          onToggle={toggleEvent}
          describedBy={missing.describedBy}
        />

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

        {/* The switch track's transparent 2px border is the inset the knob travels
            within, not a frame, so UI_GUIDELINES §2.10's 1px rule does not apply.
            `aria-labelledby` names it: a `<label>` names only form controls, not a
            `<div>`. */}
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
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-3 ${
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

      {/* A refusal not about one field stays outside the scrolling body, or it would
          be off screen. */}
      {refusal.underForm && (
        <p
          role="alert"
          className="mx-5 mb-2 text-sm text-on-danger bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-900/40 rounded-lg px-3 py-2"
        >
          {refusal.underForm}
        </p>
      )}

      <SheetFooter>
        <MissingFieldsNote
          id={missing.id}
          fields={missing.fields}
          className="mb-2"
        />
        <SheetActions>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("common:form.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            isLoading={isSaving}
            aria-describedby={missing.describedBy}
            disabled={missing.fields.length > 0}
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
 * The sheet a webhook is created or edited in. Escape, the backdrop, the close button
 * and Cancel ask before dropping typed work; a saved form closes through `onSave`,
 * which does not ask.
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
