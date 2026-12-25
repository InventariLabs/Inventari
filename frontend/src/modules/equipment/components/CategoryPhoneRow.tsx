import { useTranslation } from "react-i18next";
import { Pencil, Trash2 } from "lucide-react";
import { CategoryAvatar } from "@/components/ui/CategoryAvatar";
import { ActionMenu, PhoneListRow } from "@/module-sdk";
import type { CategoryDTO } from "@/types";

interface CategoryPhoneRowProps {
  category: CategoryDTO;
  /** The name the reader sees: a built-in category is translated by its code. */
  label: string;
  fieldCount: number;
  canWrite: boolean;
  isDeletePending: boolean;
  onEdit: () => void;
  onDelete: () => void;
}

/** An equipment category in a phone's list. */
export function CategoryPhoneRow({
  category,
  label,
  fieldCount,
  canWrite,
  isDeletePending,
  onEdit,
  onDelete,
}: CategoryPhoneRowProps) {
  const { t } = useTranslation(["equipment", "common"]);
  const assets = category.items_count ?? 0;
  return (
    <PhoneListRow
      title={label}
      onOpen={canWrite ? onEdit : undefined}
      leading={
        <span className="self-center">
          <CategoryAvatar category={category} size="md" shape="square" />
        </span>
      }
      value={assets > 0 ? assets : undefined}
      subValue={assets > 0 ? t("categories.table.assets", "Assets") : undefined}
      action={
        canWrite ? (
          <ActionMenu
            label={t("common:a11y.actionsNamed", { name: label })}
            actions={[
              {
                id: "edit",
                label: t("common:actions.edit"),
                icon: <Pencil size={16} />,
                onSelect: onEdit,
              },
              {
                id: "delete",
                label: t("common:actions.delete"),
                icon: <Trash2 size={16} />,
                destructive: true,
                disabled: isDeletePending,
                onSelect: onDelete,
              },
            ]}
          />
        ) : undefined
      }
    >
      {fieldCount > 0 && (
        <p className="mt-0.5 text-xs text-on-muted">
          {t("categories.table.fields", "Fields")}: {fieldCount}
        </p>
      )}
    </PhoneListRow>
  );
}
