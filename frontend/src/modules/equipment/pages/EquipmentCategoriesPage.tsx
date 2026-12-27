import { useState, useMemo, useEffect } from "react";
import {
  PHONE_QUERY,
  PageActions,
  PhoneList,
  PhoneListTop,
  TableOrCards,
  useMediaQuery,
} from "@/module-sdk";
import { useTranslation } from "react-i18next";
import { Plus, Pencil, Trash2, Monitor } from "lucide-react";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { Button } from "@/components/ui/Button";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryError } from "@/components/ui/QueryResult";
import LoadingSpinner from "@/components/LoadingSpinner";
import { CategoryAvatar } from "@/components/ui/CategoryAvatar";
import {
  getCategoryLabel,
  sortByCategoryLabel,
} from "@/modules/equipment/components/assetUtils";
import { CategoryPhoneRow } from "@/modules/equipment/components/CategoryPhoneRow";
import { matchesSearch } from "@/modules/shared/lib/matchesSearch";
import { CategoryFormModal } from "@/modules/inventory/moduleApi";
import { useConfirm } from "@/hooks/useConfirm";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  useCategories,
  useDeleteCategory,
} from "@/modules/shared/hooks/useCategories";
import { listedFields } from "@/module-sdk";
import type { CategoryDTO, FieldDefinition } from "@/types";

/** Fields the builder lists, without hidden ones; a visibility flag is not a field. */
function shownFieldCount(cat: CategoryDTO): number {
  const defined = (cat.field_definitions ?? []) as FieldDefinition[];
  return listedFields(defined).filter((f) => f.visible !== false).length;
}

/** The categories on a phone, searched by the name the reader sees. */
function CategoryPhoneList({
  categories,
  canWrite,
  isDeletePending,
  onEdit,
  onDelete,
}: {
  categories: CategoryDTO[];
  canWrite: boolean;
  isDeletePending: boolean;
  onEdit: (cat: CategoryDTO) => void;
  onDelete: (cat: CategoryDTO) => void;
}) {
  const { t } = useTranslation(["equipment", "common"]);
  const [search, setSearch] = useState("");
  const labelOf = (cat: CategoryDTO) =>
    getCategoryLabel(t, { code: cat.code, name: cat.name });
  const shown = categories.filter((cat) => matchesSearch(search, labelOf(cat)));
  return (
    <div className="space-y-2">
      <PhoneListTop
        search={{
          value: search,
          onChange: setSearch,
          placeholder: t("common:search"),
        }}
        summary={t("categories.count", { count: shown.length })}
        sortLabel={t("list.sort.name")}
      />
      {shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-on-muted">
          {t("common:noResults")}
        </p>
      ) : (
        <PhoneList>
          {shown.map((cat) => (
            <CategoryPhoneRow
              key={cat.id}
              category={cat}
              label={labelOf(cat)}
              fieldCount={shownFieldCount(cat)}
              canWrite={canWrite}
              isDeletePending={isDeletePending}
              onEdit={() => onEdit(cat)}
              onDelete={() => onDelete(cat)}
            />
          ))}
        </PhoneList>
      )}
    </div>
  );
}

