import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { documentsReceivingApi } from "../api/documents_receiving";
import { documentsPickingApi } from "../api/documents_picking";

/** The two words the direction a session runs in is called by. */
export type ScanSessionKind = "receiving" | "picking";

/** One document of a session: what discarding the session would undo on it. */
export interface ScanSessionDelivery {
  documentId: string;
  number: string | null;
  scanned: { name: string; quantity: number; unit: string | null }[];
}

/** The session's own facts — the fields the notice needs and no line. */
export interface DocumentScanSession {
  kind: ScanSessionKind;
  id: string;
  /**
   * `finished`: every line resolved, but the summary that completes the
   * document was left, so nothing is booked yet.
   */
  status: "active" | "paused" | "finished";
  started_at: string | null;
  assigned_to: string | null;
  /** The holder's name, as the server words it. */
  assigned_to_name: string | null;
  /** This document's lines answered so far, and all of them — "2 of 3 picked". */
  doneLines: number;
  totalLines: number;
  /** Every document the session covers, with what it has scanned on each. */
  deliveries: ScanSessionDelivery[];
  /** Lines put off that still wait for the summary's answer. */
  skippedLines: number;
  /**
   * No receiving line is counted: completing would book every line as a
   * shortage into a backorder.
   */
  nothingCounted: boolean;
  /** Lines under expectation, each with what completing would book as short. */
  shortLines: { name: string; missing: number; unit: string | null }[];
}

/** The lines of one document that have something counted against them. */
export function scannedOf<
  L extends { product_name?: string | null; uom_symbol?: string | null },
>(lines: L[], counted: (line: L) => number) {
  return lines
    .filter((line) => counted(line) > 0)
    .map((line) => ({
      name: line.product_name ?? "—",
      quantity: counted(line),
      unit: line.uom_symbol ?? null,
    }));
}

/** The lines of a session still under their expected quantity. */
function shortOf<
  L extends {
    product_name?: string | null;
    expected_quantity: number;
    uom_symbol?: string | null;
  },
>(lines: L[], counted: (line: L) => number) {
  return lines
    .filter((line) => counted(line) < line.expected_quantity)
    .map((line) => ({
      name: line.product_name ?? "—",
      missing: line.expected_quantity - counted(line),
      unit: line.uom_symbol ?? null,
    }));
}

/** The statuses ``start`` hands back and every operation still accepts. */
const OPEN_STATUSES = new Set(["active", "paused"]);

/** How a session ends without being cancelled, in either direction. */
const FINISHED_STATUSES = new Set(["completed", "short_pick", "short_receive"]);

/**
 * The document's open scanning session, else the latest one that finished over
 * it without completion. Both directions' server lists are read, so the type
 * rule is not copied here; the picking list shows receiving sessions too, which
 * keep their name. A finished session started before *confirmedAt* belongs to
 * an earlier version, as the server's next start treats it.
 *
 * Keyed under the document, so its invalidations refresh this.
 */
export function useDocumentScanSession(
  documentId: string,
  options?: {
    enabled?: boolean;
    confirmedAt?: string | null;
    /** For a question about to discard scans, which a cached answer may miss. */
    readAfresh?: boolean;
  },
) {
  const enabled = (options?.enabled ?? true) && Boolean(documentId);
  const confirmedAt = options?.confirmedAt ?? null;
  return useQuery({
    queryKey: queryKeys.documents.scanSession(documentId),
    queryFn: async (): Promise<DocumentScanSession | null> => {
      const [receiving, picking] = await Promise.all([
        documentsReceivingApi.listWmsReceivingSessions(documentId),
        documentsPickingApi.listWmsPickingSessions(documentId),
      ]);
      const inbound = new Set(receiving.map((s) => s.id));
      const sessions = [
        ...receiving.map((s) => {
          const lines = s.lines ?? [];
          return {
            kind: "receiving" as const,
            session: s,
            done: s.received_lines ?? 0,
            total: s.total_lines ?? 0,
            // A receiving session is one document's; its number is on the
            // picking list's row of the same session.
            deliveries: [
              {
                documentId,
                number:
                  picking.find((p) => p.id === s.id)?.documents?.[0]
                    ?.document_number ?? null,
                scanned: scannedOf(lines, (line) => line.received_quantity),
              },
            ],
            skipped: lines.filter((line) => line.status === "skipped").length,
            counted: lines.some((line) => line.received_quantity > 0),
            short: shortOf(lines, (line) => line.received_quantity),
          };
        }),
        ...picking
          .filter((s) => !inbound.has(s.id))
          .map((s) => {
            // One picking session can walk several documents: count only this
            // one's share.
            const documents = s.documents ?? [];
            const own = documents.find((d) => d.document_id === documentId);
            const lines = (s.lines ?? []).filter(
              (line) => !own || line.document_id === documentId,
            );
            const progress = own ?? s;
            return {
              kind: "picking" as const,
              session: s,
              done: progress.picked_lines ?? 0,
              total: progress.total_lines ?? 0,
              deliveries: documents.map((d) => ({
                documentId: d.document_id,
                number: d.document_number,
                scanned: scannedOf(
                  (s.lines ?? []).filter(
                    (line) => line.document_id === d.document_id,
                  ),
                  (line) => line.picked_quantity,
                ),
              })),
              skipped: lines.filter((line) => line.status === "skipped").length,
              counted: lines.some((line) => line.picked_quantity > 0),
              short: shortOf(lines, (line) => line.picked_quantity),
            };
          }),
      ].sort(
        (a, b) =>
          Date.parse(b.session.started_at ?? "") -
          Date.parse(a.session.started_at ?? ""),
      );
      const open = sessions.find((s) => OPEN_STATUSES.has(s.session.status));
      const latest = sessions[0];
      const chosen =
        open ??
        (latest && FINISHED_STATUSES.has(latest.session.status)
          ? latest
          : undefined);
      if (!chosen) return null;
      return {
        kind: chosen.kind,
        id: chosen.session.id,
        status: open
          ? (chosen.session.status as DocumentScanSession["status"])
          : "finished",
        started_at: chosen.session.started_at ?? null,
        assigned_to: chosen.session.assigned_to ?? null,
        assigned_to_name: chosen.session.assigned_to_name ?? null,
        doneLines: chosen.done,
        totalLines: chosen.total,
        deliveries: chosen.deliveries,
        skippedLines: chosen.skipped,
        nothingCounted:
          chosen.kind === "receiving" && chosen.total > 0 && !chosen.counted,
        shortLines: chosen.short,
      };
    },
    select: (session) =>
      session?.status === "finished" &&
      confirmedAt !== null &&
      Date.parse(session.started_at ?? "") < Date.parse(confirmedAt)
        ? null
        : session,
    enabled,
    ...(options?.readAfresh ? { refetchOnMount: "always" as const } : {}),
  });
}
