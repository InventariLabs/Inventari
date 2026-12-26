import { extractApiError } from "@/lib/errors";
import { Fragment, useCallback, useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { Folder, FolderOpen, Pencil, Plus, Trash2 } from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { InlineQueryError } from "@/components/ui/QueryResult";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { ScrollRow } from "@/module-sdk";
import { FormSheetFooter } from "@/components/ui/FormSheetFooter";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Sheet";
import {
  useCreateRecipeCollection,
  useDeleteRecipeCollection,
  useUpdateRecipeCollection,
} from "@/modules/recipes/hooks/useRecipes";
import type { RecipeCollection } from "@/modules/recipes/types/core";
import { DND_LABEL } from "@/lib/dndA11y";

/**
 * Shared collection CRUD state.
 *
 * The mobile chips row and the desktop sidebar are separate components, so a
 * collection present never lets the chips take the whole flex row on a phone
 * and collapse the recipe grid. This hook owns the
 * create/rename/delete state they both drive, so the logic is not duplicated.
 */
export interface CollectionManager {
  modal: { mode: "create" | "rename"; collection?: RecipeCollection } | null;
  deleteTarget: RecipeCollection | null;
  name: string;
  openCreate: () => void;
  openRename: (collection: RecipeCollection) => void;
  handleSave: () => Promise<void>;
  handleDelete: () => Promise<void>;
  setDeleteTarget: (target: RecipeCollection | null) => void;
  setName: (name: string) => void;
  closeModal: () => void;
}

export function useCollectionManager(options: {
  t: TFunction;
  activeCollectionId: string | null;
  onSelect: (id: string | null) => void;
}): CollectionManager {
  const { t, activeCollectionId, onSelect } = options;
  const [modal, setModal] = useState<CollectionManager["modal"]>(null);
  const [name, setName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<RecipeCollection | null>(
    null,
  );

  const createMutation = useCreateRecipeCollection();
  const updateMutation = useUpdateRecipeCollection();
  const deleteMutation = useDeleteRecipeCollection();

  // Stable: the page header registers this as an action, and a fresh
  // function every render would re-register the whole header with it.
  const openCreate = useCallback(() => {
    setName("");
    setModal({ mode: "create" });
  }, []);

  const openRename = (collection: RecipeCollection) => {
    setName(collection.name);
    setModal({ mode: "rename", collection });
  };

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      if (modal?.mode === "create") {
        await createMutation.mutateAsync({ name: trimmed });
        toast.success(t("recipes:collections.created"));
      } else if (modal?.collection) {
        await updateMutation.mutateAsync({
          id: modal.collection.id,
          data: { name: trimmed },
        });
        toast.success(t("recipes:collections.updated"));
      }
      setModal(null);
    } catch (error) {
      toast.error(extractApiError(error, t("recipes:collections.error")));
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteMutation.mutateAsync(deleteTarget.id);
      if (activeCollectionId === deleteTarget.id) {
        onSelect(null);
      }
      toast.success(t("recipes:collections.deleted"));
      setDeleteTarget(null);
    } catch (error) {
      toast.error(extractApiError(error, t("recipes:collections.error")));
    }
  };

  return {
    modal,
    deleteTarget,
    name,
    openCreate,
    openRename,
    handleSave,
    handleDelete,
    setDeleteTarget,
    setName,
    closeModal: () => setModal(null),
  };
}

interface CollectionsChipsProps {
  collections: RecipeCollection[];
  activeCollectionId: string | null;
  onSelect: (id: string | null) => void;
  manager: CollectionManager;
  /** Whether to offer creating, renaming and deleting — all three are writes. */
  canWrite?: boolean;
  t: TFunction;
}

/**
 * Mobile-only horizontal collection chips. Rendered ABOVE the page's
 * flex row by the parent — as a flex child next to the content column it
 * collapsed the grid to zero width on phones.
 *
 * The selected chip carries a "⋯" menu with the collection's own rename and
 * delete, the same record actions the desktop sidebar shows on a row: a phone
 * has no hover to reveal them and no second surface to fall back to.
 */
