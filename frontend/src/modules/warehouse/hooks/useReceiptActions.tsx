import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import type { DocumentMetaData } from "@/lib/moduleRegistry";
import { extractApiError, extractApiErrorCode } from "@/lib/errors";
import LotDateQuestion from "@/modules/shared/components/LotDateQuestion";
import {
  lotDateConflictsFrom,
  type LotDateConflict,
} from "@/modules/shared/lib/lotDateConflicts";
import {
  useCreateDocument,
  usePostNewDocument,
} from "@/modules/warehouse/hooks/useDocuments";
import {
  PHONE_QUERY,
  type ReceiptChecks,
} from "@/modules/warehouse/hooks/useReceiptChecks";
import type { ReceiptDraft } from "@/modules/warehouse/hooks/useReceiptDraft";
import { useSurplusQuestion } from "@/modules/warehouse/components/SurplusQuestion";
import {
  toDocumentCreate,
  withChosenDates,
  type ChosenLotDate,
  type ReceiveDraftLine,
} from "@/modules/warehouse/components/receive/receiveDraft";
import type { PhoneDoor } from "@/modules/warehouse/components/receive/ReceivePhoneStart";
import { sendOnePress, type Press } from "@/modules/warehouse/lib/sendOnePress";
import type {
  DocumentCreate,
  WarehouseDocument,
} from "@/modules/warehouse/types";

/** What the server answers when a surplus needs the reader's yes. */
const SURPLUS_ASKED = "SURPLUS_NEEDS_CONFIRMATION";

/**
 * Taken as the answer comes back: posting refreshes the supplier's open orders,
 * and one received in full drops out of them.
 */
export interface PostedReceipt {
  document: WarehouseDocument;
  quantity: string | null;
  unit: string | null;
  order: { id: string; number: string } | null;
  shortCount: number;
}

/** What the sheet amounts to against its order, as the result says it. */
interface SheetSummary {
  totals: { quantity: string | null; unit: string | null };
  order: { id: string; number: string } | null;
  shortCount: number;
}

function postedReceipt(
  document: WarehouseDocument,
  { totals, order, shortCount }: SheetSummary,
): PostedReceipt {
  return {
    document,
    quantity: totals.quantity,
    unit: totals.unit,
    order: order && { id: order.id, number: order.number },
    shortCount,
  };
}

/** The receipt payload with any shelf the worker named on the phone's card. */
function withLineTargets(
  lines: ReceiveDraftLine[],
  targets: Record<string, string | null>,
): ReceiveDraftLine[] {
  return lines.map((line) =>
    line.key in targets
      ? { ...line, targetLocationId: targets[line.key] }
      : line,
  );
}

/**
 * Lots on record with another expiry date are asked about one by one; the last
 * answer puts the dates on the rows and resends.
 */
function useLotDates(setLines: Dispatch<SetStateAction<ReceiveDraftLine[]>>) {
  const [asked, setAsked] = useState<{
    conflicts: LotDateConflict[];
    dates: ChosenLotDate[];
    resend: (dates: ChosenLotDate[]) => void;
  } | null>(null);

  const ask = useCallback(
    (error: unknown, resend: (dates: ChosenLotDate[]) => void) => {
      const conflicts = lotDateConflictsFrom(error);
      if (conflicts.length === 0) return false;
      setAsked({ conflicts, dates: [], resend });
      return true;
    },
    [],
  );

  const current = asked?.conflicts[asked.dates.length];
  const choose = (chosen: string, rejected: string) => {
    if (!asked || !current) return;
    const dates = [
      ...asked.dates,
      { lineNumber: current.lineNumber, chosen, rejected },
    ];
    if (dates.length < asked.conflicts.length) {
      setAsked({ ...asked, dates });
      return;
    }
    setAsked(null);
    setLines((lines) => withChosenDates(lines, dates));
    asked.resend(dates);
  };

  const dialog = current ? (
    <LotDateQuestion
      key={current.lineId}
      product={current.product}
      lotName={current.lotName}
      known={current.known}
      stated={current.stated}
      zIndex="modal"
      onChoose={choose}
      onCancel={() => setAsked(null)}
    />
  ) : null;

  return { ask, dialog };
}

/**
 * On a phone the delivery is counted on the receiving session, which creates
 * the receipt only when the first count is confirmed; leaving before that
 * leaves none. `null` on a wider screen.
 */
function usePhoneDoor(open: () => Promise<void>): PhoneDoor | null {
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [starting, setStarting] = useState(false);

  if (!isPhone) return null;
  return {
    starting,
    onStart: () => {
      setStarting(true);
      void open().finally(() => setStarting(false));
    },
  };
}

/**
 * The ways the sheet leaves the screen: posted, saved for later, or counted on
 * a phone. All check it the same way and run a module's fields before anything
 * is sent.
 */
