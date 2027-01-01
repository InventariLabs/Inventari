import { Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bell, Edit2, Minus, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  PHONE_QUERY,
  useLocationsById,
  lazyPart,
  StatFigure,
} from "@/module-sdk";
import { Slot } from "@/components/Slot";
import { QueryError } from "@/components/ui/QueryResult";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { SheetBody } from "@/components/ui/Sheet";
import {
  useCanAddProduct,
  useCanReadLocations,
  useCanWrite,
} from "@/hooks/useCanWrite";
import { useHasPermission } from "@/hooks/useHasPermission";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { categoryLabel, formatQuantityLocalized } from "@/lib/i18nHelpers";
import {
  CardActions,
  CardHeader,
} from "@/modules/inventory/components/CardParts";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
import { DeleteReasonDialog } from "@/modules/inventory/components/DeleteReasonDialog";
import { useRecordPlaceName } from "@/modules/inventory/components/items/useRecordPlaceName";
import { MoveItemModal } from "@/modules/inventory/components/MoveItemModal";
import { useDeleteItems } from "@/modules/inventory/hooks/useItemMutations";
import type { ItemQuickAction } from "@/modules/inventory/hooks/useItemQuickActions";
import type { Item, Uom } from "@/types";

import { AddPack } from "./AddPack";
import { CorrectPack } from "./CorrectPack";
import { PackRow } from "./PackRow";
import { PackSheet } from "./PackSheet";
import { usePackSteps } from "./usePackSteps";
import { useProductPacks } from "./useProductPacks";

// Setting a low-stock level is an occasional step, asked for by name.
const ThresholdQuickSetSheet = lazyPart(
  () => import("@/modules/inventory/components/ThresholdQuickSetSheet"),
);

interface ProductPacksContentProps {
  /** The record the card was opened on; its product is what is shown. */
  item: Item;
  titleId: string;
  docked: boolean;
  onClose: () => void;
  onEdit: () => void;
  /** Says whether a dialog or a sheet of the card's own is open. */
  onCovered: (covered: boolean) => void;
}

/**
 * A home's product card: how much there is, every pack with date and place, the one to
 * eat first marked, and another pack one button away.
 */
