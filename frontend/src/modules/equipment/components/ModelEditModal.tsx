import { useId } from "react";
import { SheetActions, SheetFooter } from "@/components/ui/Sheet";
import { useTranslation } from "react-i18next";
import { Package, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { NativeSelect } from "@/components/ui/NativeSelect";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/Dialog";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { DiscardDraftDialog } from "@/module-sdk";
import { useRecordSheetForm } from "@/modules/shared/hooks/useRecordForm";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import type { EquipmentModel } from "@/modules/equipment/api/equipment";
import type { CategoryDTO } from "@/types";
import {
  getCategoryLabel,
  sortByCategoryLabel,
} from "@/modules/equipment/components/assetUtils";
import { PHONE_FORM_SECTION_TITLE } from "@/components/ui/fieldLabel";
import { cn } from "@/lib/utils";

/**
 * A model holds only what its units share: nothing per-unit (serial, tag,
 * purchase date, warranty, status), and no manufacturer, which duplicates the
 * brand.
 */
function readModel(model: EquipmentModel | null) {
  const meta = (model?.equipment_meta ?? {}) as Record<string, unknown>;
  return {
    name: model?.name ?? "",
    brand: model?.brand ?? "",
    description: model?.description ?? "",
    categoryId: model?.category_id ?? "",
    model: String(meta.model ?? ""),
    group_tag: String(meta.group_tag ?? ""),
  };
}

interface ModelEditModalProps {
  isOpen: boolean;
  model: EquipmentModel | null;
  isSubmitting: boolean;
  onSave: (data: {
    name: string;
    brand: string;
    description: string;
    category_id: string | null;
    equipment_meta: Record<string, unknown>;
  }) => void;
  onClose: () => void;
}

export default function ModelEditModal({
  isOpen,
  model,
  isSubmitting,
  onSave,
  onClose,
}: ModelEditModalProps) {
  const { t, i18n } = useTranslation(["equipment", "common"]);
  const isEdit = Boolean(model);
  const formId = useId();

  const {
    data: allCategories = [],
    error: categoriesError,
    refetch: refetchCategories,
  } = useAllCategories();
  const equipmentCategories = sortByCategoryLabel(
    t,
    allCategories.filter((c: CategoryDTO) => c.context_tag === "equipment"),
    i18n.language,
  );

  // The dialog stays mounted while closed, so each opening starts anew.
  const { fields, setField, discard } = useRecordSheetForm(
    {
      identity: isOpen ? (model?.id ?? "new") : null,
      record: model,
      read: readModel,
    },
    onClose,
    isEdit
      ? t("models.edit", "Edit Model")
      : t("models.create", "Create Model"),
  );

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fields.name.trim()) return;

    const { model: modelNumber, group_tag } = fields;
    onSave({
      name: fields.name.trim(),
      brand: fields.brand.trim(),
      description: fields.description.trim(),
      category_id: fields.categoryId || null,
      equipment_meta: {
        ...(modelNumber && { model: modelNumber }),
        ...(group_tag && { group_tag }),
      },
    });
  };

  // ui/Dialog for the shared focus trap and z-index tokens.
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => !open && discard.requestClose()}
    >
      <DialogContent className="w-full max-w-lg mx-0 sm:mx-4 gap-0 p-0 rounded-t-3xl sm:rounded-2xl max-h-[90dvh] flex flex-col overflow-hidden">
        <DialogHeader className="p-5 border-b border-border shrink-0">
          <DialogTitle className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-500">
              <Package size={18} />
            </div>
            {isEdit
              ? t("models.edit", "Edit Model")
              : t("models.create", "Create Model")}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? t("models.editSubtitle", "Update saved equipment template.")
              : t(
                  "models.createSubtitle",
                  "Save a reusable template for new assets.",
                )}
          </DialogDescription>
        </DialogHeader>

        <form
          id={formId}
          onSubmit={handleSubmit}
          className="p-5 space-y-4 min-h-0 flex-1 overflow-y-auto"
        >
          <div>
            <Input
              label={t("models.name", "Name")}
              required
              value={fields.name}
              onChange={(e) => setField("name", e.target.value)}
              autoFocus
            />
            {/* Without the hint, typing the full commercial name doubles the
            brand. */}
            <p className="mt-1 text-xs text-on-muted">{t("models.nameHint")}</p>
          </div>

          <div>
            <Input
              label={t("models.manufacturer", "Manufacturer")}
              value={fields.brand}
              onChange={(e) => setField("brand", e.target.value)}
            />
          </div>

          <div>
            <Input
              label={t("models.description", "Description")}
              value={fields.description}
              onChange={(e) => setField("description", e.target.value)}
            />
          </div>

          <div>
            {/* A list that failed must not read as "no category exists". */}
            {categoriesError ? (
              <InlineQueryError
                error={categoriesError}
                onRetry={() => void refetchCategories()}
              />
            ) : (
              <NativeSelect
                label={t("models.category", "Category")}
                id="model-category"
                value={fields.categoryId}
                onChange={(e) => setField("categoryId", e.target.value)}
              >
                <option value="">
                  {t("models.noCategory", "No category")}
                </option>
                {equipmentCategories.map((c: CategoryDTO) => (
                  <option key={c.id} value={c.id}>
                    {getCategoryLabel(t, { code: c.code, name: c.name })}
                  </option>
                ))}
              </NativeSelect>
            )}
          </div>

          <hr className="border-border" />
          <p
            className={cn(
              "text-xs font-medium text-on-muted uppercase tracking-wide",
              PHONE_FORM_SECTION_TITLE,
            )}
          >
            {t("models.metadataSection", "Equipment Metadata")}
          </p>

          <div className="field-row grid grid-cols-2 gap-3">
            <div>
              <Input
                label={t("models.model", "Model number")}
                value={fields.model}
                onChange={(e) => setField("model", e.target.value)}
              />
            </div>
            <div>
              <Input
                label={t("models.groupTag", "Group / Kit Tag")}
                value={fields.group_tag}
                onChange={(e) => setField("group_tag", e.target.value)}
              />
            </div>
          </div>

          <p className="text-xs text-on-muted">{t("models.perUnitHint")}</p>
        </form>

        <SheetFooter>
          <SheetActions>
            <Button
              type="button"
              variant="outline"
              onClick={discard.requestClose}
              disabled={isSubmitting}
            >
              {t("common:form.cancel", "Cancel")}
            </Button>
            <Button
              type="submit"
              form={formId}
              disabled={!fields.name.trim() || isSubmitting}
            >
              {isSubmitting ? (
                <Loader2 size={16} className="animate-spin mr-2" />
              ) : null}
              {isEdit
                ? t("common:actions.save", "Save")
                : t("models.create", "Create")}
            </Button>
          </SheetActions>
        </SheetFooter>
        <DiscardDraftDialog {...discard.dialogProps} />
      </DialogContent>
    </Dialog>
  );
}
