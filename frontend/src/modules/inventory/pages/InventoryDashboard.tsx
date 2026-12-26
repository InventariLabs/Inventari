import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import type { StorageLocationNode } from "@/types";
import { TypedSlot } from "@/components/Slot";
import { AttentionCard, PageActions } from "@/module-sdk";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useCanAddProduct } from "@/hooks/useCanWrite";
import { cn } from "@/lib/utils";
import { useStoragesTree } from "@/modules/shared/hooks/useStorages";
import { useModules } from "@/contexts/ModulesContext";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { useItemAggregates } from "@/modules/inventory/hooks/useItems";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import DashboardStorages from "@/modules/inventory/components/DashboardStorages";
import { DashboardRecentMoves } from "@/modules/inventory/components/dashboard/DashboardRecentMoves";
import { useDashboardAttention } from "@/modules/inventory/hooks/useDashboardAttention";

/**
 * The cards the inventory dashboard opens on: the children of every top-level
 * location, plus the top-level location itself whenever it holds anything a
 * card would otherwise hide.
 */
function computeZones(storageTree: StorageLocationNode[]) {
  return storageTree.flatMap((site) =>
    site.children.length === 0 || site.items_count > 0
      ? [site, ...site.children]
      : site.children,
  );
}

/**
 * InventoryDashboard — the overview at /inventory.
 *
 * One skeleton, top to bottom: what needs attention (or one line saying
 * nothing does), what each storage place is made of, then what happened
 * lately beside what other modules keep going (the active shopping list).
 * Every number comes from a list the module's own screens already ask for —
 * there is no dashboard endpoint. What belongs to another module reaches the
 * screen through a slot: the replenish door and its modal, and the card
 * beside the recent moves.
 */
