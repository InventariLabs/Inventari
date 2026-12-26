/**
 * AI Connections types. The provider and capability unions are aliases of the
 * generated contract; the shapes below that are hand-written hold form states
 * the wire does not have. See frontend/AGENTS.md, "Hand-written types and the
 * wire".
 */
import type { components } from "@/types/api-generated";

export type LlmProvider = components["schemas"]["LlmProvider"];

export type LlmCapability = components["schemas"]["LlmCapability"];

/**
 * The schema, with the members the wire types loosely narrowed to the unions
 * the UI branches on: `provider` and the capability names are plain strings
 * there, and `capability_checks` is an untyped dictionary.
 */
export type AiConnection = Omit<
  components["schemas"]["AiConnectionDTO"],
  "provider" | "capabilities" | "capability_checks"
> & {
  provider: LlmProvider;
  capabilities?: LlmCapability[];
  /**
   * What the connection test found out, per capability; one missing here has
   * never been tested. `capabilities` above is only the claim, often the
   * form's guess from the provider's name.
   */
  capability_checks?: Partial<Record<LlmCapability, CapabilityCheck>>;
};

export interface CapabilityCheck {
  ok: boolean;
  at?: string | null;
  purpose?: string | null;
}

/**
 * The create payload as the form holds it: a blank input carries null, which
 * the backend reads as "left empty". The generated `AiConnectionCreateDTO`
 * types these fields as bare `string` and cannot say that.
 */
export interface AiConnectionDraft {
  name: string;
  provider: LlmProvider;
  api_key?: string | null;
  api_base_url?: string | null;
  model_name?: string | null;
  temperature?: number | null;
  max_tokens?: number | null;
  top_p?: number | null;
  capabilities: LlmCapability[];
}

export type AiConnectionUpdate = components["schemas"]["AiConnectionUpdateDTO"];

/** The schema, with `capability` read as the union the UI branches on. */
export type AiPurpose = Omit<
  components["schemas"]["AiPurposeDTO"],
  "capability"
> & {
  capability: LlmCapability;
};

export interface AiBindingRequest {
  purpose_key: string;
  connection_id: string | null;
}

/**
 * What the connection test found. `verdict` is the answer; `contract` is the
 * evidence. A provider that never answered is not a verdict: it arrives as a
 * rejected promise (HTTP 400).
 */
export interface AiConnectionTestResult {
  ok: boolean;
  /** "ok" — the model delivered. "contract_failed" — it answered, but not in
   * the agreed shape. "unchecked" — nothing to probe this connection with. */
  verdict: "ok" | "contract_failed" | "unchecked";
  models: string[];
  contract: {
    checked: boolean;
    ok: boolean;
    purpose: string | null;
    attempts?: number;
    /** False means the shape was not forced on the wire — the answer rode on
     * the parser and one retry, so it can go wrong later. */
    schema_enforced: boolean;
    answer_preview?: string;
    error?: string;
    reason?: string;
    /** What the model made of the probe's reference label, field by field.
     * The verdict only says that the answer had the agreed shape; this says
     * whether the model read the picture. Present only when the answer
     * parsed. */
    reading?: {
      fields: Record<
        string,
        { expected: string; read: string | null; matches: boolean }
      >;
      matched: number;
      of: number;
    };
  };
}
