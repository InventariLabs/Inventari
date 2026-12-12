import { api } from "@/module-sdk";

export const MODULE = "cured_meats";

/** What this module keeps on a recipe (the server writes it as strings). */
export interface RecipeSettings {
  base_template_id: string;
  salt_g_per_kg: string;
}

/** One line of a batch's log: production's events and the cook's readings. */
export interface LogEntry {
  event: string;
  at?: string;
  qty?: string;
  came_out?: string;
  temperature_c?: string;
  note?: string | null;
}

/** The module's own fields on a record, `meta_data[MODULE]`; empty when none. */
export function ownFields(
  metaData: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const own = metaData?.[MODULE];
  return own && typeof own === "object" ? (own as Record<string, unknown>) : {};
}

export async function saveSettings(
  recipeId: string,
  settings: RecipeSettings,
): Promise<void> {
  await api.put(`/cured-meats/recipes/${recipeId}`, settings);
}

export async function readLog(batchId: string): Promise<LogEntry[]> {
  const response = await api.get<{ log: LogEntry[] }>(
    `/cured-meats/batches/${batchId}`,
  );
  return response.data.log;
}

export async function addReading(
  batchId: string,
  temperatureC: string,
  note: string,
): Promise<LogEntry[]> {
  const response = await api.post<{ log: LogEntry[] }>(
    `/cured-meats/batches/${batchId}/readings`,
    { temperature_c: temperatureC, note: note.trim() || null },
  );
  return response.data.log;
}
