import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/Button";
import { QueryError, StaleRecordNotice } from "@/components/ui/QueryResult";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import {
  extractApiError,
  isNotFoundError,
  isServerRefusal,
} from "@/lib/errors";
import { BatchRecordSheet } from "@/modules/maker/components/BatchRecordSheet";
import { useBatchRecord } from "@/modules/maker/hooks/useBatches";
import { formatDate } from "@/utils/helpers";
import { ActionBar, PHONE_QUERY, useMediaQuery } from "@/module-sdk";

/**
 * The batch record of a completed run, to print on A4 or to read on a phone at
 * the bench. The print leaves out the app around the record.
 */
export default function BatchRecordPage() {
  const { t } = useTranslation("maker");
  const { orderId } = useParams<{ orderId: string }>();
  const { setHeader } = useModulePageHeader();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const { data: record, isLoading, error, refetch } = useBatchRecord(orderId);
  // What was made and on which day, as a person would name it.
  const madeAndWhen = [
    record?.output_template_name,
    record?.production_date && formatDate(record.production_date),
  ]
    .filter(Boolean)
    .join(", ");

  useEffect(() => {
    setHeader({
      title: t("record.title"),
      subtitle: madeAndWhen || undefined,
      backTo: `/maker/production/${orderId}`,
      backLabel: record?.number ?? undefined,
    });
  }, [madeAndWhen, orderId, record?.number, t, setHeader]);

  if (error && isNotFoundError(error) && !record) {
    return (
      <RecordNotFound
        title={t("detail.notFound")}
        backTo="/maker/production"
        backLabel={t("detail.back")}
      />
    );
  }
  if (error && isServerRefusal(error) && !record) {
    // No retry: the server says that a draft has no record yet, and asking
    // again cannot change that.
    return (
      <div className="space-y-4">
        <p className="text-sm text-on-secondary" role="status">
          {extractApiError(error, t("record.failed"))}
        </p>
        <Link
          to={`/maker/production/${orderId}`}
          className={buttonVariants({ variant: "outline" })}
        >
          {t("record.openBatch")}
        </Link>
      </div>
    );
  }
  if (error && !record) {
    return <QueryError error={error} onRetry={() => void refetch()} />;
  }
  if (isLoading || !record) {
    return (
      <div className="flex justify-center py-16">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-accent-600" />
      </div>
    );
  }

  return (
    <div className="space-y-4 md:space-y-6">
      <StaleRecordNotice
        className="print:hidden"
        error={error}
        onRetry={() => void refetch()}
      />
      {isPhone ? (
        <ActionBar
          next={{
            id: "print",
            label: t("record.print"),
            testId: "maker-print-batch-record",
            onClick: () => window.print(),
          }}
        />
      ) : (
        <div className="flex justify-end print:hidden">
          <Button
            leftIcon={<Printer size={16} />}
            onClick={() => window.print()}
            data-testid="maker-print-batch-record"
          >
            {t("record.print")}
          </Button>
        </div>
      )}
      <BatchRecordSheet record={record} />
    </div>
  );
}
