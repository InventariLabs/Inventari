import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftRight, Blocks, Package, ShoppingBag } from "lucide-react";
import {
  SlotContent,
  TypedSlot,
  useSlotContributions,
} from "@/components/Slot";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useHasPermission } from "@/hooks/useHasPermission";
import {
  Tabs,
  TabsContent,
  TabTiles,
  useQueuedSearchParams,
  type SlotContribution,
  type SlotDataMap,
  type SlotTab,
  type TabTile,
} from "@/module-sdk";
import { DashboardRecentMoves } from "@/modules/inventory/components/dashboard/DashboardRecentMoves";
import { useShowModuleData } from "@/modules/settings/hooks/useOrganization";
import { RowsSkeleton } from "./RowsSkeleton";
import { StartAttention } from "./StartAttention";
import { StartPlaces } from "./StartPlaces";
import { StartProducts } from "./StartProducts";

/** The tile the page opens with, which its address therefore leaves out. */
const FIRST_TILE = "products";

type Aside = SlotDataMap["dashboard_activity_aside"];
const AS_TILE: Aside = { layout: "tile" };
const UNDER_THE_LIST: Aside = {};

/**
 * The modules' contributions, parted into tiles and the rest. One without a tab, or
 * whose key another tile holds, still stands on the page, under the list.
 */
function useModuleTiles() {
  const contributions = useSlotContributions("dashboard_activity_aside");
  return useMemo(() => {
    const taken = new Set([FIRST_TILE, "places", "moves"]);
    const tiles: Array<SlotContribution & { tab: SlotTab }> = [];
    const rest: SlotContribution[] = [];
    for (const contribution of contributions) {
      const { tab } = contribution;
      if (tab && !taken.has(tab.key)) {
        taken.add(tab.key);
        tiles.push({ ...contribution, tab });
      } else {
        rest.push(contribution);
      }
    }
    return { tiles, rest };
  }, [contributions]);
}

/**
 * The start page on a phone: what needs attention in two lines, then tiles that switch
 * the list under them, opening on the products added last. Only the open list is
 * mounted, so only it asks the server. The open tile is in the address, so Back from a
 * product or a place returns to the same list.
 */
export default function PhoneStart() {
  const { t } = useTranslation(["common", "inventory"]);
  const [searchParams, writeParams] = useQueuedSearchParams();
  const excludeModuleContexts = !useShowModuleData();
  const modules = useModuleTiles();

  // A module's tile is filtered by its own permission in `useSlotContributions`.
  const readsPlaces = useHasPermission("locations:read");
  const readsMoves = useHasPermission("items:read");
  const tiles: TabTile[] = [
    {
      value: FIRST_TILE,
      label: t("inventory:nav.items"),
      icon: ShoppingBag,
    },
    ...(readsPlaces
      ? [{ value: "places", label: t("inventory:nav.storages"), icon: Package }]
      : []),
    ...(readsMoves
      ? [
          {
            value: "moves",
            label: t("inventory:nav.moves"),
            icon: ArrowLeftRight,
          },
        ]
      : []),
    ...modules.tiles.map(({ tab }) => ({
      value: tab.key,
      label: t(tab.label),
      icon: tab.icon ?? Blocks,
    })),
  ];
  // A tile that is not there, or a mistyped address, opens the products.
  const asked = searchParams.get("tab");
  const open = tiles.find(({ value }) => value === asked)?.value ?? FIRST_TILE;
  const openTile = (value: string) =>
    writeParams((next) => {
      if (value === FIRST_TILE) next.delete("tab");
      else next.set("tab", value);
    });

  return (
    <div className="space-y-3">
      <ReadOnlyNotice module="items" />
      <StartAttention excludeModuleContexts={excludeModuleContexts} />

      <Tabs defaultValue={FIRST_TILE} value={open} onValueChange={openTile}>
        <TabTiles
          tiles={tiles}
          aria-label={t("common:dashboard.tiles.label")}
        />
        <TabsContent value={FIRST_TILE} className="mt-3">
          <StartProducts excludeModuleContexts={excludeModuleContexts} />
        </TabsContent>
        <TabsContent value="places" className="mt-3">
          <StartPlaces excludeModuleContexts={excludeModuleContexts} />
        </TabsContent>
        <TabsContent value="moves" className="mt-3">
          <DashboardRecentMoves headOutside />
        </TabsContent>
        {modules.tiles.map(({ tab, component }) => (
          <TabsContent key={tab.key} value={tab.key} className="mt-3">
            <SlotContent
              component={component}
              data={AS_TILE}
              fallback={<RowsSkeleton />}
            />
          </TabsContent>
        ))}
      </Tabs>

      {modules.rest.map(({ component }, index) => (
        <SlotContent key={index} component={component} data={UNDER_THE_LIST} />
      ))}
      {/* The widget contract wants an org id the user record lacks, so it gets "". */}
      <TypedSlot name="dashboard_widgets" data={{ organizationId: "" }} />
    </div>
  );
}
