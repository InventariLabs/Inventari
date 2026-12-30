import {
  partialMatchKey,
  type Query,
  type QueryClient,
} from "@tanstack/react-query";
import { queryKeys } from "@/hooks/queries/keys";
import { moduleRegistry } from "@/lib/moduleRegistry/registry";
import type { DataChange } from "@/lib/moduleRegistry/moduleInterfaces";

/**
 * Centralised cache invalidation helpers; use these instead of scattering raw
 * `queryClient.invalidateQueries` calls.
 *
 * Every `queryKey:` property and every key given to `invalidateQueries` is built
 * from `queryKeys`; `scripts/check-invalidation-keys.mjs` fails on a literal
 * array, on a key held in a variable or local registry, and on an invalidated
 * root no registered key starts with. Keys passed positionally to
 * `setQueryData` / `getQueryData` / `fetchQuery` are not read. Files that still
 * hold a local registry are listed, with an owner and an expiry, in
 * `invalidation-keys-baseline.json`.
 *
 * A module's queries are not named here: each module lists in `staleAfter` the
 * ones a kind of write leaves out of date, and `tellModules` marks them.
 *
 * Every statistics answer sits under the `["stats"]` prefix, so a stock write
 * invalidates `queryKeys.stats.all` and reaches all of them.
 */

/** Mark what the registered modules declared for this kind of write. An entry
 * already invalidated is left alone: one write can be of both kinds, and the
 * second must not cancel and restart the fetch the first one started. */
function tellModules(queryClient: QueryClient, change: DataChange) {
  const declared = moduleRegistry
    .getAllRegisteredModules()
    .flatMap(
      (name) => moduleRegistry.getModule(name)?.staleAfter?.[change] ?? [],
    );
  queryClient.invalidateQueries({
    predicate: (query) =>
      !query.state.isInvalidated &&
      declared.some((key) => partialMatchKey(query.queryKey, key)),
  });
}

/** The order lists, the named detail and what the modules count from an order.
 * A document write uses this beside its own list, so that `documents.all` is
 * not invalidated a second time. */
function invalidateOrderCaches(queryClient: QueryClient, poId?: string) {
  queryClient.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all });
  if (poId) {
    queryClient.invalidateQueries({
      queryKey: queryKeys.purchaseOrders.detail(poId),
    });
  }
  tellModules(queryClient, "purchaseOrders");
}

