import { useTranslation } from "react-i18next";
import { RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ActionMenu, PhoneListRow, useCanPurge } from "@/module-sdk";
import { getCategoryLabel } from "@/modules/equipment/components/assetUtils";
import type { ArchivedAssetRowProps } from "@/modules/equipment/components/ArchivedAssetRow";
import { archivedReasonLabel } from "@/modules/shared/lib/archiveReasons";
import { formatDate } from "@/utils/helpers";

/**
 * One archived asset on a phone. It has no page of its own, so the row says
 * why and when it was archived, and the note written then.
 */
export function ArchivedAssetPhoneRow({
  item,
  selectable = true,
  selecting,
  isSelected,
  isRestorePending,
  isPurgePending,
  onToggleSelect,
  onRestore,
  onPurge,
}: ArchivedAssetRowProps & { selecting: boolean }) {
  const { t } = useTranslation(["equipment", "items", "common"]);
  const purgeable = useCanPurge();
  const facts = [
    item.category && getCategoryLabel(t, item.category),
    item.deleted_at &&
      t("list.archived_on", { date: formatDate(item.deleted_at) }),
  ].filter(Boolean);

  const restore = (
    <Button
      variant="outline"
      size="sm"
      onClick={() => onRestore(item.id)}
      disabled={isRestorePending}
      aria-label={t("actions.restoreNamed", { name: item.name })}
    >
      {t("actions.restore")}
    </Button>
  );
  const menu = (
    <ActionMenu
      label={t("common:a11y.actionsNamed", { name: item.name })}
      actions={[
        {
          id: "restore",
          label: t("actions.restore"),
          icon: <RotateCcw size={16} />,
          disabled: isRestorePending,
          onSelect: () => onRestore(item.id),
        },
        {
          id: "purge",
          label: t("actions.purge"),
          icon: <Trash2 size={16} />,
          destructive: true,
          disabled: isPurgePending,
          onSelect: () => onPurge(item.id),
        },
      ]}
    />
  );

  return (
    <PhoneListRow
      title={item.name}
      onOpen={selecting ? () => onToggleSelect(item.id) : undefined}
      selection={
        selecting
          ? {
              checked: isSelected,
              onChange: () => onToggleSelect(item.id),
              label: t("list.select_archived_item", { name: item.name }),
            }
          : undefined
      }
      badges={
        item.deletion_reason ? (
          <Badge variant="outline">
            {archivedReasonLabel(t, item.deletion_reason)}
          </Badge>
        ) : undefined
      }
      action={
        selectable && !selecting ? (purgeable ? menu : restore) : undefined
      }
    >
      <p className="mt-0.5 break-words text-xs text-on-muted">
        {facts.join(" · ")}
      </p>
      {item.deletion_notes && (
        <p className="mt-0.5 text-xs text-on-secondary [overflow-wrap:anywhere]">
          {t("items:archivedNoteLabel")}: {item.deletion_notes}
        </p>
      )}
    </PhoneListRow>
  );
}
