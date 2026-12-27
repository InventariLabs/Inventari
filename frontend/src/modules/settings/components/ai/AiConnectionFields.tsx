import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { extractApiError } from "@/lib/errors";
import { makeTDynamic } from "@/lib/i18nHelpers";
import {
  CAPABILITIES,
  PROVIDERS,
  PROVIDER_GROUPS,
  providerDefaults,
  providerDescriptionKey,
  providerName,
} from "@/modules/settings/components/ai/providers";
import { useTestAiConnection } from "@/modules/settings/hooks/useAiConnections";
import type { AiConnectionDraft, LlmCapability, LlmProvider } from "@/types/ai";
import { RequiredStar } from "@/module-sdk";

interface AiConnectionFieldsProps {
  value: AiConnectionDraft;
  onChange: (value: AiConnectionDraft) => void;
  errors?: Partial<Record<keyof AiConnectionDraft, string>>;
  /** The connection being edited already holds a key; an empty field keeps it. */
  hasSavedKey?: boolean;
}

// Local providers usually run without a key; for the others the test needs one.
const LOCAL_PROVIDERS: ReadonlySet<LlmProvider> = new Set([
  "ollama",
  "lm_studio",
  "vllm",
]);

// Enough of the model's answer to recognise it.
const PREVIEW_CHARS = 160;

const truncate = (text: string) =>
  text.length <= PREVIEW_CHARS ? text : `${text.slice(0, PREVIEW_CHARS)}…`;

