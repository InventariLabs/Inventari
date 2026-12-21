import { useLocationsById } from "@/module-sdk";
import {
  isVirtualUsage,
  virtualUsageLabel,
} from "@/modules/shared/lib/storageUsage";
import {
  emptiedFromId,
  emptiedFromPath,
} from "@/modules/inventory/lib/emptiedFrom";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { formatDate, isExpired, isExpiringSoon } from "@/utils/helpers";
import { effectiveExpiry } from "@/utils/effectiveExpiry";
import {
  X,
  Package,
  Calendar,
  AlertTriangle,
  Barcode,
  Edit2,
  FileText,
  MapPin,
} from "lucide-react";
import type { Item } from "@/types";
import { Button } from "@/components/ui/Button";
import { Sheet } from "@/components/ui/Sheet";
import { Slot } from "@/components/Slot";
import { ReadOnlyNotice } from "@/components/ui/ReadOnlyNotice";
import { useCanWrite } from "@/hooks/useCanWrite";
import { useItemQuickActions } from "@/modules/inventory/hooks/useItemQuickActions";
import { QuickActionGrid } from "./QuickActionGrid";
import { ConsumeDialog } from "@/modules/inventory/components/ConsumeDialog";
import { DeleteReasonDialog } from "./DeleteReasonDialog";

interface Props {
  item: Item;
  onClose: () => void;
  onViewDetails?: () => void;
  onMove?: () => void;
}

export default function QuickActionSheet({
  item,
  onClose,
  onViewDetails,
  onMove,
}: Props) {
  const { t } = useTranslation(["labels", "common", "items", "locations"]);
  const navigate = useNavigate();
  // The grid above comes from a hook that asks the same question, but this
  // button was written beside it without one: a reader's shortcut offered
  // "Edit" and opened the full form, which the API then refused at Save.
  const canWrite = useCanWrite("items");
  const { byId: places } = useLocationsById([
    item.location_id,
    emptiedFromId(item) ?? "",
  ]);
  const storage = places.get(item.location_id);
  const { actions, vocabularyNote, deleteDialog, consumeDialog } =
    useItemQuickActions(item, {
      inVirtualPlace: isVirtualUsage(storage?.usage),
      onDone: onClose,
      onMove: () => {
        if (onMove) onMove();
        else if (onViewDetails) onViewDetails();
      },
    });

  const shelf = storage
    ? isVirtualUsage(storage.usage)
      ? virtualUsageLabel(t, storage.usage ?? "")
      : storage.name
    : undefined;
  const previousPlace = isVirtualUsage(storage?.usage)
    ? emptiedFromPath(item, [...places.values()])
    : null;
  const expiry = effectiveExpiry(item);
  const expired = isExpired(expiry);
  const expiringSoon = isExpiringSoon(expiry);

  return (
    <Sheet open onClose={onClose} backdropOpacity={60} aria-label={item.name}>
      {/* Drag Handle for mobile feel */}
      <div className="w-12 h-1.5 bg-surface-inset rounded-full mx-auto mt-3 mb-1 sm:hidden"></div>

      <div className="p-6 flex-1 overflow-y-auto">
        <div className="flex justify-between items-start mb-6">
          <div className="flex items-center gap-4">
            {item.image_url ? (
              <img
                src={item.image_url}
                alt={t("items:messages.productImageAlt", { name: item.name })}
                loading="lazy"
                className="w-14 h-14 rounded-xl object-cover border shadow-sm"
              />
            ) : (
              <div className="w-14 h-14 bg-surface-raised rounded-xl flex items-center justify-center text-on-muted border">
                <Package size={28} />
              </div>
            )}
            <div>
              <h3 className="font-semibold text-lg text-on leading-tight">
                {item.name}
              </h3>
              {item.brand && (
                <p className="text-on-secondary text-sm mt-0.5">{item.brand}</p>
              )}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={t("common:a11y.close")}
          >
            <X size={24} />
          </Button>
        </div>

        {/* Status Badges */}
        <div className="flex flex-wrap gap-2 mb-6">
          <div className="px-3 py-1 bg-surface-raised text-on-secondary rounded-full text-xs font-medium flex items-center gap-1.5">
            <Package size={12} />
            {formatQuantityLocalized(t, item.quantity, item.uom?.symbol)}
          </div>
          {/* The quantity is a quantity of a place: the same product on two
              shelves is two figures, and "6 pcs." alone says on which. */}
          {shelf && (
            <div className="px-3 py-1 bg-surface-raised text-on-secondary rounded-full text-xs font-medium flex items-center gap-1.5">
              <MapPin size={12} />
              {shelf}
            </div>
          )}
          {previousPlace && (
            <div className="px-3 py-1 bg-surface-raised text-on-secondary rounded-full text-xs font-medium flex items-center gap-1.5">
              {t("items:detail.previousPlace", { lastLocation: previousPlace })}
            </div>
          )}
          {item.barcode && (
            <div className="px-3 py-1 bg-surface-raised text-on-secondary rounded-full text-xs font-semibold flex items-center gap-1.5 font-mono">
              <Barcode size={12} />
              {item.barcode}
            </div>
          )}
          {expiry && (
            <div
              className={`px-3 py-1 rounded-full text-xs font-medium flex items-center gap-1.5 ${
                expired
                  ? "bg-red-100 text-red-700"
                  : expiringSoon
                    ? "bg-orange-100 text-orange-700"
                    : "bg-primary-100 text-primary-700"
              }`}
            >
              <Calendar size={12} />
              {formatDate(expiry)}
              {expired && <AlertTriangle size={12} />}
            </div>
          )}
        </div>

        {/* Modular Slot for Nutrition Summary, etc. */}
        <Slot name="quick_action_extra" data={{ item }} className="mb-6" />

        {/* Says why the grid above has one button when the account may only
            look; it renders nothing for one that may write. */}
        <div className="mb-3">
          <ReadOnlyNotice module="items" />
        </div>

        {vocabularyNote && (
          <p className="mb-3 text-sm text-on-muted">{vocabularyNote}</p>
        )}

        {/* Action Grid */}
        <QuickActionGrid actions={actions} />

        {/* The sheet is the shortcut from the list; the page is where the
            record answers questions the sheet was not asked. */}
        <Button
          variant="outline"
          onClick={() => {
            onClose();
            navigate(`/inventory/items/${item.id}`);
          }}
          className="w-full mt-6"
        >
          <FileText size={18} />
          {t("items:detail.viewDetails")}
        </Button>

        {canWrite && (
          <Button
            variant="outline"
            onClick={() => {
              if (onViewDetails) onViewDetails();
              else onClose();
            }}
            className="w-full mt-2"
          >
            <Edit2 size={18} />
            {t("common:actions.edit")}
          </Button>
        )}
      </div>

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
    </Sheet>
  );
}