export const invalidation = {
  /** Invalidate the movement ledger. Every writer of moves goes through a
   * helper that also calls this: documents, quick item ops, stock takes and
   * production. Otherwise the ledger's 30 s staleTime reads as "this document
   * moved nothing". */
  stockMoves(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.stockMoves.all });
    // The recipe answers measured on the shelf: the filtered lists carry stock
    // counts (their second key part is the params object), "what can I cook"
    // is `["recipes", "available", ...]`, and an open card's availability and
    // cost are `["recipes", "detail", id, "availability" | "cost", ...]`.
    // History and nutrition do not depend on stock and are left alone.
    queryClient.invalidateQueries({
      queryKey: queryKeys.recipes.all(),
      predicate: (query) =>
        typeof query.queryKey[1] !== "string" ||
        query.queryKey[1] === "available" ||
        query.queryKey[3] === "availability" ||
        query.queryKey[3] === "cost",
    });
    // Reports read off the ledger, and what is proposed or offered from what
    // stands on the shelves.
    queryClient.invalidateQueries({
      queryKey: queryKeys.stockAsOf.allReports,
    });
    queryClient.invalidateQueries({
      queryKey: queryKeys.stockAsOf.allMovements,
    });
    queryClient.invalidateQueries({
      queryKey: queryKeys.documents.putawayOccupancyAll,
    });
    queryClient.invalidateQueries({
      queryKey: queryKeys.shoppingLists.suggestionsAll,
    });
    queryClient.invalidateQueries({
      queryKey: queryKeys.mealPlans.suggestionsAll,
    });
    tellModules(queryClient, "stock");
  },

  /** Invalidate item-related caches, optionally scoped to storage or detail. */
  items(queryClient: QueryClient, storageId?: string) {
    queryClient.invalidateQueries({ queryKey: queryKeys.items.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.items.archived });
    queryClient.invalidateQueries({ queryKey: queryKeys.stats.all });
    // The location tree and lists carry how many records stand in each place.
    queryClient.invalidateQueries({ queryKey: queryKeys.storages.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.storages.tree });
    this.stockMoves(queryClient);
    queryClient.invalidateQueries({ queryKey: queryKeys.items.allSearches });
    // Under the template root: "is the catalog empty", each product's
    // definition (its valuation rate) and its "In all locations" total,
    // `["product-templates", id, "stock"]`. The mutation cannot say which
    // product it touched, so all of them. Searches carry no stock figure.
    queryClient.invalidateQueries({
      queryKey: queryKeys.productTemplates.all,
      predicate: (query) =>
        query.queryKey.length <= 2 || query.queryKey[2] === "stock",
    });
    // A location's products list is a separate key. Without a `storageId` all
    // of them go: an edit may have moved the product between two shelves. A
    // list left stale for the five-minute staleTime reads like a save that did
    // not work.
    queryClient.invalidateQueries({
      queryKey: storageId
        ? queryKeys.items.storageItems(storageId)
        : queryKeys.items.allStorageItems,
    });
  },

  /** Invalidate all storage-related caches. */
  storages(queryClient: QueryClient, storageId?: string) {
    queryClient.invalidateQueries({ queryKey: queryKeys.storages.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.storages.tree });
    queryClient.invalidateQueries({ queryKey: queryKeys.items.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.stats.all });
    if (storageId) {
      queryClient.invalidateQueries({
        queryKey: queryKeys.storages.detail(storageId),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.items.storageItems(storageId),
      });
    }
  },

  /** After a location is deleted: what `storages()` refreshes, except the keys
   * that name the deleted location. The screen that deleted it is still
   * mounted when the refresh fires, and refetching its card, path or branch
   * would log a 404. */
  storageDeleted(queryClient: QueryClient, storageId: string) {
    const namesOther = (query: Query) => !query.queryKey.includes(storageId);
    queryClient.invalidateQueries({
      queryKey: queryKeys.storages.all,
      predicate: namesOther,
    });
    queryClient.invalidateQueries({
      queryKey: queryKeys.storages.tree,
      predicate: namesOther,
    });
    queryClient.invalidateQueries({ queryKey: queryKeys.items.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.stats.all });
  },

  /** Invalidate every statistics answer, overview included. */
  stats(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.stats.all });
  },

  /** Invalidate shopping list caches. */
  shoppingLists(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.shoppingLists.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.shoppingLists.active });
    // Writing to a list changes what the engine still proposes: an added item
    // becomes a duplicate the next preview filters out. Stale suggestions
    // would keep offering a run that opens an empty modal.
    queryClient.invalidateQueries({
      queryKey: queryKeys.shoppingLists.suggestionsAll,
    });
  },

  /** Invalidate recipe caches. */
  recipes(queryClient: QueryClient, recipeId?: string) {
    queryClient.invalidateQueries({ queryKey: queryKeys.recipes.all() });
    // The tags key lives outside the ["recipes"] prefix.
    queryClient.invalidateQueries({ queryKey: queryKeys.recipes.tags });
    if (recipeId) {
      queryClient.invalidateQueries({
        queryKey: queryKeys.recipes.detail(recipeId),
      });
    }
  },

  /** Invalidate the availability answers behind the "Add missing" button.
   * Changing the "Always at home" exclusions re-decides which missing
   * ingredients still need buying. */
  recipeAvailability(queryClient: QueryClient) {
    queryClient.invalidateQueries({
      predicate: (query) =>
        query.queryKey[0] === "recipes" && query.queryKey[3] === "availability",
    });
  },

  /** Invalidate label caches. */
  labels(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.labels.all });
  },

  /** Invalidate webhook caches. */
  webhooks(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.webhooks.all });
    // A test is a delivery, and its toast sends the reader to the delivery
    // pages when it fails. They sit under a root of their own,
    // `["webhook-deliveries", …]`, which the prefix above never reaches.
    queryClient.invalidateQueries({
      queryKey: queryKeys.webhooks.deliveriesAll,
    });
  },

  /** Invalidate organization caches. */
  organization(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.organization.detail });
    queryClient.invalidateQueries({ queryKey: queryKeys.organization.members });
    // Read from the organization's country: the rate offer and the partner
    // tax-ID rule in Warehouse settings.
    queryClient.invalidateQueries({
      queryKey: queryKeys.documents.taxRatesCountry,
    });
  },

  /**
   * Who holds which right has changed: a member's role, a member gone, a
   * role's permissions. The roles and the approval verdicts ("a stage nobody
   * can decide", a request that cannot be decided) are computed from them.
   *
   * `removedRoleId`, a role just deleted, is left out: the members key sits
   * under the roles prefix, and asking for the members of a role that no
   * longer exists answers 400.
   */
  rights(queryClient: QueryClient, removedRoleId?: string) {
    queryClient.invalidateQueries({
      queryKey: queryKeys.roles.all,
      // The second element of a ["roles", …] key names the role it asks about.
      predicate: removedRoleId
        ? (query) => query.queryKey[1] !== removedRoleId
        : undefined,
    });
    invalidation.approvals(queryClient);
  },

  /** Invalidate admin caches. */
  admin(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.all });
  },

  /** Invalidate notification caches. */
  notifications(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all });
  },

  /** Invalidate storage-type caches. */
  storageTypes(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.storages.types });
  },

  /** Invalidate purchase order caches. */
  purchaseOrders(queryClient: QueryClient, poId?: string) {
    invalidateOrderCaches(queryClient, poId);
    // An expected delivery leaves the To do list when its order closes,
    // cancels or is received in full.
    queryClient.invalidateQueries({ queryKey: queryKeys.documents.all });
  },

  /** Invalidate equipment caches. */
  equipment(queryClient: QueryClient, itemId?: string) {
    queryClient.invalidateQueries({ queryKey: queryKeys.equipment.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.equipment.dashboard });
    queryClient.invalidateQueries({ queryKey: queryKeys.equipment.models });
    queryClient.invalidateQueries({
      queryKey: queryKeys.equipment.maintenance.all,
    });
    queryClient.invalidateQueries({
      queryKey: queryKeys.equipment.campaigns.list,
    });
    // Retiring, archiving, purging, restoring and importing assets are item
    // writes: the register, the archived list and the statistics read them.
    this.items(queryClient);
    if (itemId) {
      queryClient.invalidateQueries({
        queryKey: queryKeys.equipment.assets.detail(itemId),
      });
    }
  },

  /** Invalidate document caches. */
  documents(queryClient: QueryClient, docId?: string) {
    queryClient.invalidateQueries({ queryKey: queryKeys.documents.all });
    // Receipts, issues, transfers, corrections and returns are stock writes:
    // each changes the product list, the quants, the lots and the statistics.
    // With the global five-minute staleTime and no refetch on focus they are
    // refreshed here, once, rather than by a short staleTime on each screen.
    this.items(queryClient);
    queryClient.invalidateQueries({ queryKey: queryKeys.stockQuants.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.stockLots.all });
    // A partner's turnover, document count and held goods are counted from
    // documents; a document moves the assets and counted records it names.
    queryClient.invalidateQueries({ queryKey: queryKeys.partners.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.equipment.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.stockTakes.all });
    // A receipt that names order lines moves what the order has received, and
    // an undone one moves it back.
    invalidateOrderCaches(queryClient);
    if (docId) {
      queryClient.invalidateQueries({
        queryKey: queryKeys.documents.detail(docId),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.documents.approval(docId),
      });
    }
  },

  /** Invalidate inventory period caches. */
  inventoryPeriods(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.documents.periods });
  },

  /** Invalidate putaway rule caches. */
  putawayRules(queryClient: QueryClient) {
    queryClient.invalidateQueries({
      queryKey: queryKeys.documents.putawayRules,
    });
  },

  /** Invalidate meal plan caches. */
  mealPlans(queryClient: QueryClient, planId?: string) {
    queryClient.invalidateQueries({ queryKey: queryKeys.mealPlans.all() });
    queryClient.invalidateQueries({
      queryKey: queryKeys.mealPlans.exclusions,
    });
    if (planId) {
      queryClient.invalidateQueries({
        queryKey: queryKeys.mealPlans.detail(planId),
      });
    }
  },

  /** Invalidate category caches. */
  categories(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.categories.all });
  },

  /** Invalidate partner caches. */
  partners(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.partners.all });
  },

  /** Invalidate template caches for a module. */
  templates(queryClient: QueryClient, module: string) {
    queryClient.invalidateQueries({
      queryKey: queryKeys.templates.list(module),
    });
  },

  /** Invalidate stock take caches. Completing a take posts its count
   * corrections as stock moves, so it is also a stock write. */
  stockTakes(queryClient: QueryClient, id?: string) {
    queryClient.invalidateQueries({
      queryKey: queryKeys.stockTakes.all,
    });
    this.items(queryClient);
    if (id) {
      queryClient.invalidateQueries({
        queryKey: queryKeys.stockTakes.detail(id),
      });
    }
  },

  /** Invalidate what says a picking session is open or finished: the recipe's
   * page and every meal plan. Opening a session moves no stock. */
  pickingSession(queryClient: QueryClient, recipeId: string) {
    // `exact`: availability and history hang under the same key and move only
    // when stock does.
    queryClient.invalidateQueries({
      queryKey: queryKeys.recipes.detail(recipeId),
      exact: true,
    });
    this.mealPlans(queryClient);
  },

  /** Invalidate what a picking session moved. A scan, an undo, a cancel, and
   * the finished screen putting the stock back or closing it out all write the
   * shelves and the ledger, like any other stock write. */
  picking(queryClient: QueryClient, recipeId?: string) {
    if (recipeId) this.pickingSession(queryClient, recipeId);
    this.items(queryClient);
    queryClient.invalidateQueries({ queryKey: queryKeys.stockQuants.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.stockLots.all });
    if (recipeId) {
      // Through the prefix, so that every servings value an open card has read
      // is refreshed, not only the one this call knows.
      queryClient.invalidateQueries({
        queryKey: queryKeys.recipes.availabilityAll(recipeId),
      });
      // "What can I cook": a pick can change which recipes are cookable.
      queryClient.invalidateQueries({
        queryKey: queryKeys.recipes.available(),
      });
      // The finished session is a new (or continued) row of the cooking
      // history.
      queryClient.invalidateQueries({
        queryKey: queryKeys.recipes.history(recipeId),
      });
    }
  },

  /** Invalidate announcement caches (admin + active). */
  announcements(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.admin.announcements });
    queryClient.invalidateQueries({
      queryKey: queryKeys.announcements.active,
    });
  },

  /** Invalidate approval caches. */
  approvals(queryClient: QueryClient) {
    // Through the root, which covers the request queue, the workflow list and
    // any approvals key added later.
    queryClient.invalidateQueries({ queryKey: queryKeys.approvals.all });
    // The documents "Awaiting My Approval" queue renders the same requests.
    queryClient.invalidateQueries({
      queryKey: queryKeys.documents.awaitingApproval,
    });
    // A settled request marks its own "waiting for your decision" notices read
    // on the server; the bell only polls every five minutes.
    this.notifications(queryClient);
  },

  /** Invalidate module list caches. */
  modules(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.modules.my });
    // Entering or leaving focus mode changes the enabled set as well.
    queryClient.invalidateQueries({ queryKey: queryKeys.modules.focus });
    // Caches DERIVED from the enabled set belong here beside the list itself.
    // The storage-type picker of a location edit offers types an enabled
    // module contributed.
    queryClient.invalidateQueries({ queryKey: queryKeys.storages.types });
    // The webhook screen reads the set twice: the catalogue that says which
    // events must wait for a module, and each endpoint's "silent" badge (every
    // event it listens to belongs to a module that is off). The server composes
    // both, and neither the module list's prefix nor the webhooks helper
    // reaches both roots.
    queryClient.invalidateQueries({ queryKey: queryKeys.webhooks.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.webhooks.eventsAll });
  },

  /** Invalidate recipe tag caches. */
  recipeTags(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.recipes.tags });
  },

  /** Invalidate API key caches. */
  apiKeys(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys.all });
  },

  /** Invalidate maker caches (BoM + production orders + breakdown). */
  maker(queryClient: QueryClient, orderId?: string) {
    queryClient.invalidateQueries({ queryKey: queryKeys.maker.all });
    this.stockMoves(queryClient);
    if (orderId) {
      queryClient.invalidateQueries({
        queryKey: queryKeys.maker.productionDetail(orderId),
      });
    }
  },
};

/**
 * For a module's own write whose effect reaches screens it does not own: name
 * what it wrote, and Core's screens and every module's are refreshed as after
 * the same write made in Core.
 */
export function invalidateAfterWrite(
  queryClient: QueryClient,
  wrote: "documents" | "equipment" | "purchaseOrders",
) {
  invalidation[wrote](queryClient);
}
