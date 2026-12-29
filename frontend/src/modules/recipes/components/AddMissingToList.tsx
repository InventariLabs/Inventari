import { useTranslation } from "react-i18next";
import { Loader2, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { useAddMissing, useTargetList } from "../hooks/useAddMissing";

interface AddMissingToListProps {
  recipeId: string;
  activeServings: number;
  /** A phone presses the button in its bar and only picks the list here. */
  pickOnly?: boolean;
}

/** Puts what the recipe lacks on a shopping list, the chosen one if several. */
export function AddMissingToList({
  recipeId,
  activeServings,
  pickOnly = false,
}: AddMissingToListProps) {
  const { t } = useTranslation("recipes");
  const { offered, count, pending, disabled, add } = useAddMissing(
    recipeId,
    activeServings,
  );
  const { lists, failed, targetId, pick } = useTargetList();

  if (!offered || (pickOnly && lists.length < 2 && !failed)) return null;

  return (
    <div className="flex flex-col gap-2">
      {lists.length > 1 && (
        <NativeSelect
          label={t("shopping.target_list_label")}
          value={targetId}
          onChange={(event) => pick(event.target.value)}
        >
          {lists.map((list) => (
            <option key={list.id} value={list.id}>
              {list.name}
            </option>
          ))}
        </NativeSelect>
      )}
      {failed && (
        <p role="alert" className="text-xs text-on-muted">
          {t("shopping.lists_unavailable")}
        </p>
      )}
      {!pickOnly && (
        <Button
          variant="secondary"
          className="w-full"
          onClick={() => void add()}
          disabled={disabled}
          title={
            count === 0
              ? t("availability.add_missing_disabled_tooltip")
              : undefined
          }
        >
          {pending ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <ShoppingCart size={16} />
          )}
          {t("shopping.add_missing_compact")}
          {count > 0 && ` (${count})`}
        </Button>
      )}
    </div>
  );
}
