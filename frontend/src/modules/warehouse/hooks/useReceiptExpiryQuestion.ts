import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  extractApiError,
  extractApiErrorCode,
  extractApiErrorRows,
} from "@/lib/errors";
import { lotDateConflictsFrom } from "@/modules/shared/lib/lotDateConflicts";
import type {
  DocumentCompletePayload,
  DocumentTrackingPayload,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/** The lot and expiry the worker read off a pack for one line. */
interface ExpiryAnswer {
  batchNumber: string;
  expiryDate: string;
  /** The date turned down, when the lot was on record with another one. */
  rejectedExpiryDate?: string;
}

/** One line the refusal named. */
interface AskedLine {
  lineId: string;
  product: string;
  /** Set when the line's lot is on record with another date than it states. */
  conflict?: { lotName: string; known: string; stated: string };
}

/** A completion resends its payload, a one-step posting only the lot and
 * expiry.
 */
type ExpiryMode = "complete" | "post";

interface Question {
  mode: ExpiryMode;
  payload: DocumentCompletePayload;
  remaining: AskedLine[];
  answers: Record<string, ExpiryAnswer>;
  /** The last answer's resend is on its way. */
  sending?: boolean;
  /** Why it was not saved, when the refusal asks nothing new. */
  error?: string;
}

/** One line at a time; the line id makes the sheet start blank for each, so the
 * same product twice is two packs to read. */
export interface ReceiptExpiryPrompt {
  prompt: AskedLine;
  isLoading: boolean;
  serverError: string | null;
  onConfirm: (batchNumber: string, expiryDate: string) => void;
  /** The answer to which of a lot's two dates is right. */
  onChoose: (chosen: string, rejected: string) => void;
  onClose: () => void;
}

interface CompletionCall {
  id: string;
  data?: DocumentCompletePayload;
}

interface PostingCall {
  id: string;
  data?: DocumentTrackingPayload;
}

interface UseReceiptExpiryQuestionOptions {
  doc: WarehouseDocument | undefined;
  docId: string | undefined;
  /** The two mutations that can be refused this way. */
  complete: (
    call: CompletionCall,
    opts: {
      onSuccess?: (data?: WarehouseDocument) => void;
      onError?: (err: unknown) => void;
    },
  ) => void;
  postNow: (
    call: PostingCall,
    opts: {
      onSuccess?: (data?: WarehouseDocument) => void;
      onError?: (err: unknown) => void;
    },
  ) => void;
  onCompleted: (data?: WarehouseDocument) => void;
  onPosted: (data?: WarehouseDocument) => void;
  /** Raises the other question a completion can stop on, if the refusal asks
   * it; false otherwise. */
  askAnotherQuestion: (
    err: unknown,
    payload: DocumentCompletePayload,
  ) => boolean;
  /** Says a first completion's refusal that asks nothing. */
  onCompletionRefused: (err: unknown) => void;
}

/** An answer as the two doors send it. */
function trackingOf(answer: ExpiryAnswer) {
  return {
    expiry_date: answer.expiryDate,
    ...(answer.batchNumber ? { batch_number: answer.batchNumber } : {}),
    ...(answer.rejectedExpiryDate
      ? { rejected_expiry_date: answer.rejectedExpiryDate }
      : {}),
  };
}

/**
 * A completion's retry payload with the read lots and expiries. One that named
 * no lines (a session's close) keeps every line's quantity, or unnamed lines
 * would book as delivered in full. Dates land only on lines the server named.
 */
function linesWithDates(
  doc: WarehouseDocument | undefined,
  payload: DocumentCompletePayload,
  answers: Record<string, ExpiryAnswer>,
): DocumentCompletePayload["lines"] {
  const base: NonNullable<DocumentCompletePayload["lines"]> =
    payload.lines && payload.lines.length > 0
      ? payload.lines.map((line) => ({ ...line }))
      : (doc?.lines ?? []).map((line) => ({
          line_id: line.id,
          done_quantity: Number(line.done_quantity ?? 0),
          ...(Number(line.held_quantity ?? 0) > 0
            ? { held_quantity: Number(line.held_quantity) }
            : {}),
          ...(line.discrepancy_code
            ? {
                discrepancy_code: line.discrepancy_code,
                ...(line.discrepancy_reason
                  ? { discrepancy_reason: line.discrepancy_reason }
                  : {}),
              }
            : {}),
        }));

  const dated = base.map((line) => {
    const answer = answers[line.line_id];
    if (!answer) return line;
    return { ...line, ...trackingOf(answer) };
  });
  // A named line the body left out keeps the document's quantity, plus a date.
  for (const [lineId, answer] of Object.entries(answers)) {
    if (dated.some((line) => line.line_id === lineId)) continue;
    const docLine = doc?.lines.find((line) => line.id === lineId);
    dated.push({
      line_id: lineId,
      done_quantity: Number(docLine?.done_quantity ?? 0),
      ...trackingOf(answer),
    });
  }
  return dated;
}

/**
 * The lines a refusal asks about: those without a date under
 * `RECEIPT_EXPIRY_REQUIRED`, or one per lot on record with another date.
 */
function askedLinesFrom(err: unknown): AskedLine[] {
  const conflicts = lotDateConflictsFrom(err);
  if (conflicts.length > 0) {
    return conflicts.map(({ lineId, product, lotName, known, stated }) => ({
      lineId,
      product,
      conflict: { lotName, known, stated },
    }));
  }
  if (extractApiErrorCode(err) !== "RECEIPT_EXPIRY_REQUIRED") return [];
  return (extractApiErrorRows(err, "lines") ?? [])
    .map((row) => ({
      lineId: String(row.line_id ?? ""),
      product: String(row.product ?? ""),
    }))
    .filter((row) => row.lineId !== "");
}

/**
 * The questions a receipt raises about its lots: the lot and expiry of an
 * undated FEFO line, or which of two dates is right. Asked one line at a time;
 * the last answer resends the door that asked, and the question stays open
 * until that is saved, as it holds what was typed.
 */
export function useReceiptExpiryQuestion({
  doc,
  docId,
  complete,
  postNow,
  onCompleted,
  onPosted,
  askAnotherQuestion,
  onCompletionRefused,
}: UseReceiptExpiryQuestionOptions) {
  const { t } = useTranslation("warehouse");
  const [question, setQuestion] = useState<Question | null>(null);

  /**
   * Open the question if *err* asks one; false otherwise. A one-step posting
   * sends only the answers, so those already given come along.
   */
  const askFromError = useCallback(
    (
      mode: ExpiryMode,
      payload: DocumentCompletePayload,
      err: unknown,
      answers: Record<string, ExpiryAnswer> = {},
    ) => {
      const remaining = askedLinesFrom(err);
      if (remaining.length === 0) return false;
      setQuestion({ mode, payload, remaining, answers });
      return true;
    },
    [],
  );

  const handleCompletionError = useCallback(
    (err: unknown, payload: DocumentCompletePayload) => {
      if (askFromError("complete", payload, err)) return;
      if (askAnotherQuestion(err, payload)) return;
      onCompletionRefused(err);
    },
    [askFromError, askAnotherQuestion, onCompletionRefused],
  );

  // Closing while the answer is being saved would leave a refusal nowhere to
  // be said.
  const dismiss = useCallback(
    () => setQuestion((open) => (open?.sending ? open : null)),
    [],
  );

  const keepOpen = useCallback(
    (error: string) =>
      setQuestion((open) => open && { ...open, sending: false, error }),
    [],
  );

  const answer = useCallback(
    (given: ExpiryAnswer) => {
      if (!question || question.sending || !docId) return;
      const [current, ...remaining] = question.remaining;
      if (!current) return;
      const answers = { ...question.answers, [current.lineId]: given };
      // More lines to ask about; the last answer resends with every date.
      if (remaining.length > 0) {
        setQuestion({ ...question, remaining, answers });
        return;
      }
      setQuestion({ ...question, sending: true, error: undefined });
      if (question.mode === "post") {
        postNow(
          {
            id: docId,
            data: {
              lines: Object.entries(answers).map(([lineId, value]) => ({
                line_id: lineId,
                ...trackingOf(value),
              })),
            },
          },
          {
            onSuccess: (data) => {
              setQuestion(null);
              onPosted(data);
            },
            onError: (err) => {
              if (askFromError("post", {}, err, answers)) return;
              keepOpen(extractApiError(err, t("errors.postNowFailed")));
            },
          },
        );
        return;
      }
      const datedPayload = {
        ...question.payload,
        lines: linesWithDates(doc, question.payload, answers),
      };
      complete(
        { id: docId, data: datedPayload },
        {
          onSuccess: (data) => {
            setQuestion(null);
            onCompleted(data);
          },
          onError: (err) => {
            if (askFromError("complete", datedPayload, err)) return;
            // The other question takes the dates over in its payload.
            if (askAnotherQuestion(err, datedPayload)) {
              setQuestion(null);
              return;
            }
            keepOpen(extractApiError(err, t("errors.completeFailed")));
          },
        },
      );
    },
    [
      question,
      docId,
      doc,
      complete,
      postNow,
      onCompleted,
      onPosted,
      askFromError,
      askAnotherQuestion,
      keepOpen,
      t,
    ],
  );

  const current = question?.remaining[0];
  const prompt: ReceiptExpiryPrompt | null = current
    ? {
        prompt: current,
        isLoading: question.sending ?? false,
        serverError: question.error ?? null,
        onConfirm: (batchNumber, expiryDate) =>
          answer({ batchNumber, expiryDate }),
        onChoose: (chosen, rejected) =>
          answer({
            batchNumber: current.conflict?.lotName ?? "",
            expiryDate: chosen,
            rejectedExpiryDate: rejected,
          }),
        onClose: dismiss,
      }
    : null;

  return { askFromError, handleCompletionError, dismiss, prompt };
}
