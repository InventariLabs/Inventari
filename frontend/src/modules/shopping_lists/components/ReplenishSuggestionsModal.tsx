import { useState, useEffect, useMemo } from "react";
import { X, Sparkles, Package, Loader2, Minus, Plus, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import Button from "@/components/ui/Button";
import { QueryError, StaleRecordNotice } from "@/components/ui/QueryResult";
import { Sheet, SheetActions, SheetFooter } from "@/components/ui/Sheet";
import { toast } from "sonner";
import type {
  ShoppingList,
  ShoppingListItemInput,
  SuggestedItem,
} from "@/modules/shopping_lists/types/shopping";
import { toAmount } from "@/utils/formatters";
import type { TFunction } from "i18next";
import {
  useAddShoppingItemsToAList,
  useShoppingSuggestionsPreview,
} from "@/modules/shopping_lists/hooks/useShoppingLists";
import { shoppingListsApi } from "@/modules/shopping_lists/api/shopping-lists";
import { REPLENISH_SUGGESTION_SOURCES } from "../constants/replenishSources";
import { extractApiError } from "@/lib/errors";
import { unitLabel } from "@/lib/i18nHelpers";
import { Checkbox } from "@/module-sdk";

/** The tap may have created the list, so the toast names it and opens it. */
function announceAdded(
  t: TFunction,
  navigate: (to: string) => void,
  list: ShoppingList,
  count: number,
) {
  toast.success(
    t("shopping_lists:toasts.addedToList", { count, name: list.name }),
    {
      action: {
        label: t("shopping_lists:toasts.openList"),
        onClick: () => navigate(`/shopping-lists/${list.id}`),
      },
    },
  );
}

interface ReplenishSuggestionsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * A row's identity across a refetch, when its position may shift. Low-stock and
 * consumption proposals name a template, not an item, and two templates may share a
 * name, so the ids come first. Source, name and position are the last resort; no
 * current source sends a row without an id.
 */
function suggestionKey(s: SuggestedItem, index: number): string {
  return s.item_id ?? s.template_id ?? `${s.source}:${s.name}:${index}`;
}

/**
 * Lets the defaults effect skip an equal write: a refetch hands it a new array with
 * equal rows, and a state write per pass is a render loop.
 */
function sameDefaults(
  prev: Record<string, number>,
  next: Record<string, number>,
): boolean {
  const keys = Object.keys(prev);
  return (
    keys.length === Object.keys(next).length &&
    keys.every((key) => prev[key] === next[key])
  );
}

/** The chosen suggestions as shopping-list rows, with the reader's changes. */
function rowsToAdd(
  selectedKeys: string[],
  suggestions: SuggestedItem[],
  quantities: Record<string, number>,
  priorities: Record<string, number>,
): ShoppingListItemInput[] {
  return suggestions
    .map((s, i) => ({ s, key: suggestionKey(s, i) }))
    .filter(({ key }) => selectedKeys.includes(key))
    .map(({ s, key }) => {
      return {
        item_id: s.item_id ?? undefined,
        template_id: s.template_id ?? undefined,
        category_id: s.category_id ?? undefined,
        name: s.name,
        quantity: quantities[key] || toAmount(s.quantity) || 1,
        uom_id: s.uom_id ?? undefined,
        priority: priorities[key] ?? s.priority ?? 0,
        estimated_price: s.estimated_price ?? undefined,
        notes: s.notes ?? undefined,
      };
    });
}

/** The row's three buttons read the same on every row; these say which row. */
function suggestionActionNames(t: TFunction, name: string) {
  return {
    urgent: t("shopping_lists:modal.urgentNamed", { name }),
    decrease: t("shopping_lists:modal.decreaseNamed", { name }),
    increase: t("shopping_lists:modal.increaseNamed", { name }),
  };
}

export default function ReplenishSuggestionsModal({
  isOpen,
  onClose,
}: ReplenishSuggestionsModalProps) {
  const { t } = useTranslation(["common", "shopping_lists"]);
  const navigate = useNavigate();
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [priorities, setPriorities] = useState<Record<string, number>>({});

  // The same sources the dashboard's button asks with. By default the engine returns
  // every source, expired products included, which is not a shortage.
  const {
    data: suggestionsData,
    isLoading,
    isError,
    error,
    refetch,
  } = useShoppingSuggestionsPreview(isOpen, REPLENISH_SUGGESTION_SOURCES);
  const unread = isError && !suggestionsData;

  const suggestions = useMemo(
    () => suggestionsData?.suggestions || [],
    [suggestionsData?.suggestions],
  );

  // The sheet stays mounted while closed, so each opening clears the ticks, quantities
  // and priorities; otherwise a tick from an earlier visit would survive Cancel.
  useEffect(() => {
    if (!isOpen) return;
    // Keep the same empty array: this effect runs for every new array the query
    // returns, and a state write per pass is a render loop.
    setSelectedKeys((prev) => (prev.length === 0 ? prev : []));
    if (suggestions.length === 0) return;
    // Nothing starts ticked, so a hasty click cannot add the whole list. Quantities and
    // priorities are only defaults, keyed by the row's identity, not its position.
    const initialQuantities: Record<string, number> = {};
    const initialPriorities: Record<string, number> = {};
    suggestions.forEach((s, i) => {
      const key = suggestionKey(s, i);
      initialQuantities[key] = toAmount(s.quantity) ?? 1;
      initialPriorities[key] = s.priority || 0;
    });
    setQuantities((prev) =>
      sameDefaults(prev, initialQuantities) ? prev : initialQuantities,
    );
    setPriorities((prev) =>
      sameDefaults(prev, initialPriorities) ? prev : initialPriorities,
    );
  }, [suggestions, isOpen]);

  // The list is created only when the reader adds something, not when the preview
  // opens.
  const addItemsMutation = useAddShoppingItemsToAList();

  const handleToggleItem = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleUpdateQuantity = (key: string, delta: number) => {
    setQuantities((prev) => ({
      ...prev,
      [key]: Math.max(1, (prev[key] || 1) + delta),
    }));
  };

  const handleTogglePriority = (key: string) => {
    setPriorities((prev) => ({
      ...prev,
      [key]: prev[key] === 2 ? 0 : 2,
    }));
  };

  const handleConfirm = () => {
    const itemsToAdd = rowsToAdd(
      selectedKeys,
      suggestions,
      quantities,
      priorities,
    );

    if (itemsToAdd.length === 0) {
      onClose();
      return;
    }

    void (async () => {
      let list: ShoppingList;
      try {
        list = await shoppingListsApi.ensureActiveList();
      } catch (error) {
        toast.error(
          extractApiError(error, t("shopping_lists:toasts.addItemsFailed")),
        );
        return;
      }
      addItemsMutation.mutate(
        { listId: list.id, items: itemsToAdd },
        {
          onSuccess: (data) => {
            announceAdded(t, navigate, list, (data as unknown[]).length);
            onClose();
          },
          onError: (error: unknown) => {
            const err = error as { response?: { status?: number } };
            if (err?.response?.status === 404) {
              toast.error(t("shopping_lists:toasts.shoppingListGone"));
            } else {
              toast.error(
                extractApiError(
                  error,
                  t("shopping_lists:toasts.addItemsFailed"),
                ),
              );
            }
          },
        },
      );
    })();
  };

  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      maxWidth="md"
      zIndex="confirm"
      aria-label={t("dashboard.replenishModalTitle")}
      className="overflow-hidden"
    >
      {/* Handle for mobile */}
      <div className="w-12 h-1.5 bg-surface-inset rounded-full mx-auto my-3 sm:hidden shrink-0" />

      {/* Header */}
      <div className="px-5 py-5 border-b flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-primary-50 text-on-primary rounded-xl flex items-center justify-center shrink-0">
            <Sparkles size={20} />
          </div>
          <div>
            <h3 className="text-base md:text-lg font-semibold text-on leading-none md:leading-none">
              {t("dashboard.replenishModalTitle")}
            </h3>
            <p className="text-xs text-on-secondary mt-1">
              {t("dashboard.replenishModalDesc")}
            </p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("common:a11y.close")}
          className="text-on-muted"
        >
          <X size={18} />
        </Button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-2">
        {!unread && (
          <StaleRecordNotice error={error} onRetry={() => void refetch()} />
        )}
        {isLoading ? (
          <div className="py-12 flex flex-col items-center justify-center gap-3">
            <Loader2 className="animate-spin text-primary-600" size={32} />
            <p className="text-sm font-medium text-on-muted">
              {t("messages.loading")}
            </p>
          </div>
        ) : unread ? (
          <QueryError error={error} onRetry={() => void refetch()} />
        ) : suggestions.length === 0 ? (
          <div className="py-24 text-center">
            <div className="w-16 h-16 bg-surface text-on-muted rounded-full flex items-center justify-center mx-auto mb-4">
              <Package size={32} />
            </div>
            <p className="text-on-muted font-medium">
              {t("dashboard.noSuggestions")}
            </p>
          </div>
        ) : (
          suggestions.map((item, index) => {
            const key = suggestionKey(item, index);
            const isSelected = selectedKeys.includes(key);
            const currentQty = quantities[key] || item.quantity || 1;
            const isUrgent = priorities[key] === 2;
            const names = suggestionActionNames(t, item.name);
            return (
              <div
                key={key}
                className={`flex flex-col p-3 rounded-xl transition-all border ${
                  isSelected
                    ? isUrgent
                      ? "bg-red-50 border-red-100"
                      : "bg-primary-50 border-primary-100"
                    : "bg-transparent border-transparent hover:bg-surface"
                }`}
              >
                <div className="flex items-center justify-between">
                  {/* A real checkbox in a label: the whole area is the target and
                      Tab reaches it. */}
                  <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                    <Checkbox
                      checked={isSelected}
                      onChange={() => handleToggleItem(key)}
                      className={`h-5 w-5 shrink-0 rounded-md ${
                        isUrgent ? "accent-red-600" : "accent-primary-600"
                      }`}
                    />
                    <div className="row-name">
                      <p
                        className={`row-name font-semibold text-sm ${
                          isSelected
                            ? isUrgent
                              ? "text-red-900"
                              : "text-on"
                            : "text-on"
                        }`}
                      >
                        {item.name}
                      </p>
                      {item.notes && (
                        <p className="row-name text-[10px] text-on-secondary italic">
                          {item.notes}
                        </p>
                      )}
                    </div>
                  </label>

                  <div className="flex shrink-0 items-center gap-2">
                    {/* Priority toggle */}
                    <Button
                      variant="ghost"
                      size="iconSm"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTogglePriority(key);
                      }}
                      className={`${
                        isUrgent
                          ? "bg-red-600 text-white shadow-sm ring-2 ring-red-100 hover:bg-red-600 active:bg-red-600"
                          : "bg-surface-raised text-on-muted hover:text-on-secondary"
                      }`}
                      title={names.urgent}
                      aria-label={names.urgent}
                      aria-pressed={isUrgent}
                    >
                      <Zap
                        size={14}
                        fill={isUrgent ? "currentColor" : "none"}
                      />
                    </Button>

                    {/* Quantity controls */}
                    <div className="flex items-center gap-1 bg-surface-card p-0.5 rounded-lg border border-border shadow-sm">
                      <Button
                        variant="ghost"
                        size="iconSm"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUpdateQuantity(key, -1);
                        }}
                        aria-label={names.decrease}
                        className="rounded-md text-on-muted"
                      >
                        <Minus size={14} />
                      </Button>
                      <div className="min-w-[36px] text-center flex flex-col items-center">
                        <span className="text-xs font-medium text-on leading-none">
                          {currentQty}
                        </span>
                        {/* No unit shows nothing, never "pcs": that would order
                            pieces of something measured in grams. */}
                        <span className="text-[10px] font-medium text-on-muted">
                          {unitLabel(t, item.uom_symbol)}
                        </span>
                      </div>
                      <Button
                        variant="ghost"
                        size="iconSm"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUpdateQuantity(key, 1);
                        }}
                        aria-label={names.increase}
                        className="rounded-md text-on-muted"
                      >
                        <Plus size={14} />
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer */}
      <SheetFooter>
        <SheetActions>
          <Button onClick={onClose} variant="outline">
            {t("actions.cancel")}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={
              addItemsMutation.isPending ||
              unread ||
              (suggestions.length > 0 && selectedKeys.length === 0)
            }
          >
            {addItemsMutation.isPending ? (
              <Loader2 className="animate-spin" size={16} />
            ) : (
              t("dashboard.addSelected", { count: selectedKeys.length })
            )}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
