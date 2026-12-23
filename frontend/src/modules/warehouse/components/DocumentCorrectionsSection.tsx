import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Card } from "@/components/ui/Card";
import { DocumentStatusBadge } from "@/modules/warehouse/components/DocumentStatusBadge";
import { documentTitle } from "@/modules/warehouse/lib/documentTitle";
import {
  canCorrectDocument,
  type DocumentSummary,
} from "@/modules/warehouse/types";
import { unitLabel } from "@/lib/i18nHelpers";
import { formatQuantityLocale } from "@/utils/formatters";

interface DocumentCorrectionsSectionProps {
  corrections: DocumentSummary[];
  documentType: string;
  correctionsTitle: string;
  correctionsNoneText: string;
  /** Renders a reason code the way the rest of the module does — the form
   *  demanded this answer, the row names it. */
  formatReason: (code: string) => string;
  formatDate: (dateStr: string | null) => string;
}

function signedQuantity(
  value: number,
  uomSymbol: string | null | undefined,
  unit: (symbol: string | null | undefined, count?: number) => string,
): string {
  const amount = `${value > 0 ? "+" : ""}${formatQuantityLocale(value, 3)}`;
  const label = unit(uomSymbol, value);
  return label ? `${amount} ${label}` : amount;
}

function plainQuantity(
  value: number,
  uomSymbol: string | null | undefined,
  unit: (symbol: string | null | undefined, count?: number) => string,
): string {
  const amount = formatQuantityLocale(value, 3);
  const label = unit(uomSymbol, value);
  return label ? `${amount} ${label}` : amount;
}

export function DocumentCorrectionsSection({
  corrections,
  documentType,
  correctionsTitle,
  correctionsNoneText,
  formatReason,
  formatDate,
}: DocumentCorrectionsSectionProps) {
  const { t } = useTranslation("warehouse");
  // An adjustment's lines are already differences, and the API refuses to
  // correct one (`correction_sign`): a mistake in it is a new adjustment.
  if (!canCorrectDocument({ status: "COMPLETED", type: documentType }))
    return null;

  const unit = (symbol: string | null | undefined, count?: number) =>
    unitLabel(t, symbol, count);

  return (
    <Card className="p-4 sm:p-6 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-medium text-on">{correctionsTitle}</h2>
      </div>
      {corrections.length === 0 ? (
        <p className="text-sm text-on-secondary">{correctionsNoneText}</p>
      ) : (
        <div className="space-y-2">
          {corrections.map((c) => (
            <div
              key={c.id}
              className="rounded-lg border border-border bg-surface-raised px-3 py-2 space-y-1"
            >
              <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-x-3 gap-y-1">
                {/* The number is the only way to tell these rows apart — it
                    keeps its full width and the reason wraps under it
                    (UI_GUIDELINES §2.9), never the other way round. */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                  <Link
                    to={`/warehouse/documents/${c.id}`}
                    className="text-xs font-mono font-medium text-on-primary hover:underline shrink-0"
                  >
                    {documentTitle(t, {
                      number: c.number,
                      type: "CORRECTION",
                    })}
                  </Link>
                  <span className="text-xs text-on-secondary shrink-0">
                    {formatDate(c.created_at)}
                  </span>
                  {c.reason_code && (
                    <span className="text-xs text-on-secondary">
                      {formatReason(c.reason_code)}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {/* One status vocabulary across the module: this printed the
                      raw enum (COMPLETED) next to badges reading "Completed"
                    everywhere else. */}
                  <DocumentStatusBadge status={c.status} />
                </div>
              </div>
              {(c.lines ?? []).length > 0 && (
                <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                  {(c.lines ?? []).map((line, index) => {
                    const delta = Number(line.quantity_delta ?? line.quantity);
                    const uomSymbol = line.uom_symbol ?? line.uom?.symbol;
                    const resulting =
                      line.resulting_quantity != null
                        ? Number(line.resulting_quantity)
                        : null;
                    return (
                      <span
                        key={`${c.id}-${line.line_number}-${index}`}
                        className="text-xs text-on-secondary min-w-0 break-words"
                      >
                        {line.name ? `${line.name}: ` : ""}
                        {signedQuantity(delta, uomSymbol, unit)}
                        {resulting != null && (
                          <>
                            {" · "}
                            {t("corrections.afterCorrection", {
                              quantity: plainQuantity(
                                resulting,
                                uomSymbol,
                                unit,
                              ),
                            })}
                          </>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
