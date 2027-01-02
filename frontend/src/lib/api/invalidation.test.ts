import { describe, it, expect, vi, type Mock } from "vitest";
import {
  QueryClient,
  QueryObserver,
  type QueryKey,
} from "@tanstack/react-query";
import { invalidateAfterWrite, invalidation } from "./invalidation";
import { moduleRegistry } from "@/module-sdk";
import "@/modules/maker/module";
import "@/modules/rentals/module";
import "@/modules/sales/module";
import { queryKeys as rentalsQueryKeys } from "@/modules/rentals/queryKeys";
import { queryKeys } from "@/hooks/queries/keys";
import { queryKeys as salesQueryKeys } from "@/modules/sales/queryKeys";
import { attentionCountsQuery } from "@/modules/shared/hooks/useAttentionCounts";

const makeClient = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  vi.spyOn(client, "invalidateQueries");
  return client;
};

/**
 * Core answers a document write does not change, or that are refreshed another
 * way. A new query key belongs either under what `invalidation.documents`
 * marks or in this list.
 */
const UNCHANGED: string[] = [
  // Settings, accounts and definitions that stock does not enter.
  "about",
  "admin",
  "aiConnections",
  "announcements",
  "apiKeys",
  "attestation",
  "documents.periods",
  "documents.pickOrderStrategies",
  "documents.presets",
  "documents.profile",
  "documents.putawayCapacity",
  "documents.putawayCapacityAll",
  "documents.putawayCapacitySetting",
  "documents.putawayCapacitySettings",
  "documents.putawayHomeSilenced",
  "documents.putawayReceivingModes",
  "documents.putawayRules",
  "documents.taxRateOfProduct",
  "documents.taxRates",
  "documents.taxRatesCategories",
  "documents.taxRatesCountry",
  "documents.typeConfigs",
  "inventory",
  "items.attachments",
  "labels",
  "mealPlans.all",
  "mealPlans.detail",
  "mealPlans.exclusions",
  "modules",
  "onboarding",
  "organization",
  "printing",
  "productTemplates.matches",
  "productTemplates.namesakes",
  "productTemplates.search",
  "publicLinks",
  "publicPage",
  "recipes.collections",
  "recipes.detail",
  "recipes.history",
  "recipes.ingredientDefaults",
  "recipes.ingredientDefaultsList",
  "recipes.ingredientDefaultsLookup",
  "recipes.ingredientStockUnits",
  "recipes.nutrition",
  "recipes.planned",
  "recipes.tags",
  "recipes.tagsFor",
  "recipes.unitConversions",
  "recipes.unitConversionsList",
  "recipes.unlinkedIngredients",
  "roles",
  "settings",
  "shoppingLists.active",
  "shoppingLists.all",
  "shoppingLists.detail",
  "storages.breadcrumb",
  "storages.types",
  "templatePreview",
  "templates",
  "uoms",
  "users",
  "webhooks",
  // Refreshed another way: an approval write calls `invalidation.approvals`, a
  // document's own approval is marked by the write that names it, the bell has
  // its own socket, a write that founds or edits a category calls
  // `invalidation.categories`, the audit log is read again after its short
  // staleTime, and a command palette search is asked anew as it is typed.
  "approvals",
  "auditLog",
  "categories",
  "commandPalette",
  "documents.approval",
  "documents.approvalAll",
  "documents.approvalRequirement",
  "notifications",
];

