import { lazy, Suspense, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  DockedPanel,
  PHONE_QUERY,
  useLocationsById,
  useIsHomeProfile,
} from "@/module-sdk";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { Sheet, SheetBody } from "@/components/ui/Sheet";
import { Slot } from "@/components/Slot";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import {
  CardActions,
  CardHeader,
} from "@/modules/inventory/components/CardParts";
import {
  emptiedFromId,
  emptiedFromPath,
} from "@/modules/inventory/lib/emptiedFrom";
import { useItemQuickActions } from "@/modules/inventory/hooks/useItemQuickActions";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
import { DeleteReasonDialog } from "@/modules/inventory/components/DeleteReasonDialog";
import { MoveItemModal } from "@/modules/inventory/components/MoveItemModal";
import ExpiryChip from "@/modules/inventory/components/items/ExpiryChip";
import { useRecordPlaceName } from "@/modules/inventory/components/items/useRecordPlaceName";
import { productKeyOf } from "@/modules/inventory/lib/packs";
import { usePartialPackage } from "@/modules/shared/hooks/usePartialPackage";
import { isEquipmentRecord } from "@/modules/shared/lib/equipmentRecord";
import { isVirtualUsage } from "@/modules/shared/lib/storageUsage";
import { effectiveExpiry } from "@/utils/effectiveExpiry";
import { formatDate, getExpiryState, splitLocationPath } from "@/utils/helpers";
import { partialPackageSentence } from "@/utils/partialPackage";
import type { Item } from "@/types";
import { itemSku, productCode } from "@/types";

// Setting a low-stock level is an occasional step, asked for by name.
const ThresholdQuickSetSheet = lazy(
  () => import("@/modules/inventory/components/ThresholdQuickSetSheet"),
);

// Only a home opens it, and the product list is on a phone's loading budget.
const ProductPacksContent = lazy(
  () => import("@/modules/inventory/components/packs/ProductPacksContent"),
);

interface ProductCardProps {
  item: Item;
  onClose: () => void;
  onEdit: () => void;
  /**
   * The media query under which the list beside the card stays readable; the
   * card docks while it matches. Without one, or below it, it is a sheet.
   */
  dockFrom?: string;
}

/**
 * A product's facts and its actions in words: what a tap or a click on a row
 * of a list of products opens (UI_GUIDELINES §4.5). A home sees the product
 * with all its packs; a record that is its own thing (an asset, a serial, one
 * already used up) is shown as itself.
 */
export default function ProductCard({
  item,
  onClose,
  onEdit,
  dockFrom,
}: ProductCardProps) {
  const titleId = useId();
  const { docked, setCovered } = useCardShape(dockFrom);
  const home = useIsHomeProfile();
  const byProduct =
    home &&
    item.template_id != null &&
    !item.serial_number &&
    emptiedFromId(item) === null &&
    !isEquipmentRecord(item);
  // Keyed by what the card is about, so that a dialog opened for one product
  // does not carry on over the next. A product outlives the pack that leads it.
  const about = byProduct ? productKeyOf(item) : item.id;
  const Content = byProduct ? ProductPacksContent : CardContent;
  const card = (
    <Content
      key={about}
      item={item}
      titleId={titleId}
      docked={docked}
      onClose={onClose}
      onEdit={onEdit}
      onCovered={setCovered}
    />
  );

  // The frame waits with its content: opened empty, it would have nothing to
  // give the focus to.
  return (
    <Suspense fallback={null}>
      {docked ? (
        <DockedPanel
          aria-labelledby={titleId}
          contentKey={about}
          onClose={onClose}
        >
          {card}
        </DockedPanel>
      ) : (
        <Sheet open onClose={onClose} aria-labelledby={titleId}>
          {card}
        </Sheet>
      )}
    </Suspense>
  );
}

/**
 * Docked or a sheet, as the window's width says. The other shape is a new
 * frame around the card, which would throw away what a dialog opened from it
 * holds and would raise a sheet over a form standing on the card: both wait
 * until nothing is over it.
 */
