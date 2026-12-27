import { useEffect, useId, useMemo, useState } from "react";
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
import { DiscardDraftDialog, useDiscardGuard } from "@/module-sdk";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import type { EquipmentModel } from "@/modules/equipment/api/equipment";
import type { CategoryDTO } from "@/types";
import {
  getCategoryLabel,
  sortByCategoryLabel,
} from "@/modules/equipment/components/assetUtils";
import { PHONE_FORM_SECTION_TITLE } from "@/components/ui/fieldLabel";
import { cn } from "@/lib/utils";

// Translated enum values; static keys, so the unused-key gate sees them.
/**
 * A model holds only what its units share: nothing per-unit (serial, tag,
 * purchase date, warranty, status), and no manufacturer, which duplicates the
 * brand.
 */
const EMPTY_META: Record<string, string> = {
  model: "",
  group_tag: "",
};

/** Per-unit keys a model may still store: dropped on save, tolerated on read. */
const PER_UNIT_KEYS = [
  "purchase_date",
  "warranty_until",
  "equipment_status",
  "manufacturer",
];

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

  const em = (model?.equipment_meta ?? {}) as Record<string, unknown>;
  const [name, setName] = useState(model?.name ?? "");
  const [brand, setBrand] = useState(model?.brand ?? "");
  const [description, setDescription] = useState(model?.description ?? "");
  const [categoryId, setCategoryId] = useState(model?.category_id ?? "");
  const [meta, setMeta] = useState<Record<string, string>>(
    model
      ? {
          model: String(em.model ?? ""),
          group_tag: String(em.group_tag ?? ""),
        }
      : { ...EMPTY_META },
  );

  // The dialog stays mounted while closed, so fields are re-seeded from the
  // record on each open.
  useEffect(() => {
    if (!isOpen) return;
    const fresh = (model?.equipment_meta ?? {}) as Record<string, unknown>;
    setName(model?.name ?? "");
    setBrand(model?.brand ?? "");
    setDescription(model?.description ?? "");
    setCategoryId(model?.category_id ?? "");
    setMeta(
      model
        ? {
            model: String(fresh.model ?? ""),
            group_tag: String(fresh.group_tag ?? ""),
          }
        : { ...EMPTY_META },
    );
  }, [isOpen, model]);

  // The values at open: "dirty" means changed from these, not non-empty.
  const opening = useMemo(() => {
    const saved = (model?.equipment_meta ?? {}) as Record<string, unknown>;
    return {
      name: model?.name ?? "",
      brand: model?.brand ?? "",
      description: model?.description ?? "",
      categoryId: model?.category_id ?? "",
      meta: model
        ? {
            model: String(saved.model ?? ""),
            group_tag: String(saved.group_tag ?? ""),
          }
        : EMPTY_META,
    };
  }, [model]);
  const discard = useDiscardGuard(
    isOpen &&
      JSON.stringify({ name, brand, description, categoryId, meta }) !==
        JSON.stringify(opening),
    onClose,
    isEdit
      ? t("models.edit", "Edit Model")
      : t("models.create", "Create Model"),
  );

  if (!isOpen) return null;

  const setMetaField = (key: string, value: string) => {
    setMeta((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const cleanMeta: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(meta)) {
      if (v !== "" && !PER_UNIT_KEYS.includes(k)) cleanMeta[k] = v;
    }

    onSave({
      name: name.trim(),
      brand: brand.trim() || "",
      description: description.trim(),
      category_id: categoryId || null,
      equipment_meta: cleanMeta,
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
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
            {/* Without the hint, typing the full commercial name doubles the
            brand. */}
            <p className="mt-1 text-xs text-on-muted">{t("models.nameHint")}</p>
          </div>

          <div>
            <Input
              label={t("models.manufacturer", "Manufacturer")}
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
            />
          </div>

          <div>
            <Input
              label={t("models.description", "Description")}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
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
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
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
                value={meta.model}
                onChange={(e) => setMetaField("model", e.target.value)}
              />
            </div>
            <div>
              <Input
                label={t("models.groupTag", "Group / Kit Tag")}
                value={meta.group_tag}
                onChange={(e) => setMetaField("group_tag", e.target.value)}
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
              disabled={!name.trim() || isSubmitting}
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
