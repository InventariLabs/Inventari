import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { isOpenedRecord } from "@/modules/inventory/components/items/ItemUseBy";
import { useUpdateItem } from "@/modules/inventory/hooks/useItemMutations";
import { pricePerPack, pricePerUnit } from "@/modules/inventory/lib/packs";
import type { Item, Uom } from "@/types";
import { toAmount } from "@/utils/formatters";

import { PackDialog, type PackValues } from "./PackDialog";

/** Puts right what was said about one pack. */
export function CorrectPack({
  pack,
  units,
  onClose,
}: {
  pack: Item;
  units: Uom[];
  onClose: () => void;
}) {
  const { t } = useTranslation(["items", "common"]);
  const update = useUpdateItem();
  const held = toAmount(pack.quantity) ?? 0;
  const rate = toAmount(pack.purchase_price);
  const price = rate === null ? null : pricePerPack(rate, held);

  const save = (values: PackValues) => {
    update.mutate(
      {
        id: pack.id,
        version: pack.version,
        data: {
          quantity: values.quantity,
          expiry_date: values.expiry || null,
          // An untouched price stays at what was paid per unit.
          ...(values.price !== price && {
            purchase_price:
              values.price === null
                ? null
                : pricePerUnit(values.price, values.quantity),
          }),
        },
      },
      {
        onSuccess: () => {
          toast.success(t("packs.saved"));
          onClose();
        },
      },
    );
  };

  return (
    <PackDialog
      title={t("packs.correctTitle")}
      submitLabel={t("common:actions.save")}
      units={units.filter((unit) => unit.id === pack.uom_id)}
      openRemainder={isOpenedRecord(pack)}
      initial={{
        quantity: held,
        uomId: pack.uom_id ?? "",
        expiry: pack.expiry_date ?? "",
        price,
      }}
      pending={update.isPending}
      onSubmit={save}
      onClose={onClose}
    />
  );
}