export default function EquipmentCategoriesPage() {
  const { t, i18n } = useTranslation(["equipment", "common"]);
  const { setHeader } = useModulePageHeader();
  // Categories are Core: the API checks `categories:write`, not
  // `equipment:write`.
  const canWrite = useCanWrite("categories");
  const isPhone = useMediaQuery(PHONE_QUERY);

  const {
    data: allCategories = [],
    isLoading,
    isError,
    error,
    refetch,
    // Per-record counts: the number filed under a category decides whether it can
    // be deleted.
  } = useCategories(undefined, undefined, true, { countRecords: true });
  const deleteMutation = useDeleteCategory();
  const { confirm, confirmDialogProps } = useConfirm();

  // Ordered by the displayed name: built-ins are stored in English.
  const equipmentCategories = useMemo(
    () =>
      sortByCategoryLabel(
        t,
        allCategories.filter((c: CategoryDTO) => c.context_tag === "equipment"),
        i18n.language,
      ),
    [allCategories, t, i18n.language],
  );

  const [showModal, setShowModal] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CategoryDTO | null>(
    null,
  );

  useEffect(() => {
    setHeader({
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "new",
              label: isPhone
                ? t("common:actions.add")
                : t("categories.add", "Add Category"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: () => {
                setEditingCategory(null);
                setShowModal(true);
              },
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, canWrite, isPhone]);

  const handleEdit = (cat: CategoryDTO) => {
    setEditingCategory(cat);
    setShowModal(true);
  };

  const handleDelete = async (cat: CategoryDTO) => {
    const title = t("categories.deleteTitle", "Delete category");
    // The translated name, as the row shows it.
    const name = getCategoryLabel(t, { code: cat.code, name: cat.name });
    // The server refuses with assets filed under it, so the dialog only says why.
    if ((cat.items_count ?? 0) > 0) {
      await confirm({
        title,
        message: t("categories.confirmDeleteBlocked", {
          count: cat.items_count,
          name,
        }),
        hideConfirm: true,
        cancelLabel: t("common:actions.close"),
      });
      return;
    }
    const ok = await confirm({
      title,
      // What goes with it: its field definitions are removed for good.
      message: [
        t("categories.confirmDelete", { name }),
        shownFieldCount(cat) > 0
          ? t("categories.confirmDeleteFields", {
              count: shownFieldCount(cat),
            })
          : null,
      ]
        .filter(Boolean)
        .join(" "),
      variant: "danger",
      confirmLabel: t("common:actions.delete"),
    });
    if (!ok) return;
    deleteMutation.mutate(cat.id);
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="categories" permission="categories:write" />
      {isError ? (
        <QueryError error={error} onRetry={() => refetch()} />
      ) : isLoading ? (
        <LoadingSpinner />
      ) : equipmentCategories.length === 0 ? (
        <EmptyState
          icon={Monitor}
          title={t("categories.empty", "No equipment categories yet")}
          description={t("categories.emptyDescription")}
        />
      ) : (
        /* A `<table>` (§14.1), so screen readers get the columns; a phone gets
        cards, or edit and delete would sit off screen. */
        <TableOrCards
          table={
            <div className="relative overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs font-medium uppercase tracking-wider text-on-muted">
                    <th scope="col" className="px-4 py-2 text-left">
                      {t("categories.table.name", "Category")}
                    </th>
                    <th scope="col" className="px-4 py-2 text-right">
                      {t("categories.table.assets", "Assets")}
                    </th>
                    <th scope="col" className="px-4 py-2 text-right">
                      {t("categories.table.fields", "Fields")}
                    </th>
                    {canWrite && (
                      <th scope="col" className="px-4 py-2 text-right">
                        {t("common:actions.title", "Actions")}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {equipmentCategories.map((cat: CategoryDTO) => {
                    const fieldCount = shownFieldCount(cat);
                    // The row's own words, so the button is announced by that name.
                    const label = getCategoryLabel(t, {
                      code: cat.code,
                      name: cat.name,
                    });
                    return (
                      <tr key={cat.id} className="border-b border-border">
                        <td className="px-4 py-2">
                          <div className="flex items-center gap-3 min-w-0">
                            <CategoryAvatar
                              category={cat}
                              size="md"
                              shape="square"
                            />
                            <span className="row-name text-sm font-semibold text-on">
                              {label}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-on-secondary">
                          {cat.items_count ?? 0}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-on-secondary">
                          {fieldCount}
                        </td>
                        {canWrite && (
                          <td className="px-4 py-2">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleEdit(cat)}
                                aria-label={t("common:a11y.editNamed", {
                                  name: label,
                                })}
                                title={t("common:actions.edit")}
                              >
                                <Pencil size={16} />
                              </Button>
                              <Button
                                variant="ghostDanger"
                                size="icon"
                                onClick={() => handleDelete(cat)}
                                disabled={deleteMutation.isPending}
                                aria-label={t("common:a11y.deleteNamed", {
                                  name: label,
                                })}
                                title={t("common:actions.delete")}
                              >
                                <Trash2 size={16} />
                              </Button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          }
          cards={
            <CategoryPhoneList
              categories={equipmentCategories}
              canWrite={canWrite}
              isDeletePending={deleteMutation.isPending}
              onEdit={handleEdit}
              onDelete={(cat) => void handleDelete(cat)}
            />
          }
        />
      )}

      <CategoryFormModal
        isOpen={showModal}
        editingCategory={editingCategory}
        contextTag="equipment"
        groupSuggestions={Array.from(
          new Set(
            allCategories
              .map((cat) => cat.group_label)
              .filter((g): g is string => Boolean(g)),
          ),
        ).sort()}
        onClose={() => {
          setShowModal(false);
          setEditingCategory(null);
        }}
      />
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
