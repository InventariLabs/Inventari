import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { categoryLabel } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import { Link, useNavigate } from "react-router-dom";
import {
  Plus,
  Tag,
  Edit2,
  Trash2,
  ArchiveRestore,
  FolderPen,
  SearchX,
  X,
  EyeOff,
  Settings,
} from "lucide-react";
import LoadingSpinner from "@/components/LoadingSpinner";
import Button from "@/components/ui/Button";
import { EmptyState, EmptyStateAction } from "@/components/ui/EmptyState";
import { InlineQueryError, QueryError } from "@/components/ui/QueryResult";
import { ListControlBar, RowLabel } from "@/components/ui/ListControlBar";
import { Select } from "@/components/ui/Select";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { CategoryAvatar } from "@/components/ui/CategoryAvatar";
import {
  Pagination,
  PageActions,
  PHONE_QUERY,
  useMediaQuery,
  type ActionMenuAction,
} from "@/module-sdk";
import { usePagination } from "@/hooks/usePagination";
import type { CategoryDTO } from "@/types";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { useConfirm } from "@/hooks/useConfirm";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  useCategories,
  useHiddenCategoryCount,
  useUpdateCategory,
  useDeleteCategory,
} from "@/modules/shared/hooks/useCategories";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import {
  categoryGroup,
  categoryGroupLabel,
  categoryGroups,
} from "@/modules/inventory/utils/categoryGroups";
import { CategoryFormModal } from "@/modules/inventory/components/CategoryFormModal";
import {
  CategoriesPhoneTop,
  CategoryPhoneRows,
} from "@/modules/inventory/components/CategoriesPhone";
import { CategoryGroupSheet } from "@/modules/inventory/components/CategoryGroupSheet";
import { HiddenRecordsNotice } from "@/modules/shared/components/HiddenRecordsNotice";

/**
 * Three empties told apart: a filter finding nothing offers a way back, no categories
 * yet offers the first one, and a list narrowed by the module-data policy says how many
 * it hides, so nobody creates a duplicate.
 */
function EmptyCategories({
  filtersActive,
  onClearFilters,
  onAdd,
  canWrite,
  hiddenCount = 0,
}: {
  filtersActive: boolean;
  onClearFilters: () => void;
  onAdd: () => void;
  /** Whether to offer the first category, or only say there is none yet. */
  canWrite: boolean;
  /** Categories the module-data policy keeps off this list; 0 = not probed. */
  hiddenCount?: number;
}) {
  const { t } = useTranslation("categories");
  const navigate = useNavigate();
  if (filtersActive) {
    return (
      <EmptyState
        icon={SearchX}
        title={t("empty.noResultsTitle")}
        description={t("empty.noResultsSubtitle")}
        primaryAction={
          <EmptyStateAction
            label={t("empty.clearFilters")}
            onClick={onClearFilters}
            leftIcon={X}
          />
        }
      />
    );
  }
  if (hiddenCount > 0) {
    return (
      <EmptyState
        icon={EyeOff}
        title={t("hidden.title")}
        description={t("hidden.description", { count: hiddenCount })}
        primaryAction={
          <EmptyStateAction
            label={t("hidden.openSettings")}
            // The anchor lands on the module-data switch.
            onClick={() => navigate("/settings#module-data")}
            leftIcon={Settings}
          />
        }
      />
    );
  }
  return (
    <EmptyState
      icon={Tag}
      title={t("empty.title")}
      description={t("empty.subtitle")}
      primaryAction={
        canWrite ? (
          <EmptyStateAction
            // Outline: the header's add is the view's one filled action.
            variant="outline"
            label={t("addButton")}
            onClick={onAdd}
            leftIcon={Plus}
          />
        ) : undefined
      }
    />
  );
}

/** The card's two mutations, each reporting its own outcome as a toast. */
function useCategoryCardMutations() {
  const { t } = useTranslation("categories");
  const updateCategoryMutation = useUpdateCategory();
  const deleteCategoryMutation = useDeleteCategory();

  const deleteMutation = {
    mutate: (id: string) =>
      deleteCategoryMutation.mutate(id, {
        onSuccess: () => toast.success(t("messages.deleted")),
        onError: (error: unknown) =>
          toast.error(extractApiError(error, t("messages.deleteError"))),
      }),
  };

  const restoreMutation = {
    mutate: (id: string) =>
      updateCategoryMutation.mutate(
        { id, data: { is_active: true } },
        {
          onSuccess: () =>
            toast.success(
              t("messages.restored", { defaultValue: "Category restored" }),
            ),
          onError: (err) =>
            toast.error(
              extractApiError(
                err,
                t("messages.restoreError", {
                  defaultValue: "Error restoring category",
                }),
              ),
            ),
        },
      ),
  };

  return { deleteMutation, restoreMutation };
}

function ManageGroupButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation("categories");
  return (
    <Button
      variant="ghost"
      size="iconSm"
      onClick={onClick}
      title={t("groups_manage.manage")}
      aria-label={t("groups_manage.manage")}
    >
      <FolderPen size={16} />
    </Button>
  );
}

/** What the form's menu offers on a phone, where the list has no buttons. */
function useRecordActions(
  category: CategoryDTO | undefined,
  on: {
    onRestore: (id: string) => void;
    onDelete: (category: CategoryDTO) => void;
  },
): ActionMenuAction[] {
  const { t } = useTranslation(["items", "common"]);
  const isPhone = useMediaQuery(PHONE_QUERY);
  if (!isPhone || !category) return [];
  if (category.is_active === false) {
    return [
      {
        id: "restore",
        label: t("items:restoreItem"),
        icon: <ArchiveRestore size={16} />,
        onSelect: () => on.onRestore(category.id),
      },
    ];
  }
  return [
    {
      id: "delete",
      label: t("common:actions.delete"),
      icon: <Trash2 size={16} />,
      destructive: true,
      onSelect: () => on.onDelete(category),
    },
  ];
}

export default function CategoriesPage() {
  const { t } = useTranslation(["categories", "common"]);
  const { setHeader } = useModulePageHeader();
  const isPhone = useMediaQuery(PHONE_QUERY);
  // Categories are a Core register: the permission is `categories`, whichever module
  // the reader came from.
  const canWrite = useCanWrite("categories");
  const [search, setSearch] = useState("");
  const { confirm, confirmDialogProps } = useConfirm();
  const [groupFilter, setGroupFilter] = useState<string>("ALL");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CategoryDTO | null>(
    null,
  );
  // The group opened for renaming; a group is a label repeated on its categories, so
  // this is the one place to change it at once.
  const [managingGroup, setManagingGroup] = useState<string | null>(null);

  useEffect(() => {
    setHeader({
      // No nav entry of its own, so the shell has no title to fall back on.
      title: t("title"),
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "add",
              label: t("addButton"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: () => {
                setEditingCategory(null);
                setIsModalOpen(true);
              },
            },
            ...(groupFilter === "ALL"
              ? []
              : [
                  {
                    id: "manage-group",
                    label: t("groups_manage.manage"),
                    icon: <FolderPen size={16} aria-hidden="true" />,
                    only: "phone" as const,
                    onSelect: () => setManagingGroup(groupFilter),
                  },
                ]),
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, canWrite, groupFilter]);

  // Counts come from the list endpoint. The module filter follows the organization's
  // "module data in general lists" policy, so module categories are reachable either
  // way.
  const excludeModuleContexts = !useShowModuleData();
  const {
    data: categories,
    isLoading,
    isError,
    error,
    refetch,
  } = useCategories(true, excludeModuleContexts, true);

  // As on the products list: a policy-narrowed zero must not read as "no categories".
  const filtersActive = search.trim() !== "" || groupFilter !== "ALL";
  const hidden = useHiddenCategoryCount(
    excludeModuleContexts,
    isLoading,
    categories?.length,
    filtersActive,
  );

  const { deleteMutation, restoreMutation } = useCategoryCardMutations();

  const filteredCategories = categories?.filter((cat) => {
    // Match the translated name on screen, and the record's own name for a code-less
    // category.
    const query = search.toLowerCase();
    const matchesSearch =
      cat.name.toLowerCase().includes(query) ||
      categoryLabel(t, cat.code, cat.name).toLowerCase().includes(query);
    const matchesGroup =
      groupFilter === "ALL" || categoryGroup(cat) === groupFilter;
    return matchesSearch && matchesGroup;
  });

  // Paged like the products list; a long grid has no landmarks.
  const [pageSize, setPageSize] = useState(24);
  const { skip, limit, onPrev, onNext, setPage } = usePagination(
    filteredCategories?.length ?? 0,
    pageSize,
    JSON.stringify([search, groupFilter]),
  );
  const visibleCategories = filteredCategories?.slice(skip, skip + limit);
  const totalCategories = filteredCategories?.length ?? 0;

  /** Filter options from the distinct groups actually present in the data. */
  const groupOptions = useMemo(
    () => categoryGroups(categories ?? []),
    [categories],
  );

  const groupLabel = (group: string): string => categoryGroupLabel(t, group);

  const openForm = (category: CategoryDTO | null) => {
    setEditingCategory(category);
    setIsModalOpen(true);
  };
  const closeForm = () => {
    setIsModalOpen(false);
    setEditingCategory(null);
  };

  // A used category cannot be deleted (the backend refuses while a product points
  // here); an empty one is gone for good.
  const handleDelete = async (category: CategoryDTO) => {
    const count = category.items_count;
    // With a non-zero count the delete could only answer 400, so it is not offered.
    const blocked = count != null && count > 0;
    const message =
      count == null
        ? t("messages.confirmDelete")
        : blocked
          ? t("messages.confirmDeleteWithCount", { count })
          : t("messages.confirmDeleteEmpty");
    const agreed = await confirm({
      title: t("actions.delete", { ns: "common" }),
      message,
      variant: "danger",
      confirmLabel: t("actions.delete", { ns: "common" }),
      cancelLabel: blocked ? t("actions.close", { ns: "common" }) : undefined,
      hideConfirm: blocked,
    });
    if (!agreed) return;
    closeForm();
    deleteMutation.mutate(category.id);
  };

  // Restoring leaves the form open, so the menu follows the list's record.
  const edited = categories?.find((cat) => cat.id === editingCategory?.id);
  const recordActions = useRecordActions(edited, {
    onRestore: restoreMutation.mutate,
    onDelete: (category) => void handleDelete(category),
  });

  if (isLoading) return <LoadingSpinner />;
  // A failed request must not read as "add your first category", which invites
  // duplicates.
  if (isError) return <QueryError error={error} onRetry={refetch} />;

  return (
    <div className="space-y-2 md:space-y-6">
      <ReadOnlyNotice module="categories" permission="categories:write" />
      {isPhone ? (
        <CategoriesPhoneTop
          search={search}
          onSearch={setSearch}
          group={groupFilter}
          groups={groupOptions}
          onGroup={setGroupFilter}
          total={totalCategories}
          hiddenCount={hidden.count}
        />
      ) : (
        <ListControlBar
          search={{
            value: search,
            onChange: setSearch,
            placeholder: t("searchPlaceholder"),
          }}
          // A Select, not tabs: the organization may have many groups.
          primaryAction={
            <>
              <RowLabel>{t("filterGroupLabel")}</RowLabel>
              <div className="w-52">
                <Select
                  // The RowLabel does not name the control; the trigger names itself.
                  aria-label={t("filterGroupLabel")}
                  value={groupFilter}
                  onChange={setGroupFilter}
                  placeholder={t("filterAllGroups")}
                  options={[
                    { id: "ALL", name: t("filterAllGroups") },
                    ...groupOptions.map((group) => ({
                      id: group,
                      name: groupLabel(group),
                    })),
                  ]}
                />
              </div>
              {/* The filtered group can be renamed at once rather than category by
                  category. */}
              {groupFilter !== "ALL" && canWrite && (
                <ManageGroupButton
                  onClick={() => setManagingGroup(groupFilter)}
                />
              )}
            </>
          }
        />
      )}

      {hidden.isError && (
        <InlineQueryError error={hidden.error} onRetry={hidden.refetch} />
      )}
      {visibleCategories && visibleCategories.length > 0 ? (
        <>
          {/* The hidden counter belongs to the list, so rows in view do not silence
              it. */}
          {hidden.count > 0 && !isPhone && (
            <HiddenRecordsNotice
              message={t("hidden.inlineCount", { count: hidden.count })}
              actionLabel={t("hidden.openSettings")}
            />
          )}
          {isPhone ? (
            <CategoryPhoneRows
              categories={visibleCategories}
              onOpen={canWrite ? openForm : undefined}
            />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {visibleCategories.map((category) => {
                // One name for each of the card's buttons: the row they act on.
                const named = {
                  name: categoryLabel(t, category.code, category.name),
                };
                return (
                  <article
                    key={category.id}
                    className={cn(
                      "group relative flex flex-col items-center gap-2 overflow-hidden rounded-2xl border border-border p-4 text-center shadow-sm transition-all hover:shadow-md active:scale-95",
                      category.is_active === false
                        ? "bg-surface-raised opacity-60 grayscale"
                        : "bg-surface-card",
                      // Below lg the two 44px buttons stand over the card's top, so the
                      // icon starts under them.
                      canWrite && "pt-12 lg:pt-4",
                    )}
                  >
                    <div className="text-2xl transition-transform group-hover:scale-110">
                      <CategoryAvatar
                        category={{
                          ...category,
                          contextTag: category.context_tag,
                        }}
                        size="lg"
                        shape="circle"
                      />
                    </div>
                    <div className="min-w-0 w-full">
                      <h3 className="break-words text-sm font-semibold text-on">
                        {categoryLabel(t, category.code, category.name)}
                      </h3>
                      {category.items_count != null && (
                        <Link
                          to={`/inventory/items?category_id=${category.id}`}
                          className="mt-0.5 inline-flex min-h-touch items-center text-xs text-on-secondary hover:underline md:min-h-0"
                          aria-label={t("itemsCountAria", {
                            count: category.items_count,
                          })}
                        >
                          {/* The link is flex for the tap target, and flex drops
                              whitespace-only text nodes: one inline span keeps the
                              space after the number. */}
                          <span>
                            <span className="font-semibold tabular-nums text-on">
                              {category.items_count}
                            </span>{" "}
                            {t("itemsCount", { count: category.items_count })}
                          </span>
                        </Link>
                      )}
                    </div>
                    {/* Always reachable: phones have no hover and keyboard users tab
                        to them. Fade in on hover with a pointer. */}
                    {canWrite && (
                      <div className="absolute right-1 top-1 flex gap-0.5 transition-opacity focus-within:opacity-100 group-hover:opacity-100 lg:right-2 lg:top-2 hoverable:lg:opacity-0">
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => openForm(category)}
                          className="bg-surface-card/90"
                          aria-label={t("actions.editNamed", named)}
                        >
                          <Edit2 size={12} />
                        </Button>
                        {category.is_active === false ? (
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => {
                              restoreMutation.mutate(category.id);
                            }}
                            className="bg-surface-card/90"
                            aria-label={t("actions.restoreNamed", named)}
                            title={t("actions.restoreNamed", named)}
                          >
                            <ArchiveRestore size={12} />
                          </Button>
                        ) : (
                          <Button
                            size="icon"
                            variant="ghostDanger"
                            onClick={() => void handleDelete(category)}
                            className="bg-surface-card/90"
                            aria-label={t("actions.deleteNamed", named)}
                            title={t("actions.deleteNamed", named)}
                          >
                            <Trash2 size={12} />
                          </Button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <EmptyCategories
          canWrite={canWrite}
          filtersActive={filtersActive}
          hiddenCount={hidden.count}
          onClearFilters={() => {
            setSearch("");
            setGroupFilter("ALL");
          }}
          onAdd={() => openForm(null)}
        />
      )}

      {totalCategories > pageSize && (
        <Pagination
          skip={skip}
          limit={limit}
          total={totalCategories}
          hidden={hidden.count}
          onPrev={onPrev}
          onNext={onNext}
          onPageChange={(next) => setPage(next - 1)}
          onLimitChange={(next) => {
            setPageSize(next);
            setPage(0);
          }}
          pageSizeOptions={[24, 48, 96, 200]}
        />
      )}

      <CategoryFormModal
        isOpen={isModalOpen}
        editingCategory={editingCategory}
        groupSuggestions={Array.from(
          new Set(
            (categories ?? [])
              .map((cat) => cat.group_label)
              .filter((g): g is string => Boolean(g)),
          ),
        ).sort()}
        recordActions={recordActions}
        onClose={closeForm}
      />
      {managingGroup && (
        <CategoryGroupSheet
          group={managingGroup}
          onClose={() => setManagingGroup(null)}
          onDone={(newName) => {
            setGroupFilter(newName ?? "ALL");
            setManagingGroup(null);
          }}
        />
      )}

      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
