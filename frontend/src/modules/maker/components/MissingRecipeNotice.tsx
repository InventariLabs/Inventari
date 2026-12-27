import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpen } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { useCanManage } from "@/hooks/useCanWrite";
import type { ProductOption } from "@/modules/maker/api/products";

interface MissingRecipeNoticeProps {
  /**
   * The product the recipe is missing for: the new recipe page opens with it
   * chosen.
   */
  product?: ProductOption | null;
  className?: string;
}

/**
 * "This product has no recipe yet", with the way out: add one, or pick another
 * product. Not `EmptyBomNotice`, though both answer with zero entries and a
 * total of 0.00: that one leads to a formula to fill in, this one to creating
 * it.
 */
export function MissingRecipeNotice({
  product,
  className,
}: MissingRecipeNoticeProps) {
  const { t } = useTranslation("maker");
  // Without maker:manage the link would lead to a sheet that cannot be saved.
  const canManage = useCanManage("maker");

  return (
    <Card
      className={`p-4 bg-amber-50 text-on-warning text-sm flex items-start gap-3 ${className ?? ""}`}
      role="alert"
    >
      <BookOpen size={18} className="mt-0.5 shrink-0" />
      <div>
        {product ? (
          <>
            <p className="font-semibold">
              {t("detail.noRecipeTitle", { name: product.name })}
            </p>
            <p>{t("detail.noRecipeWayOut")}</p>
          </>
        ) : (
          <p>{t("detail.noBom")}</p>
        )}
        {canManage && (
          <Link
            to="/maker/recipes/new"
            state={product ? { createRecipeFor: product } : undefined}
            className="mt-1 inline-block font-semibold underline"
            data-testid="missing-recipe-create-link"
          >
            {t("detail.noBomAction")}
          </Link>
        )}
      </div>
    </Card>
  );
}
