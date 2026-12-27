import { useState, useEffect, useRef } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { extractApiError, isNotFoundError } from "@/lib/errors";
import { QueryError, StaleRecordNotice } from "@/components/ui/QueryResult";
import { RecordNotFound } from "@/components/ui/RecordNotFound";
import { Plus, Trash2, ShoppingCart, BookOpen } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { TypedSlot } from "@/components/Slot";
import { useOrganizationCurrency } from "@/hooks/useOrganizationCurrency";
import { useConfirm } from "@/hooks/useConfirm";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import Button from "@/components/ui/Button";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanWrite } from "@/hooks/useCanWrite";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { FrozenListNotice } from "../components/FrozenListNotice";
import { ShoppingListItemCard } from "../components/ShoppingListItemCard";
import { ShoppingListRows } from "../components/ShoppingListRows";
import { useModules } from "@/contexts/ModulesContext";
import AddFromRecipesModal from "../components/AddFromRecipesModal";
import { invalidation } from "@/lib/api/invalidation";
import {
  useShoppingListDetail,
  useToggleShoppingItem,
  useClearPurchasedItems,
  useDeleteShoppingItem,
  useConvertToPO,
  useUpdateShoppingList,
} from "../hooks/useShoppingLists";
import { useTickFocus } from "../hooks/useTickFocus";
import { PageActions, useRecordOnPhone, type PageAction } from "@/module-sdk";
import type { ShoppingListWithItems } from "../types/shopping";

const isFrozen = (status: string | undefined) =>
  status !== undefined && status !== "active";

/** What can be done with the lines of a list as a whole. */
function listOffers(
  list: ShoppingListWithItems | undefined,
  poEnabled: boolean,
) {
  const items = list?.items ?? [];
  const convertible = items.some((i) => !i.is_purchased && i.template_id);
  return {
    offersConvert: poEnabled && convertible,
    clearable: items.filter((i) => i.is_purchased).length,
  };
}

function listHeaderActions(
  t: TFunction<"shopping_lists">,
  offers: {
    recipesEnabled: boolean;
    offersConvert: boolean;
    clearable: number;
    converting: boolean;
  },
  on: Record<"fromRecipes" | "add" | "convert" | "clear", () => void>,
): PageAction[] {
  const actions: (PageAction | false)[] = [
    offers.recipesEnabled && {
      id: "from-recipes",
      label: t("addFromRecipes.title"),
      icon: <BookOpen size={16} aria-hidden="true" />,
      variant: "outline",
      onSelect: on.fromRecipes,
    },
    {
      id: "add",
      role: "create",
      label: t("common:actions.add", { defaultValue: "Product" }),
      icon: <Plus size={16} aria-hidden="true" />,
      onSelect: on.add,
    },
    offers.offersConvert && {
      id: "convert",
      label: t("detail.convertToPo", {
        defaultValue: "Convert to Purchase Order",
      }),
      icon: <ShoppingCart size={16} aria-hidden="true" />,
      only: "phone",
      disabled: offers.converting,
      onSelect: on.convert,
    },
    offers.clearable > 0 && {
      id: "clear-purchased",
      label: t("detail.clearPurchased", {
        count: offers.clearable,
        defaultValue: `Clear purchased (${offers.clearable})`,
      }),
      icon: <Trash2 size={16} aria-hidden="true" />,
      only: "phone",
      destructive: true,
      onSelect: on.clear,
    },
  ];
  return actions.filter((action) => action !== false);
}

