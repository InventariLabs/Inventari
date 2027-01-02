import { extractApiErrorDetail } from "@/lib/errors";

export interface RefusalDocument {
  id: string;
  number: string;
  type: string;
}

/** The documents a refusal names in its `detail`, or none. */
export function refusalDocuments(error: unknown): RefusalDocument[] {
  const detail = extractApiErrorDetail(error);
  if (!detail || typeof detail !== "object") return [];
  const named = (detail as { documents?: unknown }).documents;
  return Array.isArray(named) ? (named as RefusalDocument[]) : [];
}
