import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ClipboardList, Plus } from "lucide-react";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState";
import { QueryResult } from "@/components/ui/QueryResult";
import { useHasPermission } from "@/hooks/useHasPermission";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { PageActions, Pagination } from "@/module-sdk";
import { RequestList } from "@/modules/warehouse/components/requests/RequestList";
import { RequestSheet } from "@/modules/warehouse/components/requests/RequestSheet";
import {
  REQUESTS_PAGE_SIZE,
  useMyRequests,
} from "@/modules/warehouse/hooks/useRequests";

/** What the reader asked the warehouse for, and where each request stands. */
export default function RequestsPage() {
  const { t } = useTranslation("warehouse");
  const { setHeader } = useModulePageHeader();
  const [asking, setAsking] = useState(false);
  const [offset, setOffset] = useState(0);
  const query = useMyRequests(offset);
  const mayAsk = useHasPermission("warehouse:request");
  const ask = useCallback(() => setAsking(true), []);

  useEffect(() => {
    setHeader({
      title: t("requests.title"),
      subtitle: t("requests.subtitle"),
      actions: mayAsk && (
        <PageActions
          actions={[
            {
              id: "ask",
              label: t("requests.ask"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: ask,
            },
          ]}
        />
      ),
    });
  }, [setHeader, t, ask, mayAsk]);

  return (
    <div className="space-y-4 md:space-y-6">
      <QueryResult query={query}>
        {(page) =>
          page.total === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title={t("requests.empty")}
              description={t("requests.emptyHint")}
              primaryAction={
                mayAsk && (
                  <EmptyStateAction
                    label={t("requests.ask")}
                    leftIcon={Plus}
                    variant="outline"
                    onClick={ask}
                  />
                )
              }
            />
          ) : (
            <>
              <RequestList requests={page.items} />
              {page.total > REQUESTS_PAGE_SIZE && (
                <Pagination
                  skip={offset}
                  limit={REQUESTS_PAGE_SIZE}
                  total={page.total}
                  onPrev={() =>
                    setOffset(Math.max(0, offset - REQUESTS_PAGE_SIZE))
                  }
                  onNext={() => setOffset(offset + REQUESTS_PAGE_SIZE)}
                />
              )}
            </>
          )
        }
      </QueryResult>
      {asking && (
        <RequestSheet
          onClose={() => {
            setAsking(false);
            setOffset(0);
          }}
        />
      )}
    </div>
  );
}
