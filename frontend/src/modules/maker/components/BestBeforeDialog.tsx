import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { invalidation } from "@/lib/api/invalidation";
import { useUpdateItem } from "@/modules/inventory/moduleApi";
import { BestBeforeField } from "@/modules/maker/components/BestBeforeField";
import type { ProductionOrder } from "@/modules/maker/types/maker";

/**
 * The best-before of a finished run's output, given after the fact. It is the
 * product record's expiry date, which carries its batch's date with it.
 */
export function BestBeforeDialog({
  order,
  itemId,
  onClose,
}: {
  order: ProductionOrder;
  itemId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation("maker");
  const queryClient = useQueryClient();
  const update = useUpdateItem();
  const [day, setDay] = useState("");

  return (
    <ConfirmDialog
      open
      title={t("finished.addBestBefore")}
      message={order.output_template_name ?? ""}
      confirmLabel={t("detail.save")}
      cancelLabel={t("create.cancel")}
      variant="default"
      confirmDisabled={day === ""}
      errorFallback={t("detail.saveFailed")}
      onConfirm={async () => {
        await update.mutateAsync({ id: itemId, data: { expiry_date: day } });
        invalidation.maker(queryClient, order.id);
        onClose();
      }}
      onCancel={onClose}
    >
      <BestBeforeField
        id="maker-add-best-before"
        value={day}
        onChange={setDay}
        min={order.production_date ?? undefined}
        shelfLifeDays={order.shelf_life_days}
      />
    </ConfirmDialog>
  );
}