describe("invalidation helpers", () => {
  describe("items()", () => {
    it("invalidates items and stats caches", () => {
      const qc = makeClient();
      invalidation.items(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.items.all);
      expect(keys).toContainEqual(queryKeys.stats.all);
    });

    it("marks the record counts of the location tree and lists stale", () => {
      const qc = new QueryClient();
      const counted = [
        [...queryKeys.storages.tree, "exclude-module-contexts", "depth", 2],
        [...queryKeys.storages.all, "exclude-module-contexts"],
        queryKeys.storages.detail("s-1"),
      ];
      for (const key of counted) qc.setQueryData(key, []);
      invalidation.items(qc);
      for (const key of counted) {
        expect(qc.getQueryState(key)?.isInvalidated).toBe(true);
      }
    });

    it("marks the short-product rows stale, whichever module setting they were fetched under", () => {
      const qc = new QueryClient();
      for (const hidden of [true, false]) {
        qc.setQueryData([...queryKeys.stats.lowStock, hidden], []);
        qc.setQueryData(attentionCountsQuery(hidden).queryKey, {});
      }
      invalidation.items(qc);
      for (const hidden of [true, false]) {
        expect(
          qc.getQueryState([...queryKeys.stats.lowStock, hidden])
            ?.isInvalidated,
        ).toBe(true);
        expect(
          qc.getQueryState(attentionCountsQuery(hidden).queryKey)
            ?.isInvalidated,
        ).toBe(true);
      }
    });

    it("marks every product's all-locations total stale, and nothing else under the template root", () => {
      const qc = new QueryClient();
      qc.setQueryData(queryKeys.productTemplates.stock("t-1"), {});
      qc.setQueryData(queryKeys.productTemplates.stock("t-2"), {});
      qc.setQueryData(queryKeys.productTemplates.search("flour"), []);
      invalidation.items(qc);
      expect(
        qc.getQueryState(queryKeys.productTemplates.stock("t-1"))
          ?.isInvalidated,
      ).toBe(true);
      expect(
        qc.getQueryState(queryKeys.productTemplates.stock("t-2"))
          ?.isInvalidated,
      ).toBe(true);
      expect(
        qc.getQueryState(queryKeys.productTemplates.search("flour"))
          ?.isInvalidated,
      ).toBe(false);
    });

    it("also invalidates storage-items when storageId provided", () => {
      const qc = makeClient();
      invalidation.items(qc, "s-1");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.items.storageItems("s-1"));
    });
  });

  describe("storages()", () => {
    it("invalidates storages, storages-tree, items, stats", () => {
      const qc = makeClient();
      invalidation.storages(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.storages.all);
      expect(keys).toContainEqual(queryKeys.storages.tree);
      expect(keys).toContainEqual(queryKeys.items.all);
      expect(keys).toContainEqual(queryKeys.stats.all);
    });

    it("also invalidates individual storage when storageId provided", () => {
      const qc = makeClient();
      invalidation.storages(qc, "s-2");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.storages.detail("s-2"));
      expect(keys).toContainEqual(queryKeys.items.storageItems("s-2"));
    });
  });

  describe("storageDeleted()", () => {
    it("refreshes the location lists but never asks again for the deleted one", () => {
      const qc = new QueryClient();
      const gone = "s-gone";
      const asksForGone = [
        queryKeys.storages.detail(gone),
        [...queryKeys.storages.all, "breadcrumb", gone],
        [...queryKeys.storages.tree, "children", gone],
      ];
      const lists = [
        [...queryKeys.storages.all, "page", { limit: 50 }],
        [...queryKeys.storages.tree, "children", "s-parent"],
        queryKeys.items.all,
        queryKeys.stats.all,
      ];
      for (const key of [...asksForGone, ...lists]) qc.setQueryData(key, {});

      invalidation.storageDeleted(qc, gone);

      for (const key of asksForGone) {
        expect(qc.getQueryState(key)?.isInvalidated).toBe(false);
      }
      for (const key of lists) {
        expect(qc.getQueryState(key)?.isInvalidated).toBe(true);
      }
    });
  });

  describe("stats()", () => {
    it("invalidates stats caches", () => {
      const qc = makeClient();
      invalidation.stats(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.stats.all);
    });
  });

  describe("statistics freshness after a stock write", () => {
    // The stats prefix is the fix: naming the overview alone left the other
    // answers on their five-minute staleTime, and no refetch on focus ever
    // took them off it.
    const statisticsAnswers = [
      queryKeys.stats.overview,
      queryKeys.stats.byStorage,
      queryKeys.stats.byCategory,
      queryKeys.stats.expiryForecast,
      queryKeys.stats.costAnalysis("month"),
      queryKeys.stats.rotationAnalysis,
      queryKeys.stats.smartAlerts,
      queryKeys.stats.expenseForecast("month"),
      queryKeys.stats.purchasePatterns,
      queryKeys.stats.reconciliation,
    ];

    it.each([
      ["items", (qc: QueryClient) => invalidation.items(qc)],
      ["storages", (qc: QueryClient) => invalidation.storages(qc)],
      [
        "storageDeleted",
        (qc: QueryClient) => invalidation.storageDeleted(qc, "s-1"),
      ],
      ["stats", (qc: QueryClient) => invalidation.stats(qc)],
      ["stockTakes", (qc: QueryClient) => invalidation.stockTakes(qc)],
      ["equipment", (qc: QueryClient) => invalidation.equipment(qc)],
    ])("%s marks every statistics answer stale", (_name, write) => {
      const qc = new QueryClient({
        defaultOptions: { queries: { staleTime: 300_000 } },
      });
      for (const key of statisticsAnswers) qc.setQueryData(key, {});
      expect(qc.getQueryState(queryKeys.stats.byStorage)?.isInvalidated).toBe(
        false,
      );

      write(qc);

      for (const key of statisticsAnswers) {
        expect(qc.getQueryState(key)?.isInvalidated).toBe(true);
      }
    });
  });

  describe("shoppingLists()", () => {
    it("invalidates shopping list caches", () => {
      const qc = makeClient();
      invalidation.shoppingLists(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.shoppingLists.all);
      expect(keys).toContainEqual(queryKeys.shoppingLists.active);
    });
  });

  describe("recipes()", () => {
    it("invalidates recipes cache", () => {
      const qc = makeClient();
      invalidation.recipes(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.recipes.all());
    });

    it("also invalidates individual recipe when recipeId provided", () => {
      const qc = makeClient();
      invalidation.recipes(qc, "r-1");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.recipes.detail("r-1"));
    });

    it("invalidates the recipe-tags key too", () => {
      const qc = makeClient();
      invalidation.recipes(qc, "r-1");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      // New tags (e.g. from a freshly created recipe) must appear in the
      // filter bar without a page reload — the tags key lives outside the
      // ["recipes"] prefix, so every recipe mutation must not skip it.
      expect(keys).toContainEqual(queryKeys.recipes.tags);
    });
  });

  describe("organization()", () => {
    it("invalidates organization and members caches", () => {
      const qc = makeClient();
      invalidation.organization(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.organization.detail);
      expect(keys).toContainEqual(queryKeys.organization.members);
    });

    it("invalidates what the country supplies, so Warehouse settings read the new one without a reload", () => {
      const qc = makeClient();
      invalidation.organization(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.documents.taxRatesCountry);
    });
  });

  describe("notifications()", () => {
    it("invalidates notifications cache", () => {
      const qc = makeClient();
      invalidation.notifications(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.notifications.all);
    });
  });

  describe("admin()", () => {
    it("invalidates the admin family, so a changed user list is fetched again", () => {
      const qc = makeClient();
      invalidation.admin(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toEqual([queryKeys.admin.all]);
    });
  });

  describe("storageTypes()", () => {
    it("invalidates only the storage types, so a new type shows in the pickers without reloading every location", () => {
      const qc = makeClient();
      invalidation.storageTypes(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toEqual([queryKeys.storages.types]);
    });
  });

  describe("equipment()", () => {
    it("invalidates equipment, dashboard, models, maintenance, campaigns, items", () => {
      const qc = makeClient();
      invalidation.equipment(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.equipment.all);
      expect(keys).toContainEqual(queryKeys.equipment.dashboard);
      expect(keys).toContainEqual(queryKeys.equipment.models);
      expect(keys).toContainEqual(queryKeys.equipment.maintenance.all);
      expect(keys).toContainEqual(queryKeys.equipment.campaigns.list);
      expect(keys).toContainEqual(queryKeys.items.all);
    });

    it("also invalidates asset detail when itemId provided", () => {
      const qc = makeClient();
      invalidation.equipment(qc, "item-1");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.equipment.assets.detail("item-1"));
    });
  });

  describe("documents()", () => {
    it("invalidates documents cache", () => {
      const qc = makeClient();
      invalidation.documents(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.documents.all);
    });

    it("invalidates the documents list once, not again through the order caches", () => {
      // The list is a To do read, and its refresh restarts on each
      // invalidation. An order cache reached through documents() must not
      // invalidate the same list a second time.
      const qc = makeClient();
      invalidation.documents(qc, "doc-1");
      const keys = vi
        .mocked(qc.invalidateQueries)
        .mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey);
      expect(
        keys.filter(
          (key) =>
            JSON.stringify(key) === JSON.stringify(queryKeys.documents.all),
        ),
      ).toHaveLength(1);
    });

    it("also invalidates detail when docId provided", () => {
      const qc = makeClient();
      invalidation.documents(qc, "doc-1");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.documents.detail("doc-1"));
    });

    it("marks the order a receipt was posted against out of date", () => {
      // The order screen read its received quantities from a copy that
      // stayed fresh for five minutes after the goods were posted.
      const qc = new QueryClient();
      const orderKey = queryKeys.purchaseOrders.detail("po-1");
      qc.setQueryData(orderKey, { id: "po-1" });

      invalidation.documents(qc, "doc-1");

      expect(qc.getQueryState(orderKey)?.isInvalidated).toBe(true);
    });

    it("stops offering a supplier's order the receipt has just completed", () => {
      // The receive screen loads a supplier's open orders by list query;
      // a copy younger than the staleTime offered the order received a
      // moment ago when the reader chose Receive more.
      const qc = new QueryClient();
      const openOrdersKey = queryKeys.purchaseOrders.list({
        partner_id: "supplier-1",
        status: "CONFIRMED",
        limit: 50,
      });
      qc.setQueryData(openOrdersKey, [{ id: "po-1" }]);

      invalidation.documents(qc);

      expect(qc.getQueryState(openOrdersKey)?.isInvalidated).toBe(true);
    });
  });

  describe("stockMoves()", () => {
    it.each(["items", "documents", "stockTakes", "maker", "picking"] as const)(
      "%s refreshes recipe stock counts before the five-minute staleTime",
      async (writer) => {
        const qc = new QueryClient({
          defaultOptions: { queries: { retry: false, staleTime: 300_000 } },
        });
        const listKeys = [
          queryKeys.recipes.all(),
          queryKeys.recipes.all({ search: "soup", offset: 0, limit: 20 }),
          queryKeys.recipes.all({ is_favorite: true, offset: 20, limit: 20 }),
        ];
        const before = [
          { id: "r-1", ingredients_available: 2, ingredients_total: 2 },
        ];
        const after = [
          { id: "r-1", ingredients_available: 1, ingredients_total: 2 },
        ];
        for (const key of listKeys) qc.setQueryData(key, before);
        const nutritionKey = queryKeys.recipes.nutrition("r-1", 1);
        qc.setQueryData(nutritionKey, {});
        const queryFn = vi.fn(async () => after);
        const observer = new QueryObserver(qc, {
          queryKey: listKeys[0],
          queryFn,
          staleTime: 300_000,
        });
        const unsubscribe = observer.subscribe(() => {});
        try {
          expect(observer.getCurrentResult().isStale).toBe(false);

          invalidation[writer](qc);

          for (const key of listKeys) {
            expect(qc.getQueryState(key)?.isInvalidated).toBe(true);
          }
          expect(qc.getQueryState(nutritionKey)?.isInvalidated).toBe(false);
          await vi.waitFor(() =>
            expect(observer.getCurrentResult().data).toEqual(after),
          );
          expect(queryFn).toHaveBeenCalledTimes(1);
        } finally {
          unsubscribe();
          qc.clear();
        }
      },
    );

    it.each(["items", "documents", "stockTakes", "maker"] as const)(
      "%s marks the 'I can cook' answer and every open availability stale",
      (writer) => {
        const qc = new QueryClient({
          defaultOptions: { queries: { retry: false, staleTime: 300_000 } },
        });
        const keys = [
          queryKeys.recipes.available(),
          queryKeys.recipes.available({ limit: 20 }),
          queryKeys.recipes.availability("r-1", 2),
          queryKeys.recipes.availability("r-2", 1),
        ];
        const untouched = queryKeys.recipes.history("r-1");
        for (const key of [...keys, untouched]) qc.setQueryData(key, {});

        invalidation[writer](qc);

        for (const key of keys) {
          expect(qc.getQueryState(key)?.isInvalidated).toBe(true);
        }
        expect(qc.getQueryState(untouched)?.isInvalidated).toBe(false);
      },
    );

    it("invalidates the movement ledger", () => {
      const qc = makeClient();
      invalidation.stockMoves(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.stockMoves.all);
    });

    it("rides along with every writer of stock", () => {
      // The ledger is the answer to "what just happened?" — documents, quick
      // item ops, stock takes and production all write moves, so each of
      // their invalidations must stand it back up. A stale 30 s ledger said
      // "this document moved nothing" seconds after it moved ten units.
      for (const helper of [
        invalidation.documents,
        invalidation.items,
        invalidation.stockTakes,
        invalidation.maker,
        invalidation.picking,
      ]) {
        const qc = makeClient();
        helper.call(invalidation, qc);
        const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
          (c) => (c[0] as { queryKey: unknown }).queryKey,
        );
        expect(keys).toContainEqual(queryKeys.stockMoves.all);
      }
    });
  });

  describe("picking()", () => {
    it("invalidates items, the ledger, quants, lots and the recipe's availability", () => {
      const qc = makeClient();
      invalidation.picking(qc, "r-1");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.items.all);
      expect(keys).toContainEqual(queryKeys.stockMoves.all);
      expect(keys).toContainEqual(queryKeys.stockQuants.all);
      expect(keys).toContainEqual(queryKeys.stockLots.all);
      expect(keys).toContainEqual(queryKeys.recipes.availabilityAll("r-1"));
      expect(keys).toContainEqual(queryKeys.recipes.available());
    });

    it("invalidates the recipe's cooking history, so a session that just finished is listed", () => {
      const qc = makeClient();
      invalidation.picking(qc, "r-1");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.recipes.history("r-1"));
    });

    it("reaches the availability card whatever servings it asked for", () => {
      // The writer knows the recipe, not the servings the open card read —
      // without the prefix the key misses and the card keeps the old shelf.
      const qc = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      qc.setQueryData(queryKeys.recipes.availability("r-1", 3), {});

      invalidation.picking(qc, "r-1");

      expect(
        qc.getQueryState(queryKeys.recipes.availability("r-1", 3))
          ?.isInvalidated,
      ).toBe(true);
    });
  });

  describe("inventoryPeriods()", () => {
    it("invalidates periods cache", () => {
      const qc = makeClient();
      invalidation.inventoryPeriods(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.documents.periods);
    });
  });

  describe("mealPlans()", () => {
    it("invalidates meal plans and exclusions", () => {
      const qc = makeClient();
      invalidation.mealPlans(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.mealPlans.all());
      expect(keys).toContainEqual(queryKeys.mealPlans.exclusions);
    });

    it("also invalidates detail when planId provided", () => {
      const qc = makeClient();
      invalidation.mealPlans(qc, "plan-1");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.mealPlans.detail("plan-1"));
    });
  });

  describe("categories()", () => {
    it("invalidates categories", () => {
      const qc = makeClient();
      invalidation.categories(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.categories.all);
    });
  });

  describe("partners()", () => {
    it("invalidates partners cache", () => {
      const qc = makeClient();
      invalidation.partners(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.partners.all);
    });
  });

  describe("templates()", () => {
    it("invalidates templates for a module", () => {
      const qc = makeClient();
      invalidation.templates(qc, "equipment");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.templates.list("equipment"));
    });
  });

  describe("stockTakes()", () => {
    it("invalidates stock takes cache", () => {
      const qc = makeClient();
      invalidation.stockTakes(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.stockTakes.all);
    });

    it("also invalidates detail when id provided", () => {
      const qc = makeClient();
      invalidation.stockTakes(qc, "st-1");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.stockTakes.detail("st-1"));
    });

    it("marks the stock a completed count corrected stale, not only the take", () => {
      // Completing a take posts count corrections: the quantity on an open
      // item card, the archived list and every statistics answer read the
      // corrected stock, not the one from before the completion.
      const qc = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 300_000 } },
      });
      const itemDetail = queryKeys.items.detail("it-1");
      const archived = queryKeys.items.archived;
      const byCategory = queryKeys.stats.byCategory;
      for (const key of [itemDetail, archived, byCategory]) {
        qc.setQueryData(key, {});
      }

      invalidation.stockTakes(qc, "st-1");

      for (const key of [itemDetail, archived, byCategory]) {
        expect(qc.getQueryState(key)?.isInvalidated).toBe(true);
      }
    });
  });

  describe("announcements()", () => {
    it("invalidates admin and active announcements", () => {
      const qc = makeClient();
      invalidation.announcements(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(["admin", "announcements"]);
      expect(keys).toContainEqual(queryKeys.announcements.active);
    });
  });

  describe("approvals()", () => {
    it("invalidates the whole approvals namespace — workflows and requests", () => {
      const qc = makeClient();
      invalidation.approvals(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      // One root, not two keys: the shapes below are pinned literally
      // because the prefix the helper clears has to be the head of the keys
      // the module reads, or the invalidation reaches neither.
      expect(keys).toContainEqual(queryKeys.approvals.all);
      expect(queryKeys.approvals.all).toEqual(["approvals"]);
      expect(queryKeys.approvals.requests).toEqual(["approvals", "requests"]);
      expect(queryKeys.approvals.workflows).toEqual(["approvals", "workflows"]);
    });

    it("refreshes the bell, which a settled request has just emptied", () => {
      const qc = makeClient();
      invalidation.approvals(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.notifications.all);
    });
  });

  describe("modules()", () => {
    it("invalidates my modules cache", () => {
      const qc = makeClient();
      invalidation.modules(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.modules.my);
    });

    it("also invalidates the caches derived from the set", () => {
      // The storage-type picker is read by a core screen (the location edit)
      // and filled by whatever module is enabled: switching one off left its
      // types on screen for the cache's whole staleTime.
      const qc = makeClient();
      invalidation.modules(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.storages.types);
      expect(keys).toContainEqual(queryKeys.modules.focus);
    });

    it("also invalidates the webhook answers composed from the set", () => {
      // The Add webhook catalogue marks the events of modules that are off,
      // and each endpoint card says whether everything it listens to is
      // silent. Both are the server's answer to "who is enabled", so a
      // switch must refresh them as well, or a form opened afterwards keeps
      // offering the old set.
      const qc = new QueryClient();
      qc.setQueryData(queryKeys.webhooks.all, []);
      qc.setQueryData(queryKeys.webhooks.events("pl"), []);
      qc.setQueryData(queryKeys.webhooks.events("en"), []);
      invalidation.modules(qc);
      expect(qc.getQueryState(queryKeys.webhooks.all)?.isInvalidated).toBe(
        true,
      );
      // Every language the form may have asked in: the switch cannot know it.
      expect(
        qc.getQueryState(queryKeys.webhooks.events("pl"))?.isInvalidated,
      ).toBe(true);
      expect(
        qc.getQueryState(queryKeys.webhooks.events("en"))?.isInvalidated,
      ).toBe(true);
    });
  });

  describe("recipeTags()", () => {
    it("invalidates recipe tags cache", () => {
      const qc = makeClient();
      invalidation.recipeTags(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.recipes.tags);
    });
  });

  describe("apiKeys()", () => {
    it("invalidates API keys cache", () => {
      const qc = makeClient();
      invalidation.apiKeys(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.apiKeys.all);
    });
  });

  describe("purchaseOrders()", () => {
    it("invalidates purchase orders cache", () => {
      const qc = makeClient();
      invalidation.purchaseOrders(qc);
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.purchaseOrders.all);
      // The order's expected delivery is a To do task; ending or receiving
      // the order changes that list too.
      expect(keys).toContainEqual(queryKeys.documents.all);
    });

    it("also invalidates detail when poId provided", () => {
      const qc = makeClient();
      invalidation.purchaseOrders(qc, "po-1");
      const keys = (qc.invalidateQueries as unknown as Mock).mock.calls.map(
        (c) => (c[0] as { queryKey: unknown }).queryKey,
      );
      expect(keys).toContainEqual(queryKeys.purchaseOrders.detail("po-1"));
    });
  });

  describe("every Core answer after a document write", () => {
    // The key of each factory, by its path in the registry.
    const everyKey = (node: object, path = ""): [string, QueryKey][] =>
      Object.entries(node).flatMap(([name, entry]): [string, QueryKey][] => {
        const at = path ? `${path}.${name}` : name;
        if (Array.isArray(entry)) return [[at, entry]];
        if (typeof entry === "function") {
          // An empty list stands for an id and for a filter object alike.
          const build = entry as (...args: never[][]) => QueryKey;
          return [[at, build([], [], [], [])]];
        }
        return everyKey(entry as object, at);
      });

    it("is marked stale, or listed here as one a document does not change", () => {
      const qc = new QueryClient();
      const keys = everyKey(queryKeys);
      for (const [, key] of keys) qc.setQueryData(key, {});

      invalidation.documents(qc, "x");

      const left = keys
        .filter(([, key]) => !qc.getQueryState(key)?.isInvalidated)
        .map(([at]) => at);
      // A group with nothing marked is named once.
      const names = left.map((at) => {
        const group = at.slice(0, at.indexOf("."));
        const whole = keys
          .filter(([other]) => other.startsWith(`${group}.`))
          .every(([other]) => left.includes(other));
        return whole ? group : at;
      });
      expect([...new Set(names)].sort()).toEqual([...UNCHANGED].sort());
    });
  });

  describe("what a write leaves out of date in the modules", () => {
    // A module's screen answers from its own cache entry: an open sales order,
    // Maker's needs, the rental calendar. A receipt or a hand-out moves those
    // figures, so each event helper has to mark the entries stale.
    const staleClient = (keys: QueryKey[]) => {
      const qc = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 300_000 } },
      });
      for (const key of keys) qc.setQueryData(key, {});
      return qc;
    };
    const stale = (qc: QueryClient, key: QueryKey) =>
      qc.getQueryState(key)?.isInvalidated;

    const salesKeys: QueryKey[] = [
      salesQueryKeys.sales.start(),
      salesQueryKeys.sales.orders({ status: "CONFIRMED" }),
      salesQueryKeys.sales.order("order-1"),
      salesQueryKeys.sales.supply("product-1", "storage-1"),
    ];
    const makerKeys: QueryKey[] = [
      queryKeys.maker.needs({ date_from: "2020-01-01" }),
      queryKeys.maker.recipeAvailability("recipe-1", "4", undefined),
    ];
    const rentalKeys: QueryKey[] = [rentalsQueryKeys.rentals.today()];

    const stockWrites: [string, (qc: QueryClient) => void][] = [
      ["documents", (qc) => invalidation.documents(qc, "doc-1")],
      ["items", (qc) => invalidation.items(qc)],
      ["equipment", (qc) => invalidation.equipment(qc)],
      ["stockTakes", (qc) => invalidation.stockTakes(qc)],
    ];

    it.each(stockWrites)(
      "%s reaches Sales, Maker and Rentals",
      (_name, write) => {
        const keys = [...salesKeys, ...makerKeys, ...rentalKeys];
        const qc = staleClient(keys);

        write(qc);

        for (const key of keys) expect(stale(qc, key)).toBe(true);
      },
    );

    it("a purchase order reaches what counts goods on their way", () => {
      const qc = staleClient([...salesKeys, ...makerKeys, ...rentalKeys]);

      invalidation.purchaseOrders(qc, "po-1");

      for (const key of [...salesKeys, ...makerKeys]) {
        expect(stale(qc, key)).toBe(true);
      }
      // A rental shop lends what it has, not what it has ordered.
      for (const key of rentalKeys) expect(stale(qc, key)).toBe(false);
    });

    it("takes what a module registers, and nothing it did not name", () => {
      moduleRegistry.register({
        name: "probe",
        routes: [],
        staleAfter: { stock: [["probe", "shelf"]] },
      });
      const qc = staleClient([
        ["probe", "shelf"],
        ["probe", "settings"],
      ]);

      invalidation.stockMoves(qc);

      expect(stale(qc, ["probe", "shelf"])).toBe(true);
      expect(stale(qc, ["probe", "settings"])).toBe(false);
    });

    it("a document a module posted reaches the register, the reports and the partners", () => {
      const keys: QueryKey[] = [
        queryKeys.documents.register({ group_by: "type" }),
        queryKeys.documents.registerRows({ group: "WZ" }),
        queryKeys.stockAsOf.report({ date: "2020-01-31" }),
        queryKeys.stockAsOf.movement({ date_to: "2020-01-31" }),
        [...queryKeys.partners.all, { is_active: true }],
        queryKeys.partners.detail("partner-1"),
        queryKeys.productTemplates.detail("product-1"),
        queryKeys.recipes.cost("recipe-1", 4),
      ];
      const qc = staleClient(keys);

      invalidateAfterWrite(qc, "documents");

      for (const key of keys) expect(stale(qc, key)).toBe(true);
    });

    it.each(["documents", "equipment", "purchaseOrders"] as const)(
      "a module that says it wrote %s refreshes what Core does",
      (wrote) => {
        const coreKey = {
          documents: queryKeys.documents.all,
          equipment: queryKeys.equipment.all,
          purchaseOrders: queryKeys.purchaseOrders.all,
        }[wrote];
        const qc = staleClient([coreKey, ...salesKeys]);

        invalidateAfterWrite(qc, wrote);

        expect(stale(qc, coreKey)).toBe(true);
        expect(stale(qc, salesKeys[0])).toBe(true);
      },
    );
  });
});