export default function ShoppingListDetailPage() {
  const { t } = useTranslation("shopping_lists");
  const currency = useOrganizationCurrency();
  const { id } = useParams<{ id: string }>();
  const { confirm, confirmDialogProps } = useConfirm();
  const [showAddModal, setShowAddModal] = useState(false);
  const [showRecipesModal, setShowRecipesModal] = useState(false);
  const { setHeader } = useModulePageHeader();
  const mayWrite = useCanWrite("shopping_lists");
  const { isModuleEnabled } = useModules();
  const recipesEnabled = isModuleEnabled("recipes");
  const poEnabled = isModuleEnabled("purchase_orders");
  const queryClient = useQueryClient();
  const isPhone = useRecordOnPhone();

  const {
    data: list,
    isLoading,
    isLoadingError,
    error,
    refetch,
  } = useShoppingListDetail(id);
  const holdTickFocus = useTickFocus(list);
  const toggleMutation = useToggleShoppingItem(id!);
  const clearMutation = useClearPurchasedItems(id!);
  const deleteItemMutation = useDeleteShoppingItem(id!);
  const convertMutation = useConvertToPO(id!);
  const updateListMutation = useUpdateShoppingList();
  // A completed or archived list is frozen: the server refuses every change
  // to its lines until it is reactivated, so the screen offers none.
  const frozen = isFrozen(list?.status);
  const canWrite = mayWrite && !frozen;
  // On a phone the whole list's own actions are in the header's menu, so the
  // effect below offers what the rows above the list offer from `md` up.
  const { offersConvert, clearable } = listOffers(list, poEnabled);
  const converting = convertMutation.isPending;
  // The handlers need the loaded list, so they are declared past the early
  // returns and reach the header through this ref.
  const listActions = useRef({ convert: () => {}, clear: () => {} });

  useEffect(() => {
    if (!list) return;
    const pending = list.items?.filter((i) => !i.is_purchased) || [];
    const purchased = list.items?.filter((i) => i.is_purchased) || [];
    setHeader({
      title: list.name ?? undefined,
      subtitle: `${t("detail.toBuyCount", { count: pending.length })} · ${t("detail.purchasedCount", { count: purchased.length })}`,
      backTo: "/shopping-lists",
      actions: canWrite ? (
        <PageActions
          size="default"
          actions={listHeaderActions(
            t,
            { recipesEnabled, offersConvert, clearable, converting },
            {
              fromRecipes: () => setShowRecipesModal(true),
              add: () => setShowAddModal(true),
              convert: () => listActions.current.convert(),
              clear: () => listActions.current.clear(),
            },
          )}
        />
      ) : undefined,
    });
  }, [
    list,
    setHeader,
    t,
    recipesEnabled,
    canWrite,
    offersConvert,
    clearable,
    converting,
  ]);

  const handleReactivate = async () => {
    if (!id) return;
    try {
      await updateListMutation.mutateAsync({ id, status: "active" });
      toast.success(t("detail.reactivated"));
    } catch (error) {
      toast.error(extractApiError(error, t("detail.errorReactivate")));
    }
  };

  const handleTogglePurchased = async (
    itemId: string,
    currentStatus: boolean,
  ) => {
    holdTickFocus(itemId, currentStatus);
    try {
      await toggleMutation.mutateAsync({ itemId, currentStatus });
    } catch (error) {
      toast.error(extractApiError(error, t("detail.errorUpdateItem")));
    }
  };

  const handleClearPurchased = async () => {
    if (!id) return;
    if (
      !(await confirm({
        title: t("detail.clearPurchased", {
          count: purchasedItems.length,
          defaultValue: "Clear purchased",
        }),
        message: t("detail.confirmClearPurchased"),
        variant: "danger",
      }))
    )
      return;
    try {
      await clearMutation.mutateAsync();
      toast.success(t("detail.successClearPurchased"));
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t("detail.errorClearPurchased", {
            defaultValue: "Failed to clear list",
          }),
        ),
      );
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!id) return;
    if (
      !(await confirm({
        title: t("common:actions.delete"),
        message: t("detail.confirmDeleteItem"),
        variant: "danger",
      }))
    )
      return;
    try {
      await deleteItemMutation.mutateAsync(itemId);
      toast.success(t("detail.successDeleteItem"));
    } catch (error) {
      toast.error(extractApiError(error, t("detail.errorDeleteItem")));
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    );
  }

  // A list that was deleted is not a failed request, and the reader can act on
  // only one of the two.
  if (isLoadingError && !isNotFoundError(error)) {
    return <QueryError error={error} onRetry={() => void refetch()} />;
  }

  if (!list) {
    return (
      <RecordNotFound
        title={t("detail.listNotFound")}
        pageTitle={t("title")}
        backTo="/shopping-lists"
        backLabel={t("detail.backToLists")}
      />
    );
  }

  const pendingItems = list.items?.filter((i) => !i.is_purchased) || [];
  const purchasedItems = list.items?.filter((i) => i.is_purchased) || [];
  const convertibleCount = pendingItems.filter((i) => i.template_id).length;
  const poSkippedCount = pendingItems.length - convertibleCount;

  const handleConvertToPO = async () => {
    if (!id) return;
    if (
      !(await confirm({
        title: t("detail.convertToPo", {
          defaultValue: "Convert to Purchase Order",
        }),
        message: [
          t("detail.confirmConvertGrouped", { count: convertibleCount }),
          t("detail.confirmConvertSkipped", { count: poSkippedCount }),
        ].join(" "),
      }))
    )
      return;
    try {
      const result = await convertMutation.mutateAsync(undefined);
      toast.success(
        t("detail.convertToPoSuccess", {
          number: result.po_number,
          defaultValue: `Purchase order ${result.po_number} created`,
        }),
      );
    } catch (error) {
      toast.error(
        extractApiError(
          error,
          t("detail.convertToPoError", {
            defaultValue: "Failed to create purchase order",
          }),
        ),
      );
    }
  };

  listActions.current = {
    convert: () => void handleConvertToPO(),
    clear: () => void handleClearPurchased(),
  };

  return (
    <div className="flex flex-col gap-4 md:gap-6">
      <ReadOnlyNotice module="shopping_lists" />
      <StaleRecordNotice error={error} onRetry={() => void refetch()} />
      {frozen && (
        <FrozenListNotice
          status={list.status}
          canReactivate={mayWrite}
          onReactivate={handleReactivate}
          busy={updateListMutation.isPending}
        />
      )}
      {offersConvert && canWrite && (
        <div className="flex justify-end max-md:hidden">
          <Button
            variant="outline"
            size="sm"
            onClick={handleConvertToPO}
            disabled={convertMutation.isPending}
            leftIcon={<ShoppingCart size={14} />}
          >
            {t("detail.convertToPo", {
              defaultValue: "Convert to Purchase Order",
            })}
          </Button>
        </div>
      )}
      {purchasedItems.length > 0 && canWrite && (
        <div className="flex justify-end max-md:hidden">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleClearPurchased}
            className="text-red-600 hover:bg-red-50"
          >
            <Trash2 size={14} />
            {t("detail.clearPurchased", {
              count: purchasedItems.length,
              defaultValue: `Clear purchased (${purchasedItems.length})`,
            })}
          </Button>
        </div>
      )}

      {isPhone ? (
        <ShoppingListRows
          pending={pendingItems}
          purchased={purchasedItems}
          currency={currency}
          canWrite={canWrite}
          recipesEnabled={recipesEnabled}
          onToggle={(item) =>
            void handleTogglePurchased(item.id, item.is_purchased)
          }
          onDelete={(item) => void handleDeleteItem(item.id)}
          onAdd={() => setShowAddModal(true)}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {pendingItems.map((item) => (
            <ShoppingListItemCard
              key={item.id}
              canWrite={canWrite}
              item={item}
              currency={currency}
              onToggle={() => handleTogglePurchased(item.id, item.is_purchased)}
              onDelete={() => handleDeleteItem(item.id)}
            />
          ))}
          {purchasedItems.map((item) => (
            <ShoppingListItemCard
              key={item.id}
              canWrite={canWrite}
              item={item}
              currency={currency}
              onToggle={() => handleTogglePurchased(item.id, item.is_purchased)}
              onDelete={() => handleDeleteItem(item.id)}
            />
          ))}

          {list.items?.length === 0 && (
            <div className="col-span-full bg-surface-card rounded-3xl p-12 text-center border border-dashed border-border">
              <ShoppingCart size={48} className="mx-auto mb-4 text-on-muted" />
              <h3 className="text-base md:text-xl font-semibold text-on mb-2">
                {t("detail.empty")}
              </h3>
              {canWrite && (
                <p className="text-on-secondary mb-5 md:mb-8">
                  {recipesEnabled
                    ? t("detail.emptySubtitleRecipes", {
                        defaultValue: "Add items manually or from a recipe.",
                      })
                    : t("detail.emptySubtitle", {
                        defaultValue: "Add items manually.",
                      })}
                </p>
              )}
              {canWrite && (
                <Button onClick={() => setShowAddModal(true)} className="gap-2">
                  <Plus size={20} />
                  {t("detail.addItem")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {showAddModal && (
        <TypedSlot
          name="shopping_list_add_item"
          data={{
            listId: id!,
            onClose: () => setShowAddModal(false),
            onSuccess: () => {
              setShowAddModal(false);
              invalidation.shoppingLists(queryClient);
            },
          }}
        />
      )}
      {showRecipesModal && id && (
        <AddFromRecipesModal
          listId={id}
          onClose={() => setShowRecipesModal(false)}
          onSuccess={() => {
            setShowRecipesModal(false);
            invalidation.shoppingLists(queryClient);
          }}
        />
      )}
      <ConfirmDialog {...confirmDialogProps} />
    </div>
  );
}
