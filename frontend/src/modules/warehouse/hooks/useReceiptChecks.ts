import { useCallback, useMemo, useState, type RefObject } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { extractApiErrorCode, extractApiErrorRows } from "@/lib/errors";
import { useDocumentProfile } from "@/modules/warehouse/hooks/useDocumentProfile";
import type { ReceiptDraft } from "@/modules/warehouse/hooks/useReceiptDraft";
import {
  useRowRefusals,
  type RowValue,
} from "@/modules/warehouse/hooks/useRowRefusals";
import {
  draftProblems,
  undatedRows,
  type DraftProblem,
  type ReceiveDraftLine,
  type ReceiveSource,
} from "@/modules/warehouse/components/receive/receiveDraft";

/** Below `sm` the delivery is received one item at a time. */
export const PHONE_QUERY = "(max-width: 639px)";
const TARGET_FIELD_ID = "receive-target-warehouse";
const PARTNER_FIELD_ID = "receive-partner";
const TAX_ID_REFUSED = "DOCUMENT_PARTNER_TAX_ID_REQUIRED";

/** What a form problem is called in the catalogues. */
const PROBLEM_KEYS = {
  noLines: "receive.errors.noLines",
  noProduct: "receive.errors.noProduct",
  noQuantity: "receive.errors.noQuantity",
  heldAboveReceived: "receive.errors.heldAboveReceived",
  noWarehouse: "receive.errors.noWarehouse",
  noPartner: "receive.errors.noPartner",
} as const satisfies Record<DraftProblem | "noPartner", string>;

/** The vocabulary the helper and the sheet share, plus the partner. */
type ProblemKey = DraftProblem | "noPartner";

/** What stops the sheet, and the row whose own value is the cause. */
interface Refusal {
  problem: ProblemKey;
  lineKey?: string;
}

/** What stops the sheet, in the words of the source that was chosen. */
function problemMessage(
  t: TFunction,
  problem: ProblemKey,
  source: ReceiveSource,
): string {
  if (problem === "noPartner") {
    return source === "return"
      ? t("receive.errors.noCustomer")
      : t(PROBLEM_KEYS.noPartner);
  }
  return t(PROBLEM_KEYS[problem]);
}

/** Refusals a field shows itself, so nothing repeats them. */
const FIELD_PROBLEMS: ReadonlySet<ProblemKey> = new Set([
  "noWarehouse",
  "noPartner",
]);

function fieldProblem(
  t: TFunction,
  refusals: readonly Refusal[],
  source: ReceiveSource,
  field: "noWarehouse" | "noPartner",
): string | undefined {
  return refusals.some((refusal) => refusal.problem === field)
    ? problemMessage(t, field, source)
    : undefined;
}

/** The refusal that no field wears, for the footer or the phone panel. */
function looseProblem(
  t: TFunction,
  refusals: readonly Refusal[],
  source: ReceiveSource,
): string | null {
  const loose = refusals.find(
    (refusal) => !FIELD_PROBLEMS.has(refusal.problem),
  );
  return loose ? problemMessage(t, loose.problem, source) : null;
}

/** Focus and scroll to the refused field: on a phone it sits above the button,
 *  and an error off-screen reads as a tap that did nothing. */
function focusProblem(issue: ProblemKey | null, scan: HTMLInputElement | null) {
  const field =
    issue === "noWarehouse"
      ? document.getElementById(TARGET_FIELD_ID)
      : issue === "noPartner"
        ? document.getElementById(PARTNER_FIELD_ID)
        : issue === "noLines" || issue === "noProduct"
          ? scan
          : null;
  if (!field) return;
  field.focus();
  field.scrollIntoView?.({ behavior: "smooth", block: "center" });
}

/**
 * The post's refusal, and the way out when there is one: a missing supplier
 * tax ID names the partner, which a first-day reader cannot find.
 */
function usePostError(partnerId: string, t: TFunction) {
  const [postError, setPostErrorText] = useState<string | null>(null);
  const [taxIdRefused, setTaxIdRefused] = useState(false);
  const setPostError = useCallback(
    (message: string | null, code?: string | null) => {
      setPostErrorText(message);
      setTaxIdRefused(code === TAX_ID_REFUSED);
    },
    [],
  );
  const postErrorFix =
    taxIdRefused && partnerId
      ? {
          to: `/partners?edit=${partnerId}`,
          label: t("receive.errors.openPartner"),
        }
      : null;
  return { postError, setPostError, postErrorFix };
}

/**
 * A product picked by earliest expiry may not arrive undated: the sheet opens
 * the date fields of the rows the server names.
 */