export function CollectionsChips({
  collections,
  activeCollectionId,
  onSelect,
  manager,
  canWrite = true,
  t,
}: CollectionsChipsProps) {
  // With zero collections there is nothing to filter by, and creating the
  // first one is a header action now — the same button on every screen width
  // rather than a dashed chip here and a ghost row in the sidebar.
  if (collections.length === 0) return null;
  return (
    <ScrollRow
      containerClassName="md:hidden"
      className="flex items-center gap-1.5"
      data-testid="collections-chips"
    >
      <Button
        size="content"
        type="button"
        variant="outline"
        onClick={() => onSelect(null)}
        className={cn(
          "shrink-0 rounded-full px-3 py-1 text-xs w-auto gap-0 bg-transparent",
          activeCollectionId === null
            ? "border-primary-500 bg-primary-50 hover:bg-primary-100 active:bg-primary-100 text-on font-medium"
            : "border-border text-on-secondary",
        )}
      >
        {t("recipes:collections.all_recipes")}
      </Button>
      {collections.map((collection) => (
        <Fragment key={collection.id}>
          <Button
            size="content"
            type="button"
            variant="outline"
            onClick={() => onSelect(collection.id)}
            className={cn(
              "shrink-0 rounded-full px-3 py-1 text-xs w-auto gap-0 bg-transparent",
              activeCollectionId === collection.id
                ? "border-primary-500 bg-primary-50 hover:bg-primary-100 active:bg-primary-100 text-on font-medium"
                : "border-border text-on-secondary",
            )}
          >
            {collection.icon && <span className="mr-1">{collection.icon}</span>}
            {collection.name}
          </Button>
          {canWrite && activeCollectionId === collection.id && (
            <ActionMenu
              label={t("recipes:collections.actions_for", {
                name: collection.name,
              })}
              triggerClassName="shrink-0 rounded-full border border-border"
              actions={[
                {
                  id: "rename",
                  label: t("recipes:collections.rename"),
                  icon: <Pencil size={16} />,
                  onSelect: () => manager.openRename(collection),
                },
                {
                  id: "delete",
                  label: t("recipes:collections.delete"),
                  icon: <Trash2 size={16} />,
                  destructive: true,
                  onSelect: () => manager.setDeleteTarget(collection),
                },
              ]}
            />
          )}
        </Fragment>
      ))}
      {canWrite && (
        <Button
          size="content"
          type="button"
          variant="outline"
          onClick={manager.openCreate}
          className="shrink-0 rounded-full border-dashed px-3 py-1 text-xs w-auto gap-0 bg-transparent text-on-secondary"
        >
          + {t("recipes:collections.new_collection")}
        </Button>
      )}
    </ScrollRow>
  );
}

interface CollectionsSidebarProps {
  collections: RecipeCollection[];
  activeCollectionId: string | null;
  isOverCollection: boolean;
  onSelect: (id: string | null) => void;
  manager: CollectionManager;
  /** Whether to offer renaming, deleting and creating collections. */
  canWrite?: boolean;
  t: TFunction;
}

/**
 * Desktop-only hierarchical collection tree. First child of the page's
 * flex row; nodes are droppable targets for recipe cards.
 */
export function CollectionsSidebar({
  collections,
  activeCollectionId,
  isOverCollection,
  onSelect,
  manager,
  canWrite = true,
  t,
}: CollectionsSidebarProps) {
  // With zero collections the 224px panel held "All recipes" (meaningless
  // without collections) and a lone "+ New collection" floating in
  // whitespace. Creating the first one is a header action now, so the panel
  // simply waits until there is something to list.
  if (collections.length === 0) return null;

  return (
    <div
      className="hidden md:block w-56 shrink-0 sticky top-20"
      data-testid="collections-sidebar"
    >
      <div className="flex flex-col gap-1">
        <Button
          size="content"
          type="button"
          variant="ghost"
          onClick={() => onSelect(null)}
          className={cn(
            "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm w-full justify-start font-normal touch:min-h-11",
            activeCollectionId === null
              ? "bg-surface-raised text-on font-medium"
              : "text-on-secondary hover:bg-surface-raised hover:text-on",
          )}
        >
          <FolderOpen size={16} className="text-on-muted" />
          <span className="truncate">
            {t("recipes:collections.all_recipes")}
          </span>
        </Button>

        <CollectionTree
          nodes={collections}
          depth={0}
          activeCollectionId={activeCollectionId}
          onSelect={onSelect}
          onRename={canWrite ? manager.openRename : undefined}
          onDelete={canWrite ? manager.setDeleteTarget : undefined}
          isOverCollection={isOverCollection}
          t={t}
        />

        {canWrite && (
          <Button
            size="content"
            type="button"
            variant="ghost"
            onClick={manager.openCreate}
            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm w-full justify-start font-normal touch:min-h-11 text-on-secondary hover:bg-surface-raised hover:text-on"
          >
            <Plus size={16} className="text-on-muted" />
            <span>{t("recipes:collections.new_collection")}</span>
          </Button>
        )}
      </div>
    </div>
  );
}

