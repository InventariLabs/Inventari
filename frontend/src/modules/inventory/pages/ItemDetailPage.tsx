import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Archive } from "lucide-react";
import LoadingSpinner from "@/components/LoadingSpinner";
import { QueryError, StaleRecordNotice } from "@/components/ui/QueryResult";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { extractApiErrorCode, isNotFoundError } from "@/lib/errors";
import { useLocationsById, useRecordVisit } from "@/module-sdk";
import { useEffect } from "react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { formatDate } from "@/utils/helpers";
import { useArchivedItem, useItem } from "@/modules/inventory/hooks/useItems";
import ItemDetailContent from "@/modules/inventory/components/items/ItemDetailContent";

/**
 * One product at its own address, `/inventory/items/:id`, the same page whether
 * Equipment or Inventory looks at it.
 *
 * Overview and History for everyone, plus a Movements tab only where a module reads the
 * stock ledger: history lists what happened to the record, the ledger the stock moves
 * of its product.
 */
export default function ItemDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation(["items", "common"]);

  const { data: item, isLoading, isError, error, refetch } = useItem(id ?? "");
  // Two records of a product share a name: place and date or serial tell them apart in
  // "Recently visited".
  const { byId: places } = useLocationsById([item?.location_id]);
  useRecordVisit(
    "inventory",
    item && {
      id: item.id,
      name: item.name,
      detail: [
        places.get(item.location_id)?.name,
        item.expiry_date && formatDate(item.expiry_date, t),
        item.serial_number,
      ]
        .filter(Boolean)
        .join(" · "),
    },
  );
  const { setHeader } = useModulePageHeader();
  const requestFailed = isError && !isNotFoundError(error) && !item;
  const isArchived = isError && extractApiErrorCode(error) === "ITEM_ARCHIVED";
  const { data: archived } = useArchivedItem(id ?? "", isArchived);

  // A failed request keeps the page's frame (name and way back).
  useEffect(() => {
    if (!requestFailed) return;
    setHeader({
      title: t("items:detail.pageTitle"),
      backTo: "/inventory/items",
    });
    return () => setHeader({});
  }, [requestFailed, setHeader, t]);

  if (isLoading) return <LoadingSpinner />;

  // A deleted product and a failed request differ; only the second is worth retrying.
  if (requestFailed) {
    return <QueryError error={error} onRetry={() => void refetch()} />;
  }

  if (!item) {
    // An archived record answers 404 with its own code: say it is in the archive, with
    // Restore, not that it no longer exists.
    if (isArchived) {
      return (
        <RecordNotFound
          icon={Archive}
          pageTitle={t("items:detail.pageTitle")}
          title={
            archived
              ? t("items:detail.inArchiveNamed", { name: archived.name })
              : t("items:detail.inArchive")
          }
          description={t("items:detail.inArchiveDesc")}
          backTo="/inventory/items/archived"
          backLabel={t("items:detail.openArchive")}
        />
      );
    }
    return (
      <RecordNotFound
        title={t("items:detail.notFound")}
        pageTitle={t("items:detail.pageTitle")}
        backTo="/inventory/items"
        backLabel={t("items:detail.backToList")}
      />
    );
  }

  return (
    <>
      <StaleRecordNotice
        className="mb-4"
        error={error}
        onRetry={() => void refetch()}
      />
      <ItemDetailContent item={item} />
    </>
  );
}