function useCardShape(dockFrom: string | undefined) {
  const wide = useMediaQuery(dockFrom ?? "not all");
  const [docked, setDocked] = useState(wide);
  const [covered, setCovered] = useState(false);
  if (docked !== wide && !covered) {
    // A sheet over a docked card is somebody else's, such as the edit form.
    const under = docked && document.querySelector('[aria-modal="true"]');
    if (!under) setDocked(wide);
  }
  return { docked, setCovered };
}

function CardContent({
  item,
  titleId,
  docked,
  onClose,
  onEdit,
  onCovered,
}: {
  item: Item;
  titleId: string;
  docked: boolean;
  onClose: () => void;
  onEdit: () => void;
  /** Says whether a dialog or a sheet of the card's own is open. */
  onCovered: (covered: boolean) => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const facts = useProductFacts(item);
  const [moving, setMoving] = useState(false);
  const [alerting, setAlerting] = useState(false);
  // A sheet covers the list, so it closes once the record has changed. The
  // docked card stands beside the list and shows the new figures.
  const onDone = docked ? () => {} : onClose;
  const { actions, vocabularyNote, deleteDialog, consumeDialog } =
    useItemQuickActions(item, {
      inVirtualPlace: facts.inVirtualPlace,
      onDone,
      onDeleted: onClose,
      onMove: () => setMoving(true),
      onStockAlert: () => setAlerting(true),
      onEdit,
    });
  const covered =
    moving || alerting || deleteDialog.open || consumeDialog.item !== null;
  useEffect(() => {
    onCovered(covered);
    return () => onCovered(false);
  }, [covered, onCovered]);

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
        />

        {phone ? (
          <FactLines item={item} facts={facts} />
        ) : (
          <FactRows item={item} facts={facts} />
        )}

        <Slot
          name="quick_action_extra"
          data={{ item }}
          className="mt-4 empty:hidden"
        />

        <div className="mt-4 empty:hidden">
          <ReadOnlyNotice module="items" />
        </div>

        {vocabularyNote && (
          <p className="mt-4 text-sm text-on-muted">{vocabularyNote}</p>
        )}

        <CardActions
          actions={actions}
          phone={phone}
          detailsTo={`/inventory/items/${item.id}`}
        />
      </SheetBody>

      <ConsumeDialog
        key={consumeDialog.item?.id ?? "closed"}
        open={consumeDialog.item !== null}
        item={consumeDialog.item}
        onConfirm={consumeDialog.onConfirm}
        onCancel={consumeDialog.onCancel}
      />

      <DeleteReasonDialog
        key={String(deleteDialog.open)}
        open={deleteDialog.open}
        itemName={item.name}
        itemId={item.id}
        isEquipment={deleteDialog.isEquipment}
        onConfirm={deleteDialog.onConfirm}
        onCancel={deleteDialog.onCancel}
      />

      {alerting && (
        <Suspense fallback={null}>
          <ThresholdQuickSetSheet
            item={item}
            onClose={() => setAlerting(false)}
          />
        </Suspense>
      )}

      {moving && (
        <MoveItemModal
          item={item}
          onClose={() => setMoving(false)}
          onSuccess={() => {
            setMoving(false);
            onDone();
          }}
        />
      )}
    </>
  );
}

function useProductFacts(item: Item) {
  const { t } = useTranslation("items");
  const places = useLocationsById([
    item.location_id,
    emptiedFromId(item) ?? "",
  ]);
  const storages = places.isLoading ? undefined : [...places.byId.values()];
  const placeName = useRecordPlaceName(storages);
  const partial = usePartialPackage()(item);
  const inVirtualPlace = isVirtualUsage(
    places.byId.get(item.location_id)?.usage,
  );

  return {
    inVirtualPlace,
    quantity: formatQuantityLocalized(
      t,
      item.quantity,
      item.uom?.symbol,
      item.uom?.rounding,
    ),
    partial: partial ? partialPackageSentence(t, partial) : null,
    place: placeName(item.location_id, item.shelf_location),
    shortPlace: placeName(item.location_id, item.shelf_location, {
      short: true,
    }),
    previousPlace: inVirtualPlace
      ? emptiedFromPath(item, storages ?? [])
      : null,
    // A serial number names its own batch, and is listed as the serial.
    batch: item.lot_name !== item.serial_number ? item.lot_name : null,
    expiry: effectiveExpiry(item),
  };
}