function useUndatedRows(
  lines: ReceiveDraftLine[],
  setPostError: (message: string | null) => void,
  t: TFunction,
) {
  const [undatedKeys, setUndatedKeys] = useState<Set<string>>(new Set());
  const clearUndated = useCallback(() => setUndatedKeys(new Set()), []);
  const onUndated = useCallback(
    (error: unknown) => {
      if (extractApiErrorCode(error) !== "RECEIPT_EXPIRY_REQUIRED")
        return false;
      const rows = undatedRows(extractApiErrorRows(error, "lines"), lines);
      if (rows.length === 0) return false;
      setUndatedKeys(new Set(rows.map((row) => row.key)));
      setPostError(
        t("receive.errors.needsExpiry", {
          products: rows.map((row) => row.name).join(", "),
        }),
      );
      return true;
    },
    [lines, setPostError, t],
  );
  return useMemo(
    () => ({ keys: undatedKeys, clear: clearUndated, onUndated }),
    [undatedKeys, clearUndated, onUndated],
  );
}

/**
 * Refusals the sheet answers on its rows: the undated ones, and those of a
 * typed value, whose field wears the sentence. A phone shows no such fields.
 */
function useRowAnswers(
  lines: ReceiveDraftLine[],
  setPostError: (message: string | null) => void,
  showPrices: boolean,
) {
  const { t } = useTranslation("warehouse");
  const { data: profile } = useDocumentProfile();
  const showTax = (profile?.tax_handling ?? "NONE") !== "NONE";
  const isPhone = useMediaQuery(PHONE_QUERY);
  const shows = useCallback(
    (value: RowValue) => {
      if (isPhone) return false;
      if (value === "unitPrice") return showPrices;
      if (value === "taxRate") return showPrices && showTax;
      return true;
    },
    [isPhone, showPrices, showTax],
  );
  const undated = useUndatedRows(lines, setPostError, t);
  const values = useRowRefusals(lines, shows);
  return useMemo(
    () => ({
      marks: { undatedKeys: undated.keys, refusals: values.rows },
      onRefused: (error: unknown) =>
        undated.onUndated(error) || values.onRefused(error),
      clear: () => {
        undated.clear();
        values.clear();
      },
    }),
    [undated, values],
  );
}

/** What stops the sheet, before it is sent and in the server's answer. */
export function useReceiptChecks(
  draft: ReceiptDraft,
  focus: {
    scanRef: RefObject<HTMLInputElement>;
    setFocusLineKey: (key: string) => void;
  },
) {
  const { t } = useTranslation("warehouse");
  const { lines, source, partnerId, partnersEnabled, targetLocationId } = draft;
  // Checked once the reader asks to post, then follows the sheet, so fixing a
  // problem clears its refusal without a second press.
  const [attempted, setAttempted] = useState(false);
  const { postError, setPostError, postErrorFix } = usePostError(partnerId, t);
  const answers = useRowAnswers(lines, setPostError, draft.prices.shown);

  const problemsNow = useCallback((): Refusal[] => {
    const refusals: Refusal[] = [];
    // An internal receipt names nobody outside the company.
    if (source !== "internal" && partnersEnabled && !partnerId) {
      refusals.push({ problem: "noPartner" });
    }
    refusals.push(...draftProblems(lines, targetLocationId));
    return refusals;
  }, [lines, partnerId, partnersEnabled, source, targetLocationId]);

  // All missing fields show at once, so fixing one does not hide the next
  // behind another press.
  const refusals = useMemo(
    () => (attempted ? problemsNow() : []),
    [attempted, problemsNow],
  );

  /** Whether the sheet may be sent. If not, it says why and goes there; if so,
   *  the previous press's refusal is cleared. */
  const pass = () => {
    const found = problemsNow();
    if (found.length === 0) {
      setPostError(null);
      setAttempted(false);
      answers.clear();
      return true;
    }
    setAttempted(true);
    // A row's own count takes the focus; anything else points at its field.
    const first = found[0];
    if (first.lineKey) focus.setFocusLineKey(first.lineKey);
    else focusProblem(first.problem, focus.scanRef.current);
    return false;
  };

  return {
    pass,
    /** Take a refusal the rows answer themselves; false if the sheet has to. */
    onRefused: answers.onRefused,
    report: setPostError,
    marks: answers.marks,
    postError,
    postErrorFix,
    problems: {
      warehouse: fieldProblem(t, refusals, source, "noWarehouse"),
      partner: fieldProblem(t, refusals, source, "noPartner"),
      loose: looseProblem(t, refusals, source),
    },
  };
}

export type ReceiptChecks = ReturnType<typeof useReceiptChecks>;
