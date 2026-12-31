import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Share2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { InlineQueryError } from "@/components/ui/QueryResult";
import type { WhereUsedItem } from "@/modules/maker/api/bom";
import { useWhereUsed } from "@/modules/maker/hooks/useBom";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import type { Item } from "@/types";

interface WhereUsedSlotProps {
  data?: {
    item?: Item;
    requestLeave?: (go: () => void) => void;
  };
}

/**
 * The production BOMs that use this template as an ingredient, each linked.
 * Rendered via the `item_edit_extra` slot next to `BoMEntrySlot`; nothing when
 * no BOM uses it, which is true of most products.
 */
export function WhereUsedSlot({ data }: WhereUsedSlotProps) {
  const { t } = useTranslation("maker");
  const navigate = useNavigate();
  const templateId = data?.item?.template_id;
  const {
    data: whereUsed,
    isLoading,
    isError,
    error,
    refetch,
  } = useWhereUsed(templateId ?? undefined);
  if (!templateId) return null;

  // Unused renders as nothing, so a failed read has to say the answer is
  // missing.
  if (isError) {
    return (
      <div className="mt-3" data-testid="maker-where-used">
        <h3 className="flex items-center gap-1.5 text-xs uppercase tracking-widest text-on-muted font-medium mb-1.5">
          <Share2 size={13} />
          {t("whereUsed.title")}
        </h3>
        <InlineQueryError error={error} onRetry={() => void refetch()} />
      </div>
    );
  }

  const items: WhereUsedItem[] = whereUsed?.items ?? [];
  if (isLoading || items.length === 0) return null;

  const open = (recipeId: string) => {
    const go = () => navigate(`/maker/recipes/${recipeId}`);
    return data?.requestLeave ? data.requestLeave(go) : go();
  };

  return (
    <div className="mt-3" data-testid="maker-where-used">
      <h3 className="flex items-center gap-1.5 text-xs uppercase tracking-widest text-on-muted font-medium mb-1.5">
        <Share2 size={13} />
        {t("whereUsed.title")}
      </h3>
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item.recipe_id} className="flex items-baseline gap-2">
            <Button
              variant="link"
              size="inline"
              type="button"
              className="text-sm text-on-primary truncate"
              data-testid="maker-where-used-link"
              onClick={() => open(item.recipe_id)}
            >
              {item.recipe_name}
            </Button>
            <span className="text-xs text-on-muted whitespace-nowrap">
              {t("whereUsed.perBatch", {
                qty: formatQuantityLocalized(t, item.qty_per_batch, item.unit),
              })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default WhereUsedSlot;
