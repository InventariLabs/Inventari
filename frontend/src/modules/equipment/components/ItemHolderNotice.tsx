import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MapPin, User } from "lucide-react";
import { buttonVariants } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useHasPermission } from "@/module-sdk";
import { useItemAssignmentHistory } from "@/modules/equipment/hooks/useEquipment";
import { isEquipmentRecord } from "@/modules/shared/lib/equipmentRecord";
import type { Item } from "@/types";

/**
 * On an asset's product page: who has it or where it stands while it is
 * checked out, and the way to the asset's own page, where it is returned.
 * The product page refuses to delete a checked-out asset and says to return
 * it there.
 */
export default function ItemHolderNotice({ data }: { data: { item: Item } }) {
  const { t } = useTranslation("equipment");
  const { item } = data;
  const canRead = useHasPermission("equipment:read");
  const { data: assignments } = useItemAssignmentHistory(
    canRead && isEquipmentRecord(item) ? item.id : "",
  );
  const open = assignments?.find((assignment) => !assignment.checked_in_at);
  if (!open) return null;

  const isPlace = open.holder_kind === "location";
  const Icon = isPlace ? MapPin : User;

  return (
    <Card className="my-4 flex flex-wrap items-center justify-between gap-3 p-4">
      <p className="flex min-w-0 items-center gap-2 text-sm text-on">
        <Icon size={16} className="shrink-0 text-on-muted" aria-hidden />
        <span className="min-w-0 break-words">
          {t(isPlace ? "assignments.standing_in" : "assignments.held_by")}:{" "}
          <span className="font-medium">
            {open.holder_name ??
              open.checkout_location_name ??
              open.assigned_to_name}
          </span>
        </span>
      </p>
      <Link
        to={`/equipment/${item.id}`}
        className={buttonVariants({ variant: "outline", size: "sm" })}
      >
        {t("assignments.open_asset")}
      </Link>
    </Card>
  );
}
