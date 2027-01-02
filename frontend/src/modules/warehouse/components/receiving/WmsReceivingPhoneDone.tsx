import { useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LoadingSpinner from "@/components/LoadingSpinner";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { extractApiError } from "@/lib/errors";
import { formatQuantityLocalized, unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityValue } from "@/utils/formatters";
import type { WmsReceiveLine } from "@/modules/warehouse/api/documents_receiving";
import { PostedActionResult } from "@/modules/warehouse/components/actions/PostedActionResult";
import RefusalDocuments from "@/modules/warehouse/components/RefusalDocuments";
import { isRaisedTypedCount } from "@/modules/warehouse/lineStatus";
import { useCompleteDocument } from "@/modules/warehouse/hooks/useDocuments";
import { documentTitle } from "@/modules/warehouse/lib/documentTitle";
import { refusalDocuments } from "@/modules/warehouse/lib/refusalDocuments";
import type { WarehouseDocument } from "@/modules/warehouse/types";

// The saved answers after which the server opens a backorder for a line that
// has no order behind it (BACKORDER_CODES in the backend).
const BACKORDER_CODES: ReadonlySet<string> = new Set([
  "SHORTAGE",
  "DAMAGE",
  "QUALITY_HOLD",
]);

interface Props {
  documentId: string;
  lines: WmsReceiveLine[];
  onClose: () => void;
  /** Called as the completion is sent. */
  onPosted: () => void;
}

function ReceivedLineBreakdown({ lines }: { lines: WmsReceiveLine[] }) {
  const { t } = useTranslation("warehouse");
  return (
    <ul className="space-y-1">
      {lines.map((ln) => {
        const missing =
          Number(ln.expected_quantity) - Number(ln.received_quantity);
        const raised = isRaisedTypedCount(
          ln,
          ln.received_quantity,
          ln.expected_quantity,
        );
        const unit = unitLabel(t, ln.uom_symbol);
        const received = formatQuantityValue(ln.received_quantity);
        const expected = formatQuantityValue(ln.expected_quantity);
        const amount = raised
          ? [received, unit].filter(Boolean).join(" ")
          : `${received}/${expected}${unit ? ` ${unit}` : ""}`;
        return (
          <li
            key={ln.id}
            className="flex flex-wrap items-baseline justify-between gap-x-3"
          >
            <span className="min-w-0 font-medium text-on [overflow-wrap:anywhere]">
              {ln.product_name ?? "—"}
            </span>
            <span className="shrink-0 text-on-secondary">
              {amount}
              {missing > 0 && (
                <>
                  {" · "}
                  {t("receiving.phone.shortOfExpected", {
                    quantity: formatQuantityLocalized(
                      t,
                      missing,
                      ln.uom_symbol,
                    ),
                  })}
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The end of a delivery received on a phone. The goods go into stock as soon as
 * the last item is confirmed: the worker pressed "finish", and a second summary
 * would be one tap too many on the floor. Then come the document the office
 * got, the next task, and Undo, which writes the reversing correction.
 */
export default function WmsReceivingPhoneDone({
  documentId,
  lines,
  onClose,
  onPosted,
}: Props) {
  const { t } = useTranslation(["warehouse", "common"]);
  const navigate = useNavigate();
  const complete = useCompleteDocument();
  // Once per screen: a second mount in StrictMode must not post twice.
  const asked = useRef(false);
  const post = complete.mutate;
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    post({ id: documentId });
    onPosted();
  }, [post, documentId, onPosted]);

  const received = lines.filter((ln) => ln.received_quantity > 0).length;
  const missingLines = lines.filter(
    (ln) => ln.received_quantity < ln.expected_quantity,
  );
  const missing = missingLines.length > 0;
  // What the missing goods become depends on what the server did with each
  // line: an order still owes its lines, a receipt without one gets a backorder
  // only for a line whose saved answer asks for it (Shortage, Damaged, Quality
  // hold), and the rest ("Not coming") is closed. When the lines ended
  // differently, none of those sentences is true of all of them.
  const completeCount = lines.filter(
    (ln) => ln.received_quantity >= ln.expected_quantity,
  ).length;
  const missingDetails = (posted: WarehouseDocument) => {
    const total = lines.length;
    const codeOf = new Map(
      posted.lines.map((ln) => [ln.id, ln.discrepancy_code]),
    );
    const outcomes = new Set(
      missingLines.map((ln) => {
        if (ln.from_order) return "order";
        const code = codeOf.get(ln.document_line_id);
        return posted.generated_backorder_id &&
          code &&
          BACKORDER_CODES.has(code)
          ? "backorder"
          : "closed";
      }),
    );
    const backorder = posted.generated_backorder_id ? (
      <Link
        to={`/warehouse/documents/${posted.generated_backorder_id}`}
        className="font-semibold text-on-primary hover:underline"
      >
        {documentTitle(t, {
          number: posted.generated_backorder_number ?? "",
          type: posted.type,
        })}
      </Link>
    ) : null;
    let conclusion;
    if (outcomes.has("closed") && outcomes.size > 1) {
      conclusion = t("receiving.phone.doneMissingMixed");
    } else if (outcomes.size > 1) {
      conclusion = (
        <>
          {t("receiving.phone.doneMissingTwoPlaces")} {backorder}.
        </>
      );
    } else if (outcomes.has("order")) {
      conclusion = t("receiving.phone.doneMissing");
    } else if (outcomes.has("backorder")) {
      conclusion = (
        <>
          {t("receiving.phone.doneMissingBackorder")} {backorder}.
        </>
      );
    } else {
      conclusion = t("receiving.phone.doneMissingClosed");
    }
    return (
      <div className="space-y-2">
        <p>
          {t("receiving.phone.receivedInFull", {
            complete: completeCount,
            total,
          })}
        </p>
        <ReceivedLineBreakdown lines={lines} />
        <p>{conclusion}</p>
      </div>
    );
  };

  return (
    <Sheet
      open
      onClose={onClose}
      zIndex="modal"
      maxWidth="md"
      fullBleedOnMobile
      aria-label={t("receiving.title")}
    >
      <SheetHeader title={t("receiving.title")} onClose={onClose} />
      <SheetBody className="p-4">
        {complete.data ? (
          <PostedActionResult
            document={complete.data}
            action="receive"
            lineCount={received}
            details={missing ? missingDetails(complete.data) : undefined}
            // The sheet lies over the document it names, so following the
            // number only closes the sheet.
            onDocumentLinkClick={onClose}
            onAnother={() => navigate("/warehouse/receive")}
          />
        ) : complete.isError ? (
          <div className="space-y-3">
            <p
              role="alert"
              className="whitespace-pre-line text-sm text-on-danger"
            >
              {extractApiError(complete.error, t("errors.completeFailed"))}
            </p>
            <RefusalDocuments
              documents={refusalDocuments(complete.error)}
              onOpen={(path) => {
                onClose();
                navigate(path);
              }}
            />
            <Button onClick={() => post({ id: documentId })}>
              {t("receiving.error.retry")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 py-10">
            <LoadingSpinner />
            <p className="text-sm text-on-secondary">
              {received > 0
                ? t("receiving.phone.posting")
                : t("receiving.phone.closing")}
            </p>
          </div>
        )}
      </SheetBody>
    </Sheet>
  );
}
