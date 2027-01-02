import { useState } from "react";
import { CheckSquare, FolderPlus, Tag, Trash2, X } from "lucide-react";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/Button";
import { extractApiError } from "@/lib/errors";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import {
  Sheet,
  SheetActions,
  SheetBody,
  SheetFooter,
  SheetTitle,
} from "@/components/ui/Sheet";
import type { RecipeCollection } from "@/modules/recipes/types/core";

/** What one Apply may carry: `RecipeBulkTagRequest.tags` on the server. */
const MAX_TAGS_PER_APPLY = 20;

interface RecipeBulkBarProps {
  open: boolean;
  selectedCount: number;
  /** True when every recipe on the current page is selected. */
  allSelected: boolean;
  isBusy: boolean;
  collections: RecipeCollection[];
  onSelectAll: () => void;
  /** Rejects with the refusal; the tag sheet then stays open with it shown. */
  onTag: (tags: string[]) => Promise<void>;
  onDelete: () => void;
  /** Rejects with the refusal; the picker then stays open with it shown. */
  onAddToCollection: (collectionId: string) => Promise<void>;
  onClear: () => void;
  t: TFunction;
}

/**
 * The floating action bar of multi-select mode, with the tag modal, the
 * collection picker and the delete confirmation it opens.
 */
export function RecipeBulkBar({
  open,
  selectedCount,
  allSelected,
  isBusy,
  collections,
  onSelectAll,
  onTag,
  onDelete,
  onAddToCollection,
  onClear,
  t,
}: RecipeBulkBarProps) {
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [tagError, setTagError] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [collectionPickerOpen, setCollectionPickerOpen] = useState(false);
  const [pickedCollectionId, setPickedCollectionId] = useState<string | null>(
    null,
  );
  const [collectionError, setCollectionError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  if (!open) return null;

  const closeTagModal = () => {
    setTagModalOpen(false);
    setTagError(null);
  };

  const applyTags = async () => {
    const tags = [
      ...new Set(
        tagInput
          .split(",")
          .map((tag) => tag.trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
    if (tags.length === 0) return;
    // Refused here in the reader's words, before the server's schema refuses it
    // in its own.
    if (tags.length > MAX_TAGS_PER_APPLY) {
      setTagError(
        t("recipes:bulk.too_many_tags", {
          max: MAX_TAGS_PER_APPLY,
          typed: tags.length,
        }),
      );
      return;
    }
    setTagError(null);
    try {
      await onTag(tags);
    } catch (error) {
      setTagError(extractApiError(error, t("recipes:bulk.error")));
      return;
    }
    setTagInput("");
    closeTagModal();
  };

  const pickCollection = (id: string | null) => {
    setPickedCollectionId(id);
    setCollectionError(null);
  };

  // Not while adding: how many were added would have nowhere to be said.
  const closeCollectionPicker = () => {
    if (!adding) setCollectionPickerOpen(false);
  };

  const applyAddToCollection = async () => {
    if (!pickedCollectionId) return;
    setCollectionError(null);
    setAdding(true);
    try {
      await onAddToCollection(pickedCollectionId);
      setPickedCollectionId(null);
      setCollectionPickerOpen(false);
    } catch (error) {
      setCollectionError(
        extractApiError(error, t("recipes:collections.error")),
      );
    } finally {
      setAdding(false);
    }
  };

  return (
    <>
      {/* Sits above the phone's module nav, not over it, and stays one row:
          below `md` the actions are icon-only. */}
      <div className="fixed left-0 right-0 z-[var(--z-modal)] pl-[calc(1rem+env(safe-area-inset-left,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))] bottom-[calc(var(--mobile-nav-height)+env(safe-area-inset-bottom,0px)+0.5rem)] md:bottom-0 md:pb-4">
        <div
          data-keep-clear=""
          role="toolbar"
          aria-label={t("recipes:bulk.toolbar_label", { count: selectedCount })}
          className="flex flex-nowrap items-center justify-center gap-2 rounded-2xl border border-border bg-surface-card px-3 py-2.5 shadow-lg max-w-[calc(100vw-2rem)] md:max-w-3xl mx-auto overflow-x-auto"
        >
          <span className="text-sm text-on-secondary whitespace-nowrap shrink-0">
            {t("recipes:bulk.selected_count", { count: selectedCount })}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={onSelectAll}
            disabled={selectedCount === 0 && allSelected}
            aria-label={
              allSelected
                ? t("recipes:bulk.deselect_all")
                : t("recipes:bulk.select_all")
            }
            title={
              allSelected
                ? t("recipes:bulk.deselect_all")
                : t("recipes:bulk.select_all")
            }
            leftIcon={<CheckSquare size={16} />}
            className="shrink-0 gap-0 md:gap-1.5"
          >
            <span className="hidden md:inline">
              {allSelected
                ? t("recipes:bulk.deselect_all")
                : t("recipes:bulk.select_all")}
            </span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setTagModalOpen(true)}
            disabled={selectedCount === 0}
            aria-label={t("recipes:bulk.tag_selected")}
            title={t("recipes:bulk.tag_selected")}
            leftIcon={<Tag size={16} />}
            className="shrink-0 gap-0 md:gap-1.5"
          >
            <span className="hidden md:inline">
              {t("recipes:bulk.tag_selected")}
            </span>
          </Button>
          {collections.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                pickCollection(null);
                setCollectionPickerOpen(true);
              }}
              disabled={selectedCount === 0}
              aria-label={t("recipes:bulk.add_to_collection")}
              title={t("recipes:bulk.add_to_collection")}
              leftIcon={<FolderPlus size={16} />}
              className="shrink-0 gap-0 md:gap-1.5"
            >
              <span className="hidden md:inline">
                {t("recipes:bulk.add_to_collection")}
              </span>
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDeleteConfirmOpen(true)}
            disabled={selectedCount === 0}
            aria-label={t("recipes:bulk.delete_selected")}
            title={t("recipes:bulk.delete_selected")}
            leftIcon={<Trash2 size={16} />}
            className="shrink-0 gap-0 text-red-600 hover:text-red-700 md:gap-1.5"
          >
            <span className="hidden md:inline">
              {t("recipes:bulk.delete_selected")}
            </span>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClear}
            aria-label={t("recipes:bulk.clear")}
            title={t("recipes:bulk.clear")}
            className="shrink-0"
          >
            <X size={16} />
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title={t("recipes:bulk.delete_selected")}
        message={t("recipes:bulk.delete_confirm", { count: selectedCount })}
        variant="danger"
        confirmLabel={t("recipes:actions.delete")}
        cancelLabel={t("common:form.cancel")}
        onConfirm={() => {
          onDelete();
          setDeleteConfirmOpen(false);
        }}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      {collectionPickerOpen && (
        <Sheet
          open
          onClose={closeCollectionPicker}
          zIndex="confirm"
          maxWidth="md"
          aria-label={t("recipes:bulk.collection_title")}
        >
          <SheetBody className="p-5">
            <SheetTitle className="text-sm mb-1">
              {t("recipes:bulk.collection_title")}
            </SheetTitle>
            <p className="text-xs text-on-secondary mb-3">
              {t("recipes:bulk.pick_collection")}
            </p>
            {/* `p-1` gives the picked row's focus ring room inside the scroll
                box, whose edge would clip it. */}
            <div className="space-y-1 max-h-64 overflow-y-auto p-1.5">
              {collections.map((collection) => (
                <Button
                  key={collection.id}
                  type="button"
                  variant="ghost"
                  disabled={adding}
                  onClick={() => pickCollection(collection.id)}
                  // `active:scale-100` on purpose: the mark is the feedback,
                  // and a 2% shrink of a full-width row on top of it reads as a
                  // wobble.
                  className={`w-full flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm justify-start font-normal active:scale-100 ${
                    pickedCollectionId === collection.id
                      ? "border-primary-500 bg-primary-50 text-on font-semibold"
                      : "border-border text-on hover:bg-surface"
                  }`}
                >
                  {collection.icon && <span>{collection.icon}</span>}
                  <span className="truncate">{collection.name}</span>
                </Button>
              ))}
            </div>
            {collectionError && (
              <p
                role="alert"
                className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-on-danger"
              >
                {collectionError}
              </p>
            )}
          </SheetBody>
          <SheetFooter>
            <SheetActions>
              <Button
                variant="outline"
                onClick={closeCollectionPicker}
                disabled={adding}
              >
                {t("common:form.cancel")}
              </Button>
              <Button
                onClick={() => void applyAddToCollection()}
                disabled={isBusy || !pickedCollectionId}
                isLoading={adding}
              >
                {t("recipes:bulk.add")}
              </Button>
            </SheetActions>
          </SheetFooter>
        </Sheet>
      )}

      {tagModalOpen && (
        <Sheet
          open
          onClose={closeTagModal}
          zIndex="confirm"
          maxWidth="md"
          aria-label={t("recipes:bulk.tag_title", { count: selectedCount })}
        >
          <SheetBody className="p-5">
            <SheetTitle className="text-sm mb-1">
              {t("recipes:bulk.tag_title", { count: selectedCount })}
            </SheetTitle>
            <p className="text-xs text-on-secondary mb-3">
              {t("recipes:bulk.tag_hint", { max: MAX_TAGS_PER_APPLY })}
            </p>
            <Input
              aria-label={t("recipes:bulk.tag_placeholder")}
              value={tagInput}
              onChange={(e) => {
                setTagInput(e.target.value);
                setTagError(null);
              }}
              placeholder={t("recipes:bulk.tag_placeholder")}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void applyTags();
                }
              }}
            />
            {tagError && (
              <p
                role="alert"
                className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-on-danger"
              >
                {tagError}
              </p>
            )}
          </SheetBody>
          <SheetFooter>
            <SheetActions>
              <Button variant="outline" onClick={closeTagModal}>
                {t("common:form.cancel")}
              </Button>
              <Button
                onClick={() => void applyTags()}
                disabled={isBusy || !tagInput.trim()}
              >
                {t("recipes:bulk.apply")}
              </Button>
            </SheetActions>
          </SheetFooter>
        </Sheet>
      )}
    </>
  );
}
