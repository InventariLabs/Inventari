import { api, getEveryPage } from "@/lib/api/client";
import type { components } from "@/types/api-generated";
import type { ListedElsewhere } from "@/modules/shared/lib/shoppingOverlap";
import type {
  ShoppingList,
  ShoppingListWithItems,
  ShoppingListItem,
  ShoppingListItemInput,
  ShoppingSuggestionPreview,
  ShoppingSuggestionResponse,
  ConvertToPOResponse,
} from "@/modules/shopping_lists/types/shopping";

/** What the "from recipes" sheet shows of one recipe. */
export type RecipeOption = Pick<
  components["schemas"]["RecipeList"],
  "id" | "name" | "image_url" | "tags"
>;

export const shoppingListsApi = {
  // ── Recipes, as the "from recipes" sheet reads them ──
  // The recipes module's HTTP routes: that module prices a recipe against
  // stock and owns the route that does it. Its files are not this module's
  // to import — recipes may be off, and an import cannot be.
  listRecipes: async (params: {
    search?: string;
    limit: number;
  }): Promise<{ items: RecipeOption[]; total: number }> => {
    const response = await api.get<{ items: RecipeOption[]; total: number }>(
      "/recipes",
      { params },
    );
    return response.data;
  },

  addFromRecipes: async (data: {
    recipe_ids: string[];
    shopping_list_id: string;
  }): Promise<{
    added_count: number;
    /** Existing open lines whose quantity changed, raised or lowered. */
    changed_count?: number;
    /** Lines already on the list that the recipes needed more of, topped up. */
    raised_count?: number;
    /** Open recipe lines dropped because nothing is short for them. */
    removed_count?: number;
    /** Goods the recipes need that the list already asks for in full. */
    already_listed_count?: number;
    /** Lines written that another open list still asks for too. */
    on_other_lists?: ListedElsewhere[];
  }> => {
    const response = await api.post<{
      added_count: number;
      changed_count?: number;
      raised_count?: number;
      removed_count?: number;
      already_listed_count?: number;
      on_other_lists?: ListedElsewhere[];
    }>("/recipes/shopping-list/add-from-recipes", data);
    return response.data;
  },

  /** The lists a new item can go on, newest first. A completed list is
   *  frozen and an archived one is gone, so every "put this on the list"
   *  door asks this, never `getAll`, which still returns completed lists. */
  getTargets: async (): Promise<ShoppingList[]> => {
    return getEveryPage<ShoppingList>("/shopping-lists", { status: "active" });
  },

  getAll: async (activeOnly: boolean = true): Promise<ShoppingList[]> => {
    return getEveryPage<ShoppingList>("/shopping-lists", {
      active_only: activeOnly,
    });
  },

  getById: async (id: string): Promise<ShoppingListWithItems> => {
    const response = await api.get<ShoppingListWithItems>(
      `/shopping-lists/${id}`,
    );
    return response.data;
  },

  create: async (data: { name?: string }): Promise<ShoppingList> => {
    const response = await api.post<ShoppingList>("/shopping-lists", data);
    return response.data;
  },

  update: async (
    id: string,
    data: { name?: string; status?: string },
  ): Promise<ShoppingList> => {
    const response = await api.put<ShoppingList>(`/shopping-lists/${id}`, data);
    return response.data;
  },

  delete: async (id: string): Promise<void> => {
    await api.delete(`/shopping-lists/${id}`);
  },

  addItem: async (
    listId: string,
    data: ShoppingListItemInput,
  ): Promise<ShoppingListItem> => {
    const response = await api.post<ShoppingListItem>(
      `/shopping-lists/${listId}/items`,
      data,
    );
    return response.data;
  },

  addItemsBulk: async (
    listId: string,
    items: ShoppingListItemInput[],
  ): Promise<ShoppingListItem[]> => {
    const response = await api.post<ShoppingListItem[]>(
      `/shopping-lists/${listId}/items/bulk`,
      items,
    );
    return response.data;
  },

  toggleItemPurchased: async (
    listId: string,
    itemId: string,
  ): Promise<ShoppingListItem> => {
    const response = await api.patch<ShoppingListItem>(
      `/shopping-lists/${listId}/items/${itemId}/purchase`,
    );
    return response.data;
  },

  toggleItemUnpurchased: async (
    listId: string,
    itemId: string,
  ): Promise<ShoppingListItem> => {
    const response = await api.patch<ShoppingListItem>(
      `/shopping-lists/${listId}/items/${itemId}/unpurchase`,
    );
    return response.data;
  },

  deleteItem: async (listId: string, itemId: string): Promise<void> => {
    await api.delete(`/shopping-lists/${listId}/items/${itemId}`);
  },

  clearPurchasedItems: async (listId: string): Promise<void> => {
    await api.delete(`/shopping-lists/${listId}/items/purchased`);
  },

  generateSuggestions: async (
    listId: string,
  ): Promise<ShoppingSuggestionResponse> => {
    const response = await api.post<ShoppingSuggestionResponse>(
      `/shopping-lists/${listId}/suggestions/generate`,
    );
    return response.data;
  },

  /** What the app would propose buying, with no list to propose it onto.
   *  The dashboard creates no empty list simply to have an id for
   *  this read, so Cancel has no list to take back. */
  previewSuggestions: async (params?: {
    include_low_stock?: boolean;
    include_frequent?: boolean;
    include_expiring?: boolean;
  }): Promise<ShoppingSuggestionPreview> => {
    const response = await api.get<ShoppingSuggestionPreview>(
      `/shopping-lists/suggestions`,
      { params },
    );
    return response.data;
  },

  /** The active list to put things on, making one only if there is none.
   *  Nothing calls this while a reader is merely looking: a preview
   *  creates nothing, and this runs when they have chosen to buy. */
  ensureActiveList: async (): Promise<ShoppingList> => {
    const active = await shoppingListsApi.getTargets();
    return active[0] ?? (await shoppingListsApi.create({}));
  },

  convertToPo: async (
    listId: string,
    supplierId?: string,
  ): Promise<ConvertToPOResponse> => {
    const response = await api.post<ConvertToPOResponse>(
      `/shopping-lists/${listId}/convert-to-po`,
      { supplier_id: supplierId ?? null },
    );
    return response.data;
  },
};
