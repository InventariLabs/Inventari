import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { useCreateCategory } from "@/modules/shared/hooks/useCategories";
import { useCategoryNameTaken } from "@/modules/shared/hooks/useCategoryNameTaken";
import { EmojiPicker } from "@/components/ui/EmojiPicker";
import { FIELD_LABEL_CLASS } from "@/components/ui/fieldLabel";
import { FormSheetFooter } from "@/components/ui/FormSheetFooter";
import { Input } from "@/components/ui/Input";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import { toast } from "sonner";
import type { CategoryDTO } from "@/types";

interface CategoryCreateModalProps {
  onClose: () => void;
  onSuccess: (newCat: CategoryDTO) => void;
}

export default function CategoryCreateModal({
  onClose,
  onSuccess,
}: CategoryCreateModalProps) {
  const { t } = useTranslation(["categories", "items", "common"]);
  // Quick-create is fast. The user only picks an
  // emoji here; color can be tweaked later from the management page.
  const [newCategoryData, setNewCategoryData] = useState<{
    name: string;
    emoji: string | null;
  }>({ name: "", emoji: null });

  const createCategoryMutation = useCreateCategory();
  const queryClient = useQueryClient();
  // Silent once the save is on its way: the refetched list then holds the
  // category just created.
  const sameName = useCategoryNameTaken(newCategoryData.name);
  const nameTaken =
    sameName &&
    !createCategoryMutation.isPending &&
    !createCategoryMutation.isSuccess;

  const missing = newCategoryData.name.trim()
    ? []
    : [t("categories:modal.nameLabel")];

  const create = () =>
    createCategoryMutation.mutate(
      {
        name: newCategoryData.name,
        emoji: newCategoryData.emoji,
      },
      {
        onSuccess: async (newCat) => {
          toast.success(
            t("categories:messages.created", {
              defaultValue: "Category created",
            }),
          );
          // The pick waits for the list that holds it: a form drops
          // a chosen category its picker does not offer, and handed
          // the new one before the refetch landed, it emptied the
          // field again and said the category was gone.
          await queryClient.invalidateQueries({
            queryKey: queryKeys.categories.all,
          });
          onSuccess(newCat);
        },
      },
    );

  return (
    <Sheet
      open
      onClose={onClose}
      zIndex="modal-nested"
      backdropOpacity={60}
      aria-label={t("categories:newCategory")}
    >
      <SheetHeader title={t("categories:newCategory")} onClose={onClose} />
      <SheetBody className="space-y-4 p-5">
        <Input
          label={t("categories:modal.nameLabel")}
          aria-required
          type="text"
          value={newCategoryData.name}
          onChange={(e) =>
            setNewCategoryData({ ...newCategoryData, name: e.target.value })
          }
          placeholder={t("categories:modal.namePlaceholder")}
          autoFocus
          error={nameTaken ? t("categories:modal.nameTaken") : undefined}
        />

        <div className="space-y-1.5">
          <p className={FIELD_LABEL_CLASS}>
            {t("categories:modal.symbolLabel")}
          </p>
          <EmojiPicker
            value={newCategoryData.emoji}
            onChange={(emoji) =>
              setNewCategoryData({ ...newCategoryData, emoji })
            }
          />
        </div>
      </SheetBody>
      <FormSheetFooter
        isPending={createCategoryMutation.isPending}
        lineCount={0}
        cancelText={t("common:actions.cancel")}
        submitText={t("categories:createCategory")}
        submitDisabled={
          createCategoryMutation.isPending || missing.length > 0 || nameTaken
        }
        missing={missing}
        onCancel={onClose}
        onSubmit={create}
      />
    </Sheet>
  );
}
