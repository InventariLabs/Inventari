import { useContext, useEffect } from "react";
import { SearchX, type LucideIcon } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";

/**
 * The screen a detail route shows when its record is not there.
 *
 * A 404 is an answer, not a hiccup: the server understood the request and said
 * the record is gone. The reader needs two things from that answer — a sentence
 * naming what was not found, and one way onwards — and gets both in
 * one shape. Detail screens must not each answer the same condition in their
 * own words: that is how a bare sentence with no exit, or a spinner that never
 * stops, reaches the reader.
 *
 * Pair it with `isNotFoundError` so a failed request keeps its own branch:
 *
 *     if (isLoading) return <LoadingSpinner />;
 *     if (isError && !isNotFoundError(error)) return <QueryError onRetry={refetch} />;
 *     if (!record) return <RecordNotFound title={…} backTo="/…" pageTitle={…} />;
 *
 * Retrying is deliberately not offered here — `shouldRetryQuery` already stops
 * repeating a 4xx, and a button that repeats a doomed request sends the reader
 * back to the same wall.
 */
export interface RecordNotFoundProps {
  /** Names what was not found, in the module's own noun. */
  title: string;
  /** Says why; by default, that it was deleted or the address is wrong. */
  description?: string;
  /** Where the one way onwards leads — normally the record's list. */
  backTo: string;
  /** Names where the way onwards leads; "Back to the list" by default. */
  backLabel?: string;
  icon?: LucideIcon;
  /**
   * The page's name, for a screen that hands the shell no header of its own
   * here: the shell then draws the heading and the back arrow above this
   * block. A screen that does set a header leaves it out.
   */
  pageTitle?: string;
}

export function RecordNotFound({
  title,
  description,
  backTo,
  backLabel,
  icon = SearchX,
  pageTitle,
}: RecordNotFoundProps) {
  const navigate = useNavigate();
  const { t } = useTranslation("common");
  const { setHeader } = useContext(PageHeaderContext);
  useEffect(() => {
    if (!pageTitle) return;
    setHeader({ title: pageTitle, backTo });
    return () => setHeader({});
  }, [pageTitle, backTo, setHeader]);
  // Some detail screens keep the shell's PageHeader above this block, others
  // leave it empty; either way the sentence naming what is missing names the
  // tab, and the hook hands the tab back to a header still mounted when this
  // block goes away.
  useDocumentTitle(title);
  return (
    <EmptyState
      icon={icon}
      title={title}
      description={description ?? t("notFound.recordDescription")}
      primaryAction={
        <Button variant="link" onClick={() => navigate(backTo)}>
          {backLabel ?? t("actions.backToList")}
        </Button>
      }
    />
  );
}

export default RecordNotFound;
