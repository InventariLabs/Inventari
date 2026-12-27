import { isVirtualUsage } from "@/modules/shared/lib/storageUsage";
import { emptiedFromId } from "@/modules/inventory/lib/emptiedFrom";
import { isEquipmentRecord } from "@/modules/shared/lib/equipmentRecord";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useModulePageHeader } from "@/hooks/useModulePageHeader";
import { useAllCategories } from "@/modules/shared/hooks/useCategories";
import { useLocationsById } from "@/module-sdk";
import { TypedSlot } from "@/components/Slot";
import ItemDetailOverview from "@/modules/inventory/components/items/ItemDetailOverview";
import ItemHistoryTimeline from "@/modules/inventory/components/items/ItemHistoryTimeline";
import { RecentStockMoves } from "@/modules/inventory/components/moves/RecentStockMoves";
import { recordsMovements } from "@/modules/inventory/constants/movementModules";
import { useEnabledModulesOptional } from "@/contexts/ModulesContext";
import ItemEditModal from "@/modules/inventory/components/ItemEditModal";
import { ItemDetailActions } from "@/modules/inventory/components/items/ItemDetailActions";
import type { Item } from "@/types";

type Tab = "overview" | "history" | "moves";

/**
 * The record once loaded, split off the page because the header's actions need an item.
 *
 * Tabs include the movement ledger beside the record's history: "what was done to this
 * record" differs from "what moved here" (a run takes from, and a receipt tops up, rows
 * without writing that into this record's trail), and an audit asks the second.
 */
export default function ItemDetailContent({ item }: { item: Item }) {
  const { t } = useTranslation(["items", "common", "inventory"]);
  const { setHeader } = useModulePageHeader();
  // The header's Edit asks the write right like the other doors into `ItemEditModal`.
  const canWrite = useCanWrite("items");
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>("overview");
  const [editing, setEditing] = useState(false);

  // Places read by id, whatever the pickers' scope: a consumed record sits in a virtual
  // location the overview must name.
  const { byId: places } = useLocationsById([
    item.location_id,
    emptiedFromId(item) ?? "",
  ]);
  const storages = useMemo(() => [...places.values()], [places]);
  const { data: categories } = useAllCategories();

  // Without a stock-consuming module no movement is written (ADR-004), and a record
  // with no catalogue product has nothing to name, so no tab.
  const enabledModules = useEnabledModulesOptional();
  const showMoves =
    Boolean(item.template_id) && recordsMovements(enabledModules);
  const locationName = places.get(item.location_id)?.name;
  const inVirtualPlace = isVirtualUsage(places.get(item.location_id)?.usage);

  // An asset's header words differ (returned, disposed); the note says why, only when
  // actions are offered.
  const vocabularyNote =
    canWrite && isEquipmentRecord(item)
      ? t("items:quickActions.equipmentNote")
      : null;

  // Every action writes, so a read-only account gets none.
  useEffect(() => {
    setHeader({
      title: item.name,
      backTo: "/inventory/items",
      actions: canWrite ? (
        <ItemDetailActions
          item={item}
          inVirtualPlace={inVirtualPlace}
          onEdit={() => setEditing(true)}
          // The address stops resolving the moment the record goes.
          onDeleted={() => navigate("/inventory/items")}
        />
      ) : undefined,
    });
    return () => setHeader({});
  }, [item, setHeader, canWrite, inVirtualPlace, navigate]);

  return (
    <div className="space-y-4 md:space-y-6 max-md:space-y-4">
      <ReadOnlyNotice module="items" permission="items:write" />
      <Tabs
        defaultValue="overview"
        value={tab}
        onValueChange={(value) => setTab(value as Tab)}
        panels={false}
      >
        <TabsList>
          <TabsTrigger value="overview">
            {t("items:detail.overviewTab")}
          </TabsTrigger>
          <TabsTrigger value="history">{t("items:history.title")}</TabsTrigger>
          {showMoves && (
            <TabsTrigger value="moves">{t("inventory:moves.tab")}</TabsTrigger>
          )}
        </TabsList>
      </Tabs>

      {tab === "overview" ? (
        <>
          <ItemDetailOverview
            item={item}
            storages={storages}
            categories={categories}
          />
          {vocabularyNote && (
            <p className="text-sm text-on-muted">{vocabularyNote}</p>
          )}
        </>
      ) : tab === "history" ? (
        <div className="space-y-2">
          {/* "History" alone would be ambiguous beside a Movements tab. */}
          <p className="text-sm text-on-muted">{t("items:history.caption")}</p>
          <ItemHistoryTimeline itemId={item.id} unit={item.uom} />
        </div>
      ) : (
        <RecentStockMoves
          showProduct={false}
          phoneFrame={{}}
          // A virtual place holds no moves, so a record emptied there asks about the
          // product, to list the removal that emptied it.
          filters={
            inVirtualPlace
              ? { product_template_id: item.template_id ?? undefined }
              : {
                  product_template_id: item.template_id ?? undefined,
                  location_id: item.location_id,
                }
          }
          caption={
            inVirtualPlace
              ? t("inventory:moves.itemCaptionEverywhere")
              : t("inventory:moves.itemCaption", {
                  location: locationName ?? t("inventory:moves.thisLocation"),
                })
          }
          seeAll={
            inVirtualPlace
              ? undefined
              : {
                  to: `/inventory/moves?template=${item.template_id ?? ""}`,
                  label: t("inventory:moves.seeProductEverywhere"),
                }
          }
          emptyTitle={
            inVirtualPlace
              ? t("inventory:moves.empty.productTitleEverywhere")
              : t("inventory:moves.empty.productTitle")
          }
          emptyDescription={
            inVirtualPlace
              ? t("inventory:moves.empty.productDescriptionEverywhere")
              : t("inventory:moves.empty.productDescription")
          }
        />
      )}

      {/* Modules add facts about this (product, shelf) pair (e.g. putaway capacity)
          through this slot. */}
      <TypedSlot name="item_detail_extra" data={{ item }} />

      {editing && (
        <ItemEditModal itemId={item.id} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}
