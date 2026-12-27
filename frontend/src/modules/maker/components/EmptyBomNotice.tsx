import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { Card } from "@/components/ui/Card";

interface EmptyBomNoticeProps {
  /** When known, the notice links to the composition tab. */
  recipeId?: string | null;
  className?: string;
}

/**
 * "This BOM lists no ingredients." The backend refuses such a run, but only at
 * the last step, so every screen before it says so. One component keeps them to
 * one wording.
 */
export function EmptyBomNotice({ recipeId, className }: EmptyBomNoticeProps) {
  const { t } = useTranslation("maker");

  return (
    <Card
      className={`p-4 bg-amber-50 text-on-warning text-sm flex items-start gap-3 ${className ?? ""}`}
      role="alert"
    >
      <AlertTriangle size={18} className="mt-0.5 shrink-0" />
      <div>
        <p>{t("detail.emptyBom")}</p>
        {recipeId && (
          <Link
            to={`/maker/recipes/${recipeId}`}
            className="mt-1 inline-block font-semibold underline"
          >
            {t("detail.emptyBomAction")}
          </Link>
        )}
      </div>
    </Card>
  );
}
