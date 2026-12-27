import { Cloud, Server, Settings2, Shuffle, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { LlmCapability, LlmProvider } from "@/types/ai";

/**
 * Provider descriptor, the single source of truth for the provider picker.
 *
 * Mirrors the backend's LlmProvider enum: sixteen model providers and the Jina
 * page reader, which has no model client. Most go through the OpenAI-compatible
 * client; only `anthropic` and `google` use native SDKs.
 */
type ProviderGroup = "cloud" | "aggregator" | "specialist" | "local" | "custom";

interface ProviderDescriptor {
  id: LlmProvider;
  name: string;
  /**
   * The catalogue key for the entry whose name is a description ("Custom
   * OpenAI-compatible"). The others are brands, written the same in every
   * language.
   */
  nameKey?: string;
  group: ProviderGroup;
  /** Lucide icon name fallback when no logo SVG is present. */
  icon?: string;
  /** Brand logo path under /public/logos/. Undefined for local/custom. */
  logo?: string;
  /** Pre-filled on tile click. Empty string for google (uses SDK). */
  defaultBaseUrl: string;
  /** Auto-seeded into model_name when the user hasn't typed one. */
  defaultModel?: string;
  /** API key input placeholder. */
  apiKeyPlaceholder?: string;
  /** "Get API key" external link. */
  docsUrl?: string;
  /**
   * Show the base URL field. False for a provider whose endpoint cannot be
   * configured, such as Google Gemini, whose SDK derives it from the API key:
   * an empty input would look like something to fill in.
   */
  showBaseUrl: boolean;
  /**
   * Show the model field. False only for a provider that is not a model at all.
   */
  hasModel?: boolean;
  /** Whether this provider typically needs an API key (false for local). */
  needsApiKey: boolean;
}

/** The catalog key describing what a provider is good for. */
export const providerDescriptionKey = (id: LlmProvider): string =>
  `config.providerDescription.${id}`;

/**
 * The group headings. The icon is a component, because a translator cannot be
 * expected to keep an emoji inside a translated label.
 */
export const PROVIDER_GROUPS: ReadonlyArray<{
  id: ProviderGroup;
  labelKey: string;
  icon: LucideIcon;
}> = [
  { id: "cloud", labelKey: "config.groupCloud", icon: Cloud },
  { id: "aggregator", labelKey: "config.groupAggregator", icon: Shuffle },
  { id: "specialist", labelKey: "config.groupSpecialist", icon: Zap },
  { id: "local", labelKey: "config.groupLocal", icon: Server },
  { id: "custom", labelKey: "config.groupCustom", icon: Settings2 },
];

export const PROVIDERS: ReadonlyArray<ProviderDescriptor> = [
  // Cloud
  {
    id: "openai",
    name: "OpenAI",
    group: "cloud",
    logo: "/logos/openai.svg",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o",
    apiKeyPlaceholder: "sk-...",
    docsUrl: "https://platform.openai.com/api-keys",
    showBaseUrl: true,
    needsApiKey: true,
  },
  {
    id: "anthropic",
    name: "Anthropic",
    group: "cloud",
    logo: "/logos/anthropic.svg",
    defaultBaseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-5",
    apiKeyPlaceholder: "sk-ant-...",
    docsUrl: "https://console.anthropic.com/settings/keys",
    showBaseUrl: true,
    needsApiKey: true,
  },
  {
    id: "google",
    name: "Google Gemini",
    group: "cloud",
    logo: "/logos/google.svg",
    defaultBaseUrl: "",
    defaultModel: "gemini-2.0-flash",
    docsUrl: "https://aistudio.google.com/apikey",
    showBaseUrl: false,
    needsApiKey: true,
  },

  // Aggregator
  {
    id: "openrouter",
    name: "OpenRouter",
    group: "aggregator",
    logo: "/logos/openrouter.svg",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "google/gemini-2.0-flash-001",
    apiKeyPlaceholder: "sk-or-v1-...",
    docsUrl: "https://openrouter.ai/keys",
    showBaseUrl: true,
    needsApiKey: true,
  },

  // Specialist
  {
    id: "groq",
    name: "Groq",
    group: "specialist",
    logo: "/logos/groq.svg",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    docsUrl: "https://console.groq.com/keys",
    showBaseUrl: true,
    needsApiKey: true,
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    group: "specialist",
    logo: "/logos/deepseek.svg",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    docsUrl: "https://platform.deepseek.com/api_keys",
    showBaseUrl: true,
    needsApiKey: true,
  },
  {
    id: "mistral",
    name: "Mistral AI",
    group: "specialist",
    logo: "/logos/mistral.svg",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    defaultModel: "mistral-large-latest",
    docsUrl: "https://console.mistral.ai/api-keys",
    showBaseUrl: true,
    needsApiKey: true,
  },
  {
    id: "together",
    name: "Together AI",
    group: "specialist",
    logo: "/logos/together.svg",
    defaultBaseUrl: "https://api.together.xyz/v1",
    defaultModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    docsUrl: "https://api.together.ai/settings/api-keys",
    showBaseUrl: true,
    needsApiKey: true,
  },
  {
    id: "xai",
    name: "xAI (Grok)",
    group: "specialist",
    logo: "/logos/xai.svg",
    defaultBaseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-2-vision",
    docsUrl: "https://console.x.ai",
    showBaseUrl: true,
    needsApiKey: true,
  },
  {
    id: "minimax",
    name: "MiniMax",
    group: "specialist",
    logo: "/logos/minimax.svg",
    defaultBaseUrl: "https://api.minimax.io/v1",
    defaultModel: "MiniMax-M3",
    docsUrl: "https://platform.minimax.io",
    showBaseUrl: true,
    needsApiKey: true,
  },
  {
    id: "glm",
    name: "GLM (Zhipu / Z.AI)",
    group: "specialist",
    logo: "/logos/glm.svg",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4/",
    defaultModel: "glm-4v",
    docsUrl: "https://open.bigmodel.cn",
    showBaseUrl: true,
    needsApiKey: true,
  },
  {
    id: "mimo",
    name: "MiMo (Xiaomi)",
    group: "specialist",
    logo: "/logos/xiaomi.svg",
    defaultBaseUrl: "https://api.xiaomimimo.com/v1",
    defaultModel: "MiMo-V2.5",
    docsUrl: "https://mimo.mi.com",
    showBaseUrl: true,
    needsApiKey: true,
  },

  // A page reader, not a model: recipes are imported from a URL through it, and
  // the connection test reads one page. The endpoint is the service, so neither
  // a base URL nor a model is configured.
  {
    id: "jina",
    name: "Jina Reader",
    group: "specialist",
    defaultBaseUrl: "",
    // This service's own key prefix.
    apiKeyPlaceholder: "jina_…",
    docsUrl: "https://jina.ai/reader",
    showBaseUrl: false,
    hasModel: false,
    needsApiKey: true,
  },

  // Local
  {
    id: "ollama",
    name: "Ollama",
    group: "local",
    icon: "Server",
    defaultBaseUrl: "http://host.docker.internal:11434/v1",
    defaultModel: "llama3.2",
    showBaseUrl: true,
    needsApiKey: false,
  },
  {
    id: "lm_studio",
    name: "LM Studio",
    group: "local",
    icon: "Server",
    defaultBaseUrl: "http://host.docker.internal:1234/v1",
    defaultModel: "local-model",
    showBaseUrl: true,
    needsApiKey: false,
  },
  {
    id: "vllm",
    name: "vLLM / llama.cpp",
    group: "local",
    icon: "Server",
    defaultBaseUrl: "http://host.docker.internal:8000/v1",
    showBaseUrl: true,
    needsApiKey: false,
  },

  // Custom
  {
    id: "custom",
    name: "Custom OpenAI-compatible",
    // A description, not a brand, so it is translated.
    nameKey: "config.providerName.custom",
    group: "custom",
    icon: "Settings",
    defaultBaseUrl: "",
    // This entry is OpenAI-compatible by definition, so its key has that shape.
    apiKeyPlaceholder: "sk-...",
    showBaseUrl: true,
    needsApiKey: true,
  },
];

export const getProviderDescriptor = (
  id: LlmProvider,
): ProviderDescriptor | undefined => PROVIDERS.find((p) => p.id === id);

/**
 * A brand's own name, or the catalogue's text for the entry named by what it is
 * for.
 */
export const providerName = (
  provider: ProviderDescriptor,
  t: (key: string) => string,
): string => (provider.nameKey ? t(provider.nameKey) : provider.name);

/**
 * What to tick for a provider at first: a suggestion the reader can clear,
 * because a protocol is not a model (an OpenAI-compatible endpoint may serve
 * one that reads no images). The connection test checks what the model can do;
 * see `capability_checks` on the connection.
 */
export const providerDefaultCapabilities = (
  provider: LlmProvider,
): LlmCapability[] => {
  // The reader's only capability is the page fetch. Vision or text would put it
  // in purpose pickers where it cannot serve.
  if (provider === "jina") return ["url_fetch"];
  const descriptor = getProviderDescriptor(provider);
  if (!descriptor) return ["text"];
  // Cloud providers whose flagship models read images start with both ticked;
  // local and custom start with text only.
  const visionCapable: ReadonlySet<LlmProvider> = new Set([
    "openai",
    "anthropic",
    "google",
    "openrouter",
    "xai",
    "minimax",
    "glm",
    "mimo",
  ]);
  return visionCapable.has(provider) ? ["vision", "text"] : ["text"];
};

export const CAPABILITIES: ReadonlyArray<{
  value: LlmCapability;
  labelKey: string;
}> = [
  { value: "vision", labelKey: "config.capability.vision" },
  { value: "text", labelKey: "config.capability.text" },
  { value: "url_fetch", labelKey: "config.capability.url_fetch" },
];

/**
 * What choosing a provider fills in. The dialog applies it on a provider change
 * and when it opens, so accepting the selected provider and typing a key is
 * enough to save.
 */
export const providerDefaults = (
  provider: LlmProvider,
): {
  api_base_url: string | null;
  model_name: string | null;
  capabilities: LlmCapability[];
} => {
  const descriptor = getProviderDescriptor(provider);
  return {
    api_base_url: descriptor?.defaultBaseUrl || null,
    model_name: descriptor?.defaultModel ?? null,
    capabilities: providerDefaultCapabilities(provider),
  };
};
