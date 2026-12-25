// Core / shared types used by multiple domains.
import type { components } from "./api-generated";

/**
 * @mirrors components["schemas"]["AuditLogDTO"]
 *
 * Checked against the generated schema by `npm run check:mirrors`. The
 * optional markers are the wire's: a field the backend may omit must not read
 * as always there.
 */
export interface AuditLogEntry {
  id: string;
  organization_id: string;
  user_id?: string | null;
  user_email?: string | null;
  action: string;
  target_type: string;
  target_id: string;
  snapshot?: Record<string, unknown> | null;
  reason?: string | null;
  meta_data?: Record<string, unknown> | null;
  created_at: string;
}

export interface AuditLogListResponse {
  items: AuditLogEntry[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
  /**
   * The journal holds more than `total`: the first page counts only as far as
   * the server's cap, and the cursor carries the flag on.
   */
  total_capped?: boolean;
  /** Hand it back as `cursor` for the page that follows; none on the last. */
  next_cursor?: string | null;
}

/**
 * What a custom field may be. Mirrors the `FieldType` literal in
 * `app/schemas/category.py`; a value not in that list is refused on save.
 */
export type FieldType =
  | "text"
  | "number"
  | "date"
  | "textarea"
  | "select"
  | "multi-select"
  | "boolean"
  | "file"
  | "money";

/**
 * What the form builder and the module seeds add to the wire's
 * `CategoryFieldDefinition`, so that a list off the wire and a list the form
 * assembled are the same type to a reader.
 */
export interface FieldDefinitionExtras {
  /** Set by the declaring module's seed — the label is platform copy,
   * resolvable in the reader's language (items:fields.<key>). */
  is_custom?: boolean;
  /** Input hint the form builder edits and the form renders; it travels
   * inside the wire's open field dicts, which do not declare it. */
  placeholder?: string | null;
  /** Translation key of a sentence shown under the field. */
  helpKey?: string;
  /** Context tags this field belongs to (e.g. ['food']). null = universal. */
  contexts?: string[] | null;
  /** For `date` fields: which relative jumps the picker offers. An expiry
   * date thinks in "in a month", a purchase date does not. */
  date_presets?: string[];
}

export type FieldDefinition = components["schemas"]["CategoryFieldDefinition"] &
  FieldDefinitionExtras;

// --- Unit of Measure ---

export type Uom = components["schemas"]["UomDTO"];

export type UomCategory = components["schemas"]["UomCategoryDTO"];

/**
 * The account, as `GET /auth/me` and every user listing answer. It carries no
 * organization id: that comes from the organization context.
 */
export type User = components["schemas"]["User"];

export interface AuthTokens {
  access_token: string;
  token_type: string;
}

export interface LoginCredentials {
  username: string;
  password: string;
}

export interface RegisterData {
  email: string;
  password: string;
  full_name?: string;
  invite_code?: string;
  preferred_language?: string;
}

/** A registration awaiting an administrator's decision (`GET /registrations`). */
export type RegistrationRequest = components["schemas"]["RegistrationRequest"];

export interface RegistrationCompleteData {
  token: string;
  password: string;
  full_name?: string;
  preferred_language?: string;
}

/**
 * The organization, as `GET /organizations/my` and the write endpoints answer.
 * The module set is not on it: the shell reads it from the modules endpoints.
 */
export type Organization = components["schemas"]["Organization"];

/**
 * Where a module sits in the store's taxonomy. Declared by the module and
 * carried by `GET /modules/available`, since not every module has a launcher
 * tile to read it from.
 */
export type ModuleCategory =
  "core" | "business" | "analytics" | "integrations" | "system" | "other";

/**
 * The section a launcher tile sits in: the same taxonomy without the catch-all,
 * which is for a module the store has never heard of.
 */
export type LauncherCategory = Exclude<ModuleCategory, "other">;

/** A profile the store offers, as `GET /profiles` answers. */
export type ProductProfile = components["schemas"]["ProductProfile"];

/** Field-by-field what a profile switch would change (the dry run's answer). */
export type ProfileSwitchDiff =
  components["schemas"]["ProfileSwitchDiffResponse"];

export type ProfileSwitchResponse =
  components["schemas"]["ProfileSwitchResponse"];

export type ProfileSwitchRequest =
  components["schemas"]["ProfileSwitchRequest"];

export type OrganizationMember = components["schemas"]["OrganizationMember"];

// Module Types

/** A module as the store lists it. */
export type ModuleInfo = components["schemas"]["ModuleInfo"];
