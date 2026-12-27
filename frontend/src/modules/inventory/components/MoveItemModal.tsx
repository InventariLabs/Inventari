import { useState } from "react";
import { useTranslation } from "react-i18next";
import { X, Loader2, Move } from "lucide-react";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import { formatQuantityLocalized } from "@/lib/i18nHelpers";
import { toAmount } from "@/utils/formatters";
import { useMoveItem } from "@/modules/inventory/hooks/useItemMutations";
import { Button } from "@/components/ui/Button";
import { LocationCombobox, useLocationsById } from "@/module-sdk";
import { DateInput } from "@/components/ui/DateInput";
import { Sheet, SheetActions, SheetFooter } from "@/components/ui/Sheet";
import { keepsUntil } from "@/module-sdk";
import { isVirtualUsage } from "@/modules/shared/lib/storageUsage";
import type { Item } from "@/types";

interface MoveItemModalProps {
  item: Item;
  onClose: () => void;
  onSuccess: () => void;
}

/**
 * The date a record moved into a freezer keeps to: today plus the days its
 * card says the goods keep frozen. Proposed only for a move from a place
 * that does not freeze into one that does, and only when the card names the
 * days; the person may change it, and an emptied field keeps the record's
 * own date.
 */
function useFreezingExpiry(item: Item, targetId: string | undefined) {
  const { byId } = useLocationsById([targetId ?? "", item.location_id ?? ""]);
  const freezes = (id: string | undefined) =>
    byId.get(id ?? "")?.location_type?.behavior_mode === "FREEZING";
  const intoAFreezer = freezes(targetId) && !freezes(item.location_id);
  const proposal = intoAFreezer
    ? keepsUntil(item.template?.frozen_shelf_life_days)
    : "";
  const [typed, setTyped] = useState<string | null>(null);
  return {
    proposed: proposal !== "",
    value: typed ?? proposal,
    set: setTyped,
  };
}

export function MoveItemModal({
  item,
  onClose,
  onSuccess,
}: MoveItemModalProps) {
  const { t } = useTranslation(["common", "items", "labels"]);
  const moveItemMutation = useMoveItem();
  // A record used up by hand stands in a system place, which is not a
  // destination and whose stored name is not what the reader knows it by:
  // the move opens on no choice instead of naming that place.
  const { byId: places } = useLocationsById([item.location_id]);
  const currentIsVirtual = isVirtualUsage(places.get(item.location_id)?.usage);
  const [chosenStorageId, setChosenStorageId] = useState<string | null>(null);
  const selectedStorageId =
    chosenStorageId ?? (currentIsVirtual ? "" : item.location_id);
  const freezing = useFreezingExpiry(item, selectedStorageId);
  // The whole record moves, so the question and the answer both say how much
  // that is.
  const hasQuantity = (toAmount(item.quantity) ?? 0) > 0;
  const quantity = formatQuantityLocalized(
    t,
    item.quantity,
    item.uom?.symbol,
    item.uom?.rounding,
  );

  const moveMutation = {
    mutate: (storageId: string) =>
      moveItemMutation.mutate(
        {
          itemId: item.id,
          storageLocationId: storageId,
          expiryDate: freezing.proposed ? freezing.value : undefined,
        },
        {
          onSuccess: () => {
            toast.success(
              hasQuantity
                ? t("items:quickActions.moveSuccess", {
                    name: item.name,
                    quantity,
                  })
                : t("items:quickActions.moveSuccessEmpty", {
                    name: item.name,
                  }),
            );
            onSuccess();
          },
          onError: (error: unknown) => {
            toast.error(
              extractApiError(error, t("items:quickActions.moveFailed")),
            );
          },
        },
      ),
    isPending: moveItemMutation.isPending,
  };

  return (
    <Sheet
      open
      onClose={onClose}
      aria-label={t("items:quickActions.move", { defaultValue: "Move item" })}
      backdropOpacity={60}
    >
      <div className="bg-primary-50/50 p-5 border-b flex items-center justify-between">
        <h2 className="text-base md:text-xl font-semibold text-on flex items-center gap-2">
          <Move size={24} className="text-primary-700" />
          {t("items:quickActions.move")}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("common:actions.close")}
        >
          <X size={20} />
        </Button>
      </div>

      <div className="p-5 space-y-4 flex-1 overflow-y-auto">
        <p className="text-sm text-on-secondary">
          {hasQuantity
            ? t("items:quickActions.movePrompt", {
                name: item.name,
                quantity,
              })
            : t("items:quickActions.movePromptEmpty", {
                name: item.name,
              })}
        </p>

        {/* One question, one answer: the destinations are the set the product
            form's picker offers — a stock flow's, never a module's place —
            and the place the item stands in is named by its id, so the
            sheet never opens on a value the list cannot name. */}
        <LocationCombobox
          scope={{ purpose: "stock" }}
          creatable
          value={selectedStorageId}
          onChange={setChosenStorageId}
          placeholder={t("items:selectStorage", {
            defaultValue: "Select storage",
          })}
          searchPlaceholder={t("common:search", { defaultValue: "Search..." })}
          emptyMessage={t("common:noResults")}
          label={t("items:itemStorage")}
        />

        {freezing.proposed && (
          <div className="space-y-1">
            <DateInput
              label={t("items:shelfLife.frozenExpiryLabel")}
              value={freezing.value}
              onChange={freezing.set}
              presets={["plus1Month"]}
            />
            <p className="text-xs text-on-muted">
              {t("items:shelfLife.frozenExpiryHint", {
                count: item.template?.frozen_shelf_life_days ?? 0,
              })}
            </p>
          </div>
        )}
      </div>

      <SheetFooter>
        <SheetActions>
          <Button variant="outline" onClick={onClose}>
            {t("actions.cancel")}
          </Button>
          <Button
            onClick={() =>
              selectedStorageId && moveMutation.mutate(selectedStorageId)
            }
            disabled={
              moveMutation.isPending ||
              !selectedStorageId ||
              selectedStorageId === item.location_id
            }
          >
            {moveMutation.isPending ? (
              <Loader2 size={20} className="animate-spin" />
            ) : (
              <Move size={20} />
            )}
            {t("items:quickActions.move")}
          </Button>
        </SheetActions>
      </SheetFooter>
    </Sheet>
  );
}