/** Every collection under *collection*, at any depth. */
function countDescendants(collection: RecipeCollection): number {
  return collection.children.reduce(
    (sum, child) => sum + 1 + countDescendants(child),
    0,
  );
}

/**
 * The delete confirmation. The sub-collections go with the collection (the
 * backend cascades), so a collection that has some says how many.
 */
function deleteMessage(target: RecipeCollection | null, t: TFunction): string {
  const name = target?.name ?? "";
  const count = target ? countDescendants(target) : 0;
  return count > 0
    ? t("recipes:collections.delete_confirm_nested", { name, count })
    : t("recipes:collections.delete_confirm", { name });
}

/**
 * Shared create/rename/delete dialogs for both collection surfaces.
 * Rendered once at page level; the Sheet and ConfirmDialog escape their
 * parents visually, so they stay usable from the mobile chips and the
 * desktop tree alike.
 */
export function CollectionDialogs({
  manager,
  t,
}: {
  manager: CollectionManager;
  t: TFunction;
}) {
  return (
    <>
      <ConfirmDialog
        open={Boolean(manager.deleteTarget)}
        title={t("recipes:collections.delete")}
        message={deleteMessage(manager.deleteTarget, t)}
        variant="danger"
        confirmLabel={t("recipes:collections.delete")}
        cancelLabel={t("common:form.cancel")}
        onConfirm={manager.handleDelete}
        onCancel={() => manager.setDeleteTarget(null)}
      />

      {manager.modal && <CollectionNameSheet manager={manager} t={t} />}
    </>
  );
}

/** The one field a collection is created or renamed with. */
function CollectionNameSheet({
  manager,
  t,
}: {
  manager: CollectionManager;
  t: TFunction;
}) {
  const title =
    manager.modal?.mode === "create"
      ? t("recipes:collections.new_collection")
      : t("recipes:collections.rename");
  const missing = manager.name.trim() ? [] : [t("common:form.name")];
  return (
    <Sheet
      open
      onClose={manager.closeModal}
      zIndex="confirm"
      maxWidth="md"
      aria-label={title}
    >
      <SheetHeader title={title} onClose={manager.closeModal} />
      <SheetBody className="p-5">
        <Input
          label={t("common:form.name")}
          aria-required
          aria-label={t("recipes:collections.name_placeholder")}
          value={manager.name}
          onChange={(e) => manager.setName(e.target.value)}
          placeholder={t("recipes:collections.name_placeholder")}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void manager.handleSave();
            }
          }}
        />
      </SheetBody>
      <FormSheetFooter
        isPending={false}
        lineCount={0}
        cancelText={t("common:form.cancel")}
        submitText={t("common:form.save")}
        submitDisabled={missing.length > 0}
        missing={missing}
        onCancel={manager.closeModal}
        onSubmit={() => void manager.handleSave()}
      />
    </Sheet>
  );
}

interface CollectionTreeProps {
  nodes: RecipeCollection[];
  depth: number;
  activeCollectionId: string | null;
  onSelect: (id: string) => void;
  /** Absent for a reader: renaming and deleting are writes. */
  onRename?: (collection: RecipeCollection) => void;
  onDelete?: (collection: RecipeCollection) => void;
  isOverCollection: boolean;
  t: TFunction;
}

