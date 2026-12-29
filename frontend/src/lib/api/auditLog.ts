import { api } from "./client";
import type { components } from "@/types/api-generated";
import type { AuditLogListResponse } from "@/types/core";
import { dayRangeInstants } from "@/utils/zonedDay";

/**
 * Whether a row was written by an API key or by a person. 'human' is every
 * entry with no key recorded, which includes the rows from before the journal
 * recorded keys.
 */
export type AuditActorFilter = "human" | "api_key";

export interface AuditLogFilters {
  target_type?: string;
  target_id?: string;
  user_id?: string;
  actor?: AuditActorFilter;
  /** First and last day of the range ("yyyy-MM-dd"), both included. */
  since?: string;
  until?: string;
  limit?: number;
  /** Where the previous page ended: its `next_cursor`. */
  cursor?: string;
}

/** One person the journal can name, as its filter offers them. */
export type AuditLogMember = components["schemas"]["AuditLogMember"];

export const auditLogApi = {
  list: async (
    filters: AuditLogFilters = {},
  ): Promise<AuditLogListResponse> => {
    const params: Record<string, unknown> = {};
    if (filters.target_type) params.target_type = filters.target_type;
    if (filters.target_id) params.target_id = filters.target_id;
    if (filters.user_id) params.user_id = filters.user_id;
    if (filters.actor) params.actor = filters.actor;
    const { since, until } = dayRangeInstants(filters);
    if (since) params.since = since;
    if (until) params.until = until;
    if (filters.limit !== undefined) params.limit = filters.limit;
    if (filters.cursor) params.cursor = filters.cursor;
    const response = await api.get<AuditLogListResponse>("/audit-log", {
      params,
    });
    return response.data;
  },

  /**
   * The kinds of thing this organization's log records, read from the log, so
   * the filter offers no choice that matches nothing.
   */
  targetTypes: async (): Promise<string[]> => {
    const response = await api.get<string[]>("/audit-log/target-types");
    return response.data;
  },

  /**
   * The people a journal row can name, for the screen's member filter. It
   * needs only the right to read the journal, not the organization read that a
   * team list asks for.
   */
  members: async (): Promise<AuditLogMember[]> => {
    const response = await api.get<AuditLogMember[]>("/audit-log/members");
    return response.data;
  },
};
