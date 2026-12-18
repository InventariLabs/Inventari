import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, FileText } from "lucide-react";
import { buttonVariants } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryResult } from "@/components/ui/QueryResult";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import { formatDate } from "@/utils/formatters";
import { useStorageLocationLabels } from "@/modules/shared/hooks/useStorageLocationLabels";
import { DocumentListItem } from "@/modules/warehouse/components/DocumentListItem";
import { useDocuments } from "@/modules/warehouse/hooks/useDocuments";
import type { WarehouseDocumentRow } from "@/modules/warehouse/types";

/** The most recent documents the tab shows; the list holds the rest. */
const RECENT = 10;

const nothing = () => {};

/** The tab's loaded rows, their places named by path in one read. */
function PartnerDocumentRows({
  docs,
  onOpenDetails,
}: {
  docs: WarehouseDocumentRow[];
  onOpenDetails: (id: string) => void;
}) {
  const placeName = useStorageLocationLabels(
    docs.flatMap((doc) => [doc.source_location_id, doc.target_location_id]),
  );
  return docs.map((doc) => (
    <DocumentListItem
      key={doc.id}
      doc={doc}
      placeName={placeName}
      formattedDate={formatDate(doc.scheduled_date ?? doc.created_at)}
      onOpenDetails={onOpenDetails}
      onEdit={nothing}
      onRequestAction={nothing}
      canWrite={false}
    />
  ));
}

/**
 * The partner page's Documents tab: the partner's latest warehouse
 * documents, newest first, each opening its own page, and the way to all of
 * them in the documents list, where they are filtered, sorted and acted on.
 * The rows here are read-only for that reason. The button names no number:
 * the list counts drafts, the tab's count (the partners list's) does not,
 * and two numbers for one set would read as a contradiction.
 */
export default function PartnerDocumentsTab({
  data: { partner },
}: {
  data: SlotDataMap["partner_tab"];
}) {
  const { t } = useTranslation("warehouse");
  const navigate = useNavigate();
  const query = useDocuments({
    partner_id: partner.id,
    limit: RECENT,
    sort_by: "document_date",
    sort_order: "desc",
  });
  const all = `/warehouse/all?partner_id=${partner.id}`;

  return (
    <QueryResult query={query}>
      {(page) =>
        page.items.length === 0 ? (
          <EmptyState
            icon={FileText}
            title={t("partnerTab.emptyTitle")}
            description={t("partnerTab.emptyDescription")}
          />
        ) : (
          <div className="space-y-3">
            <PartnerDocumentRows
              docs={page.items}
              onOpenDetails={(id) => navigate(`/warehouse/documents/${id}`)}
            />
            <div className="flex justify-end">
              <Link to={all} className={buttonVariants({ variant: "outline" })}>
                {t("partnerTab.showAll")}
                <ArrowRight size={16} />
              </Link>
            </div>
          </div>
        )
      }
    </QueryResult>
  );
}