function CollectionTree({
  nodes,
  depth,
  activeCollectionId,
  onSelect,
  onRename,
  onDelete,
  isOverCollection,
  t,
}: CollectionTreeProps) {
  return (
    <>
      {nodes.map((collection) => (
        <CollectionNode
          key={collection.id}
          collection={collection}
          depth={depth}
          activeCollectionId={activeCollectionId}
          onSelect={onSelect}
          onRename={onRename}
          onDelete={onDelete}
          isOverCollection={isOverCollection}
          t={t}
        />
      ))}
    </>
  );
}

function CollectionNode({
  collection,
  depth,
  activeCollectionId,
  onSelect,
  onRename,
  onDelete,
  isOverCollection,
  t,
}: {
  collection: RecipeCollection;
  depth: number;
  activeCollectionId: string | null;
  onSelect: (id: string) => void;
  onRename?: (collection: RecipeCollection) => void;
  onDelete?: (collection: RecipeCollection) => void;
  isOverCollection: boolean;
  t: TFunction;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `collection:${collection.id}`,
    data: {
      type: "collection",
      collectionId: collection.id,
      [DND_LABEL]: collection.name,
    },
  });

  const highlighted = isOver && isOverCollection;

  return (
    <>
      <div
        ref={setNodeRef}
        className={cn(
          "group flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm touch:min-h-11 transition-colors cursor-pointer",
          highlighted && "bg-primary-50 ring-1 ring-primary-400",
          activeCollectionId === collection.id
            ? "bg-surface-raised text-on font-medium"
            : "text-on-secondary hover:bg-surface-raised hover:text-on",
        )}
        style={{ marginLeft: depth * 14 }}
        onClick={() => onSelect(collection.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(collection.id);
          }
        }}
      >
        {collection.icon ? (
          <span className="text-sm leading-none">{collection.icon}</span>
        ) : (
          <Folder size={15} className="text-on-muted shrink-0" />
        )}
        <span className="flex-1 min-w-0 break-words">{collection.name}</span>
        {collection.recipe_count > 0 && (
          <span className="text-xs text-on-muted tabular-nums">
            {collection.recipe_count}
          </span>
        )}
        <span className="flex items-center gap-0.5 shrink-0 transition-opacity hoverable:md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
          {onRename && (
            <Button
              type="button"
              variant="ghost"
              size="inline"
              onClick={(e) => {
                e.stopPropagation();
                onRename(collection);
              }}
              aria-label={t("recipes:collections.rename_for", {
                name: collection.name,
              })}
              title={t("recipes:collections.rename_for", {
                name: collection.name,
              })}
              className="min-h-6 min-w-6 p-0.5 text-on-muted hover:text-primary-600"
            >
              <Pencil size={16} />
            </Button>
          )}
          {onDelete && (
            <Button
              type="button"
              variant="ghostDanger"
              size="inline"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(collection);
              }}
              aria-label={t("recipes:collections.delete_for", {
                name: collection.name,
              })}
              title={t("recipes:collections.delete_for", {
                name: collection.name,
              })}
              className="min-h-6 min-w-6 p-0.5"
            >
              <Trash2 size={16} />
            </Button>
          )}
        </span>
      </div>
      {collection.children.length > 0 && (
        <CollectionTree
          nodes={collection.children}
          depth={depth + 1}
          activeCollectionId={activeCollectionId}
          onSelect={onSelect}
          onRename={onRename}
          onDelete={onDelete}
          isOverCollection={isOverCollection}
          t={t}
        />
      )}
    </>
  );
}

/** The collections read failed: the strip is missing, not empty. */
export function CollectionsLoadFailed({
  failed,
  error,
  onRetry,
}: {
  failed: boolean;
  /** The rejected read's error: a refusal is not offered a retry. */
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useTranslation(["recipes", "common"]);
  if (!failed) return null;
  return (
    <InlineQueryError
      error={error}
      message={t("recipes:collections.load_failed")}
      onRetry={onRetry}
      className="mb-3"
    />
  );
}