export default function ProductPacksContent({
  item,
  titleId,
  docked,
  onClose,
  onEdit,
  onCovered,
}: ProductPacksContentProps) {
  const { t } = useTranslation(["items", "categories", "common"]);
  const phone = useMediaQuery(PHONE_QUERY);
  const canWrite = useCanWrite("items");
  const canAdd = useCanAddProduct();
  const canMove = useCanReadLocations();
  const canDelete = useHasPermission("items:delete");
  const { packs, eatFirst, total, units, isLoading, error, refetch } =
    useProductPacks(item);
  const places = useLocationsById([
    item.location_id,
    ...packs.map((pack) => pack.location_id),
  ]);
  const placeName = useRecordPlaceName(
    places.isLoading ? undefined : [...places.byId.values()],
  );
  const placeOf = (pack: Item) =>
    placeName(pack.location_id, pack.shelf_location);
  // What the card's own buttons work on: the pack to eat, or the first there is.
  const lead = eatFirst ?? packs[0] ?? item;

  const steps = usePackSteps();
  const { over, setOver } = steps;
  const chosen =
    over && over.kind !== "add"
      ? packs.find((pack) => pack.id === over.packId)
      : undefined;
  const [alerting, setAlerting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deleteItems = useDeleteItems();
  const covered = over !== null || alerting || deleting;
  useEffect(() => {
    onCovered(covered);
    return () => onCovered(false);
  }, [covered, onCovered]);

  const deleteProduct = async (reason: string, notes: string) => {
    const { failures } = await deleteItems.mutateAsync({
      itemIds: packs.length > 0 ? packs.map((pack) => pack.id) : [item.id],
      reason,
      notes,
    });
    // The dialog stays open on a refusal and says why.
    if (failures.length > 0) throw failures[0].error;
    setDeleting(false);
    toast.success(t("messages.itemDeleted"));
    onClose();
  };

  return (
    <>
      {!docked && (
        <div
          aria-hidden="true"
          className="mx-auto mt-3 h-1.5 w-12 shrink-0 rounded-full bg-surface-inset sm:hidden"
        />
      )}
      <SheetBody className={docked ? "p-6" : "p-5"}>
        <CardHeader
          title={item.name}
          titleId={titleId}
          docked={docked}
          phone={phone}
          onClose={onClose}
        >
          {item.category && (
            <p className="mt-0.5 text-sm text-on-muted">
              {categoryLabel(t, item.category.code, item.category.name)}
            </p>
          )}
        </CardHeader>

        <PackList
          packs={packs}
          eatFirstId={eatFirst?.id}
          amount={formatQuantityLocalized(
            t,
            total,
            item.uom?.symbol,
            item.uom?.rounding,
          )}
          placeOf={placeOf}
          onOpen={
            canWrite
              ? (pack) => setOver({ kind: "pack", packId: pack.id })
              : undefined
          }
          isLoading={isLoading}
          error={error}
          onRetry={() => void refetch()}
        />

        <Slot
          name="quick_action_extra"
          data={{ item: lead }}
          className="mt-4 empty:hidden"
        />

        <div className="mt-4 empty:hidden">
          <ReadOnlyNotice module="items" />
        </div>

        <CardActions
          actions={cardActions()}
          phone={phone}
          detailsTo={`/inventory/items/${lead.id}`}
          detailsLabel={t("packs.detailsAndHistory")}
        />
      </SheetBody>

      <PackOverlays
        item={item}
        lead={lead}
        steps={steps}
        // A sheet covers the list, so it closes once stock has left; the docked card
        // beside the list stays and shows the new figures.
        onConsumed={docked ? () => {} : onClose}
        chosen={chosen}
        eatFirstId={eatFirst?.id}
        units={units}
        canMove={canMove}
        placeName={placeName}
        placeOf={placeOf}
      />

      <DeleteReasonDialog
        key={String(deleting)}
        open={deleting}
        itemName={item.name}
        onConfirm={deleteProduct}
        onCancel={() => setDeleting(false)}
      />

      {alerting && (
        <Suspense fallback={null}>
          <ThresholdQuickSetSheet
            item={lead}
            onClose={() => setAlerting(false)}
          />
        </Suspense>
      )}
    </>
  );

  function cardActions(): ItemQuickAction[] {
    if (!canWrite) return [];
    const offered: (ItemQuickAction | false)[] = [
      {
        id: "consume",
        label: t("packs.use"),
        icon: Minus,
        disabled: packs.length === 0,
        onClick: () => setOver({ kind: "consume", packId: lead.id }),
      },
      canAdd && {
        id: "add_pack",
        label: t("packs.add"),
        icon: Plus,
        primary: true,
        disabled: isLoading,
        onClick: () => setOver({ kind: "add" }),
      },
      {
        id: "stock_alert",
        label: t("setStockAlert"),
        icon: Bell,
        onClick: () => setAlerting(true),
      },
      {
        id: "edit",
        label: t("packs.editProduct"),
        icon: Edit2,
        onClick: onEdit,
      },
      canDelete && {
        id: "discard",
        label: t("packs.deleteProduct"),
        icon: Trash2,
        danger: true,
        disabled: isLoading,
        onClick: () => setDeleting(true),
      },
    ];
    return offered.filter((action): action is ItemQuickAction => !!action);
  }
}

/** How much there is of the product, and each pack of it. */
function PackList({
  packs,
  eatFirstId,
  amount,
  placeOf,
  onOpen,
  isLoading,
  error,
  onRetry,
}: {
  packs: Item[];
  eatFirstId: string | undefined;
  /** All the packs together, said with its unit. */
  amount: string;
  placeOf: (pack: Item) => string;
  /** Left out for a reader with nothing to do to a pack. */
  onOpen?: (pack: Item) => void;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const { t } = useTranslation(["items", "common"]);
  if (error) {
    return (
      <QueryError error={error} message={t("loadFailed")} onRetry={onRetry} />
    );
  }
  if (isLoading) {
    return (
      <p className="mt-4 text-sm text-on-muted">
        {t("common:messages.loading")}
      </p>
    );
  }
  const held = t("packs.count", { count: packs.length });
  return (
    <>
      <div className="mt-4 flex items-baseline justify-between gap-3">
        <span className="text-sm text-on-muted">
          {t("packs.total", { packs: held })}
        </span>
        <StatFigure data-testid="product-total">{amount}</StatFigure>
      </div>
      {packs.length > 0 && (
        <ul
          className={cn(
            "mt-2 grid gap-x-3 divide-y divide-border overflow-hidden rounded-xl border border-border",
            // The last column is the chevron of a row that opens.
            onOpen
              ? "grid-cols-[auto_minmax(0,1fr)_auto]"
              : "grid-cols-[auto_minmax(0,1fr)]",
          )}
        >
          {packs.map((pack) => (
            <PackRow
              key={pack.id}
              pack={pack}
              place={placeOf(pack)}
              eatFirst={pack.id === eatFirstId}
              onOpen={onOpen && (() => onOpen(pack))}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/** The sheet or the form that stands over the card, one at a time. */
function PackOverlays({
  item,
  lead,
  steps,
  onConsumed,
  chosen,
  eatFirstId,
  units,
  canMove,
  placeName,
  placeOf,
}: {
  item: Item;
  /** The pack a new one is put beside. */
  lead: Item;
  steps: ReturnType<typeof usePackSteps>;
  onConsumed: () => void;
  /** The pack the open step is about. */
  chosen: Item | undefined;
  eatFirstId: string | undefined;
  units: Uom[];
  canMove: boolean;
  placeName: ReturnType<typeof useRecordPlaceName>;
  placeOf: (pack: Item) => string;
}) {
  const { over, close } = steps;
  const consuming = over?.kind === "consume" ? (chosen ?? null) : null;
  return (
    <>
      {over?.kind === "pack" && chosen && (
        <PackSheet
          pack={chosen}
          productName={item.name}
          place={placeOf(chosen)}
          eatFirst={chosen.id === eatFirstId}
          canMove={canMove}
          onStep={(step) => void steps.take(chosen, step)}
          onClose={close}
        />
      )}

      {over?.kind === "add" && (
        <AddPack
          // A place's row, which may have opened the card, names no template;
          // the listed records do.
          product={{ ...item, template: lead.template }}
          goesTo={lead.location_id}
          units={units}
          placeName={(id) => placeName(id, null)}
          onClose={close}
        />
      )}

      {over?.kind === "correct" && chosen && (
        <CorrectPack pack={chosen} units={units} onClose={close} />
      )}

      {over?.kind === "move" && chosen && (
        <MoveItemModal item={chosen} onClose={close} onSuccess={close} />
      )}

      <ConsumeDialog
        key={over?.kind === "consume" ? over.packId : "closed"}
        open={consuming !== null}
        item={consuming}
        onConfirm={async (...answer) => {
          await steps.stockExit.mutateAsync(consuming!.id, ...answer);
          close();
          onConsumed();
        }}
        onCancel={close}
      />
    </>
  );
}
