import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { keepsUntil, LocationCombobox } from "@/module-sdk";
import { useCreateItem } from "@/modules/inventory/hooks/useItemMutations";
import { pricePerUnit } from "@/modules/inventory/lib/packs";
import type { Item, Uom } from "@/types";

import { PackDialog, type PackValues } from "./PackDialog";

/**
 * Another pack of a product the home already has: the product says what it is
 * and the pack beside it where it goes, so only the pack itself is asked.
 */
export function AddPack({
  product,
  beside,
  units,
  placeName,
  onClose,
}: {
  product: Item;
  /** The pack the new one is put next to unless another place is picked. */
  beside: Item;
  units: Uom[];
  placeName: (locationId: string) => string;
  onClose: () => void;
}) {
  const { t } = useTranslation("items");
  const create = useCreateItem();
  const [locationId, setLocationId] = useState(beside.location_id);
  const [picking, setPicking] = useState(false);
  const keeps = product.template?.shelf_life_days;

  const add = ({ quantity, uomId, expiry, price }: PackValues) => {
    create.mutate(
      {
        name: product.name,
        brand: product.brand,
        template_id: product.template_id,
        category_id: product.category_id,
        location_id: locationId,
        quantity,
        uom_id: uomId,
        unit_confirmed_over_template: uomId !== product.template?.uom_id,
        expiry_date: expiry || null,
        purchase_price: price === null ? null : pricePerUnit(price, quantity),
      },
      {
        onSuccess: () => {
          toast.success(t("packs.added"));
          onClose();
        },
      },
    );
  };

  return (
    <PackDialog
      title={t("packs.addTitle", { name: product.name })}
      submitLabel={t("packs.add")}
      units={units}
      initial={{
        quantity: "",
        uomId: product.uom_id ?? "",
        expiry: keepsUntil(keeps),
        price: null,
      }}
      expiryHint={
        keeps
          ? t("packs.keepsHint", { name: product.name, count: keeps })
          : undefined
      }
      pending={create.isPending}
      onSubmit={add}
      onClose={onClose}
    >
      {picking ? (
        <LocationCombobox
          label={t("packs.goesTo")}
          scope={{ purpose: "stock" }}
          creatable
          value={locationId}
          onChange={setLocationId}
        />
      ) : (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-on-muted">
          <span>
            {t("packs.goesTo")}: {placeName(locationId)}
          </span>
          <Button type="button" variant="link" onClick={() => setPicking(true)}>
            {t("packs.change")}
          </Button>
        </p>
      )}
    </PackDialog>
  );
}
