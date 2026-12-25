import { lazy, Suspense, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ChevronRight, FileText, X } from "lucide-react";

import { DockedPanel, PHONE_QUERY, useLocationsById } from "@/module-sdk";
import { Button, buttonVariants } from "@/components/ui/Button";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { Sheet, SheetBody, SheetTitle } from "@/components/ui/Sheet";
import { Slot } from "@/components/Slot";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { cn } from "@/lib/utils";
import {
  emptiedFromId,
  emptiedFromPath,
} from "@/modules/inventory/lib/emptiedFrom";
import {
  useItemQuickActions,
  type ItemQuickAction,
} from "@/modules/inventory/hooks/useItemQuickActions";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
import { DeleteReasonDialog } from "@/modules/inventory/components/DeleteReasonDialog";
import { MoveItemModal } from "@/modules/inventory/components/MoveItemModal";
import ExpiryChip from "@/modules/inventory/components/items/ExpiryChip";
import { useRecordPlaceName } from "@/modules/inventory/components/items/useRecordPlaceName";
import { usePartialPackage } from "@/modules/shared/hooks/usePartialPackage";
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

/** The actions that change the amount stand as two buttons under the facts. */
const STEPS = new Set(["consume", "bring_back", "add_one"]);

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
 * of a list of products opens (UI_GUIDELINES §4.5).
 */
export default function ProductCard({
  item,
  onClose,
  onEdit,
  dockFrom,
}: ProductCardProps) {
  const titleId = useId();
  const { docked, setCovered } = useCardShape(dockFrom);
  const card = (
    // Keyed by the record: a dialog opened for one product does not carry on
    // over the next.
    <CardContent
      key={item.id}
      item={item}
      titleId={titleId}
      docked={docked}
      onClose={onClose}
      onEdit={onEdit}
      onCovered={setCovered}
    />
  );

  return docked ? (
    <DockedPanel
      aria-labelledby={titleId}
      contentKey={item.id}
      onClose={onClose}
    >
      {card}
    </DockedPanel>
  ) : (
    <Sheet open onClose={onClose} aria-labelledby={titleId}>
      {card}
    </Sheet>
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
  const { t } = useTranslation(["items", "common"]);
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
        <div className="flex items-start justify-between gap-3">
          <SheetTitle id={titleId} className="min-w-0 break-words">
            {item.name}
          </SheetTitle>
          {/* A phone's sheet closes by its backdrop; the button stays for a
              screen reader and a keyboard. */}
          <Button
            variant="ghost"
            size="iconSm"
            onClick={onClose}
            aria-label={t("common:a11y.close")}
            className={cn(
              "shrink-0",
              phone && !docked
                ? "sr-only focus-visible:not-sr-only"
                : "touch:-m-1.5 touch:min-h-11 touch:min-w-11",
            )}
          >
            <X size={18} />
          </Button>
        </div>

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
          <span className="text-base font-medium tabular-nums">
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

function CardActions({
  actions,
  phone,
  detailsTo,
}: {
  actions: ItemQuickAction[];
  phone: boolean;
  detailsTo: string;
}) {
  const { t } = useTranslation("items");
  const size = phone ? "lg" : "default";
  const steps = actions.filter((action) => STEPS.has(action.id));
  const rows = actions.filter(
    (action) => !STEPS.has(action.id) && !action.danger,
  );
  const dangers = actions.filter((action) => action.danger);
  const row = (action: ItemQuickAction) => (
    <Button
      key={action.id}
      variant={action.danger ? "ghostDanger" : "ghost"}
      size={size}
      className="w-full justify-start gap-3 px-2 font-normal"
      isLoading={action.isLoading}
      disabled={action.disabled}
      onClick={action.onClick}
    >
      <action.icon size={18} aria-hidden="true" />
      {action.label}
    </Button>
  );

  return (
    <>
      {steps.length > 0 && (
        // Two equal buttons; a pair too long for one line takes two.
        <div className="mt-4 flex flex-wrap gap-2">
          {steps.map((action) => (
            <Button
              key={action.id}
              variant="outline"
              size={size}
              className="flex-1 basis-32 whitespace-nowrap"
              isLoading={action.isLoading}
              disabled={action.disabled}
              onClick={action.onClick}
            >
              <action.icon size={18} aria-hidden="true" />
              {action.label}
            </Button>
          ))}
        </div>
      )}

      <div className="-mx-2 mt-3">
        {rows.map(row)}
        <Link
          to={detailsTo}
          className={cn(
            buttonVariants({ variant: "ghost", size }),
            "w-full justify-start gap-3 px-2 font-normal",
          )}
        >
          <FileText size={18} aria-hidden="true" />
          {t("items:detail.viewDetails")}
          <ChevronRight
            size={16}
            aria-hidden="true"
            className="ml-auto text-on-muted"
          />
        </Link>
        {dangers.length > 0 && (
          <div className="mt-2 border-t border-border pt-2">
            {dangers.map(row)}
          </div>
        )}
      </div>
    </>
  );
}