export function AiConnectionFields({
  value,
  onChange,
  errors,
  hasSavedKey = false,
}: AiConnectionFieldsProps) {
  const { t } = useTranslation("modules");
  const tDyn = makeTDynamic(t);
  const providerMeta = PROVIDERS.find((p) => p.id === value.provider);
  const testConn = useTestAiConnection();

  /**
   * Why the last test failed, kept beside the button: each test is a billed
   * call, and a failure that leaves nothing behind gets pressed again. Cleared
   * when the draft changes, since it described what was sent.
   */
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => setRefusal(null), [value]);
  // The form scrolls inside its sheet, so on a phone the sentence can land
  // below the fold.
  const refusalRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    refusalRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [refusal]);

  const canTest = LOCAL_PROVIDERS.has(value.provider) || Boolean(value.api_key);

  /**
   * Choosing a provider fills in what it needs. A model name belongs to one
   * provider's catalogue, so the new default replaces it.
   */
  const selectProvider = (provider: LlmProvider) => {
    if (!PROVIDERS.some((p) => p.id === provider)) return;
    onChange({ ...value, provider, ...providerDefaults(provider) });
  };

  const toggleCapability = (cap: LlmCapability, enabled: boolean) => {
    const next = enabled
      ? Array.from(new Set([...value.capabilities, cap]))
      : value.capabilities.filter((c) => c !== cap);
    onChange({ ...value, capabilities: next });
  };

  const onTest = async () => {
    // A missing key or base URL is named here, instead of coming back as the
    // provider's transport error.
    if (!canTest) {
      setRefusal(t("config.testNeedsApiKey"));
      return;
    }
    if (providerMeta?.showBaseUrl && !value.api_base_url?.trim()) {
      setRefusal(t("config.testNeedsBaseUrl"));
      return;
    }
    setRefusal(null);
    try {
      const result = await testConn.mutateAsync(value);

      // The page reader is not a model: "0 models available" or "the model read
      // the sample label" would be wrong, so its three outcomes get their own
      // words.
      if (result.contract.purpose === "recipes.url_fetch") {
        if (result.verdict === "ok") {
          toast.success(t("config.testReaderOk"));
        } else if (result.verdict === "contract_failed") {
          setRefusal(t("config.testReaderEmpty"));
        } else {
          toast.warning(t("config.testReaderFreeTier"));
        }
        return;
      }

      // Fill the model from the discovered list when the user has not typed
      // one.
      if (result.models.length > 0 && !value.model_name) {
        onChange({ ...value, model_name: result.models[0] });
      }

      // Three outcomes, three messages: a model that took the key and then
      // returned prose is not a working connection.
      if (result.verdict === "contract_failed") {
        setRefusal(
          t("config.testContractFailed", {
            preview: truncate(result.contract.answer_preview ?? ""),
          }),
        );
        return;
      }
      if (result.verdict === "unchecked") {
        toast.warning(
          t("config.testUnchecked", { count: result.models.length }),
        );
        return;
      }
      // A green verdict only means the answer had the agreed shape; a
      // well-formed guess passes too. How much of the label the model read is
      // said separately, and an incomplete reading is a warning.
      const reading = result.contract.reading;
      if (reading && reading.matched < reading.of) {
        toast.warning(
          t("config.testReadPartial", {
            matched: reading.matched,
            of: reading.of,
          }),
        );
      } else if (reading) {
        toast.success(t("config.testReadAll", { of: reading.of }));
      } else {
        toast.success(
          t("config.testContractOk", { count: result.models.length }),
        );
      }
      if (!result.contract.schema_enforced) {
        toast.warning(t("config.testShapeNotEnforced"));
      }
    } catch (error) {
      // The backend's refusal is translated and specific (a hostname that does
      // not resolve, a private address, the numbers of a 429), so show it.
      setRefusal(extractApiError(error, t("config.testFailed")));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <NativeSelect
          label={t("config.fieldProvider")}
          value={value.provider}
          onChange={(e) => selectProvider(e.target.value as LlmProvider)}
        >
          {PROVIDER_GROUPS.map((group) => {
            const options = PROVIDERS.filter((p) => p.group === group.id);
            if (options.length === 0) return null;
            return (
              <optgroup key={group.id} label={t(group.labelKey)}>
                {options.map((p) => (
                  <option key={p.id} value={p.id}>
                    {providerName(p, tDyn)}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </NativeSelect>
        {providerMeta && (
          <p className="text-xs text-on-muted mt-1">
            {tDyn(providerDescriptionKey(providerMeta.id))}
          </p>
        )}
      </div>

      <Input
        label={t("config.fieldName")}
        aria-required
        value={value.name}
        onChange={(e) => onChange({ ...value, name: e.target.value })}
        placeholder={t("config.fieldNamePlaceholder")}
        // Without this the browser takes "name" for a person's and fills in the
        // email address it has on file.
        autoComplete="off"
        error={errors?.name}
      />

      {providerMeta?.needsApiKey && (
        <div>
          <Input
            label={t("config.fieldApiKey")}
            type="password"
            value={value.api_key ?? ""}
            onChange={(e) =>
              onChange({ ...value, api_key: e.target.value || null })
            }
            placeholder={
              providerMeta.apiKeyPlaceholder ??
              t("config.fieldApiKeyPlaceholder")
            }
            autoComplete="off"
            description={hasSavedKey ? t("config.fieldApiKeySaved") : undefined}
          />
          {providerMeta.docsUrl && (
            <a
              href={providerMeta.docsUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="mt-1 inline-block text-xs text-primary-700 dark:text-primary-500 hover:text-primary-800 dark:hover:text-primary-500 underline"
            >
              {t("config.fieldApiKeyDocs", { provider: providerMeta.name })}
            </a>
          )}
        </div>
      )}

      {providerMeta?.showBaseUrl && (
        <div>
          <Input
            label={t("config.fieldBaseUrl")}
            value={value.api_base_url ?? ""}
            onChange={(e) =>
              onChange({ ...value, api_base_url: e.target.value || null })
            }
            onBlur={() => {
              // An emptied field gets the provider's default back, because
              // without a base URL the first call would fail on a relative URL.
              // "custom" has no default and stays blank.
              const fallback = providerMeta?.defaultBaseUrl;
              if (!value.api_base_url && fallback) {
                onChange({ ...value, api_base_url: fallback });
              }
            }}
            placeholder="https://api.example.com/v1"
            error={errors?.api_base_url}
          />
          {/* A local engine lives on a private address, which the SSRF
              guard refuses until an operator opens it. Say so before the
              save fails. */}
          {providerMeta.group === "local" && (
            <p className="mt-1 text-xs text-on-secondary">
              {t("config.localEngineHint")}
            </p>
          )}
        </div>
      )}

      {providerMeta?.hasModel !== false && (
        <div>
          <Input
            label={t("config.fieldModel")}
            value={value.model_name ?? ""}
            onChange={(e) =>
              onChange({ ...value, model_name: e.target.value || null })
            }
            placeholder="google/gemini-2.0-flash-001"
          />
        </div>
      )}

      {/* Always offered: on an incomplete draft it answers with the field that
          is missing. */}
      <div className="flex flex-col gap-2">
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={onTest}
            disabled={testConn.isPending}
          >
            {testConn.isPending
              ? t("config.testing")
              : t("config.testConnection")}
          </Button>
        </div>
        {refusal && (
          <p
            ref={refusalRef}
            role="alert"
            className="text-sm text-on-danger bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-900/40 rounded-lg px-3 py-2"
          >
            {refusal}
          </p>
        )}
      </div>

      <div>
        {/* Not a label: a label names one control, and this names several. */}
        <p className="block text-xs font-medium text-on-muted uppercase max-md:normal-case max-md:tracking-normal tracking-wide mb-1.5">
          {t("config.fieldCapabilities")}
          <RequiredStar />
        </p>
        <p className="text-xs text-on-muted mb-1.5">
          {t("config.fieldCapabilitiesHint")}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {/* Suggested capabilities can be unticked too: the suggestion comes
              from the protocol, and an OpenAI-compatible endpoint may serve a
              text-only model. */}
          {CAPABILITIES.map((cap) => {
            const isChecked = value.capabilities.includes(cap.value);
            return (
              <Checkbox
                key={cap.value}
                checked={isChecked}
                onChange={() => toggleCapability(cap.value, !isChecked)}
                label={
                  <span className="text-sm text-on">{t(cap.labelKey)}</span>
                }
              />
            );
          })}
        </div>
        {errors?.capabilities && (
          <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">
            {errors.capabilities}
          </p>
        )}
      </div>
    </div>
  );
}