type Facts = ReturnType<typeof useProductFacts>;

/** The date as it is, or as the warning a near or past one carries. */
function ExpiryValue({ item, date }: { item: Item; date: string }) {
  const { t } = useTranslation("items");
  if (getExpiryState(date) === "ok") return <>{formatDate(date, t)}</>;
  return <ExpiryChip item={item} compact />;
}

/** A phone says the facts in two quiet lines, to leave the room to actions. */
function FactLines({ item, facts }: { item: Item; facts: Facts }) {
  const { t } = useTranslation("items");
  const which = [
    facts.batch && t("items:stock.batchInline", { name: facts.batch }),
    item.serial_number &&
      `${t("items:fields.serial_number")} ${item.serial_number}`,
  ].filter(Boolean);

  return (
    <div className="mt-1 space-y-1 break-words text-sm text-on-muted">
      <p>{[facts.quantity, facts.shortPlace].filter(Boolean).join(" · ")}</p>
      {facts.partial && <p>{facts.partial}</p>}
      {facts.previousPlace && (
        <p>
          {t("items:detail.previousPlace", {
            lastLocation: facts.previousPlace,
          })}
        </p>
      )}
      {(which.length > 0 || facts.expiry) && (
        <p>
          {which.join(" · ")}
          {which.length > 0 && facts.expiry && " · "}
          {facts.expiry &&
            (getExpiryState(facts.expiry) === "ok" ? (
              t("items:stock.expiresInline", {
                date: formatDate(facts.expiry, t),
              })
            ) : (
              <ExpiryChip item={item} compact />
            ))}
        </p>
      )}
    </div>
  );
}

function Fact({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="shrink-0 text-sm text-on-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right text-sm text-on">
        {children}
      </dd>
    </div>
  );
}

function FactRows({ item, facts }: { item: Item; facts: Facts }) {
  const { t } = useTranslation("items");
  const { leaf, parents } = splitLocationPath(facts.place);
  const codes = [
    item.label_code ?? productCode(item),
    itemSku(item),
    item.serial_number,
  ].filter(Boolean);

  return (
    <>
      {codes.length > 0 && (
        <p className="mt-0.5 font-mono text-xs text-on-muted [overflow-wrap:anywhere]">
          {codes.join(" · ")}
        </p>
      )}
      <dl className="mt-4 divide-y divide-border border-y border-border">
        <Fact label={t("items:table.quantity")}>
          <span className="text-sm md:text-base font-medium tabular-nums">
            {facts.quantity}
          </span>
          {facts.partial && (
            <span className="block text-xs text-on-muted">{facts.partial}</span>
          )}
        </Fact>
        {facts.place && (
          <Fact label={t("items:table.location")}>
            <span className="block font-medium">{leaf}</span>
            {parents && (
              <span className="block text-xs text-on-muted">{parents}</span>
            )}
            {facts.previousPlace && (
              <span className="block text-xs text-on-muted">
                {t("items:detail.previousPlace", {
                  lastLocation: facts.previousPlace,
                })}
              </span>
            )}
          </Fact>
        )}
        {facts.batch && (
          <Fact label={t("items:detail.batch")}>{facts.batch}</Fact>
        )}
        {facts.expiry && (
          <Fact label={t("items:table.expiryDate")}>
            <ExpiryValue item={item} date={facts.expiry} />
          </Fact>
        )}
      </dl>
    </>
  );
}
