import { useTranslation } from "react-i18next";
import { PhoneListRow } from "@/module-sdk";
import { momentLines } from "@/modules/shared/lib/momentLines";
import { DocumentStatusBadge } from "@/modules/warehouse/components/DocumentStatusBadge";
import type { HistoryRowProps } from "@/modules/warehouse/components/HistoryRow";
import { toDocumentView } from "@/modules/warehouse/hooks/useDocumentContributions";
import {
  describeHistoryEntry,
  historyMoment,
} from "@/modules/warehouse/historyEntry";
import { documentTitle } from "@/modules/warehouse/lib/documentTitle";
import { listsDocumentValue } from "@/modules/warehouse/types";
import { formatMoney } from "@/utils/formatters";

/**
 * An entry of History in a phone's list; a tap opens its document. The sentence
 * says the kind of document, so the row does not repeat it.
 */
export function HistoryPhoneRow({
  doc,
  tracksValue,
  columns = [],
}: HistoryRowProps) {
  const { t, i18n } = useTranslation("warehouse");
  const lang = i18n.language?.substring(0, 2) ?? "en";
  const { sentence, detail } = describeHistoryEntry(doc, t);
  const { completed, moment, who } = historyMoment(doc);
  const view = toDocumentView(doc);
  const filled = columns.filter((column) => column.hasValue?.(view) ?? true);

  return (
    <PhoneListRow
      title={sentence}
      to={`/warehouse/documents/${doc.id}`}
      // Always given, even when empty, so the sentence has the row's whole
      // width and the amount stands beside the quiet lines.
      badges={completed ? <></> : <DocumentStatusBadge status={doc.status} />}
      value={
        listsDocumentValue(doc.type, tracksValue) && doc.total_gross
          ? formatMoney(doc.total_gross, doc.currency, lang)
          : undefined
      }
      footer={
        filled.length > 0 && (
          <p className="flex flex-wrap gap-x-3 text-xs text-on-muted">
            {filled.map((column) => (
              <span
                key={`${column.moduleName}:${column.key}`}
                className="min-w-0 break-words"
              >
                {t(column.label)}: {column.render(view)}
              </span>
            ))}
          </p>
        )
      }
    >
      <div className="text-xs text-on-muted">
        {detail && <p className="break-words text-on-secondary">{detail}</p>}
        <p className="break-words tabular-nums">
          {[
            documentTitle(t, doc),
            ...momentLines(t, moment, doc.document_date, completed),
            who,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
    </PhoneListRow>
  );
}
