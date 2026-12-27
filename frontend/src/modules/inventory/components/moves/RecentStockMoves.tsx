/**
 * The movement ledger for one subject (place, product or batch), with the full screen's
 * rows, table and paging. It pages rather than truncates; the link out widens the
 * question.
 */
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeftRight, ArrowUpRight } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  LinkRow,
  Pagination,
  RecordFrame,
  useRecordOnPhone,
} from "@/module-sdk";
import LoadingSpinner from "@/components/LoadingSpinner";
import { InlineQueryError, QueryFailure } from "@/components/ui/QueryResult";
import { useStockMoves } from "../../hooks/useStockMoves";
import { StockMovesTable } from "../StockMovesTable";
import { StockMoveCards } from "../StockMoveCards";
import { useKeysetPaging } from "@/hooks/useKeysetPaging";
import { TableOrCards } from "@/module-sdk";
import type { StockMoveFilters } from "@/lib/api/stockMoves";
import { pageTotal } from "../../utils/pageTotal";

const PAGE_SIZE = 20;

interface RecentStockMovesProps {
  /** The subject: which product, which place, which batch. */
  filters: Omit<StockMoveFilters, "limit" | "cursor">;
  /** What this list is, in one sentence, above the rows. */
  caption: string;
  /** Where the wider version of this question lives, and what to call it. */
  seeAll?: { to: string; label: string };
  /** False on a product's own card, where every row names the same product. */
  showProduct?: boolean;
  emptyTitle: string;
  emptyDescription: string;
  /** On a phone, one frame of rows, under this title where one is given. */
  phoneFrame?: { title?: string };
}

export function RecentStockMoves({
  filters,
  caption,
  seeAll,
  showProduct = true,
  emptyTitle,
  emptyDescription,
  phoneFrame,
}: RecentStockMovesProps) {
  const { t } = useTranslation("inventory");
  const isPhone = useRecordOnPhone();
  const paging = useKeysetPaging(filters);

  const { data, isLoading, isError, error, isPlaceholderData, refetch } =
    useStockMoves({
      ...filters,
      limit: PAGE_SIZE,
      cursor: paging.cursor,
    });

  const moves = data?.items ?? [];
  // The same ledger, so the same capped count as the full screen.
  const { total, totalCapped } = pageTotal(data);

  // A failed re-read keeps the rows already read; a placeholder page belongs to the
  // previous question, so it does not count.
  const stale = isError && Boolean(data) && !isPlaceholderData;

  if (isError && !stale) {
    return <QueryFailure error={error} onRetry={() => void refetch()} />;
  }
  if (isLoading) return <LoadingSpinner />;

  const staleNotice = stale && (
    <InlineQueryError
      error={error}
      message={t("moves.staleNotice")}
      onRetry={() => void refetch()}
    />
  );
  const pages = total > PAGE_SIZE && (
    <Pagination
      skip={paging.page * PAGE_SIZE}
      limit={PAGE_SIZE}
      total={total}
      totalCapped={totalCapped}
      keyset={{
        rows: moves.length,
        hasNext: Boolean(data?.next_cursor),
      }}
      onPrev={paging.goPrev}
      // While the next page loads, the old rows' cursor must not be taken for the new
      // page's.
      onNext={() => !isPlaceholderData && paging.goNext(data?.next_cursor)}
    />
  );

  if (isPhone && phoneFrame) {
    return (
      <RecordFrame title={phoneFrame.title} data-testid="record-moves">
        {staleNotice && <div className="py-3">{staleNotice}</div>}
        <p className="py-3 text-sm text-on-muted">{caption}</p>
        {moves.length === 0 ? (
          <div className="py-3 text-sm">
            <p className="font-medium text-on">{emptyTitle}</p>
            <p className="text-on-muted">{emptyDescription}</p>
          </div>
        ) : (
          <StockMoveCards moves={moves} showProduct={showProduct} asRows />
        )}
        {pages && <div className="py-3">{pages}</div>}
        {seeAll && <LinkRow title={seeAll.label} to={seeAll.to} />}
      </RecordFrame>
    );
  }

  return (
    <div className="space-y-4">
      {staleNotice}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-sm text-on-secondary">{caption}</p>
        {seeAll && (
          <Link
            to={seeAll.to}
            className="inline-flex items-center gap-1 text-sm font-medium text-on-primary hover:underline"
          >
            {seeAll.label}
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        )}
      </div>

      {moves.length === 0 ? (
        <EmptyState
          icon={ArrowLeftRight}
          title={emptyTitle}
          description={emptyDescription}
        />
      ) : (
        <>
          <TableOrCards
            table={<StockMovesTable moves={moves} showProduct={showProduct} />}
            cards={<StockMoveCards moves={moves} showProduct={showProduct} />}
          />
          {pages}
        </>
      )}
    </div>
  );
}
