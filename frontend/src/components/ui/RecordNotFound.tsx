import { useContext, useEffect } from "react";
import { SearchX, type LucideIcon } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";

/**
 * The shared screen for a detail route whose record is gone (404): what was not
 * found and one way onwards. No retry, as a 4xx will not change. Pair with
 * `isNotFoundError` so a failed request keeps its own branch:
 *
 *     if (isLoading) return <LoadingSpinner />;
 *     if (isError && !isNotFoundError(error)) return <QueryError onRetry={refetch} />;
 *     if (!record) return <RecordNotFound title={…} backTo="/…" pageTitle={…} />;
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
   * Page name for a screen that sets no shell header here; the shell then draws
   * heading and the link back. Omit when the screen sets a header.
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
  // Names the tab whether or not a header sits above; the hook returns it to a
  // still-mounted header on unmount.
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
