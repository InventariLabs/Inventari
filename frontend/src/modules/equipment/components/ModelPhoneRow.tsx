import { useTranslation } from "react-i18next";
import { Copy, Pencil, Trash2 } from "lucide-react";
import { ActionMenu, PhoneListRow } from "@/module-sdk";
import type { ModelGridCardProps } from "@/modules/equipment/components/ModelGridCard";
import {
  formatModelDisplayName,
  getCategoryLabel,
} from "@/modules/equipment/components/assetUtils";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";

/** An equipment model in a phone's list, with what `ModelGridCard` says. */
export function ModelPhoneRow({
  model,
  onEdit,
  onClone,
  onDelete,
  isClonePending,
  isDeletePending,
  readOnly = false,
}: ModelGridCardProps) {
  const { t } = useTranslation(["equipment", "common"]);
  const { data: categories } = useAllCategories();
  const category = categories?.find((c) => c.id === model.category_id);
  const modelNumber = model.equipment_meta?.model;
  const facts = [
    typeof modelNumber === "string" &&
      modelNumber &&
      t("models.modelNumberLine", { number: modelNumber }),
    category && getCategoryLabel(t, category),
  ].filter(Boolean);

  return (
    <PhoneListRow
      data-testid="model-card"
      title={formatModelDisplayName(model)}
      onOpen={readOnly ? undefined : () => onEdit(model)}
      leading={
        model.image_url ? (
          <img
            src={model.image_url}
            alt=""
            loading="lazy"
            className="h-10 w-10 shrink-0 self-center rounded-lg border border-border object-cover"
          />
        ) : undefined
      }
      action={
        readOnly ? undefined : (
          <ActionMenu
            label={t("common:a11y.actionsNamed", { name: model.name })}
            actions={[
              {
                id: "edit",
                label: t("common:actions.edit"),
                icon: <Pencil size={16} />,
                onSelect: () => onEdit(model),
              },
              {
                id: "clone",
                label: t("models.clone"),
                icon: <Copy size={16} />,
                disabled: isClonePending,
                onSelect: () => onClone(model),
              },
              {
                id: "delete",
                label: t("common:actions.delete"),
                icon: <Trash2 size={16} />,
                destructive: true,
                disabled: isDeletePending,
                onSelect: () => onDelete(model),
              },
            ]}
          />
        )
      }
    >
      {facts.length > 0 && (
        <p className="mt-0.5 break-words text-xs text-on-muted">
          {facts.join(" · ")}
        </p>
      )}
      {model.description && (
        <p className="mt-0.5 line-clamp-1 text-xs text-on-muted">
          {model.description}
        </p>
      )}
    </PhoneListRow>
  );
}
