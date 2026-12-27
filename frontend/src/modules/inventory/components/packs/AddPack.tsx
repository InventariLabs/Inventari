import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { keepsUntil, LocationCombobox } from "@/module-sdk";
import { useCreateItem } from "@/modules/inventory/hooks/useItemMutations";
import { pricePerUnit } from "@/modules/inventory/lib/packs";
import type { Item, Uom } from "@/types";
import { toAmount } from "@/utils/formatters";

import { PackDialog, type PackValues } from "./PackDialog";

/** What a new pack takes from its product. */
export type PackProduct = Pick<Item, "name"> &
  Partial<Pick<Item, "brand" | "template_id" | "category_id" | "uom_id">> & {
    template?: {
      uom_id?: string | null;
      shelf_life_days?: number | null;
    } | null;
  };

/**
 * Another pack of a product the home already has: the product says what it is
 * and its other packs where it goes, so only the pack itself is asked.
 */
export function AddPack({
  product,
  goesTo,
  expiry: stated = "",
  units,
  placeName,
  onClose,
  onAdded = onClose,
}: {
  product: PackProduct;
  /** The place unless another is picked; "" when nothing names one. */
  goesTo: string;
  /** The date the scanned code states. */
  expiry?: string;
  units: Uom[];
  placeName: (locationId: string) => string;
  onClose: () => void;
  onAdded?: () => void;
}) {
  const { t } = useTranslation("items");
  const create = useCreateItem();
  const [locationId, setLocationId] = useState(goesTo);
  const [picking, setPicking] = useState(!goesTo);
  const keeps = stated ? null : product.template?.shelf_life_days;
  // Things counted whole are bought by the piece; a weight differs every time.
  const unit = units.find(({ id }) => id === product.uom_id);
  const countedWhole = (toAmount(unit?.rounding) ?? 0) >= 1;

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
          onAdded();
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
        quantity: countedWhole ? 1 : "",
        uomId: product.uom_id ?? "",
        expiry: stated || keepsUntil(keeps),
        price: null,
      }}
      startOnDate={countedWhole}
      complete={!!locationId}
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
          required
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
