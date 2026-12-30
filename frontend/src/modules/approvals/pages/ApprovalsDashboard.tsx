import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { ListControlBar } from "@/components/ui/ListControlBar";
import Pagination from "@/components/ui/Pagination";
import { QueryError } from "@/components/ui/QueryResult";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { OPEN_APPROVAL_STATES } from "@/modules/approvals/approvalStates";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import { QueueEmptyState } from "@/modules/approvals/components/queue/QueueEmptyState";
import { RequestDetail } from "@/modules/approvals/components/queue/RequestDetail";
import { RequestList } from "@/modules/approvals/components/queue/RequestList";
import { requestNumber } from "@/modules/approvals/components/queue/queueModel";
import {
  mayDecide,
  useCanDecideApprovals,
} from "@/modules/approvals/hooks/useApprovalPermissions";
import { useOpenRequest } from "@/modules/approvals/hooks/useOpenRequest";
import { useQueue } from "@/modules/approvals/hooks/useQueue";
import { useMediaQuery, useQueuedSearchParams } from "@/module-sdk";

// A decision queue opens on open states; cancelled ones (e.g. a deleted
// document) belong under an explicit tab.
const OPEN_STATES = OPEN_APPROVAL_STATES;

const STATUS_TABS: { value: string; key: string }[] = [
  { value: OPEN_STATES, key: "dashboard.tabs.waiting" },
  { value: "APPROVED", key: "dashboard.tabs.approved" },
  { value: "REJECTED", key: "dashboard.tabs.rejected" },
  { value: "CANCELLED", key: "dashboard.tabs.cancelled" },
  { value: "", key: "dashboard.tabs.all" },
];

const PAGE_SIZE = 20;

/** Below `lg` there is no room for the request beside the list. */
const ONE_PANE_QUERY = "(max-width: 1023px)";

/** The tab the address names, and the choice of another. */
function useStatusTab() {
  // Read from the address on every render (links change it without remounting); an
  // unknown value must not select nothing.
  const [searchParams, writeParams] = useQueuedSearchParams();
  const requested = searchParams.get("status");
  const status = STATUS_TABS.some((tab) => tab.value === requested)
    ? (requested as string)
    : OPEN_STATES;
  const selectStatus = (value: string) =>
    writeParams((next) => {
      next.delete("request");
      if (value === OPEN_STATES) next.delete("status");
      else next.set("status", value);
    });
  return [status, selectStatus] as const;
}

/** The page's title: the open request's number where it has the whole screen. */
function useQueueHeader(
  alone: boolean,
  selected: ApprovalRequest | undefined,
  counts: { mine: number; others: number } | null,
) {
  const { t } = useTranslation("approvals");
  const { setHeader } = useModulePageHeader();
  const detailTitle =
    alone && selected ? requestNumber(t, selected) : undefined;
  const subtitle = counts
    ? [
        counts.mine > 0 && t("queue.summaryMine", { count: counts.mine }),
        counts.others > 0 && t("queue.summaryOthers", { count: counts.others }),
      ]
        .filter(Boolean)
        .join(" · ")
    : t("approvals:dashboard.subtitle");
  useEffect(() => {
    setHeader(
      detailTitle
        ? { title: detailTitle, backTo: "/approvals" }
        : { title: t("approvals:dashboard.title"), subtitle },
    );
  }, [t, setHeader, detailTitle, subtitle]);
}

/** A request named by the address, before it is read or when it cannot be. */
function RequestPending({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const { t } = useTranslation("approvals");
  if (error) return <QueryError error={error} onRetry={retry} />;
  return (
    <p className="py-12 text-center text-on-muted">
      {t("common:messages.loading")}
    </p>
  );
}

export default function ApprovalsDashboard() {
  const { t } = useTranslation("approvals");
  const onePane = useMediaQuery(ONE_PANE_QUERY);
  const [statusFilter, selectStatus] = useStatusTab();
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);

  // Reset pagination whenever the status tab or the search text changes.
  useEffect(() => {
    setOffset(0);
  }, [statusFilter, search]);

  const canDecide = useCanDecideApprovals();
  const term = search.trim();
  const queue = useQueue({
    status: statusFilter,
    search: term || undefined,
    offset,
    limit: PAGE_SIZE,
  });
  const { waitingTab, requests, isError } = queue;
  const mine = requests.filter((r) => mayDecide(r, canDecide));
  const ordered = waitingTab
    ? [...mine, ...requests.filter((r) => !mayDecide(r, canDecide))]
    : requests;
  const open = useOpenRequest(ordered, onePane);
  const { selected } = open;
  const alone = onePane && !!open.picked;
  useQueueHeader(
    alone,
    selected,
    waitingTab && !term && !isError && requests.length > 0
      ? { mine: mine.length, others: requests.length - mine.length }
      : null,
  );

  const detail = selected && (
    <RequestDetail
      request={selected}
      alone={alone}
      readError={open.readError}
      onRetry={open.retryRead}
      onDecided={open.afterDecision}
    />
  );

  if (alone) {
    return (
      detail || <RequestPending error={open.readError} retry={open.retryRead} />
    );
  }

  return (
    <div className="space-y-4 md:space-y-6">
      <ListControlBar
        search={{
          value: search,
          onChange: (value) => {
            setSearch(value);
            if (open.picked) open.drop();
          },
          placeholder: t("dashboard.searchPlaceholder"),
          maxLength: 100,
        }}
        primaryTabs={{
          value: statusFilter,
          onChange: (value) => selectStatus(value as string),
          options: STATUS_TABS.map((tab) => ({
            value: tab.value,
            label: t(tab.key),
          })),
        }}
      />

      {queue.isLoading ? (
        <div className="flex items-center justify-center py-12">
          <p className="text-on-muted">{t("common:messages.loading")}</p>
        </div>
      ) : isError ? (
        /* A failed load must not read as "nothing to approve". */
        <QueryError error={queue.error} onRetry={queue.refetch} />
      ) : requests.length === 0 && !selected ? (
        <QueueEmptyState
          canDecide={canDecide}
          search={term}
          statusFilter={statusFilter}
        />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,27.5rem)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-3">
            <RequestList
              requests={ordered}
              grouped={waitingTab}
              selectedId={selected?.id ?? null}
              onSelect={open.select}
            />
            {!waitingTab && (
              <Pagination
                skip={offset}
                limit={PAGE_SIZE}
                total={queue.total}
                onPrev={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                onNext={() => setOffset(offset + PAGE_SIZE)}
              />
            )}
          </div>
          {!onePane && detail && (
            <div className="min-w-0 lg:sticky lg:top-2">{detail}</div>
          )}
        </div>
      )}
    </div>
  );
}