export function useReceiptActions({
  canWrite,
  draft,
  metaData,
  checks,
  runBeforeSubmit,
  summary,
}: {
  canWrite: boolean;
  draft: ReceiptDraft;
  /** What other modules' fields put on the document itself. */
  metaData: DocumentMetaData;
  checks: ReceiptChecks;
  runBeforeSubmit: () => Promise<void>;
  summary: SheetSummary;
}) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const postNew = usePostNewDocument();
  const createDraft = useCreateDocument();
  const [result, setResult] = useState<PostedReceipt | null>(null);
  // The server's question about a surplus past the tolerance; yes resends.
  const surplus = useSurplusQuestion();
  const lotDates = useLotDates(draft.setLines);
  // Both doors build the same receipt; a held key repeats before React re-renders.
  const submitting = useRef(false);
  // The server remembers a press's key: resent after a lost answer it returns
  // the first document, not a second receipt. A changed line gets a new key.
  const press = useRef<Press | null>(null);
  // Its own key: the server answers a seen key with the document made under it.
  const draftPress = useRef<Press | null>(null);
  // The phone's line-by-line card, open over the sheet until its first count
  // makes the receipt. Nothing is saved before that count.
  const [phoneSheet, setPhoneSheet] = useState(false);

  /** The sheet as it is sent, with the dates chosen for lots asked about. */
  const payload = (
    dates: ChosenLotDate[] = [],
    targets: Record<string, string | null> = {},
  ): DocumentCreate =>
    toDocumentCreate({
      docType: draft.docType,
      partnerId:
        draft.partnersEnabled && draft.source !== "internal"
          ? draft.partnerId
          : null,
      targetLocationId: draft.targetLocationId,
      externalReference: draft.externalReference,
      lines: withLineTargets(withChosenDates(draft.lines, dates), targets),
      includePrices: draft.prices.shown,
      metaData,
    });

  const post = async (
    confirmSurplus = false,
    dates: ChosenLotDate[] = [],
  ): Promise<void> => {
    if (!canWrite || result || submitting.current) return;
    if (!checks.pass()) return;
    submitting.current = true;
    try {
      await runBeforeSubmit();
      const data = payload(dates);
      // A surplus question wrote nothing, so the confirmed resend keeps the
      // same key.
      const document = await sendOnePress(press, data, (key) =>
        postNew.mutateAsync({ data, key, confirmSurplus }),
      );
      setResult(postedReceipt(document, summary));
    } catch (error) {
      if (extractApiErrorCode(error) === SURPLUS_ASKED) {
        surplus.ask(extractApiError(error, ""), () => post(true, dates));
        return;
      }
      const resend = (more: ChosenLotDate[]) =>
        void post(confirmSurplus, [...dates, ...more]);
      if (lotDates.ask(error, resend)) return;
      if (checks.onRefused(error)) return;
      checks.report(
        extractApiError(error, t("receive.errors.postFailed")),
        extractApiErrorCode(error),
      );
    } finally {
      submitting.current = false;
    }
  };

  // The draft's page follows the save, or on a phone its receiving session.
  const finishLater = async () => {
    if (!canWrite || submitting.current) return;
    if (!checks.pass()) return;
    submitting.current = true;
    try {
      await runBeforeSubmit();
      const data = payload();
      // Its own press: a key shared with the post would be answered with the
      // posted receipt, and the other way round.
      const saved = await sendOnePress(draftPress, data, (key) =>
        createDraft.mutateAsync({ data, key }),
      );
      toast.success(t("receive.draftSaved"));
      navigate(`/warehouse/documents/${saved.id}`);
    } catch (error) {
      if (checks.onRefused(error)) return;
      checks.report(extractApiError(error, t("receive.errors.saveFailed")));
    } finally {
      submitting.current = false;
    }
  };

  const startPhoneSheet = async () => {
    if (!canWrite || submitting.current) return;
    if (!checks.pass()) return;
    submitting.current = true;
    try {
      await runBeforeSubmit();
      setPhoneSheet(true);
    } catch (failure) {
      if (!checks.onRefused(failure)) {
        checks.report(extractApiError(failure, t("receive.errors.saveFailed")));
      }
    } finally {
      submitting.current = false;
    }
  };
  const door = usePhoneDoor(startPhoneSheet);

  return {
    result,
    clearResult: () => setResult(null),
    post,
    finishLater,
    savingDraft: createDraft.isPending,
    posting: postNew.isPending,
    phone: {
      door,
      sheetOpen: phoneSheet,
      closeSheet: () => setPhoneSheet(false),
      payload: (targets: Record<string, string | null>) => payload([], targets),
    },
    dialogs: (
      <>
        {surplus.dialog}
        {lotDates.dialog}
      </>
    ),
  };
}
