import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { ListPlus, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { useFlatUoms } from "@/modules/shared/hooks/useUoms";
import ImportIngredientRow from "./ImportIngredientRow";
import type { DraftValue, IngredientDraft } from "./importReviewUtils";
import { groupBySection, SECTION_HEADING_CLASS } from "../utils";

interface ImportIngredientsTabProps {
  ingredients: IngredientDraft[];
  /** Whether any line still has the text it was parsed from to switch to. */
  hasOriginalText: boolean;
  onUpdate: (
    key: number,
    field: keyof IngredientDraft,
    value: DraftValue,
  ) => void;
  onRemove: (key: number) => void;
  onAdd: () => void;
}

/**
 * The review sheet's ingredient list. It reads the unit catalogue itself: the
 * rows judge imported units against it, so a failed read is said here once
 * instead of every row calling its unit unrecognised.
 */
export default function ImportIngredientsTab({
  ingredients,
  hasOriginalText,
  onUpdate,
  onRemove,
  onAdd,
}: ImportIngredientsTabProps) {
  const { t } = useTranslation("recipes");
  const {
    data: flatUoms = [],
    isError: unitsFailed,
    error: unitsLoadError,
    refetch: refetchUnits,
  } = useFlatUoms();
  const [showOriginal, setShowOriginal] = useState(true);
  const sections = groupBySection(ingredients);
  const inOrder = sections.flatMap((section) => section.items);

  return (
    <>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-on">
          {t("recipe.ingredients")} ({ingredients.length})
        </h3>
        {hasOriginalText && (
          <Button
            type="button"
            variant="link"
            size="contentSm"
            onClick={() => setShowOriginal((v) => !v)}
            className="min-h-touch md:min-h-0 min-w-touch md:min-w-0 px-0 text-xs"
          >
            {showOriginal
              ? t("import_export.review_parsed")
              : t("import_export.review_original")}
          </Button>
        )}
      </div>

      {unitsFailed && (
        <InlineQueryError
          error={unitsLoadError}
          onRetry={() => void refetchUnits()}
        />
      )}

      {ingredients.length === 0 ? (
        <EmptyState
          variant="compact"
          icon={ListPlus}
          title={t("import_export.review_no_ingredients")}
        />
      ) : (
        <div className="space-y-2">
          {sections.map((section) => (
            <Fragment key={section.name ?? ""}>
              {section.name && (
                <h4 className={`${SECTION_HEADING_CLASS} pt-2`}>
                  {section.name}
                </h4>
              )}
              {section.items.map((ing) => (
                <ImportIngredientRow
                  key={ing._key}
                  ing={ing}
                  idx={inOrder.indexOf(ing)}
                  showOriginal={showOriginal}
                  flatUoms={flatUoms}
                  onUpdate={onUpdate}
                  onRemove={onRemove}
                  t={t}
                />
              ))}
            </Fragment>
          ))}
        </div>
      )}

      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onAdd}
        className="mt-2 gap-1"
      >
        <Plus size={16} />
        {t("import_export.review_add_ingredient")}
      </Button>
    </>
  );
}
