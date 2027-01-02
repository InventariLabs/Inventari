import { Suspense, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import type { StorageLocationNode } from "@/types";
import { TypedSlot } from "@/components/Slot";
import {
  AttentionCard,
  lazyPart,
  PageActions,
  useActiveProfilePending,
  useIsHomeProfile,
  useRecordOnPhone,
} from "@/module-sdk";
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
import { computeZones } from "@/modules/inventory/lib/storageZones";

const HomePhoneStart = lazyPart(
  () => import("@/modules/inventory/components/home/HomePhoneStart"),
);

/**
 * /inventory: the overview, or on a phone in a home the page that opens with its
 * products.
 */
export default function InventoryDashboard() {
  useAddProductHeader();
  const onPhone = useRecordOnPhone();
  const isHome = useIsHomeProfile();
  const isProfilePending = useActiveProfilePending();
  if (!onPhone) return <Overview />;
  // The two pages share nothing, so neither is drawn before the profile says which.
  if (isProfilePending) return <StartSkeleton />;
  if (!isHome) return <Overview />;
  return (
    <Suspense fallback={<StartSkeleton />}>
      <HomePhoneStart />
    </Suspense>
  );
}

function StartSkeleton() {
  return (
    <div aria-busy="true" className="space-y-3">
      {["h-20", "h-16", "h-64"].map((height) => (
        <div
          key={height}
          className={cn("animate-pulse rounded-xl bg-surface-inset", height)}
        />
      ))}
    </div>
  );
}

/**
 * The overview: what needs attention, what each storage place is made of,
 * then recent moves beside what other modules offer. Every number comes from lists the
 * module's screens already ask for (no dashboard endpoint); other modules enter through
 * slots.
 */
function Overview() {
  const { t } = useTranslation(["common", "items"]);
  const { enabledModules } = useModules();
  // Recent moves share their row only when the aside slot is filled.
  const hasAside =
    moduleRegistry.getSlotComponents("dashboard_activity_aside", enabledModules)
      .length > 0;

  // Counts what the products list shows, so it hides module-owned rows the same way.
  const excludeModuleContexts = !useShowModuleData();
  // Same locations as the Storages tab.
  const {
    data: storageTree,
    isError: isTreeError,
    isPending: isTreePending,
    error: treeError,
    refetch: refetchTree,
  } = useStoragesTree(undefined, {
    excludeModuleContexts,
    // Cards are the places directly under each top level, so two levels.
    depth: 2,
  });
  const { data: totals, isPending: areTotalsPending } = useItemAggregates({
    exclude_module_contexts: excludeModuleContexts,
  });
  // Shared with the storages list, so they agree on what a card is.
  const storageZones: StorageLocationNode[] = useMemo(
    () => (storageTree ? computeZones(storageTree) : []),
    [storageTree],
  );
  const attention = useDashboardAttention({
    excludeModuleContexts,
    zones: storageZones,
  });
  const [isReplenishOpen, setIsReplenishOpen] = useState(false);

  // A count that did not arrive is omitted, never read as zero.
  const products = totals
    ? t("common:dashboard.productCount", { count: totals.product_count })
    : null;
  // "N products in M places" counts only places holding products; without a product
  // count, all places.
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
  // "All under control" is about products; with none, the quiet line says that.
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
        // Which line is true is unknown until the totals answer.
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
          // The replenish button belongs to shopping lists. `contents` keeps an empty
          // slot wrapper from taking a gap. With no products there is nothing to
          // replenish.
          totals && totals.product_count > 0 ? (
            <TypedSlot
              name="dashboard_replenish_action"
              data={{ onOpen: () => setIsReplenishOpen(true) }}
              className="contents"
            />
          ) : undefined
        }
      />

      {/* The widget contract wants an org id the user record lacks, so it gets "". */}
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

      {/* Opening the preview creates no list; only deciding to buy does. */}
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
