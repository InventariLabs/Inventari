import { useTranslation } from "react-i18next";
import { Archive, Pencil, Trash2 } from "lucide-react";
import { ActionMenu, PhoneListRow, type ActionMenuAction } from "@/module-sdk";
import {
  equipmentHere,
  equipmentSubtree,
  recordsBlockingDelete,
} from "@/modules/equipment/lib/locationCounts";
import { locationPathBelowName } from "@/utils/helpers";
import type { StorageLocationSummary } from "@/types";

interface LocationPhoneRowProps {
  location: StorageLocationSummary;
  canWrite: boolean;
  isDeletePending: boolean;
  isArchivePending: boolean;
  onEdit: () => void;
  onArchive: () => void;
  onDelete: () => void;
}

/**
 * A place in a phone's list: where it is, what tells it apart and how much
 * equipment it holds. A tap lists the assets standing in it, so a place that
 * holds none itself has a plain name.
 */
export function LocationPhoneRow({
  location: loc,
  canWrite,
  isDeletePending,
  isArchivePending,
  onEdit,
  onArchive,
  onDelete,
}: LocationPhoneRowProps) {
  const { t } = useTranslation(["equipment", "locations", "common"]);
  const here = equipmentHere(loc);
  const subtree = equipmentSubtree(loc);
  const blocking = recordsBlockingDelete(loc);

  const place = [
    locationPathBelowName(loc),
    loc.description,
    loc.short_code,
    loc.context_tag === "equipment" &&
      t("locationsPage.equipmentTag", "Equipment"),
  ]
    .filter(Boolean)
    .join(" · ");
  const holding = [
    subtree !== here &&
      t("locations.holdingHereAndBelow", { here, below: subtree }),
    blocking > here && t("locations.holdingTotal", { count: blocking }),
  ]
    .filter(Boolean)
    .join(" · ");

  // Archive is offered only where nothing stands: elsewhere it would have to
  // ask where the records go, and Delete says to move them first.
  const actions: ActionMenuAction[] = [
    {
      id: "edit",
      label: t("common:actions.edit"),
      icon: <Pencil size={16} />,
      onSelect: onEdit,
    },
    ...(blocking === 0
      ? [
          {
            id: "archive",
            label: t("locations:edit.archive"),
            icon: <Archive size={16} />,
            disabled: isArchivePending,
            onSelect: onArchive,
          },
        ]
      : []),
    {
      id: "delete",
      label: t("common:actions.delete"),
      icon: <Trash2 size={16} />,
      destructive: true,
      disabled: isDeletePending || blocking > 0,
      description:
        blocking === 0
          ? undefined
          : blocking === here
            ? t("locations.cannotDeleteAssets", { count: blocking })
            : t("locations.cannotDeleteHolding", { count: blocking }),
      onSelect: onDelete,
    },
  ];

  return (
    <PhoneListRow
      data-testid="location-row"
      title={loc.name}
      to={here > 0 ? `/equipment/assets?location=${loc.id}` : undefined}
      value={subtree > 0 ? subtree : undefined}
      subValue={
        subtree > 0 ? t("categories.table.assets", "Assets") : undefined
      }
      action={
        canWrite ? (
          <ActionMenu
            label={t("common:a11y.actionsNamed", { name: loc.name })}
            actions={actions}
          />
        ) : undefined
      }
    >
      {place && (
        <p className="mt-0.5 break-words text-xs text-on-muted">{place}</p>
      )}
      {holding && (
        <p className="mt-0.5 break-words text-xs text-on-muted">{holding}</p>
      )}
    </PhoneListRow>
  );
}