export default function InventoryDashboard() {
  const { t } = useTranslation(["common", "items"]);
  const { enabledModules } = useModules();
  // The recent moves share their row with the aside only when something
  // fills it; alone they take the whole width.
  const hasAside =
    moduleRegistry.getSlotComponents("dashboard_activity_aside", enabledModules)
      .length > 0;
  useAddProductHeader();

  // The products count has to count the rows the products list will show.
  // The list hides what a vertical module owns, and so does this.
  const excludeModuleContexts = !useShowModuleData();
  // "Storage places" answers the same question as the Storages tab, so it
  // has to answer it with the same locations.
  const {
    data: storageTree,
    isError: isTreeError,
    isPending: isTreePending,
    error: treeError,
    refetch: refetchTree,
  } = useStoragesTree(undefined, {
    excludeModuleContexts,
    // The cards are the places directly under each top-level place, so two
    // levels; the rest of the tree is not this screen's business.
    depth: 2,
  });
  const { data: totals, isPending: areTotalsPending } = useItemAggregates({
    exclude_module_contexts: excludeModuleContexts,
  });
  // The same one level the storages list shows as cards, shared with it so
  // the two screens cannot disagree about what a card is.
  const storageZones: StorageLocationNode[] = useMemo(
    () => (storageTree ? computeZones(storageTree) : []),
    [storageTree],
  );
  const attention = useDashboardAttention({
    excludeModuleContexts,
    zones: storageZones,
  });
  const [isReplenishOpen, setIsReplenishOpen] = useState(false);

  // A count that did not arrive is left out of the sentence, never read as
  // zero: "0 products" over a failed request is the screen lying.
  const products = totals
    ? t("common:dashboard.productCount", { count: totals.product_count })
    : null;
  // "6 products in 5 places" says where the products are, so an empty place is
  // not one of them; with no product count the sentence is about the places.
  const holding = storageZones.filter(
    (zone) => zone.subtree_items_count > 0,
  ).length;
  const places = !storageTree
    ? null
    : !products
      ? t("common:dashboard.placeCount", { count: storageZones.length })
      : holding > 0
        ? t("common:dashboard.inPlaces", { count: holding })
        : null;
  const holdings = [products, places].filter(Boolean).join(" ");
  // "All under control" is a claim about products: with none there is nothing
  // to be well, so the quiet line says that instead.
  const noProducts = totals?.product_count === 0;
  // Otherwise it says what the workspace holds in all.
  const summary = noProducts
    ? t("common:dashboard.attention.emptyHint")
    : holdings
      ? t("common:dashboard.attention.summaryInAll", { summary: holdings })
      : undefined;

  return (
    <div className="space-y-4 md:space-y-6">
      <ReadOnlyNotice module="items" />
      <AttentionCard
        variant="strip"
        heading={t("common:dashboard.attention.partial")}
        chips={[
          {
            key: "all",
            count: attention.counts?.records,
            href: "/inventory/items?filter=needs-attention",
          },
          {
            key: "expired",
            count: attention.counts?.expired,
            href: "/inventory/items?filter=expired",
          },
          {
            key: "expiring",
            count: attention.counts?.expiring_soon,
            href: "/inventory/items?filter=expiring",
          },
          {
            key: "low",
            count: attention.counts?.low_stock,
            href: "/inventory/items?filter=low-stock",
          },
        ]}
        summary={summary}
        quiet={{
          okText: noProducts
            ? t("items:empty.title")
            : t("common:dashboard.attention.quiet"),
          neutral: noProducts,
          linkLabel: t("common:dashboard.products"),
          linkHref: "/inventory/items",
        }}
        // Until the totals answer, nobody knows which of the two lines is true.
        loading={attention.isLoading || areTotalsPending}
        unavailable={
          attention.isError
            ? {
                message: t("common:dashboard.attention.unavailable"),
                retryLabel: t("common:actions.retry"),
                onRetry: attention.refetch,
                forbidden: attention.isForbidden,
                partialLabel: t("common:dashboard.attention.partial"),
              }
            : undefined
        }
        actions={
          // The suggestions become a shopping list, so the door is the
          // shopping lists' to draw. `contents` keeps the slot's wrapper out
          // of the row: an empty one would still take a gap. An organization
          // with no products has nothing to replenish, and the slot's rule
          // about stock in use elsewhere would explain an absence nobody sees.
          totals && totals.product_count > 0 ? (
            <TypedSlot
              name="dashboard_replenish_action"
              data={{ onOpen: () => setIsReplenishOpen(true) }}
              className="contents"
            />
          ) : undefined
        }
      />

      {/* The widget contract wants the org id; the user record has never
          carried one, so this slot has always received the empty string. */}
      <TypedSlot name="dashboard_widgets" data={{ organizationId: "" }} />

      <DashboardStorages
        storageZones={storageZones}
        composition={attention.composition}
        loadFailed={isTreeError}
        loading={isTreePending}
        loadError={treeError}
        onRetry={() => void refetchTree()}
      />

      <div
        className={cn(
          "grid gap-4 md:gap-6",
          hasAside && "lg:grid-cols-[7fr_5fr]",
        )}
      >
        <DashboardRecentMoves />
        <TypedSlot
          name="dashboard_activity_aside"
          data={{}}
          className="contents"
        />
      </div>

      {/* Looking at a proposal is not agreeing to one: the preview opens
          without creating a list, and a list is made when somebody decides
          to buy something. */}
      <TypedSlot
        name="dashboard_replenish_modal"
        data={{
          isOpen: isReplenishOpen,
          onClose: () => setIsReplenishOpen(false),
        }}
      />
    </div>
  );
}

/** "Add product" in the module header, for those who may add one. */
function useAddProductHeader() {
  const { t } = useTranslation("items");
  const { setHeader } = useModulePageHeader();
  const canAddProduct = useCanAddProduct();
  const navigate = useNavigate();
  useEffect(() => {
    setHeader({
      actions: canAddProduct ? (
        <PageActions
          size="default"
          actions={[
            {
              id: "add-product",
              label: t("items:addProduct"),
              icon: <Plus size={16} aria-hidden="true" />,
              role: "create",
              variant: "primary",
              onSelect: () => navigate("/inventory/items/add"),
            },
          ]}
        />
      ) : undefined,
    });
  }, [t, setHeader, canAddProduct, navigate]);
}
